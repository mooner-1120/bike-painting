// 사진/도면에서 프레임 튜브 자동 맞추기 (순수 TS — Web Worker 에서 실행)
//
// 1) 작업 해상도(최대 800px)로 줄여 색 경계(그래디언트) 계산
// 2) 원형 허프 변환으로 바퀴 2개 → 앞/뒤 축, 바퀴 반지름(→ mm 스케일)
// 3) 프리셋 프레임 형태를 두 축에 맞춰 올린 뒤, 관절점(BB·시트튜브 끝·헤드튜브 위/아래)을
//    움직여 각 튜브의 "양쪽 평행 경계선"에 가장 잘 맞도록 좌표 하강 최적화
//    (프리셋 5종 × 진행 방향 2가지 중 최고 점수 채택)
import type { TubeSegment, Vec2 } from '../../types';
import { computeGeometry } from '../parametric/geometry';
import { PRESETS } from '../parametric/presets';

export interface DetectInput {
  width: number;
  height: number;
  data: Uint8ClampedArray; // RGBA
  wheelDiameterMm: number;
}

export interface DetectedJoints {
  rearAxle: Vec2; frontAxle: Vec2; bb: Vec2; seatTop: Vec2; headTop: Vec2; headBottom: Vec2;
  /** 시트스테이가 시트튜브에 붙는 위치 (시트튜브 끝→BB 방향 비율, 드롭 시트스테이면 큼) */
  ssJoin: number;
  /** 탑튜브가 시트튜브에 붙는 위치 (같은 기준) */
  ttJoin: number;
  /** 포크 휨: 블레이드 중간점의 수직 오프셋 (블레이드 길이 대비, 음수 = 크라운-축 직선보다 뒤쪽 = 일반 커브 포크) */
  forkBend: number;
  /** 탑튜브가 헤드튜브에 붙는 위치 (헤드 위→아래 비율) */
  ttHead: number;
  /** 다운튜브가 헤드튜브에 붙는 위치 (헤드 아래→위 비율) */
  dtHead: number;
}

/** 자동 맞추기 결과를 사람이 고칠 수 있게 보관하는 골격 (원본 해상도 px) */
export interface Skeleton {
  joints: DetectedJoints;
  /** 튜브별 [시작 반지름, 끝 반지름] px */
  radii: Record<string, [number, number]>;
  /** 색 경계 보정으로 옮긴 튜브 중심선 이동량 px (없으면 0) */
  offsets?: Record<string, Vec2>;
  wheels: { c: Vec2; r: number }[];
  facing: 'right' | 'left';
}

export type DetectResult =
  | {
      ok: true;
      skeleton: Skeleton;
      tubes: { id: string; segs: TubeSegment[] }[];
      scale: number;                           // mm / px (바퀴 외경 기준)
      confidence: number;                      // 0~1 대략적인 경계 일치도
      preset: string;
    }
  | { ok: false; reason: string };

const WORK_MAX = 800;

interface Work { w: number; h: number; f: number; gx: Float32Array; gy: Float32Array; mag: Float32Array; norm: number; sm: Float32Array[] }

function prepare(inp: DetectInput): Work {
  const f = Math.min(1, WORK_MAX / Math.max(inp.width, inp.height));
  const w = Math.max(8, Math.round(inp.width * f)), h = Math.max(8, Math.round(inp.height * f));
  const ch = [new Float32Array(w * h), new Float32Array(w * h), new Float32Array(w * h)];
  // 박스 다운샘플
  for (let y = 0; y < h; y++) {
    const sy0 = Math.floor(y / f), sy1 = Math.max(sy0 + 1, Math.min(inp.height, Math.floor((y + 1) / f)));
    for (let x = 0; x < w; x++) {
      const sx0 = Math.floor(x / f), sx1 = Math.max(sx0 + 1, Math.min(inp.width, Math.floor((x + 1) / f)));
      let r = 0, g = 0, b = 0, n = 0;
      for (let yy = sy0; yy < sy1; yy++) {
        for (let xx = sx0; xx < sx1; xx++) {
          const i = (yy * inp.width + xx) * 4;
          const a = inp.data[i + 3] / 255;
          r += (inp.data[i] * a + 255 * (1 - a)); g += (inp.data[i + 1] * a + 255 * (1 - a)); b += (inp.data[i + 2] * a + 255 * (1 - a));
          n++;
        }
      }
      const o = y * w + x;
      ch[0][o] = r / n / 255; ch[1][o] = g / n / 255; ch[2][o] = b / n / 255;
    }
  }
  const sm = ch.map((c) => blur3(blur3(c, w, h), w, h));
  const gx = new Float32Array(w * h), gy = new Float32Array(w * h), mag = new Float32Array(w * h);
  for (let y = 1; y < h - 1; y++) {
    for (let x = 1; x < w - 1; x++) {
      const i = y * w + x;
      let best = -1, bx = 0, by = 0;
      for (const c of sm) {
        const sx = (c[i - w + 1] + 2 * c[i + 1] + c[i + w + 1]) - (c[i - w - 1] + 2 * c[i - 1] + c[i + w - 1]);
        const sy = (c[i + w - 1] + 2 * c[i + w] + c[i + w + 1]) - (c[i - w - 1] + 2 * c[i - w] + c[i - w + 1]);
        const m = sx * sx + sy * sy;
        if (m > best) { best = m; bx = sx; by = sy; }
      }
      gx[i] = bx; gy[i] = by; mag[i] = Math.sqrt(best);
    }
  }
  // 정규화 기준: 강한 경계의 대표값
  const sample: number[] = [];
  for (let i = 0; i < mag.length; i += 7) if (mag[i] > 0.02) sample.push(mag[i]);
  sample.sort((a, b) => a - b);
  const norm = sample.length ? sample[Math.floor(sample.length * 0.9)] : 1;
  return { w, h, f, gx, gy, mag, norm: Math.max(norm, 0.05), sm };
}

