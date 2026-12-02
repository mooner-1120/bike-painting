// 자동 튜브 맞추기 Web Worker — 이미지 경계 계산 결과(Work)를 캐시해 관절점 보정 때 재사용
import { detectFrame, prepare, snapSkeleton, type DetectInput, type PKey, type Skeleton, type Work } from './autoDetect';

let cache: { key: string; wk: Work } | null = null;
const post = (m: unknown) => (self as unknown as Worker).postMessage(m);

type Msg =
  | { type: 'detect'; id: number; key: string; input: DetectInput }
  | { type: 'snap'; id: number; key: string; input?: DetectInput; skeleton: Skeleton; wheelDiameterMm: number; snap: boolean; pinned: PKey[]; keepRadii?: boolean };

self.onmessage = (e: MessageEvent<Msg>) => {
  const m = e.data;
  try {
    if (m.type === 'detect') {
      const wk = prepare(m.input);
      cache = { key: m.key, wk };
      post({ type: 'done', id: m.id, result: detectFrame(m.input, (msg) => post({ type: 'progress', id: m.id, msg }), wk) });
    } else {
      if (!cache || cache.key !== m.key) {
        if (!m.input) { post({ type: 'need-input', id: m.id }); return; }
        cache = { key: m.key, wk: prepare(m.input) };
      }
      post({ type: 'done', id: m.id, result: snapSkeleton(cache.wk, m.skeleton, m.wheelDiameterMm, { snap: m.snap, pinned: m.pinned, keepRadii: m.keepRadii }) });
    }
  } catch (err) {
    post({ type: 'done', id: m.id, result: { ok: false, reason: String((err as Error)?.message ?? err) } });
  }
};
