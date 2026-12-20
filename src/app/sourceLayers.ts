// 사진/도면 모드의 바탕 레이어 (원본 / 휠 지우기 / 프레임만). 화면과 PNG 내보내기가 함께 사용
import { imageDataCanvas } from '../io/compose';
import { releaseCanvas } from '../sources/region/importImage';
import { dilate } from '../sources/region/regionFill';
import { regionState, type RegionData } from '../state/regions';
import { hash2 } from '../engine/noise';
import type { UiState } from '../state/projectStore';

export interface SourceLayers {
  photo: HTMLCanvasElement | null;   // null 이면 선택한 배경(스튜디오 등)을 그림
  lineArt: HTMLCanvasElement | null;
  note: string;                      // 안내 (예: 휠 위치 모름)
}

let cache: { key: string; layers: SourceLayers } | null = null;

export function getSourceLayers(kind: 'parametric' | 'drawing' | 'photo', ui: Pick<UiState, 'regionVersion' | 'sourceBg' | 'showLineArt'>): SourceLayers {
  const rd = regionState.data;
  if (kind === 'parametric' || !rd) return { photo: null, lineArt: null, note: '' };
  const key = `${kind}:${ui.regionVersion}:${ui.sourceBg}:${ui.showLineArt}`;
  if (cache?.key === key) return cache.layers;
  let mode = ui.sourceBg;
  let note = '';
  if (mode === 'noWheels' && !rd.skeleton?.wheels.length) {
    mode = 'frameOnly';
    note = '휠 위치를 몰라서 "프레임만"으로 표시합니다. 🤖 자동 튜브 맞추기를 먼저 실행하세요.';
  }
  let layers: SourceLayers;
  if (kind === 'photo') {
    if (mode === 'frameOnly') layers = { photo: null, lineArt: null, note };
    else layers = { photo: imageDataCanvas(mode === 'noWheels' ? eraseWheels(rd) : rd.image), lineArt: null, note };
  } else {
    let art: ImageData | null = rd.lineArt;
    if (art && ui.showLineArt && mode !== 'original') art = filterLineArt(rd, art, mode);
    layers = { photo: null, lineArt: art && ui.showLineArt ? imageDataCanvas(art) : null, note };
  }
  if (cache) for (const c of [cache.layers.photo, cache.layers.lineArt]) if (c) releaseCanvas(c);
  cache = { key, layers };
  return layers;
}

/** 모든 파트 마스크의 합 (선택적으로 n px 팽창) */
function partUnion(rd: RegionData, grow: number): Uint8Array {
  const u = new Uint8Array(rd.width * rd.height);
  rd.masks.forEach((m) => { for (let i = 0; i < u.length; i++) if (m[i]) u[i] = 1; });
  return grow > 0 ? dilate(u, rd.width, rd.height, grow) : u;
}

function inWheel(rd: RegionData, x: number, y: number, k = 1.06): boolean {
  for (const w of rd.skeleton?.wheels ?? []) if ((x - w.c.x) ** 2 + (y - w.c.y) ** 2 <= (w.r * k) ** 2) return true;
  return false;
}

/** 도면 선: 휠 안쪽 선 제거 / 프레임 근처 선만 남김 */
function filterLineArt(rd: RegionData, art: ImageData, mode: 'noWheels' | 'frameOnly'): ImageData {
  const W = rd.width, H = rd.height;
  const near = partUnion(rd, 6);
  const out = new ImageData(new Uint8ClampedArray(art.data), W, H);
  for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) {
    const i = y * W + x;
    if (!out.data[i * 4 + 3] || near[i]) continue;
    if (mode === 'frameOnly' || inWheel(rd, x, y)) out.data[i * 4 + 3] = 0;
  }
  return out;
}

/**
 * 사진에서 휠 지우기: 휠 원 안쪽(프레임 파트 제외)을 주변 배경에서 부드럽게 이어지도록 채운다.
 * 1/4 해상도에서 라플라스 확산(경계색을 안쪽으로 퍼뜨림)으로 풀고, 원래 해상도로 키운 뒤 약한 입자감을 더함.
 * 근처 부품을 복사하지 않아 유령 같은 흔적이 생기지 않는다(대신 배경 무늬는 단순해짐).
 */