function blur3(src: Float32Array, w: number, h: number): Float32Array {
  const t = new Float32Array(w * h), o = new Float32Array(w * h);
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
    const i = y * w + x;
    t[i] = (src[i - (x > 0 ? 1 : 0)] + src[i] + src[i + (x < w - 1 ? 1 : 0)]) / 3;
  }
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
    const i = y * w + x;
    o[i] = (t[i - (y > 0 ? w : 0)] + t[i] + t[i + (y < h - 1 ? w : 0)]) / 3;
  }
  return o;
}

// ───────────── 바퀴 (원형 허프) ─────────────

interface Circle { c: Vec2; r: number; score: number }

export function findWheels(wk: Work): { rear: Circle; front: Circle } | null {
  const { w, h, gx, gy, mag, norm } = wk;
  const edges: number[] = [];
  const th = norm * 0.35;
  for (let y = 2; y < h - 2; y++) for (let x = 2; x < w - 2; x++) if (mag[y * w + x] > th) edges.push(y * w + x);
  if (edges.length < 50) return null;
  const base = Math.min(w, h * 1.7);
  const rMin = Math.max(10, Math.round(base * 0.08)), rMax = Math.round(base * 0.32);
  const acc = new Uint16Array(w * h);
  const cands: Circle[] = [];
  for (let r = rMin; r <= rMax; r += 2) {
    acc.fill(0);
    let maxV = 0;
    for (const i of edges) {
      const m = mag[i];
      const ux = gx[i] / m, uy = gy[i] / m;
      const x = i % w, y = (i / w) | 0;
      for (const s of [1, -1]) {
        const cx = Math.round(x + ux * r * s), cy = Math.round(y + uy * r * s);
        if (cx < 0 || cy < 0 || cx >= w || cy >= h) continue;
        const v = ++acc[cy * w + cx];
        if (v > maxV) maxV = v;
      }
    }
    if (maxV < 8) continue;
    // 3x3 합으로 후보 추출 + 비최대 억제
    const local: Circle[] = [];
    for (let y = 1; y < h - 1; y++) for (let x = 1; x < w - 1; x++) {
      const i = y * w + x;
      if (acc[i] < maxV * 0.45) continue;
      const v = acc[i - w - 1] + acc[i - w] + acc[i - w + 1] + acc[i - 1] + acc[i] + acc[i + 1] + acc[i + w - 1] + acc[i + w] + acc[i + w + 1];
      local.push({ c: { x, y }, r, score: v / (2 * Math.PI * r) });
    }
    local.sort((a, b) => b.score - a.score);
    const picked: Circle[] = [];
    for (const c of local) {
      if (picked.length >= 4) break;
      if (picked.every((p) => Math.hypot(p.c.x - c.c.x, p.c.y - c.c.y) > r * 0.5)) picked.push(c);
    }
    cands.push(...picked);
  }
  if (cands.length < 2) return null;
  cands.sort((a, b) => b.score - a.score);
  const top = cands.slice(0, 80);
  let best: [Circle, Circle] | null = null, bestS = 0;
  for (let i = 0; i < top.length; i++) for (let j = i + 1; j < top.length; j++) {
    const a = top[i], b = top[j];
    const r = (a.r + b.r) / 2;
    if (Math.abs(a.r - b.r) > 0.2 * r) continue;
    if (Math.abs(a.c.y - b.c.y) > 0.3 * r) continue;
    const dx = Math.abs(a.c.x - b.c.x);
    if (dx < 2.2 * r || dx > 4.6 * r) continue;
    const s = a.score + b.score;
    if (s > bestS) { bestS = s; best = [a, b]; }
  }
  if (!best) return null;
  const [l, rgt] = best[0].c.x < best[1].c.x ? best : [best[1], best[0]];
  // 중심을 고정하고 가장 바깥쪽 강한 원(타이어 외곽)을 반지름으로
  const outer = (c: Circle): Circle => {
    let bestR = c.r, prof: number[] = [];
    const rs: number[] = [];
    for (let r = Math.round(c.r * 0.6); r <= Math.round(c.r * 1.35); r++) {
      let hit = 0;
      for (let k = 0; k < 120; k++) {
        const a = (k / 120) * Math.PI * 2;
        const x = Math.round(c.c.x + Math.cos(a) * r), y = Math.round(c.c.y + Math.sin(a) * r);
        if (x < 1 || y < 1 || x >= w - 1 || y >= h - 1) continue;
        const i = y * w + x;
        const radial = Math.abs(gx[i] * Math.cos(a) + gy[i] * Math.sin(a));
        if (radial > norm * 0.3) hit++;
      }
      prof.push(hit); rs.push(r);
    }
    const mx = Math.max(...prof);
    for (let i = prof.length - 1; i >= 0; i--) if (prof[i] >= mx * 0.55) { bestR = rs[i]; break; }
    return { ...c, r: bestR };
  };
  return { rear: outer(l), front: outer(rgt) };
}

