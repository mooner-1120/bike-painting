// 공정 시뮬레이션 — 계획서 2.4 파이프라인.
// 스텝 결과를 접두사 해시로 캐시하고, 수정된 스텝 이후만 다시 계산한다.
import type { ClearFinish, Finish, GradientSpec, MaskEdge, Step } from '../types';
import { hexToLinear, linToByte } from './color';
import type { CompiledFrame } from './compile';
import { mapPlacement } from './decal';
import { partFlags, rasterizeMask, type SourceResolver } from './masks';
import { hash2, hashString, smoothstep, valueNoise } from './noise';
import { defaultSheen, shadeSynthetic, type ShadeInput } from './shading/synthetic';
import { shadePhoto } from './shading/photo';

export const BARE_METAL = '#8e9399';
const CLEAR_CODES: ClearFinish[] = ['gloss', 'satin', 'matte'];

export interface SimState {
  rgb: Float32Array;
  layer: Int16Array;    // 최상단 도막을 만든 스텝 인덱스 (-1 무도장)
  clear: Uint8Array;    // 0 없음, 1 gloss, 2 satin, 3 matte
  thick: Float32Array;  // 누적 도막 두께 (단차 그림자용)
  masks: { id: string; cov: Float32Array; edge: MaskEdge }[];
  over: number[];       // 클리어 위 데칼 스텝 인덱스
}

export interface RenderOptions {
  showTape: boolean;
  edgeShadow: boolean;
  hiddenParts?: string[];
  /** 사진 모드: 원래 데칼·로고 지우기 강도 0~1 */
  photoClean?: number;
}

export interface RenderOutput {
  rgba: Uint8ClampedArray<ArrayBuffer>; // width*height*4 (프레임 외 픽셀은 투명)
  activeMasks: number;
  pending: boolean;        // 비동기 소스(데칼 이미지 등) 로딩 중
  ms: number;
}

function cloneState(s: SimState): SimState {
  return {
    rgb: s.rgb.slice(), layer: s.layer.slice(), clear: s.clear.slice(), thick: s.thick.slice(),
    masks: s.masks.slice(), over: s.over.slice(),
  };
}

/** 그라데이션(페이드) 알파 */
export function gradientAlpha(g: GradientSpec, x: number, y: number, t: number, seed: number): number {
  let a: number;
  if (g.type === 'linear') {
    const dx = g.to.x - g.from.x, dy = g.to.y - g.from.y;
    const l2 = dx * dx + dy * dy || 1;
    a = smoothstep(0, 1, ((x - g.from.x) * dx + (y - g.from.y) * dy) / l2);
  } else {
    a = g.t1 === g.t0 ? (t >= g.t0 ? 1 : 0) : smoothstep(0, 1, (t - g.t0) / (g.t1 - g.t0));
  }
  if (g.noise > 0 && a > 0 && a < 1) {
    // 스프레이 입자감: 전이 구간에서 입자 단위로 0/1 쪽으로 밀어냄
    const n = hash2(x, y, seed);
    a = n < a ? a + (1 - a) * g.noise : a * (1 - g.noise);
  }
  return a;
}

export class Simulator {
  private snaps: ({ key: number; state: SimState } | undefined)[] = [];
  private maskCache = new Map<string, Float32Array>();
  private out: Uint8ClampedArray<ArrayBuffer>;
  private base: SimState;

  constructor(public cf: CompiledFrame, private resolve: SourceResolver) {
    this.out = new Uint8ClampedArray(cf.width * cf.height * 4);
    const N = cf.N;
    const rgb = new Float32Array(N * 3);
    if (cf.photo) rgb.set(cf.photo.rgb);
    else {
      const [r, g, b] = hexToLinear(BARE_METAL);
      for (let k = 0; k < N; k++) { rgb[k * 3] = r; rgb[k * 3 + 1] = g; rgb[k * 3 + 2] = b; }
    }
    this.base = { rgb, layer: new Int16Array(N).fill(-1), clear: new Uint8Array(N), thick: new Float32Array(N), masks: [], over: [] };
  }