export function eraseWheels(rd: RegionData): ImageData {
  const W = rd.width, H = rd.height;
  const src = rd.image.data;
  const out = new Uint8ClampedArray(src);
  const wheels = rd.skeleton?.wheels ?? [];
  if (!wheels.length) return new ImageData(out, W, H);
  const parts = partUnion(rd, 2);
  const hole = new Uint8Array(W * H);
  for (const w of wheels) {
    const rr = w.r * 1.06;
    for (let y = Math.max(0, Math.floor(w.c.y - rr)); y <= Math.min(H - 1, Math.ceil(w.c.y + rr)); y++)
      for (let x = Math.max(0, Math.floor(w.c.x - rr)); x <= Math.min(W - 1, Math.ceil(w.c.x + rr)); x++)
        if ((x - w.c.x) ** 2 + (y - w.c.y) ** 2 <= rr * rr && !parts[y * W + x]) hole[y * W + x] = 1;
  }
  // 1/4 해상도 격자: 구멍이 아닌 픽셀 평균 = 알려진 값
  const S = 4, gw = Math.ceil(W / S), gh = Math.ceil(H / S);
  const val = new Float32Array(gw * gh * 3), known = new Uint8Array(gw * gh), unk = new Uint8Array(gw * gh);
  for (let gy = 0; gy < gh; gy++) for (let gx = 0; gx < gw; gx++) {
    let n = 0, h = 0; const acc = [0, 0, 0];
    for (let y = gy * S; y < Math.min(H, gy * S + S); y++) for (let x = gx * S; x < Math.min(W, gx * S + S); x++) {
      const i = y * W + x;
      if (hole[i]) { h++; continue; }
      if (parts[i]) continue;
      acc[0] += src[i * 4]; acc[1] += src[i * 4 + 1]; acc[2] += src[i * 4 + 2]; n++;
    }
    const g = gy * gw + gx;
    if (n && n >= h) { known[g] = 1; for (let c = 0; c < 3; c++) val[g * 3 + c] = acc[c] / n; }
    else if (h) unk[g] = 1;
  }
  // 초기값: 같은 행의 좌우 알려진 값 보간
  for (let gy = 0; gy < gh; gy++) {
    for (let gx = 0; gx < gw; gx++) {
      const g = gy * gw + gx;
      if (!unk[g]) continue;
      let l = gx, r = gx;
      while (l >= 0 && !known[gy * gw + l]) l--;
      while (r < gw && !known[gy * gw + r]) r++;
      for (let c = 0; c < 3; c++) {
        const a = l >= 0 ? val[(gy * gw + l) * 3 + c] : NaN, b = r < gw ? val[(gy * gw + r) * 3 + c] : NaN;
        val[g * 3 + c] = Number.isNaN(a) ? (Number.isNaN(b) ? 128 : b) : Number.isNaN(b) ? a : a + ((b - a) * (gx - l)) / (r - l);
      }
    }
  }
  // 라플라스 확산 (가우스-자이델)
  const cells: number[] = [];
  for (let g = 0; g < gw * gh; g++) if (unk[g]) cells.push(g);
  for (let it = 0; it < 400; it++) {
    for (const g of cells) {
      const x = g % gw, y = (g / gw) | 0;
      for (let c = 0; c < 3; c++) {
        let sum = 0, n = 0;
        if (x > 0 && (known[g - 1] || unk[g - 1])) { sum += val[(g - 1) * 3 + c]; n++; }
        if (x < gw - 1 && (known[g + 1] || unk[g + 1])) { sum += val[(g + 1) * 3 + c]; n++; }
        if (y > 0 && (known[g - gw] || unk[g - gw])) { sum += val[(g - gw) * 3 + c]; n++; }
        if (y < gh - 1 && (known[g + gw] || unk[g + gw])) { sum += val[(g + gw) * 3 + c]; n++; }
        if (n) val[g * 3 + c] = sum / n;
      }
    }
  }
  // 원래 해상도로 (쌍선형) + 입자감
  const at = (gx: number, gy: number, c: number) => {
    gx = Math.max(0, Math.min(gw - 1, gx)); gy = Math.max(0, Math.min(gh - 1, gy));
    return val[(gy * gw + gx) * 3 + c];
  };
  for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) {
    const i = y * W + x;
    if (!hole[i]) continue;
    const fx = (x + 0.5) / S - 0.5, fy = (y + 0.5) / S - 0.5;
    const x0 = Math.floor(fx), y0 = Math.floor(fy), tx = fx - x0, ty = fy - y0;
    const n = (hash2(x, y, 17) - 0.5) * 7;
    for (let c = 0; c < 3; c++) {
      const v = (at(x0, y0, c) * (1 - tx) + at(x0 + 1, y0, c) * tx) * (1 - ty) + (at(x0, y0 + 1, c) * (1 - tx) + at(x0 + 1, y0 + 1, c) * tx) * ty;
      out[i * 4 + c] = v + n;
    }
  }
  return new ImageData(out, W, H);
}
