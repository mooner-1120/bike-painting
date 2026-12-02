import { describe, expect, it } from 'vitest';
import { buildParametric } from '../src/sources/parametric/buildParts';
import { PRESETS } from '../src/sources/parametric/presets';
import { compileFrame } from '../src/engine/compile';
import { Simulator } from '../src/engine/simulate';
import type { Step } from '../src/types';

const cf = compileFrame(buildParametric(PRESETS[0].params).frame);
const sim = new Simulator(cf, () => null);
const opts = { showTape: true, edgeShadow: false };

function partIndex(id: string) { return cf.partIds.indexOf(id); }
/** 다운튜브 축 위 t 지점 중심 픽셀 */
function pixelAt(id: string, t: number) {
  const pi = partIndex(id);
  const list = cf.partPixels[pi];
  let best = -1, bd = Infinity;
  const target = t * cf.partLen[pi];
  for (let n = 0; n < list.length; n++) {
    const k = list[n];
    const dd = Math.abs(cf.s[k] - target) + Math.abs(cf.d[k]) * 2;
    if (dd < bd) { bd = dd; best = k; }
  }
  return best;
}
const rgbAt = (state: { rgb: Float32Array }, k: number) => [state.rgb[k * 3], state.rgb[k * 3 + 1], state.rgb[k * 3 + 2]];

const white: Step = { id: 'w', label: '흰색', type: 'paint', targetParts: 'all', paint: { color: '#ffffff', finish: 'solid' } };
const tape: Step = { id: 'm', label: '테이프', type: 'mask', parts: ['down_tube'], edge: 'tape',
  shape: { kind: 'stripe', part: 'down_tube', t: 0.3, width: 12, angle: 0, count: 3, gap: 10 } };
const blue: Step = { id: 'b', label: '파랑', type: 'paint', targetParts: 'all', paint: { color: '#0000ff', finish: 'solid' } };
const unmask: Step = { id: 'u', label: '제거', type: 'unmask', maskIds: 'all' };