// ───────────── 튜브 맞추기 ─────────────

function sampleGrad(wk: Work, x: number, y: number, nx: number, ny: number): number {
  const { w, h, gx, gy } = wk;
  if (x < 0 || y < 0 || x >= w - 1 || y >= h - 1) return 0;
  const x0 = x | 0, y0 = y | 0, tx = x - x0, ty = y - y0;
  const i = y0 * w + x0;
  const g = (j: number) => Math.abs(gx[j] * nx + gy[j] * ny);
  return (g(i) * (1 - tx) + g(i + 1) * tx) * (1 - ty) + (g(i + w) * (1 - tx) + g(i + w + 1) * tx) * ty;
}

/** 선분 P→Q 를 중심선으로 하는 튜브의 양쪽 경계 강도. r0(시작)·r1(끝) 테이퍼 탐색 (관절점 맞추기용) */
function tubeScore(wk: Work, P: Vec2, Q: Vec2, rLo: number, rHi: number, taper = false): { s: number; r0: number; r1: number } {
  const dx = Q.x - P.x, dy = Q.y - P.y, len = Math.hypot(dx, dy);
  if (len < 4) return { s: 0, r0: rLo, r1: rLo };
  const nx = -dy / len, ny = dx / len;
  const N = 18, steps = 7;
  const tab = new Float32Array(N * (steps + 1));
  for (let k = 0; k <= steps; k++) {
    const r = rLo + ((rHi - rLo) * k) / steps;
    for (let i = 0; i < N; i++) {
      const t = 0.12 + (0.76 * i) / (N - 1);
      const cx = P.x + dx * t, cy = P.y + dy * t;
      const a = sampleGrad(wk, cx + nx * r, cy + ny * r, nx, ny);
      const b = sampleGrad(wk, cx - nx * r, cy - ny * r, nx, ny);
      tab[i * (steps + 1) + k] = Math.min(a, b);
    }
  }
  let bestS = 0, b0 = 0, b1 = 0;
  for (let k0 = 0; k0 <= steps; k0++) {
    for (let k1 = taper ? 0 : k0; k1 <= (taper ? steps : k0); k1++) {
      let sum = 0;
      for (let i = 0; i < N; i++) sum += tab[i * (steps + 1) + Math.round(k0 + ((k1 - k0) * i) / (N - 1))];
      if (sum > bestS) { bestS = sum; b0 = k0; b1 = k1; }
    }
  }
  const rOf = (k: number) => rLo + ((rHi - rLo) * k) / steps;
  return { s: bestS / N / wk.norm, r0: rOf(b0), r1: rOf(b1) };
}

const lerp = (a: Vec2, b: Vec2, t: number): Vec2 => ({ x: a.x + (b.x - a.x) * t, y: a.y + (b.y - a.y) * t });

interface TubeDef { id: string; P: Vec2; Q: Vec2; d: [number, number]; w: number }

