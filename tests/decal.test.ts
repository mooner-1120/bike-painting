import { describe, expect, it } from 'vitest';
import { buildParametric } from '../src/sources/parametric/buildParts';
import { PRESETS } from '../src/sources/parametric/presets';
import { axisPoint, compileFrame } from '../src/engine/compile';
import { mapPlacement } from '../src/engine/decal';

const cf = compileFrame(buildParametric(PRESETS[0].params).frame);
const solid = { w: 40, h: 10, data: new Uint8ClampedArray(40 * 10 * 4).fill(255) };
const pl = { anchor: { part: 'down_tube', t: 0.5, offset: 0 }, widthMm: 100, rotation: 0, alignToTube: true, wrap: 0, flip: false };

describe('decal', () => {
  it('데칼은 앵커 파트 안에만, 튜브 축을 따라 배치', () => {
    const hits: number[] = [];
    mapPlacement(cf, pl, solid, (k) => hits.push(k));
    expect(hits.length).toBeGreaterThan(100);
    const pi = cf.partIds.indexOf('down_tube');
    const L = cf.partLen[pi];
    for (const k of hits) {
      expect(cf.part[k]).toBe(pi);
      expect(Math.abs(cf.s[k] - 0.5 * L)).toBeLessThanOrEqual(50.5);
      expect(Math.abs(cf.d[k])).toBeLessThanOrEqual(12.6); // 높이 25mm
    }
    // 데칼 중심 = 축 위 t=0.5 지점
    const c = axisPoint(cf, pi, 0.5)!;
    let sx = 0, sy = 0;
    for (const k of hits) { sx += cf.pix[k] % cf.width; sy += (cf.pix[k] / cf.width) | 0; }
    expect(Math.abs(sx / hits.length - c.p.x)).toBeLessThan(3);
    expect(Math.abs(sy / hits.length - c.p.y)).toBeLessThan(3);
  });

  it('wrap을 올리면 튜브 가장자리 쪽이 압축되어 화면상 높이가 줄어든다', () => {
    const tall = { w: 40, h: 30, data: new Uint8ClampedArray(40 * 30 * 4).fill(255) };
    const count = (wrap: number) => { let n = 0; mapPlacement(cf, { ...pl, widthMm: 40, wrap }, tall, () => n++); return n; };
    expect(count(1)).toBeLessThan(count(0));
    expect(count(0.5)).toBeLessThan(count(0));
  });
});