  /** 비동기 소스가 로드되었을 때 호출 → 캐시 무효화 */
  invalidate() {
    this.snaps = [];
    this.maskCache.clear();
  }

  /** steps[0..upTo) 까지의 상태 계산 (캐시 활용) */
  simulateState(steps: Step[], upTo: number): { state: SimState; pending: boolean } {
    const n = Math.max(0, Math.min(upTo, steps.length));
    const keys: number[] = [0x9e3779b9];
    for (let i = 0; i < n; i++) keys.push(hashString(keys[i] + '|' + JSON.stringify(steps[i])));
    let start = 0;
    for (let i = n; i > 0; i--) {
      if (this.snaps[i]?.key === keys[i]) { start = i; break; }
    }
    const st = start === 0 ? cloneState(this.base) : cloneState(this.snaps[start]!.state);
    let pending = false;
    for (let i = start; i < n; i++) {
      if (!this.applyStep(st, steps, i)) pending = true;
      if (!pending && i + 1 <= 40) this.snaps[i + 1] = { key: keys[i + 1], state: cloneState(st) };
    }
    return { state: st, pending };
  }

  render(steps: Step[], upTo: number, opts: RenderOptions): RenderOutput {
    const t0 = performance.now();
    const { state, pending } = this.simulateState(steps, upTo);
    this.shade(state, steps, opts);
    return { rgba: this.out, activeMasks: state.masks.length, pending, ms: performance.now() - t0 };
  }

  /** false = 소스 로딩 대기 중 (결과가 불완전) */
  private applyStep(st: SimState, steps: Step[], i: number): boolean {
    const step = steps[i];
    if (step.hidden) return true;
    const cf = this.cf;
    const W = cf.width;
    switch (step.type) {
      case 'paint': {
        const flags = partFlags(cf, step.targetParts);
        const union = maskUnion(st, cf.N);
        const [pr, pg, pb] = hexToLinear(step.paint.color);
        const candy = step.paint.finish === 'candy';
        const op = step.paint.opacity ?? (candy ? 0.85 : 1);
        let tr = 1, tg = 1, tb = 1;
        if (candy) {
          // 투과 착색 (Beer–Lambert): 투과율 = 정규화한 색 ^ (두께)
          const m = Math.max(pr, pg, pb, 1e-4);
          const thick = op * 2;
          tr = Math.pow(Math.max(pr / m, 1e-4), thick); tg = Math.pow(Math.max(pg / m, 1e-4), thick); tb = Math.pow(Math.max(pb / m, 1e-4), thick);
        }
        const grad = step.coverage;
        const seed = hashString(step.id);
        for (let k = 0; k < cf.N; k++) {
          if (!flags[cf.part[k]]) continue;
          let a = (candy ? 1 : op) * (union ? 1 - union[k] : 1);
          if (a <= 0.002) continue;
          if (grad) {
            const g = cf.pix[k];
            const pi = cf.part[k];
            a *= gradientAlpha(grad, g % W, (g / W) | 0, cf.partLen[pi] ? cf.s[k] / cf.partLen[pi] : 0, seed);
            if (a <= 0.002) continue;
          }
          const j = k * 3;
          if (candy) {
            st.rgb[j] += (st.rgb[j] * tr - st.rgb[j]) * a;
            st.rgb[j + 1] += (st.rgb[j + 1] * tg - st.rgb[j + 1]) * a;
            st.rgb[j + 2] += (st.rgb[j + 2] * tb - st.rgb[j + 2]) * a;
          } else {
            st.rgb[j] += (pr - st.rgb[j]) * a;
            st.rgb[j + 1] += (pg - st.rgb[j + 1]) * a;
            st.rgb[j + 2] += (pb - st.rgb[j + 2]) * a;
          }
          if (a > 0.5) { st.layer[k] = i; st.clear[k] = 0; }
          st.thick[k] += a;
        }
        return true;
      }
      case 'mask': {
        const key = hashString(JSON.stringify([step.shape, step.parts, step.edge])) + ':' + step.shape.kind;
        let cov = this.maskCache.get(key);
        if (!cov) {
          const r = rasterizeMask(cf, step, this.resolve);
          if (!r) return false;
          cov = r;
          if (this.maskCache.size > 60) this.maskCache.delete(this.maskCache.keys().next().value!);
          this.maskCache.set(key, cov);
        }
        st.masks.push({ id: step.id, cov, edge: step.edge });
        return true;
      }
      case 'unmask': {
        st.masks = step.maskIds === 'all' ? [] : st.masks.filter((m) => !(step.maskIds as string[]).includes(m.id));
        return true;
      }
      case 'decal': {
        const d = step.decal;
        const img = this.resolve(d.source);
        if (!img) return false;
        if (!d.underClear) { st.over.push(i); return true; }
        mapPlacement(cf, d, img, (k, r, g, b, a) => {
          const j = k * 3;
          const lr = (r / 255) ** 2.2, lg = (g / 255) ** 2.2, lb = (b / 255) ** 2.2;
          st.rgb[j] += (lr - st.rgb[j]) * a;
          st.rgb[j + 1] += (lg - st.rgb[j + 1]) * a;
          st.rgb[j + 2] += (lb - st.rgb[j + 2]) * a;
          if (a > 0.5) { st.layer[k] = i; st.clear[k] = 0; }
          st.thick[k] += a * 0.25;
        });
        return true;
      }
      case 'clear': {
        const code = CLEAR_CODES.indexOf(step.finish) + 1;
        const union = maskUnion(st, cf.N);
        for (let k = 0; k < cf.N; k++) {
          if (!union || union[k] < 0.5) st.clear[k] = code;
        }
        return true;
      }
    }
  }

