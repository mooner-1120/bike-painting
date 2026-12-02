// FrameCanvas(파트 마스크 + 축) → 픽셀 단위 압축 표현.
// 엔진은 소스 종류를 모르고, 파트별 shading.kind 만 본다.
import type { FrameCanvas, TubeSegment, Vec2 } from '../types';
import { byteToLin, linearToOklab } from './color';

/** 화면 기준 광원 방향 (좌상단에서 비춤) */
export const LIGHT_DIR: Vec2 = (() => {
  const x = -0.35, y = -0.94, l = Math.hypot(x, y);
  return { x: x / l, y: y / l };
})();

export interface PhotoStats { p5: number; p50: number; p95: number; p99: number }

export interface CompiledFrame {
  width: number;
  height: number;
  scale: number; // mm/px
  N: number;
  /** 프레임 픽셀 k → 캔버스 픽셀 인덱스 */
  pix: Int32Array;
  /** 캔버스 픽셀 → k (-1: 프레임 밖) */
  grid: Int32Array;
  cov: Float32Array;
  part: Uint8Array;
  /** 축 방향 거리(mm, 파트 시작점 기준) */
  s: Float32Array;
  /** 축 수직 거리(mm, + = 읽는 방향 기준 위쪽) */
  d: Float32Array;
  /** 해당 지점 튜브 반지름(mm) */
  r: Float32Array;
  /** 광원 쪽 단면 위치 -1~1 */
  u: Float32Array;
  /** 축으로부터의 반경 거리 비율 0~1 (끝단 캡 포함) */
  q: Float32Array;
  partIds: string[];
  partNames: string[];
  partLen: number[]; // mm
  partAxis: TubeSegment[][]; // 읽는 방향으로 정렬된 축 (px)
  partShading: ('synthetic' | 'photo')[];
  partPixels: Int32Array[];
  partBounds: { x0: number; y0: number; x1: number; y1: number }[];
  /** Lclean: 원래 데칼·로고를 지운 밝기 (튜브 방향 중앙값) */
  photo?: { rgb: Float32Array; L: Float32Array; Lclean: Float32Array; stats: PhotoStats[] };
}

/** 축 체인을 '읽는 방향'(왼→오, 수직에 가까우면 아래→위)으로 정렬 */
export function orientAxis(axis: TubeSegment[]): TubeSegment[] {
  if (!axis.length) return axis;
  const a = axis[0].p0, b = axis[axis.length - 1].p1;
  const vx = b.x - a.x, vy = b.y - a.y;
  const steep = Math.abs(vy) > 1.7 * Math.abs(vx);
  const reverse = steep ? vy > 0 : vx < 0;
  if (!reverse) return axis;
  return axis
    .slice()
    .reverse()
    .map((s) => ({ p0: s.p1, p1: s.p0, radius0: s.radius1, radius1: s.radius0 }));
}