/** 관절점 → 튜브 중심선 (좌표계 무관). 포크는 휨을 반영해 두 구간 */
export function tubeLines(j0: DetectedJoints): TubeDef[] {
  const j = { ...j0, ttHead: j0.ttHead ?? 0.12, dtHead: j0.dtHead ?? 0.15 };
  const forkTop = lerp(j.headBottom, j.headTop, -0.12);
  const fdx = j.frontAxle.x - forkTop.x, fdy = j.frontAxle.y - forkTop.y, fl = Math.hypot(fdx, fdy) || 1;
  // 블레이드 중간점: 진행 방향(앞)으로 휨
  const fwd = j.frontAxle.x >= j.rearAxle.x ? 1 : -1;
  let nx = -fdy / fl, ny = fdx / fl;
  if (nx * fwd < 0) { nx = -nx; ny = -ny; }
  const forkMid = { x: forkTop.x + fdx * 0.55 + nx * j.forkBend * fl, y: forkTop.y + fdy * 0.55 + ny * j.forkBend * fl };
  return [
    { id: 'chain_stays', P: j.rearAxle, Q: j.bb, d: [12, 32], w: 0.5 },
    { id: 'seat_stays', P: j.rearAxle, Q: lerp(j.seatTop, j.bb, j.ssJoin), d: [10, 28], w: 0.6 },
    { id: 'seat_tube', P: j.bb, Q: j.seatTop, d: [24, 46], w: 1 },
    { id: 'top_tube', P: lerp(j.seatTop, j.bb, j.ttJoin), Q: lerp(j.headTop, j.headBottom, j.ttHead), d: [20, 64], w: 1 },
    { id: 'down_tube', P: j.bb, Q: lerp(j.headBottom, j.headTop, j.dtHead), d: [26, 76], w: 1 },
    { id: 'head_tube', P: j.headBottom, Q: j.headTop, d: [30, 70], w: 0.7 },
    { id: 'fork_blades', P: forkTop, Q: forkMid, d: [16, 48], w: 0.4 },
    { id: 'fork_blades#2', P: forkMid, Q: j.frontAxle, d: [12, 44], w: 0.4 },
  ];
}

type PKey = 'bb' | 'seatTop' | 'headTop' | 'headBottom' | 'rearAxle' | 'frontAxle';

function totalScore(wk: Work, j: DetectedJoints, j0: DetectedJoints, pxPerMm: number, R: number, prior: number) {
  let s = 0;
  for (const t of tubeLines(j)) s += tubeScore(wk, t.P, t.Q, (t.d[0] / 2) * pxPerMm, (t.d[1] / 2) * pxPerMm).s * t.w;
  // 출발 형태에서 너무 멀어지지 않도록 약한 사전 확률
  let pen = 0;
  for (const k of ['bb', 'seatTop', 'headTop', 'headBottom', 'rearAxle', 'frontAxle'] as PKey[]) pen += ((j[k].x - j0[k].x) ** 2 + (j[k].y - j0[k].y) ** 2) / (R * R);
  // 기하 제약: 헤드튜브 위가 아래보다 높고, 시트튜브는 BB 위
  if (j.headTop.y > j.headBottom.y - 3 || j.seatTop.y > j.bb.y - 10) pen += 10;
  // 시트튜브는 탑튜브 접합 위로, 헤드튜브는 탑튜브 접합 위로 많이 튀어나오지 않음
  // (시트포스트·스페이서·스템을 튜브로 착각해 늘어나는 것 방지)
  const stLen = Math.hypot(j.seatTop.x - j.bb.x, j.seatTop.y - j.bb.y);
  const htLen = Math.hypot(j.headTop.x - j.headBottom.x, j.headTop.y - j.headBottom.y);
  const overSt = (j.ttJoin * stLen) / pxPerMm - 45, overHt = (j.ttHead * htLen) / pxPerMm - 35;
  if (overSt > 0) pen += (overSt / 30) ** 2;
  if (overHt > 0) pen += (overHt / 30) ** 2;
  return s - prior * pen;
}