  private shade(st: SimState, steps: Step[], opts: RenderOptions) {
    const cf = this.cf;
    const W = cf.width;
    const out = this.out;
    const N = cf.N;
    // 레이어 정보 테이블
    const info = steps.map((s) => {
      if (s.type === 'paint') {
        const f = s.paint.finish;
        return {
          finish: f,
          flakeOn: f === 'metallic' || f === 'pearl',
          size: Math.max(1, Math.round(s.paint.flakeSize ?? 1)),
          density: s.paint.flakeDensity ?? (f === 'pearl' ? 0.25 : 0.4),
          pearl: f === 'pearl' ? hexToLinear(s.paint.pearlShift ?? '#7fc8ff') : null,
          seed: hashString(s.id),
        };
      }
      return { finish: 'solid' as Finish, flakeOn: false, size: 1, density: 0, pearl: null, seed: 0 };
    });
    const hidden = opts.hiddenParts?.length ? new Set(opts.hiddenParts.map((id) => cf.partIds.indexOf(id))) : null;
    const tape = opts.showTape && st.masks.length ? maskUnion(st, N) : null;
    const photoClean = Math.max(0, Math.min(1, opts.photoClean ?? 0));
    const tapePaper = st.masks.length > 0 && st.masks[st.masks.length - 1].edge === 'paper';
    const col = [0, 0, 0];
    const lin = new Float32Array(N * 3);
    const inp: ShadeInput = { u: 0, q: 0, r: 0, g: 0, b: 0, finish: 'bare', sheen: null, flake: 0, flakeOn: false, pearl: null };

    for (let k = 0; k < N; k++) {
      const pi = cf.part[k];
      const g = cf.pix[k];
      const x = g % W, y = (g / W) | 0;
      const li = st.layer[k];
      const L = li >= 0 ? info[li] : null;
      const j = k * 3;
      const r = st.rgb[j], gg = st.rgb[j + 1], b = st.rgb[j + 2];
      const clr = st.clear[k] ? CLEAR_CODES[st.clear[k] - 1] : null;
      let flake = 0, flakeOn = false;
      if (L && L.flakeOn) {
        const cx = (x / L.size) | 0, cy = (y / L.size) | 0;
        flakeOn = hash2(cx, cy, L.seed) < L.density;
        flake = hash2(cx, cy, L.seed + 1);
      } else if (!L || L.finish === 'raw') {
        flake = hash2(Math.round(cf.d[k] * 3), pi, 3); // 헤어라인
      }
      if (cf.partShading[pi] === 'photo' && cf.photo) {
        if (!L) { col[0] = r; col[1] = gg; col[2] = b; }
        else shadePhoto(photoClean > 0 ? cf.photo.L[k] + (cf.photo.Lclean[k] - cf.photo.L[k]) * photoClean : cf.photo.L[k], cf.photo.stats[pi], r, gg, b, L.finish, clr ?? defaultSheen(L.finish), flake, flakeOn, L.pearl, col);
      } else {
        inp.u = cf.u[k]; inp.q = cf.q[k]; inp.r = r; inp.g = gg; inp.b = b;
        inp.finish = L ? L.finish : 'bare'; inp.sheen = clr; inp.flake = flake; inp.flakeOn = flakeOn; inp.pearl = L ? L.pearl : null;
        shadeSynthetic(inp, col);
      }
      lin[j] = col[0]; lin[j + 1] = col[1]; lin[j + 2] = col[2];
    }

    // 클리어 위 데칼 (스티커)
    for (const di of st.over) {
      const s = steps[di];
      if (s.type !== 'decal') continue;
      const img = this.resolve(s.decal.source);
      if (!img) continue;
      mapPlacement(cf, s.decal, img, (k, r, g, b, a) => {
        const nz = Math.sqrt(Math.max(0, 1 - cf.q[k] * cf.q[k]));
        const lam = Math.max(0, 0.55 * cf.u[k] + 0.83 * nz);
        const sh = 0.45 + 0.55 * lam;
        const j = k * 3;
        lin[j] += ((r / 255) ** 2.2 * sh - lin[j]) * a;
        lin[j + 1] += ((g / 255) ** 2.2 * sh - lin[j + 1]) * a;
        lin[j + 2] += ((b / 255) ** 2.2 * sh - lin[j + 2]) * a;
      });
    }

    for (let k = 0; k < N; k++) {
      const g = cf.pix[k];
      const x = g % W, y = (g / W) | 0;
      const j = k * 3;
      let r = lin[j], gg = lin[j + 1], b = lin[j + 2];
      if (opts.edgeShadow) {
        const ka = y > 0 && x > 0 ? cf.grid[g - W - 1] : -1;
        const kb = y < cf.height - 1 && x < W - 1 ? cf.grid[g + W + 1] : -1;
        if (ka >= 0 && kb >= 0) {
          const dlt = st.thick[ka] - st.thick[kb];
          if (dlt > 0.3) { const f = 1 - Math.min(0.35, dlt * 0.18); r *= f; gg *= f; b *= f; }
          else if (dlt < -0.3) { const f = 1 + Math.min(0.3, -dlt * 0.15); r *= f; gg *= f; b *= f; }
        }
      }
      if (tape && tape[k] > 0) {
        const nz = Math.sqrt(Math.max(0, 1 - cf.q[k] * cf.q[k]));
        const lam = 0.35 + 0.65 * Math.max(0, 0.55 * cf.u[k] + 0.83 * nz);
        const tex = 0.88 + 0.12 * valueNoise(x * 0.35, y * 0.9, 5) + 0.04 * (hash2(x, y, 9) - 0.5);
        const base = tapePaper ? [0.74, 0.68, 0.52] : [0.62, 0.5, 0.24];
        const a = tape[k] * 0.9;
        r += (base[0] * lam * tex - r) * a;
        gg += (base[1] * lam * tex - gg) * a;
        b += (base[2] * lam * tex - b) * a;
      }
      const o = g * 4;
      out[o] = linToByte(r); out[o + 1] = linToByte(gg); out[o + 2] = linToByte(b);
      out[o + 3] = hidden && hidden.has(cf.part[k]) ? 0 : Math.round(cf.cov[k] * 255);
    }
  }
}

function maskUnion(st: SimState, N: number): Float32Array | null {
  if (!st.masks.length) return null;
  if (st.masks.length === 1) return st.masks[0].cov;
  const u = new Float32Array(N);
  for (const m of st.masks) {
    const c = m.cov;
    for (let k = 0; k < N; k++) if (c[k] > u[k]) u[k] = c[k];
  }
  return u;
}
