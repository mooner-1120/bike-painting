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
      { preset: 'track', clutter: true, bg: 'foliage', color: '#1c2a5a' },
      { preset: 'classic', clutter: true, bg: 'foliage', color: '#1c2a5a' },
      { preset: 'road', clutter: true, bg: 'foliage', color: '#101012' },
    ];
    for (const c of cases) {
      const s = synthPhoto(c);
      const t0 = performance.now();
      const r = detectFrame(s.input);
      const ms = performance.now() - t0;
      if (!r.ok) { console.log(c.preset, c.color, 'FAIL', r.reason); continue; }
      const e = Object.fromEntries((['rearAxle', 'frontAxle', 'bb', 'headTop', 'headBottom', 'seatTop'] as const).map((k) => [k, +(dist((r.skeleton.joints as any)[k], s.truth[k]) / s.wheelbase * 100).toFixed(1)]));
      // 튜브 중심선 어긋남(mm)·굵기 비율: 실제 축 중간점에서 맞춘 선까지 거리
      const tub: any = {};
      for (const id of ['top_tube', 'down_tube', 'seat_tube', 'fork_blades', 'seat_stays']) {
        const ax = (s as any).axes[id]; const fit = r.tubes.find((t) => t.id === id);
        if (!ax || !fit) continue;
        const a = ax[Math.floor(ax.length / 2)];
        const m = { x: (a.p0.x + a.p1.x) / 2, y: (a.p0.y + a.p1.y) / 2 };
        let best = Infinity, rr = 0;
        for (const g of fit.segs) {
          const dx = g.p1.x - g.p0.x, dy = g.p1.y - g.p0.y, l2 = dx * dx + dy * dy;
          const t = Math.max(0, Math.min(1, ((m.x - g.p0.x) * dx + (m.y - g.p0.y) * dy) / l2));
          const d = Math.hypot(m.x - g.p0.x - dx * t, m.y - g.p0.y - dy * t);
          if (d < best) { best = d; rr = g.radius0 + (g.radius1 - g.radius0) * t; }
        }
        const trueR = (a.radius0 + a.radius1) / 2;
        tub[id] = `${(best * s.scale).toFixed(1)}mm r×${(rr / trueR).toFixed(2)}`;
      }
      console.log('   tubes', JSON.stringify(tub));
      console.log(c.preset, c.bg, c.color ?? 'black', c.mirror ? 'mirror' : '', r.skeleton.facing, 'ss', r.skeleton.joints.ssJoin.toFixed(2), `${ms.toFixed(0)}ms`, 'err% of wheelbase', JSON.stringify(e), 'scale', (r.scale / s.scale).toFixed(3));
    }
  }, 120000);
});