/** 좌표 하강: 관절점(2D) + 접합 위치·포크 휨(1D) */
function descend(wk: Work, j0: DetectedJoints, pxPerMm: number, R: number, opts: { steps: number[]; prior: number; fixed?: PKey[]; moveAxles?: boolean }) {
  const j: DetectedJoints = { ...j0 };
  let cur = totalScore(wk, j, j0, pxPerMm, R, opts.prior);
  const keys = (['bb', 'seatTop', 'headTop', 'headBottom', ...(opts.moveAxles ? ['rearAxle', 'frontAxle'] : [])] as PKey[]).filter((k) => !opts.fixed?.includes(k));
  const dirs = [[1, 0], [-1, 0], [0, 1], [0, -1], [1, 1], [1, -1], [-1, 1], [-1, -1]];
  const scalars: { k: 'ssJoin' | 'ttJoin' | 'forkBend' | 'ttHead' | 'dtHead'; lo: number; hi: number; step: number }[] = [
    { k: 'ttHead', lo: 0.04, hi: 0.5, step: 0.04 },
    { k: 'dtHead', lo: 0.04, hi: 0.5, step: 0.04 },
    { k: 'ssJoin', lo: 0.02, hi: 0.45, step: 0.04 },
    { k: 'ttJoin', lo: 0, hi: 0.3, step: 0.03 },
    { k: 'forkBend', lo: -0.09, hi: 0.03, step: 0.015 },
  ];
  for (const stepK of opts.steps) {
    const step = R * stepK;
    for (let it = 0; it < 6; it++) {
      let improved = false;
      for (const k of keys) {
        for (const [dx, dy] of dirs) {
          const cand = { ...j, [k]: { x: j[k].x + dx * step, y: j[k].y + dy * step } };
          const s = totalScore(wk, cand, j0, pxPerMm, R, opts.prior);
          if (s > cur + 1e-6) { cur = s; j[k] = cand[k]; improved = true; }
        }
      }
      for (const sc of scalars) {
        const d = sc.step * Math.max(0.25, stepK / 0.06);
        for (const sg of [1, -1]) {
          const v = Math.max(sc.lo, Math.min(sc.hi, j[sc.k] + sg * d));
          if (v === j[sc.k]) continue;
          const cand = { ...j, [sc.k]: v };
          const s = totalScore(wk, cand, j0, pxPerMm, R, opts.prior);
          if (s > cur + 1e-6) { cur = s; j[sc.k] = v; improved = true; }
        }
      }
      if (!improved) break;
    }
  }
  return { joints: j, score: cur };
}

function templateJoints(rear: Vec2, front: Vec2, presetIdx: number, facing: 'right' | 'left', ssJoin: number): DetectedJoints {
  const G = computeGeometry(PRESETS[presetIdx].params);
  // 템플릿 (mm, y 위) → 이미지: 복소 닮음 변환 z' = a z + b, 두 축을 일치시킴
  const toZ = (p: Vec2) => ({ re: facing === 'right' ? p.x : -p.x, im: -p.y });
  const p1 = toZ(G.rearAxle), p2 = toZ(G.frontAxle);
  const q1 = { re: rear.x, im: rear.y }, q2 = { re: front.x, im: front.y };
  const dp = { re: p2.re - p1.re, im: p2.im - p1.im }, dq = { re: q2.re - q1.re, im: q2.im - q1.im };
  const den = dp.re * dp.re + dp.im * dp.im;
  const a = { re: (dq.re * dp.re + dq.im * dp.im) / den, im: (dq.im * dp.re - dq.re * dp.im) / den };
  const map = (p: Vec2): Vec2 => {
    const z = toZ(p);
    return { x: a.re * z.re - a.im * z.im + q1.re - (a.re * p1.re - a.im * p1.im), y: a.re * z.im + a.im * z.re + q1.im - (a.re * p1.im + a.im * p1.re) };
  };
  return {
    rearAxle: rear, frontAxle: front,
    bb: map(G.bb), seatTop: map(G.seatTop), headTop: map(G.headTop), headBottom: map(G.headBottom),
    ssJoin, ttJoin: 0.04, ttHead: 0.15, dtHead: 0.18, forkBend: PRESETS[presetIdx].params.forkStyle === 'curved' ? -0.04 : 0,
  };
}

// ───────────── 색 기반 경계 보정 ─────────────

function labAt(wk: Work, x: number, y: number): [number, number, number] | null {
  const xi = Math.round(x), yi = Math.round(y);
  if (xi < 0 || yi < 0 || xi >= wk.w || yi >= wk.h) return null;
  const i = yi * wk.w + xi;
  const lin = (c: number) => (c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4);
  const r = lin(wk.sm[0][i]), g = lin(wk.sm[1][i]), b = lin(wk.sm[2][i]);
  const l = Math.cbrt(0.4122214708 * r + 0.5363325363 * g + 0.0514459929 * b);
  const m = Math.cbrt(0.2119034982 * r + 0.6806995451 * g + 0.1073969566 * b);
  const q = Math.cbrt(0.0883024619 * r + 0.2817188376 * g + 0.6299787005 * b);
  return [0.2104542553 * l + 0.793617785 * m - 0.0040720468 * q, 1.9779984951 * l - 2.428592205 * m + 0.4505937099 * q, 0.0259040371 * l + 0.7827717662 * m - 0.808675766 * q];
}

/** 메인 튜브 중심선을 따라 프레임 색 추정 (밝은 반사광·깊은 그림자 제외한 중앙값) */
function frameColor(wk: Work, lines: TubeDef[]): [number, number, number] | null {
  const samples: [number, number, number][] = [];
  for (const t of lines) {
    if (!['seat_tube', 'down_tube', 'top_tube'].includes(t.id)) continue;
    for (let i = 0; i < 24; i++) {
      const u = 0.2 + (0.6 * i) / 23;
      const c = labAt(wk, t.P.x + (t.Q.x - t.P.x) * u, t.P.y + (t.Q.y - t.P.y) * u);
      if (c) samples.push(c);
    }
  }
  if (samples.length < 10) return null;
  samples.sort((p, q) => p[0] - q[0]);
  const core = samples.slice(Math.floor(samples.length * 0.1), Math.ceil(samples.length * 0.7));
  const med = (k: number) => { const v = core.map((c) => c[k]).sort((p, q) => p - q); return v[Math.floor(v.length / 2)]; };
  return [med(0), med(1), med(2)];
}

