// 자동 튜브 맞추기 / 관절점 보정 실행 (Worker) → 파트 마스크로 반영 (되돌리기 가능)
import type { DetectResult, PKey, Skeleton } from '../sources/region/autoDetect';
import type { TubeSegment } from '../types';
import { rasterShapes } from '../engine/raster';
import { RegionEdit, regionState, type RegionData } from '../state/regions';
import { useStore } from '../state/projectStore';

/** 자동으로 관리하는 파트. 나중 것이 겹치는 픽셀을 가져감 (파라메트릭 모드와 같은 순서) */
export const AUTO_PARTS = ['seat_stays', 'chain_stays', 'fork_blades', 'down_tube', 'top_tube', 'seat_tube', 'head_tube', 'bb_shell'];

let worker: Worker | null = null;
let seq = 0;
const keys = new WeakMap<RegionData, string>();
const keyOf = (rd: RegionData) => {
  let k = keys.get(rd);
  if (!k) { k = 'img' + ++seq; keys.set(rd, k); }
  return k;
};
const pending = new Map<number, { resolve: (v: any) => void; onProgress?: (m: string) => void; onNeedInput?: () => void }>();

function getWorker(): Worker {
  if (worker) return worker;
  worker = new Worker(new URL('../sources/region/autoDetect.worker.ts', import.meta.url), { type: 'module' });
  worker.onmessage = (e) => {
    const p = pending.get(e.data.id);
    if (!p) return;
    if (e.data.type === 'progress') { p.onProgress?.(e.data.msg); return; }
    if (e.data.type === 'need-input') { p.onNeedInput?.(); return; }
    pending.delete(e.data.id);
    p.resolve(e.data.result);
  };
  worker.onerror = (err) => {
    pending.forEach((p) => p.resolve({ ok: false, reason: err.message }));
    pending.clear();
    worker?.terminate();
    worker = null;
  };
  return worker;
}

function inputOf(rd: RegionData) {
  const data = rd.image.data.slice();
  return { msg: { width: rd.width, height: rd.height, data, wheelDiameterMm: useStore.getState().ui.wheelDiameterMm }, transfer: [data.buffer] };
}

/** 튜브들을 자동 관리 파트 마스크로 그림 (다른 파트 영역도 덮어씀) */
function writeTubes(edit: RegionEdit, rd: RegionData, tubes: { id: string; segs: TubeSegment[] }[]) {
  const W = rd.width, H = rd.height;
  for (const id of AUTO_PARTS) if (rd.masks.has(id)) edit.remove(id);
  for (const id of AUTO_PARTS) {
    const t = tubes.find((x) => x.id === id);
    if (!t) continue;
    const am = rasterShapes(t.segs.map((seg) => ({ kind: 'capsule' as const, seg })), W, H);
    const m = edit.writable(id);
    const others = Array.from(rd.masks.keys()).filter((o) => o !== id);
    for (let y = 0; y < am.h; y++) {
      for (let x = 0; x < am.w; x++) {
        if (am.data[y * am.w + x] < 128) continue;
        const i = (am.y0 + y) * W + am.x0 + x;
        m[i] = 255;
        for (const o of others) if (rd.masks.get(o)![i]) edit.writable(o)[i] = 0;
      }
    }
  }
}

export function runAutoDetect(opts: { confirmReplace: boolean }): Promise<DetectResult | null> {
  const rd = regionState.data;
  const st = useStore.getState();
  if (!rd || st.ui.autoBusy) return Promise.resolve(null);
  if (opts.confirmReplace && rd.masks.size && !confirm('지금까지 지정한 파트를 자동 결과로 바꿀까요? (Ctrl+Z로 되돌릴 수 있습니다)')) return Promise.resolve(null);
  st.setUi({ autoBusy: true, status: '자동 튜브 맞추기 시작…' });
  const id = ++seq;
  const { msg, transfer } = inputOf(rd);
  return new Promise<DetectResult | null>((resolve) => {
    pending.set(id, {
      onProgress: (m) => useStore.getState().setUi({ status: m }),
      resolve: (r: DetectResult) => {
        const s = useStore.getState();
        if (regionState.data !== rd) { s.setUi({ autoBusy: false }); resolve(null); return; }
        if (!r.ok) { s.setUi({ autoBusy: false, status: '자동 맞추기 실패: ' + r.reason }); resolve(r); return; }
        const edit = new RegionEdit(rd);
        edit.clearAll();
        writeTubes(edit, rd, r.tubes);
        edit.setSkeleton(r.skeleton);
        const src = s.doc.source;
        if (src.kind !== 'parametric' && !src.scaleSet) {
          s.setDoc((d) => (d.source.kind === 'parametric' ? d : { ...d, source: { ...d.source, scale: r.scale } }));
        }
        s.commitRegionEdit(edit);
        s.setUi({
          autoBusy: false,
          tool: 'joints',
          status: `자동 지정 완료 (경계 일치도 ${Math.round(r.confidence * 100)}%) — 어긋난 곳은 점을 끌어 고치세요`,
        });
        resolve(r);
      },
    });
    getWorker().postMessage({ type: 'detect', id, key: keyOf(rd), input: msg }, transfer);
  });
}

/** 사람이 고친 골격 반영. snap 이면 옮긴 점은 고정하고 나머지를 경계에 맞춤 */
export function applySkeleton(sk: Skeleton, opts: { snap: boolean; pinned: PKey[]; keepRadii?: boolean }): Promise<void> {
  const rd = regionState.data;
  if (!rd) return Promise.resolve();
  const st = useStore.getState();
  st.setUi({ autoBusy: true, status: opts.snap ? '경계에 맞추는 중…' : '튜브 다시 그리는 중…' });
  const id = ++seq;
  const key = keyOf(rd);
  const base = { type: 'snap', id, key, skeleton: sk, wheelDiameterMm: st.ui.wheelDiameterMm, snap: opts.snap, pinned: opts.pinned, keepRadii: opts.keepRadii };
  return new Promise((resolve) => {
    pending.set(id, {
      onNeedInput: () => {
        // 워커가 이미지를 아직 모름 (새로고침 후 등) → 이미지와 함께 다시 요청
        pending.set(id, pending.get(id)!);
        const { msg, transfer } = inputOf(rd);
        getWorker().postMessage({ ...base, input: msg }, transfer);
      },
      resolve: (r: { skeleton: Skeleton; tubes: { id: string; segs: TubeSegment[] }[] } | { ok: false; reason: string }) => {
        const s = useStore.getState();
        if (regionState.data !== rd) { s.setUi({ autoBusy: false }); resolve(); return; }
        if ('ok' in r) { s.setUi({ autoBusy: false, status: '보정 실패: ' + r.reason }); resolve(); return; }
        const edit = new RegionEdit(rd);
        writeTubes(edit, rd, r.tubes);
        edit.setSkeleton(r.skeleton);
        s.commitRegionEdit(edit);
        s.setUi({ autoBusy: false, status: '튜브 위치 반영됨 (Ctrl+Z로 되돌리기)' });
        resolve();
      },
    });
    getWorker().postMessage(base);
  });
}
