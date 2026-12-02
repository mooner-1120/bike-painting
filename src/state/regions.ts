// 모드 B/C 이미지 + 파트 영역 마스크 (undo 대상 아님, 큰 바이너리라 별도 보관)
import { skeletonTubes, type Skeleton } from '../sources/region/autoDetect';
import { PART_DEFS, type FrameCanvas, type PartGeometry } from '../types';
import { fullMaskToAlpha } from '../engine/raster';
import { binarizeLines, closeGaps, estimateAxis } from '../sources/region/regionFill';

export interface RegionData {
  kind: 'drawing' | 'photo';
  width: number;
  height: number;
  image: ImageData;
  imageDataUrl: string;
  lines: Uint8Array | null;    // 도면 선 (이진화)
  barrier: Uint8Array | null;  // 틈 메운 선
  lineArt: ImageData | null;   // 오버레이용
  masks: Map<string, Uint8Array>;
  /** 자동 맞추기 골격 (관절점 보정용) */
  skeleton?: Skeleton;
}

export const regionState: { data: RegionData | null } = { data: null };

export function setRegionImage(kind: 'drawing' | 'photo', image: ImageData, dataUrl: string, gapClose: number) {
  const data: RegionData = {
    kind, width: image.width, height: image.height, image, imageDataUrl: dataUrl,
    lines: null, barrier: null, lineArt: null, masks: new Map(),
  };
  if (kind === 'drawing') rebuildLines(data, gapClose);
  regionState.data = data;
  return data;
}

export function rebuildLines(data: RegionData, gapClose: number) {
  const W = data.width, H = data.height;
  data.lines = binarizeLines(data.image);
  data.barrier = closeGaps(data.lines, W, H, gapClose);
  const art = new ImageData(W, H);
  for (let i = 0; i < W * H; i++) {
    if (data.lines[i]) { art.data[i * 4] = 20; art.data[i * 4 + 1] = 22; art.data[i * 4 + 2] = 26; art.data[i * 4 + 3] = 230; }
  }
  data.lineArt = art;
}

/**
 * 영역 편집 트랜잭션 (copy-on-write).
 * 저장된 마스크 배열은 절대 직접 수정하지 않고, 처음 손댈 때 복사본으로 바꾼다.
 * before 에는 원래 배열(없었으면 undefined)이 남아 되돌리기에 쓰인다.
 */
export class RegionEdit {
  before = new Map<string, Uint8Array | undefined>();
  /** 골격이 바뀌었으면 { value: 이전 골격 } */
  skeletonBefore: { value: Skeleton | undefined } | null = null;
  constructor(public data: RegionData) {}
  setSkeleton(sk: Skeleton | undefined) {
    if (!this.skeletonBefore) this.skeletonBefore = { value: this.data.skeleton };
    this.data.skeleton = sk;
  }
  get changed() { return this.before.size > 0 || !!this.skeletonBefore; }
  /** 수정 가능한 배열 (첫 접근 시 복사) */
  writable(id: string): Uint8Array {
    const { masks, width, height } = this.data;
    if (!this.before.has(id)) {
      const cur = masks.get(id);
      this.before.set(id, cur);
      masks.set(id, cur ? cur.slice() : new Uint8Array(width * height));
    } else if (!masks.has(id)) {
      // 같은 편집 안에서 지웠다가 다시 쓰는 경우
      masks.set(id, new Uint8Array(width * height));
    }
    return masks.get(id)!;
  }
  remove(id: string) {
    if (!this.before.has(id)) this.before.set(id, this.data.masks.get(id));
    this.data.masks.delete(id);
  }
  clearAll() { Array.from(this.data.masks.keys()).forEach((id) => this.remove(id)); }
}

const axisCache = new Map<Uint8Array, ReturnType<typeof estimateAxis>>();

export function invalidateAxis(mask: Uint8Array) { axisCache.delete(mask); }

export function buildRegionFrame(data: RegionData, scale: number): FrameCanvas {
  const W = data.width, H = data.height;
  const parts: PartGeometry[] = [];
  // 파트 표준 순서대로 (뒤가 위) — 도색 제외는 맨 위
  const order = PART_DEFS.map((p) => p.id);
  const ids = Array.from(data.masks.keys()).sort((a, b) => order.indexOf(a) - order.indexOf(b));
  for (const id of ids) {
    const m = data.masks.get(id)!;
    // 자동 맞추기 골격이 있으면 그 튜브 중심선을 축으로 (PCA 추정보다 정확: 커브 포크·중심 보정 반영)
    const skAxis = data.skeleton ? skeletonTubes(data.skeleton).find((t) => t.id === id)?.segs : undefined;
    let axis = skAxis ?? axisCache.get(m);
    if (!axis) { axis = estimateAxis(m, W, H); axisCache.set(m, axis); }
    const mask = fullMaskToAlpha(m, W, H);
    if (!mask.w) continue;
    parts.push({
      id, name: PART_DEFS.find((p) => p.id === id)?.name ?? id, mask,
      axis: id === 'exclude' ? [] : axis,
      shading: { kind: data.kind === 'photo' ? 'photo' : 'synthetic' },
    });
  }
  return { width: W, height: H, scale, parts, photo: data.kind === 'photo' ? data.image.data : undefined };
}
