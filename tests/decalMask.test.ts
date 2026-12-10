import { describe, expect, it } from 'vitest';
import { buildParametric } from '../src/sources/parametric/buildParts';
import { PRESETS } from '../src/sources/parametric/presets';
import { compileFrame } from '../src/engine/compile';
import { Simulator } from '../src/engine/simulate';
import { decalToMask, maskToDecal } from '../src/state/stepFactory';
import type { RasterImage } from '../src/engine/decal';
import type { DecalSource, Step } from '../src/types';

const cf = compileFrame(buildParametric(PRESETS[0].params).frame);
const pi = cf.partIds.indexOf('down_tube');

/** 흰 불투명 바탕 위 가운데 검은 사각형 (40x10 중 가운데 20x6) */
function logo(): RasterImage {
  const w = 40, h = 10, data = new Uint8ClampedArray(w * h * 4);
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
    const i = (y * w + x) * 4, ink = x >= 10 && x < 30 && y >= 2 && y < 8;
    data[i] = data[i + 1] = data[i + 2] = ink ? 0 : 255; data[i + 3] = 255;
  }
  return { w, h, data };
}
const src: DecalSource = { kind: 'png', data: 'logo' };
const resolve = (s: DecalSource) => (s.kind === 'png' ? logo() : null);
const placement = { anchor: { part: 'down_tube', t: 0.5, offset: 0 }, widthMm: 200, rotation: 0, alignToTube: true, wrap: 0, flip: false };

const white: Step = { id: 'w', label: 'white', type: 'paint', targetParts: 'all', paint: { color: '#ffffff', finish: 'solid' } };
const black: Step = { id: 'k', label: 'black', type: 'paint', targetParts: 'all', paint: { color: '#000000', finish: 'solid' } };
const decal: Step = { id: 'd', label: '데칼: 로고', type: 'decal', decal: { ...placement, source: src, underClear: true } };

/** 다운튜브 축 위 s(mm 기준 t) 지점 픽셀의 빨강 채널 */
function redAt(st: { rgb: Float32Array }, t: number) {
  const L = cf.partLen[pi];
  let best = -1, bd = Infinity;
  for (const k of cf.partPixels[pi]) { const d = Math.abs(cf.s[k] - t * L) + Math.abs(cf.d[k]) * 3; if (d < bd) { bd = d; best = k; } }
  return st.rgb[best * 3];
}

describe('데칼을 마스킹으로', () => {
  it('데칼 → 마스킹 변환: 같은 id·모양·위치, 마스킹 제거 자동 추가', () => {
    const steps = decalToMask([white, decal, black], 'd', () => 'u1');
    expect(steps[1].type).toBe('mask');
    if (steps[1].type !== 'mask' || steps[1].shape.kind !== 'text') throw new Error();
    expect(steps[1].id).toBe('d');
    expect(steps[1].shape.source).toEqual(src);
    expect(steps[1].shape.placement.anchor).toEqual(placement.anchor);
    expect(steps[3]).toMatchObject({ id: 'u1', type: 'unmask' });
    // 되돌리기
    const back = maskToDecal(steps, 'd');
    expect(back[1].type).toBe('decal');
    expect(steps[1].label).toBe('로고 마스킹');
    // 클리어 코트가 있으면 그 앞에 마스킹 제거
    const withClear = decalToMask([white, decal, black, { id: 'c', label: '', type: 'clear', finish: 'gloss' }], 'd', () => 'u2');
    expect(withClear.map((x) => x.id)).toEqual(['w', 'd', 'k', 'u2', 'c']);
    // 이미 마스킹 제거가 있으면 추가 안 함
    expect(decalToMask([white, decal, black, { id: 'x', label: '', type: 'unmask', maskIds: 'all' }], 'd').length).toBe(4);
  });

  it('흰 바탕 로고: "어두운 부분" 마스크는 로고 모양만, "투명도"는 사각형 전체를 가린다', () => {
    const sim = new Simulator(cf, resolve);
    const masked = (mode: 'dark' | 'alpha') => {
      const steps = decalToMask([white, decal, black], 'd', () => 'u');
      const m = steps[1];
      if (m.type === 'mask' && m.shape.kind === 'text') m.shape.maskMode = mode;
      return sim.simulateState(steps, steps.length).state;
    };
    const dark = masked('dark');
    // 로고 가운데(t=0.5)는 마스킹되어 흰색, 로고 바깥 가장자리(데칼 사각형 안이지만 흰 바탕, t=0.5±80mm)는 검정
    const L = cf.partLen[pi], off = 80 / L;
    expect(redAt(dark, 0.5)).toBeGreaterThan(0.95);
    expect(redAt(dark, 0.5 + off)).toBeLessThan(0.05);
    expect(redAt(dark, 0.5 + 0.3)).toBeLessThan(0.05);
    const alpha = masked('alpha');
    expect(redAt(alpha, 0.5)).toBeGreaterThan(0.95);
    expect(redAt(alpha, 0.5 + off)).toBeGreaterThan(0.95);
  });
});
