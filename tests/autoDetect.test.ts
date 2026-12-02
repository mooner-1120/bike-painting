import { describe, expect, it } from 'vitest';
import { buildParametric } from '../src/sources/parametric/buildParts';
import { PRESETS } from '../src/sources/parametric/presets';
import { compileFrame } from '../src/engine/compile';
import { Simulator } from '../src/engine/simulate';
import { detectFrame } from '../src/sources/region/autoDetect';
import type { Step, Vec2 } from '../src/types';

/** 파라메트릭 렌더 + 바퀴를 그린 합성 '사진' */
function synthPhoto(presetId: string, mirror = false) {
  const params = PRESETS.find((p) => p.id === presetId)!.params;
  const { frame, wheels } = buildParametric(params);
  const cf = compileFrame(frame);
  const steps: Step[] = [
    { id: 'k', label: 'black', type: 'paint', targetParts: 'all', paint: { color: '#141416', finish: 'solid' } },
    { id: 'c', label: 'clear', type: 'clear', finish: 'gloss' },
  ];
  const fr = new Simulator(cf, () => null).render(steps, 2, { showTape: false, edgeShadow: false }).rgba;
  const W = frame.width, H = frame.height;
  const data = new Uint8ClampedArray(W * H * 4);
  for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) {
    const i = (y * W + x) * 4;
    let c = [214 - y * 0.03, 220 - y * 0.03, 228 - y * 0.02];
    for (const w of wheels) {
      const d = Math.hypot(x - w.c.x, y - w.c.y);
      if (d <= w.r && d >= w.r - w.tire) c = [38, 38, 40];
      else if (d < w.r - w.tire && d >= w.r - w.tire - 16) c = [70, 72, 78];
      else if (d < 22) c = [150, 152, 156];
    }
    const a = fr[i + 3] / 255;
    for (let k = 0; k < 3; k++) data[i + k] = fr[i + k] * a + c[k] * (1 - a);
    data[i + 3] = 255;
  }
  const truth = {
    bb: frame.parts.find((p) => p.id === 'down_tube')!.axis[0].p0,
    headBottom: frame.parts.find((p) => p.id === 'head_tube')!.axis[0].p0,
    headTop: frame.parts.find((p) => p.id === 'head_tube')!.axis[0].p1,
    seatTop: frame.parts.find((p) => p.id === 'seat_tube')!.axis[0].p1,
    rearAxle: wheels[0].c, frontAxle: wheels[1].c,
  };
  if (mirror) {
    for (let y = 0; y < H; y++) for (let x = 0; x < W / 2; x++) {
      const a = (y * W + x) * 4, b = (y * W + (W - 1 - x)) * 4;
      for (let k = 0; k < 4; k++) { const t = data[a + k]; data[a + k] = data[b + k]; data[b + k] = t; }
    }
    for (const k of Object.keys(truth) as (keyof typeof truth)[]) truth[k] = { x: W - 1 - truth[k].x, y: truth[k].y };
  }
  return { input: { width: W, height: H, data, wheelDiameterMm: params.wheelDiameter }, truth, wheelbase: Math.abs(wheels[1].c.x - wheels[0].c.x), scale: frame.scale };
}

const dist = (a: Vec2, b: Vec2) => Math.hypot(a.x - b.x, a.y - b.y);

describe('자동 튜브 맞추기', () => {
  for (const [preset, mirror] of [['road', false], ['mtb', false], ['road', true]] as const) {
    it(`${preset}${mirror ? ' (좌우 반전)' : ''}: 바퀴·관절점을 찾는다`, () => {
      const { input, truth, wheelbase, scale } = synthPhoto(preset, mirror);
      const t0 = performance.now();
      const r = detectFrame(input);
      const ms = performance.now() - t0;
      expect(r.ok).toBe(true);
      if (!r.ok) return;
      const errs = {
        rearAxle: dist(r.joints.rearAxle, truth.rearAxle), frontAxle: dist(r.joints.frontAxle, truth.frontAxle),
        bb: dist(r.joints.bb, truth.bb), headTop: dist(r.joints.headTop, truth.headTop),
        headBottom: dist(r.joints.headBottom, truth.headBottom), seatTop: dist(r.joints.seatTop, truth.seatTop),
      };
      console.log(preset, mirror ? 'mirror' : '', r.facing, r.preset, `${ms.toFixed(0)}ms`, 'conf', r.confidence.toFixed(2),
        'scale', r.scale.toFixed(3), 'vs', scale.toFixed(3), Object.fromEntries(Object.entries(errs).map(([k, v]) => [k, Math.round(v)])));
      expect(r.facing).toBe(mirror ? 'left' : 'right');
      expect(errs.rearAxle).toBeLessThan(wheelbase * 0.02);
      expect(errs.frontAxle).toBeLessThan(wheelbase * 0.02);
      expect(errs.bb).toBeLessThan(wheelbase * 0.04);
      expect(errs.headTop).toBeLessThan(wheelbase * 0.05);
      expect(errs.headBottom).toBeLessThan(wheelbase * 0.05);
      expect(errs.seatTop).toBeLessThan(wheelbase * 0.08);
      expect(Math.abs(r.scale - scale) / scale).toBeLessThan(0.08);
    }, 30000);
  }

  it('바퀴가 없으면 실패를 알린다', () => {
    const W = 400, H = 300;
    const data = new Uint8ClampedArray(W * H * 4).fill(200);
    const r = detectFrame({ width: W, height: H, data, wheelDiameterMm: 680 });
    expect(r.ok).toBe(false);
  });
});