/**
 * 튜브 경계를 색으로 다시 찾기: 중심선 샘플마다 양옆으로 훑어 프레임 색이 끝나는 지점.
 * 반사광 줄(짧게 끊기는 다른 색)은 건너뛰고, 위·아래를 따로 재서 중심 치우침까지 보정.
 * 신뢰할 만한 샘플이 부족하면 null (경계 강도 기반 결과 유지).
 */
function refineByColor(wk: Work, P: Vec2, Q: Vec2, rLo: number, rHi: number, fc: [number, number, number]) {
  const dx = Q.x - P.x, dy = Q.y - P.y, len = Math.hypot(dx, dy);
  if (len < 8) return null;
  const nx = -dy / len, ny = dx / len;
  const tol2 = 0.075 * 0.075;
  const isFrame = (c: [number, number, number] | null) => !!c && (c[0] - fc[0]) ** 2 * 0.15 + (c[1] - fc[1]) ** 2 + (c[2] - fc[2]) ** 2 < tol2;
  const dMax = rHi * 1.35;
  const scan = (cx: number, cy: number, sg: number): number | null => {
    let last = 0;
    for (let d = 0; d <= dMax; d += 0.5) {
      if (isFrame(labAt(wk, cx + nx * d * sg, cy + ny * d * sg))) { last = d; continue; }
      // 반사광·데칼 같은 짧은 끊김은 건너뜀 (튜브 반지름의 40% 이내에 프레임 색이 다시 나오면 계속)
      let resumed = false;
      for (let k = 0.5; k <= Math.max(3, rLo * 0.8) && d + k <= dMax; k += 0.5) {
        if (isFrame(labAt(wk, cx + nx * (d + k) * sg, cy + ny * (d + k) * sg))) { d += k; last = d; resumed = true; break; }
      }
      if (!resumed) return last + 0.5;
    }
    return null; // 끝까지 프레임 색 → 배경과 구분 불가
  };
  const rows: { t: number; a: number; b: number }[] = [];
  const N = 24;
  for (let i = 0; i < N; i++) {
    const t = 0.12 + (0.76 * i) / (N - 1);
    const cx = P.x + dx * t, cy = P.y + dy * t;
    // 중심이 반사광 위여도 되도록: 중심 ±r/2 안에 프레임 색이 하나라도 있어야 함
    let seed = false;
    for (let o = -rLo * 0.6; o <= rLo * 0.6; o += 0.5) if (isFrame(labAt(wk, cx + nx * o, cy + ny * o))) { seed = true; break; }
    if (!seed) continue;
    const a = scan(cx, cy, 1), b = scan(cx, cy, -1);
    if (a === null || b === null) continue;
    rows.push({ t, a, b });
  }
  if (rows.length < N * 0.4) return null;
  const med = (v: number[]) => { const x = v.slice().sort((p, q) => p - q); return x[Math.floor(x.length / 2)]; };
  const off = med(rows.map((r) => (r.a - r.b) / 2));
  const first = rows.filter((r) => r.t < 0.5), second = rows.filter((r) => r.t >= 0.5);
  const rad = (rs: typeof rows) => med(rs.map((r) => (r.a + r.b) / 2));
  const rm = rad(rows);
  if (rm < rLo * 0.6 || rm > rHi * 1.25) return null;
  // 테이퍼: 앞/뒤 절반의 중앙값을 t=0,1 로 외삽 (과한 테이퍼는 억제)
  let r0 = rm, r1 = rm;
  if (first.length >= 4 && second.length >= 4) {
    const ra = rad(first), rb = rad(second);
    const slope = (rb - ra) / 0.5;
    r0 = Math.max(rm * 0.6, rm - slope * 0.5); r1 = Math.min(rm * 1.6, rm + slope * 0.5);
  }
  return { off, r0, r1, nx, ny };
}

