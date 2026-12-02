// 자동 튜브 맞추기 Web Worker
import { detectFrame, type DetectInput } from './autoDetect';

self.onmessage = (e: MessageEvent<DetectInput>) => {
  try {
    const result = detectFrame(e.data, (msg) => (self as unknown as Worker).postMessage({ type: 'progress', msg }));
    (self as unknown as Worker).postMessage({ type: 'done', result });
  } catch (err) {
    (self as unknown as Worker).postMessage({ type: 'done', result: { ok: false, reason: String((err as Error)?.message ?? err) } });
  }
};
