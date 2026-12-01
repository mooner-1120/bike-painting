// 문서 소스 → CompiledFrame → Simulator 를 캐시해 두는 브리지
import { compileFrame, type CompiledFrame } from '../engine/compile';
import { Simulator, type RenderOptions } from '../engine/simulate';
import { buildParametric, type WheelInfo } from '../sources/parametric/buildParts';
import type { SourceSpec } from '../state/projectStore';
import { buildRegionFrame, regionState } from '../state/regions';
import type { Step } from '../types';
import { resolveSource } from './assets';

export interface FrameBundle {
  cf: CompiledFrame;
  sim: Simulator;
  wheels: WheelInfo[];
  key: string;
}

let current: FrameBundle | null = null;

export function getFrame(source: SourceSpec, regionVersion: number): FrameBundle | null {
  const key = source.kind === 'parametric' ? 'p:' + JSON.stringify(source.params) : `r:${regionVersion}:${source.scale}`;
  if (current && current.key === key) return current;
  if (source.kind === 'parametric') {
    const { frame, wheels } = buildParametric(source.params);
    const cf = compileFrame(frame);
    current = { cf, sim: new Simulator(cf, resolveSource), wheels, key };
  } else {
    const data = regionState.data;
    if (!data) return null;
    const cf = compileFrame(buildRegionFrame(data, source.scale));
    current = { cf, sim: new Simulator(cf, resolveSource), wheels: [], key };
  }
  return current;
}

export function invalidateAssets() { current?.sim.invalidate(); }

export function renderFrame(b: FrameBundle, steps: Step[], upTo: number, opts: RenderOptions) {
  return b.sim.render(steps, upTo, opts);
}
