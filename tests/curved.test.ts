import { describe, expect, it } from 'vitest';
import { buildParametric } from '../src/sources/parametric/buildParts';
import { PRESETS } from '../src/sources/parametric/presets';
import { rasterShapes, type Shape } from '../src/engine/raster';
import { bendMid, detectFrame, skeletonTubes } from '../src/sources/region/autoDetect';
import type { TubeSegment, Vec2 } from '../src/types';

/** 시트튜브가 휜(bend) 합성 사진: 단색 남색 프레임 + 바퀴 */
function curvedPhoto(bend: number) {
  const { frame, wheels } = buildParametric(PRESETS[0].params);
  const W = frame.width, H = frame.height;
  const st = frame.parts.find((p) => p.id === 'seat_tube')!.axis[0];
  const P = st.p0, Q = st.p1;
  const dx = Q.x - P.x, dy = Q.y - P.y, len = Math.hypot(dx, dy);
  const nx = -dy / len, ny = dx / len;
  const C = { x: (P.x + Q.x) / 2 + nx * 2 * bend * len, y: (P.y + Q.y) / 2 + ny * 2 * bend * len };
  const at = (t: number): Vec2 => ({ x: (1 - t) ** 2 * P.x + 2 * (1 - t) * t * C.x + t * t * Q.x, y: (1 - t) ** 2 * P.y + 2 * (1 - t) * t * C.y + t * t * Q.y });
  const segs: TubeSegment[] = [];
  for (let k = 0; k < 16; k++) segs.push({ p0: at(k / 16), p1: at((k + 1) / 16), radius0: st.radius0, radius1: st.radius0 });
  const data = new Uint8ClampedArray(W * H * 4);
  for (let i = 0; i < W * H; i++) { data[i * 4] = 205; data[i * 4 + 1] = 212; data[i * 4 + 2] = 220; data[i * 4 + 3] = 255; }
  const put = (am: ReturnType<typeof rasterShapes>, c: number[]) => {
    for (let y = 0; y < am.h; y++) for (let x = 0; x < am.w; x++) {
      const a = am.data[y * am.w + x] / 255;
      if (!a) continue;
      const i = ((am.y0 + y) * W + am.x0 + x) * 4;
      for (let k = 0; k < 3; k++) data[i + k] = data[i + k] * (1 - a) + c[k] * a;
    }
  };
  for (const w of wheels) {
    for (let y = Math.floor(w.c.y - w.r); y <= w.c.y + w.r; y++) for (let x = Math.floor(w.c.x - w.r); x <= w.c.x + w.r; x++) {
      const d = Math.hypot(x - w.c.x, y - w.c.y);
      if (d <= w.r && d >= w.r - w.tire) { const i = (y * W + x) * 4; data[i] = 40; data[i + 1] = 40; data[i + 2] = 42; }
    }
  }
  for (const p of frame.parts) {
    if (p.id === 'seat_tube') continue;
    put(rasterShapes(p.axis.map((seg) => ({ kind: 'capsule', seg }) as Shape), W, H), [30, 50, 120]);
  }
  put(rasterShapes(segs.map((seg) => ({ kind: 'capsule', seg }) as Shape), W, H), [30, 50, 120]);
  return { input: { width: W, height: H, data, wheelDiameterMm: PRESETS[0].params.wheelDiameter }, P, Q, mid: bendMid(P, Q, bend), r: st.radius0 };
}

describe('휜 튜브', () => {
  for (const bend of [0.06, -0.05]) {
    it(`휜 시트튜브(bend ${bend})의 휨과 곡선 위치를 찾는다`, () => {
      const s = curvedPhoto(bend);
      const r = detectFrame(s.input);
      expect(r.ok).toBe(true);
      if (!r.ok) return;
      const b = r.skeleton.joints.bends?.seat_tube ?? 0;
      // 마스크 곡선 가운데가 실제 곡선 가운데와 가까운지
      const seat = skeletonTubes(r.skeleton).find((t) => t.id === 'seat_tube')!.segs;
      const m = s.mid;
      let best = Infinity;
      for (const g of seat) {
        const dx = g.p1.x - g.p0.x, dy = g.p1.y - g.p0.y, l2 = dx * dx + dy * dy;
        const t = Math.max(0, Math.min(1, ((m.x - g.p0.x) * dx + (m.y - g.p0.y) * dy) / l2));
        best = Math.min(best, Math.hypot(m.x - g.p0.x - dx * t, m.y - g.p0.y - dy * t));
      }
      console.log('bend', bend, '→', b.toFixed(3), 'mid err px', best.toFixed(1), 'tube r', s.r.toFixed(1));
      expect(Math.sign(b)).toBe(Math.sign(bend));
      expect(Math.abs(b - bend)).toBeLessThan(0.03);
      expect(best).toBeLessThan(s.r * 0.5);
    }, 60000);
  }

  it('곧은 튜브는 휘지 않는다', () => {
    const s = curvedPhoto(0);
    const r = detectFrame(s.input);
    if (!r.ok) throw new Error('detect failed');
    expect(Math.abs(r.skeleton.joints.bends?.seat_tube ?? 0)).toBeLessThan(0.02);
  }, 60000);
});