export function compileFrame(frame: FrameCanvas): CompiledFrame {
  const { width: W, height: H } = frame;
  const size = W * H;
  const owner = new Uint8Array(size).fill(255);
  const covG = new Uint8Array(size);
  frame.parts.forEach((p, pi) => {
    const m = p.mask;
    for (let yy = 0; yy < m.h; yy++) {
      const gy = m.y0 + yy;
      if (gy < 0 || gy >= H) continue;
      for (let xx = 0; xx < m.w; xx++) {
        const a = m.data[yy * m.w + xx];
        if (!a) continue;
        const gx = m.x0 + xx;
        if (gx < 0 || gx >= W) continue;
        const g = gy * W + gx;
        if (a >= 128 || owner[g] === 255) owner[g] = pi;
        if (a > covG[g]) covG[g] = a;
      }
    }
  });

  let N = 0;
  for (let g = 0; g < size; g++) if (covG[g]) N++;
  const pix = new Int32Array(N);
  const grid = new Int32Array(size).fill(-1);
  const cov = new Float32Array(N);
  const part = new Uint8Array(N);
  let k = 0;
  for (let g = 0; g < size; g++) {
    if (!covG[g]) continue;
    pix[k] = g; grid[g] = k; cov[k] = covG[g] / 255; part[k] = owner[g];
    k++;
  }

  const P = frame.parts.length;
  const partAxis = frame.parts.map((p) => orientAxis(p.axis));
  const segLenCum = partAxis.map((ax) => {
    const out: number[] = [];
    let acc = 0;
    for (const s of ax) { out.push(acc); acc += Math.hypot(s.p1.x - s.p0.x, s.p1.y - s.p0.y); }
    out.push(acc);
    return out;
  });
  const partLen = segLenCum.map((c) => c[c.length - 1] * frame.scale);

  const s = new Float32Array(N), d = new Float32Array(N), r = new Float32Array(N);
  const u = new Float32Array(N), q = new Float32Array(N);
  const counts = new Int32Array(P);
  const bounds = Array.from({ length: P }, () => ({ x0: W, y0: H, x1: 0, y1: 0 }));
  for (let i = 0; i < N; i++) {
    const pi = part[i];
    counts[pi]++;
    const x = pix[i] % W, y = (pix[i] / W) | 0;
    const b = bounds[pi];
    if (x < b.x0) b.x0 = x; if (x > b.x1) b.x1 = x; if (y < b.y0) b.y0 = y; if (y > b.y1) b.y1 = y;
    const ax = partAxis[pi];
    if (!ax.length) { r[i] = 1; continue; }
    let best = Infinity, bs = 0, bd = 0, br = 1, bq = 0, bu = 0;
    for (let j = 0; j < ax.length; j++) {
      const sg = ax[j];
      const dx = sg.p1.x - sg.p0.x, dy = sg.p1.y - sg.p0.y;
      const len2 = dx * dx + dy * dy || 1;
      const len = Math.sqrt(len2);
      let t = ((x - sg.p0.x) * dx + (y - sg.p0.y) * dy) / len2;
      const tc = t < 0 ? 0 : t > 1 ? 1 : t;
      const cx = sg.p0.x + dx * tc, cy = sg.p0.y + dy * tc;
      const ex = x - cx, ey = y - cy;
      const dist = Math.hypot(ex, ey);
      const rad = sg.radius0 + (sg.radius1 - sg.radius0) * tc;
      const rel = dist / Math.max(rad, 0.5);
      if (rel < best) {
        best = rel;
        const ux = dx / len, uy = dy / len;
        const nx = uy, ny = -ux; // 읽는 방향 기준 '위'
        const dperp = ex * nx + ey * ny;
        const lightSign = nx * LIGHT_DIR.x + ny * LIGHT_DIR.y >= 0 ? 1 : -1;
        bs = (segLenCum[pi][j] + t * len) * frame.scale;
        bd = dperp * frame.scale;
        br = rad * frame.scale;
        bq = Math.min(1, rel);
        bu = Math.max(-1, Math.min(1, (dperp / Math.max(rad, 0.5)) * lightSign));
      }
    }
    s[i] = bs; d[i] = bd; r[i] = br; q[i] = bq; u[i] = bu;
  }

  const partPixels = Array.from({ length: P }, (_, pi) => new Int32Array(counts[pi]));
  const fill = new Int32Array(P);
  for (let i = 0; i < N; i++) partPixels[part[i]][fill[part[i]]++] = i;

  const cf: CompiledFrame = {
    width: W, height: H, scale: frame.scale, N, pix, grid, cov, part, s, d, r, u, q,
    partIds: frame.parts.map((p) => p.id),
    partNames: frame.parts.map((p) => p.name),
    partLen, partAxis,
    partShading: frame.parts.map((p) => p.shading.kind),
    partPixels,
    partBounds: bounds,
  };

  if (frame.photo) {
    const rgb = new Float32Array(N * 3), L = new Float32Array(N);
    const ph = frame.photo;
    for (let i = 0; i < N; i++) {
      const g = pix[i] * 4;
      const lr = byteToLin(ph[g]), lg = byteToLin(ph[g + 1]), lb = byteToLin(ph[g + 2]);
      rgb[i * 3] = lr; rgb[i * 3 + 1] = lg; rgb[i * 3 + 2] = lb;
      L[i] = linearToOklab(lr, lg, lb)[0];
    }
    const stats = partPixels.map((list) => percentileStats(L, list));
    cf.photo = { rgb, L, Lclean: cleanLuminance(cf, L), stats };
  }
  return cf;
}

function percentileStats(L: Float32Array, list: Int32Array): PhotoStats {
  if (!list.length) return { p5: 0.2, p50: 0.5, p95: 0.8, p99: 0.9 };
  const step = Math.max(1, Math.floor(list.length / 20000));
  const vals: number[] = [];
  for (let i = 0; i < list.length; i += step) vals.push(L[list[i]]);
  vals.sort((a, b) => a - b);
  const pc = (p: number) => vals[Math.min(vals.length - 1, Math.floor(p * (vals.length - 1)))];
  return { p5: pc(0.05), p50: pc(0.5), p95: pc(0.95), p99: pc(0.99) };
}

/** 파트 축 위 t(0~1), 수직 offset(mm) → 캔버스 좌표 + 축 방향 */
export function axisPoint(cf: CompiledFrame, partIndex: number, t: number, offsetMm = 0): { p: Vec2; dir: Vec2 } | null {
  const ax = cf.partAxis[partIndex];
  if (!ax || !ax.length) {
    const b = cf.partBounds[partIndex];
    if (!b) return null;
    return { p: { x: (b.x0 + b.x1) / 2, y: (b.y0 + b.y1) / 2 }, dir: { x: 1, y: 0 } };
  }
  const total = cf.partLen[partIndex] / cf.scale;
  let target = Math.max(0, Math.min(1, t)) * total;
  for (let j = 0; j < ax.length; j++) {
    const sg = ax[j];
    const len = Math.hypot(sg.p1.x - sg.p0.x, sg.p1.y - sg.p0.y);
    if (target <= len || j === ax.length - 1) {
      const f = len ? Math.min(1, target / len) : 0;
      const dir = { x: (sg.p1.x - sg.p0.x) / (len || 1), y: (sg.p1.y - sg.p0.y) / (len || 1) };
      const off = offsetMm / cf.scale;
      return { p: { x: sg.p0.x + (sg.p1.x - sg.p0.x) * f + dir.y * off, y: sg.p0.y + (sg.p1.y - sg.p0.y) * f - dir.x * off }, dir };
    }
    target -= len;
  }
  return null;
}

