import { describe, it } from 'vitest';
import { synthPhoto } from './clutter';
import { detectFrame } from '../src/sources/region/autoDetect';

const dist = (a: any, b: any) => Math.hypot(a.x - b.x, a.y - b.y);
describe.skipIf(!(globalThis as any).process?.env?.EVAL)('clutter eval', () => {
  it('report', () => {
    const cases: any[] = [
      { preset: 'road', clutter: true, bg: 'texture' },
      { preset: 'road', clutter: true, bg: 'texture', color: '#c8102e' },
      { preset: 'gravel', clutter: true, bg: 'texture', color: '#2f5d50' },
      { preset: 'mtb', clutter: true, bg: 'texture', color: '#e6e6e6' },
      { preset: 'classic', clutter: true, bg: 'texture', color: '#1d3557', mirror: true },
      { preset: 'track', clutter: true, bg: 'plain', color: '#ffb703' },
    ];
    for (const c of cases) {
      const s = synthPhoto(c);
      const t0 = performance.now();
      const r = detectFrame(s.input);
      const ms = performance.now() - t0;
      if (!r.ok) { console.log(c.preset, c.color, 'FAIL', r.reason); continue; }
      const e = Object.fromEntries((['rearAxle', 'frontAxle', 'bb', 'headTop', 'headBottom', 'seatTop'] as const).map((k) => [k, +(dist((r.skeleton.joints as any)[k], s.truth[k]) / s.wheelbase * 100).toFixed(1)]));
      console.log(c.preset, c.color ?? 'black', c.mirror ? 'mirror' : '', r.skeleton.facing, 'ss', r.skeleton.joints.ssJoin.toFixed(2), `${ms.toFixed(0)}ms`, 'err% of wheelbase', JSON.stringify(e), 'scale', (r.scale / s.scale).toFixed(3));
    }
  }, 120000);
});