describe('simulate', () => {
  it('compile: 프레임 픽셀과 파트가 존재', () => {
    expect(cf.N).toBeGreaterThan(50000);
    expect(cf.partIds).toContain('down_tube');
    expect(cf.partLen[partIndex('down_tube')]).toBeGreaterThan(400);
  });

  it('흰 베이스 → 띠 테이프 3줄 → 파랑 → 테이프 제거 시 흰 줄무늬 3개가 남는다', () => {
    const { state } = sim.simulateState([white, tape, blue, unmask], 4);
    const L = cf.partLen[partIndex('down_tube')];
    // 각 띠 중심 (t*L + c*(width+gap))
    for (let c = 0; c < 3; c++) {
      const t = (0.3 * L + c * 22) / L;
      const k = pixelAt('down_tube', t);
      const [r, g, b] = rgbAt(state, k);
      expect(r).toBeGreaterThan(0.95); expect(g).toBeGreaterThan(0.95); expect(b).toBeGreaterThan(0.95);
      // 띠 사이 간격은 파랑
      const kg = pixelAt('down_tube', t + 11 / L);
      const [r2, , b2] = rgbAt(state, kg);
      expect(r2).toBeLessThan(0.05); expect(b2).toBeGreaterThan(0.95);
    }
    expect(state.masks.length).toBe(0);
  });

  it('타임라인: 테이프 붙은 중간 상태에서는 마스크가 활성', () => {
    const out = sim.render([white, tape, blue, unmask], 3, opts);
    expect(out.activeMasks).toBe(1);
    expect(sim.render([white, tape, blue, unmask], 4, opts).activeMasks).toBe(0);
  });

  it('캔디는 아래 베이스색에 따라 결과가 달라진다', () => {
    const candy: Step = { id: 'c', label: '캔디', type: 'paint', targetParts: 'all', paint: { color: '#ff2020', finish: 'candy', opacity: 0.9 } };
    const silver: Step = { id: 's', label: '실버', type: 'paint', targetParts: 'all', paint: { color: '#c0c0c0', finish: 'metallic' } };
    const gold: Step = { id: 'g', label: '골드', type: 'paint', targetParts: 'all', paint: { color: '#d4a017', finish: 'metallic' } };
    const k = pixelAt('top_tube', 0.5);
    const a = rgbAt(sim.simulateState([silver, candy], 2).state, k);
    const b = rgbAt(sim.simulateState([gold, candy], 2).state, k);
    expect(Math.abs(a[1] - b[1]) + Math.abs(a[0] - b[0])).toBeGreaterThan(0.05);
  });

  it('특정 파트만 도장', () => {
    const red: Step = { id: 'r', label: '빨강', type: 'paint', targetParts: ['top_tube'], paint: { color: '#ff0000', finish: 'metallic' } };
    const { state } = sim.simulateState([white, red], 2);
    expect(rgbAt(state, pixelAt('top_tube', 0.5))[1]).toBeLessThan(0.01);
    expect(rgbAt(state, pixelAt('down_tube', 0.5))[1]).toBeGreaterThan(0.99);
  });

  it('페이드: along-tube 그라데이션 양끝', () => {
    const fade: Step = { id: 'f', label: '페이드', type: 'paint', targetParts: ['down_tube'], paint: { color: '#000000', finish: 'solid' },
      coverage: { type: 'along-tube', t0: 0.3, t1: 0.7, noise: 0 } };
    const { state } = sim.simulateState([white, fade], 2);
    expect(rgbAt(state, pixelAt('down_tube', 0.1))[0]).toBeGreaterThan(0.99);
    expect(rgbAt(state, pixelAt('down_tube', 0.9))[0]).toBeLessThan(0.01);
  });

  it('2400px 캔버스에서 스텝 하나 수정 후 재렌더가 빠르다', () => {
    const steps = [white, tape, blue, unmask, { ...white, id: 'cl', type: 'clear', finish: 'gloss' } as Step];
    sim.render(steps, steps.length, opts);
    const changed = steps.slice();
    changed[2] = { ...blue, paint: { color: '#00aa00', finish: 'metallic' } } as Step;
    const t = performance.now();
    sim.render(changed, changed.length, opts);
    const ms = performance.now() - t;
    console.log('re-render ms', ms.toFixed(1), 'N', cf.N);
    expect(ms).toBeLessThan(400);
  });
});

import { cleanLuminance } from '../src/engine/compile';
describe('원래 데칼 지우기 (cleanLuminance)', () => {
  it('튜브 방향으로 짧은 밝기 변화(글자)는 지우고 단면 음영은 유지', () => {
    const c2 = { ...cf, partShading: cf.partShading.map(() => 'photo' as const) };
    const pi = c2.partIds.indexOf('down_tube');
    const L = new Float32Array(c2.N);
    // 단면 음영: u 에 따라 0.2~0.6, 글자: s 가 300~340mm 구간에 +0.5
    for (let k = 0; k < c2.N; k++) {
      L[k] = 0.4 + 0.2 * (c2.d[k] / Math.max(c2.r[k], 0.5));
      if (c2.part[k] === pi && c2.s[k] > 300 && c2.s[k] < 340) L[k] += 0.5;
    }
    const Lc = cleanLuminance(c2, L);
    let errText = 0, errShade = 0, n1 = 0, n2 = 0;
    for (const k of c2.partPixels[pi]) {
      const base = 0.4 + 0.2 * (c2.d[k] / Math.max(c2.r[k], 0.5));
      if (c2.s[k] > 305 && c2.s[k] < 335) { errText += Math.abs(Lc[k] - base); n1++; }
      else if (c2.s[k] > 450 && c2.s[k] < 550) { errShade += Math.abs(Lc[k] - base); n2++; }
    }
    expect(errText / n1).toBeLessThan(0.06);   // 글자 +0.5 가 거의 사라짐
    expect(errShade / n2).toBeLessThan(0.03);  // 단면 음영 유지
  });
});