/** 캔버스 좌표 → 파트 축 위 t, offset(mm) (가장 가까운 구간) */
export function projectToAxis(cf: CompiledFrame, partIndex: number, p: Vec2): { t: number; offset: number } {
  const ax = cf.partAxis[partIndex];
  if (!ax || !ax.length) return { t: 0.5, offset: 0 };
  let best = Infinity, bt = 0, bo = 0, acc = 0;
  const total = cf.partLen[partIndex] / cf.scale || 1;
  for (const sg of ax) {
    const dx = sg.p1.x - sg.p0.x, dy = sg.p1.y - sg.p0.y;
    const len = Math.hypot(dx, dy) || 1;
    const t = Math.max(0, Math.min(1, ((p.x - sg.p0.x) * dx + (p.y - sg.p0.y) * dy) / (len * len)));
    const cx = sg.p0.x + dx * t, cy = sg.p0.y + dy * t;
    const dist = Math.hypot(p.x - cx, p.y - cy);
    if (dist < best) {
      best = dist;
      bt = (acc + t * len) / total;
      bo = ((p.x - cx) * (dy / len) + (p.y - cy) * (-dx / len)) * cf.scale;
    }
    acc += len;
  }
  return { t: bt, offset: bo };
}

/** 파트 평균 튜브 지름(mm) */
export function tubeDiameter(cf: CompiledFrame, partId: string): number {
  const pi = cf.partIds.indexOf(partId);
  const ax = pi >= 0 ? cf.partAxis[pi] : null;
  if (!ax || !ax.length) return 30;
  let sum = 0;
  for (const s of ax) sum += s.radius0 + s.radius1;
  return (sum / ax.length) * cf.scale;
}

/** 텍스트가 튜브 높이의 ~75%를 차지하도록 가로 길이(mm) 추정 */
export function fitTextWidth(dia: number, text: string): number {
  return Math.round(dia * 0.75 * (0.72 * Math.max(1, text.length) + 0.4));
}

/**
 * 원래 데칼·로고 지우기용 밝기.
 * 튜브 음영·반사광은 튜브를 따라 거의 일정하고 글자는 짧게 바뀌므로,
 * 픽셀마다 "같은 단면 위치(u), 튜브 방향 앞뒤 ±WIN mm" 밝기의 중앙값을 쓴다.
 */
export function cleanLuminance(cf: CompiledFrame, L: Float32Array): Float32Array {
  const out = new Float32Array(L);
  const CH = 25;      // 튜브 방향 칸 (mm)
  const WIN = 4;      // 앞뒤 칸 수 → ±100mm
  const UB = 16;      // 단면 칸 수
  cf.partPixels.forEach((list, pi) => {
    if (cf.partShading[pi] !== 'photo' || !list.length || !cf.partAxis[pi].length) return;
    const nC = Math.max(1, Math.ceil(cf.partLen[pi] / CH) + 1);
    const cells: number[][] = Array.from({ length: nC * UB }, () => []);
    const cellOf = (k: number) => {
      const c = Math.max(0, Math.min(nC - 1, Math.floor(cf.s[k] / CH)));
      const b = Math.max(0, Math.min(UB - 1, Math.floor(((cf.d[k] / Math.max(cf.r[k], 0.5)) * 0.5 + 0.5) * UB)));
      return [c, b];
    };
    for (let n = 0; n < list.length; n++) {
      const k = list[n];
      const [c, b] = cellOf(k);
      cells[c * UB + b].push(L[k]);
    }
    // 칸별 창 중앙값
    const med = new Float32Array(nC * UB).fill(NaN);
    for (let b = 0; b < UB; b++) {
      for (let c = 0; c < nC; c++) {
        const vals: number[] = [];
        for (let cc = Math.max(0, c - WIN); cc <= Math.min(nC - 1, c + WIN); cc++) {
          const cell = cells[cc * UB + b];
          for (let i = 0; i < cell.length; i += cell.length > 200 ? 3 : 1) vals.push(cell[i]);
        }
        if (vals.length < 5) continue;
        vals.sort((x, y) => x - y);
        med[c * UB + b] = vals[vals.length >> 1];
      }
    }
    for (let n = 0; n < list.length; n++) {
      const k = list[n];
      const [c, b] = cellOf(k);
      const v = med[c * UB + b];
      if (!Number.isNaN(v)) out[k] = v;
    }
  });
  return out;
}