/** 관절점 → 최종 튜브 (테이퍼 반지름 추정, 원본 해상도) */
function buildResult(wk: Work, j: DetectedJoints, pxPerMm: number, fixedRadii?: Record<string, [number, number]>, fixedOffsets?: Record<string, Vec2>) {
  const inv = 1 / wk.f;
  const up = (p: Vec2): Vec2 => ({ x: p.x * inv, y: p.y * inv });
  const radii: Record<string, [number, number]> = {};
  const offsets: Record<string, Vec2> = {};
  const tubes: { id: string; segs: TubeSegment[] }[] = [];
  const lines = tubeLines(j);
  // 색 보정은 유채색 프레임에서만: 검정·흰색·회색은 반사광 때문에 밝기가 크게 변해 배경과 구분이 안 됨
  const fc0 = fixedRadii ? null : frameColor(wk, lines);
  const fc = fc0 && Math.hypot(fc0[1], fc0[2]) > 0.035 ? fc0 : null;
  for (const t of lines) {
    const base = t.id.split('#')[0];
    let r: [number, number];
    let P = t.P, Q = t.Q;
    if (fixedRadii?.[t.id]) {
      r = fixedRadii[t.id];
      const o = fixedOffsets?.[t.id];
      if (o) { P = { x: t.P.x + o.x * wk.f, y: t.P.y + o.y * wk.f }; Q = { x: t.Q.x + o.x * wk.f, y: t.Q.y + o.y * wk.f }; }
    } else {
      const rLo = (t.d[0] / 2) * pxPerMm, rHi = (t.d[1] / 2) * pxPerMm;
      const sc = tubeScore(wk, t.P, t.Q, rLo, rHi, true);
      r = [sc.r0 * inv, sc.r1 * inv];
      const ref = fc ? refineByColor(wk, t.P, t.Q, rLo, rHi, fc) : null;
      if (ref) {
        // 색 경계 결과 사용: 중심을 치우친 만큼 옮기고 바깥 경계까지 반지름
        P = { x: t.P.x + ref.nx * ref.off, y: t.P.y + ref.ny * ref.off };
        Q = { x: t.Q.x + ref.nx * ref.off, y: t.Q.y + ref.ny * ref.off };
        r = [ref.r0 * inv, ref.r1 * inv];
      }
      // 덜 덮으면 원래 색이 비쳐 더 눈에 띄므로 약간 여유
      r = [r[0] * 1.06, r[1] * 1.06];
    }
    radii[t.id] = r;
    offsets[t.id] = { x: (P.x - t.P.x) * inv, y: (P.y - t.P.y) * inv };
    const seg: TubeSegment = { p0: up(P), p1: up(Q), radius0: r[0], radius1: r[1] };
    const ex = tubes.find((x) => x.id === base);
    if (ex) ex.segs.push(seg); else tubes.push({ id: base, segs: [seg] });
  }
  joinForkSegments(tubes);
  const dt = Math.max(radii['down_tube'][0], radii['seat_tube'][0]);
  const bbR = fixedRadii?.['bb_shell']?.[0] ?? Math.max(dt * 1.1, 21 * pxPerMm * inv);
  radii['bb_shell'] = [bbR, bbR];
  const bb = up(j.bb);
  tubes.push({ id: 'bb_shell', segs: [{ p0: { x: bb.x - 1, y: bb.y }, p1: { x: bb.x + 1, y: bb.y }, radius0: bbR, radius1: bbR }] });
  const joints: DetectedJoints = {
    ...j, rearAxle: up(j.rearAxle), frontAxle: up(j.frontAxle), bb, seatTop: up(j.seatTop), headTop: up(j.headTop), headBottom: up(j.headBottom),
  };
  return { joints, radii, tubes, offsets };
}

/** 포크 두 구간의 이음매(위치·반지름) 맞추기 */
function joinForkSegments(tubes: { id: string; segs: TubeSegment[] }[]) {
  const fb = tubes.find((x) => x.id === 'fork_blades')?.segs;
  if (!fb || fb.length < 2) return;
  const m = (fb[0].radius1 + fb[1].radius0) / 2;
  fb[0].radius1 = m; fb[1].radius0 = m;
  const p = { x: (fb[0].p1.x + fb[1].p0.x) / 2, y: (fb[0].p1.y + fb[1].p0.y) / 2 };
  fb[0].p1 = p; fb[1].p0 = { ...p };
}

const scaleJoints = (j: DetectedJoints, f: number): DetectedJoints => {
  const sc = (p: Vec2) => ({ x: p.x * f, y: p.y * f });
  return { ...j, rearAxle: sc(j.rearAxle), frontAxle: sc(j.frontAxle), bb: sc(j.bb), seatTop: sc(j.seatTop), headTop: sc(j.headTop), headBottom: sc(j.headBottom) };
};

export function detectFrame(inp: DetectInput, onProgress?: (msg: string) => void, work?: Work): DetectResult {
  onProgress?.('경계선 계산 중…');
  const wk = work ?? prepare(inp);
  onProgress?.('바퀴 찾는 중…');
  const wheels = findWheels(wk);
  if (!wheels) return { ok: false, reason: '바퀴 두 개를 찾지 못했습니다. 바퀴가 모두 보이는 측면 사진이어야 합니다.' };
  const R = (wheels.rear.r + wheels.front.r) / 2;
  const pxPerMm = R / (inp.wheelDiameterMm / 2);
  onProgress?.('프레임 형태 맞추는 중…');
  let best: { joints: DetectedJoints; score: number; facing: 'right' | 'left'; preset: number } | null = null;
  for (const facing of ['right', 'left'] as const) {
    const rear = facing === 'right' ? wheels.rear.c : wheels.front.c;
    const front = facing === 'right' ? wheels.front.c : wheels.rear.c;
    for (let p = 0; p < PRESETS.length; p++) {
      // 일반 시트스테이 / 드롭 시트스테이 두 가지 출발점
      for (const ss of [0.07, 0.28]) {
        const j0 = templateJoints(rear, front, p, facing, ss);
        const r = descend(wk, j0, pxPerMm, R, { steps: [0.12, 0.06, 0.03, 0.015], prior: 0.6 });
        if (!best || r.score > best.score) best = { ...r, facing, preset: p };
      }
    }
  }
  if (!best) return { ok: false, reason: '프레임을 찾지 못했습니다.' };
  // 마무리 미세 조정 (바퀴 축은 원 검출 결과가 더 정확하므로 고정)
  const fin = descend(wk, best.joints, pxPerMm, R, { steps: [0.008], prior: 0.6 });
  const res = buildResult(wk, fin.joints, pxPerMm);
  const inv = 1 / wk.f;
  const sumW = tubeLines(fin.joints).reduce((a, t) => a + t.w, 0);
  return {
    ok: true,
    skeleton: {
      joints: res.joints, radii: res.radii, offsets: res.offsets, facing: best.facing,
      wheels: [wheels.rear, wheels.front].map((c) => ({ c: { x: c.c.x * inv, y: c.c.y * inv }, r: c.r * inv })),
    },
    tubes: res.tubes,
    scale: inp.wheelDiameterMm / (2 * R * inv),
    confidence: Math.max(0, Math.min(1, fin.score / sumW)),
    preset: PRESETS[best.preset].name,
  };
}

/**
 * 사람이 옮긴 골격에서 다시 맞추기.
 * snap=true: 옮긴 점(pinned)은 고정하고 나머지 점·접합 위치·굵기를 근처 경계에 맞춤.
 * snap=false: 점은 그대로, 튜브 굵기만 경계에서 다시 추정.
 */
export function snapSkeleton(wk: Work, sk: Skeleton, wheelDiameterMm: number, opts: { snap: boolean; pinned: PKey[]; keepRadii?: boolean }): { skeleton: Skeleton; tubes: { id: string; segs: TubeSegment[] }[] } {
  const f = wk.f;
  const R = (sk.wheels.length ? (sk.wheels[0].r + sk.wheels[sk.wheels.length - 1].r) / 2 : 340) * f;
  const pxPerMm = R / (wheelDiameterMm / 2);
  let j = scaleJoints(sk.joints, f);
  if (opts.snap) {
    j = descend(wk, j, pxPerMm, R, { steps: [0.02, 0.01, 0.005], prior: 2.5, fixed: opts.pinned }).joints;
  }
  const res = buildResult(wk, j, pxPerMm, opts.keepRadii ? sk.radii : undefined, opts.keepRadii ? sk.offsets : undefined);
  return { skeleton: { ...sk, joints: res.joints, radii: res.radii, offsets: res.offsets }, tubes: res.tubes };
}

/** 골격 → 튜브 (반지름 그대로, 작업 이미지 없이) */
export function skeletonTubes(sk: Skeleton): { id: string; segs: TubeSegment[] }[] {
  const tubes: { id: string; segs: TubeSegment[] }[] = [];
  for (const t of tubeLines(sk.joints)) {
    const r = sk.radii[t.id] ?? [10, 10];
    const o = sk.offsets?.[t.id] ?? { x: 0, y: 0 };
    const base = t.id.split('#')[0];
    const seg: TubeSegment = { p0: { x: t.P.x + o.x, y: t.P.y + o.y }, p1: { x: t.Q.x + o.x, y: t.Q.y + o.y }, radius0: r[0], radius1: r[1] };
    const ex = tubes.find((x) => x.id === base);
    if (ex) ex.segs.push(seg); else tubes.push({ id: base, segs: [seg] });
  }
  joinForkSegments(tubes);
  const bbR = sk.radii['bb_shell']?.[0] ?? 20;
  tubes.push({ id: 'bb_shell', segs: [{ p0: { x: sk.joints.bb.x - 1, y: sk.joints.bb.y }, p1: { x: sk.joints.bb.x + 1, y: sk.joints.bb.y }, radius0: bbR, radius1: bbR }] });
  return tubes;
}

export type { Work, PKey };
export { prepare };
