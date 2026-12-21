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
  /** 튜브 휨: 곡선 가운데가 직선에서 벗어난 정도 (튜브 길이 대비, 왼쪽 법선 방향 +) */
  bends?: Partial<Record<BendTube, number>>;
}

/** 휠 수 있는 튜브 (포크는 forkBend 로 따로) */
export type NOff = number | [number, number];
const offPair = (o: NOff | undefined): [number, number] => (o === undefined ? [0, 0] : typeof o === 'number' ? [o, o] : o);

export const BEND_TUBES = ['seat_tube', 'down_tube', 'top_tube', 'seat_stays', 'chain_stays'] as const;
export type BendTube = (typeof BEND_TUBES)[number];

/** 자동 맞추기 결과를 사람이 고칠 수 있게 보관하는 골격 (원본 해상도 px) */
export interface Skeleton {
  joints: DetectedJoints;
  /** 튜브별 [시작 반지름, 끝 반지름] px */
  radii: Record<string, [number, number]>;
  /** (이전 형식) 색 경계 보정으로 옮긴 튜브 중심선 이동량 px */
  offsets?: Record<string, Vec2>;
  /**
   * 중심선을 옮긴 거리 px (각 구간의 왼쪽 법선 방향) — 곡선을 다시 휘어도 유지됨.
   * 숫자 = 튜브 전체 같은 값, [시작, 끝] = 끝마다 다름 (한쪽 가장자리만 손으로 옮긴 경우)
   */
  noff?: Record<string, NOff>;
  /** r = 세로 반지름(실제 바퀴 크기), rx = 가로 반지름(비스듬히 찍힌 정도) */
  wheels: { c: Vec2; r: number; rx?: number }[];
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

interface Circle { c: Vec2; r: number; rx?: number; score: number }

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
  return { rear: refineWheel(wk, l), front: refineWheel(wk, rgt) };
}

/**
 * 바퀴 보정: 중심·세로 반지름·가로/세로 비율(약간 비스듬히 찍으면 세로로 긴 타원)을 함께 찾는다.
 * 각 후보 타원에서 "둘레 각도 중 경계가 있는 비율(지지도)"을 반지름별로 재고,
 * 거의 한 바퀴 내내 경계가 있는(최고 지지도의 80% 이상) 고리 중 가장 바깥 = 타이어 외곽.
 * 벽돌 줄눈·돌·길 가장자리처럼 일부 각도에만 걸치는 바깥 무늬는 지지도가 낮아 걸러진다.
 */
function refineWheel(wk: Work, c0: Circle): Circle {
  const { w, h, gx, gy, norm } = wk;
  const A = 120;
  const thr = norm * 0.3;
  const cosA = new Float32Array(A), sinA = new Float32Array(A);
  for (let k = 0; k < A; k++) { cosA[k] = Math.cos((k / A) * Math.PI * 2); sinA[k] = Math.sin((k / A) * Math.PI * 2); }
  const R0 = c0.r;
  let best = { score: -1, c: c0.c, r: R0, rx: R0 };
  const rMin = Math.round(R0 * 0.6), rMax = Math.round(R0 * 1.35);
  for (const asp of [1, 0.94, 0.88, 0.82]) {
    for (let oy = -2; oy <= 2; oy++) for (let ox = -2; ox <= 2; ox++) {
      const cx = c0.c.x + ox * R0 * 0.02, cy = c0.c.y + oy * R0 * 0.02;
      const prof: number[] = [];
      for (let r = rMin; r <= rMax; r++) {
        let hit = 0, tot = 0;
        for (let k = 0; k < A; k++) {
          const x = Math.round(cx + cosA[k] * r * asp), y = Math.round(cy + sinA[k] * r);
          if (x < 1 || y < 1 || x >= w - 1 || y >= h - 1) continue;
          tot++;
          // 타원 법선 방향 경계 강도
          const nx = cosA[k] / asp, ny = sinA[k], nl = Math.hypot(nx, ny);
          const i = y * w + x;
          if (Math.abs(gx[i] * nx + gy[i] * ny) / nl > thr) hit++;
        }
        prof.push(tot > A * 0.5 ? hit / tot : 0);
      }
      const mx = Math.max(...prof);
      // 가장 바깥의 '거의 한 바퀴' 고리 (지역 최대)
      let ri = -1;
      for (let i = prof.length - 2; i >= 1; i--) {
        if (prof[i] >= mx * 0.8 && prof[i] >= prof[i - 1] && prof[i] >= prof[i + 1]) { ri = i; break; }
      }
      if (ri < 0) continue;
      // 약간 원형 선호 (비슷하면 원)
      const score = mx + (asp === 1 ? 0.01 : 0) + prof[ri] * 0.2;
      if (score > best.score) best = { score, c: { x: cx, y: cy }, r: rMin + ri, rx: (rMin + ri) * asp };
    }
  }
  return { c: best.c, r: best.r, rx: best.rx, score: c0.score };
}

/**
 * 체인링 찾기: 예상 BB 근처에서 작은 원(바퀴 반지름의 0.2~0.45배)을 찾는다. 체인링 중심 = BB(크랭크 축).
 * BB 주변은 크랭크·체인링에 가려 튜브 경계만으로는 위치가 흔들리기 때문.
 * 원이 뚜렷하지 않으면(비구동계 쪽 사진 등) null.
 */
// 실제 사진 31장의 체인링 지지도 0.78~0.99, 체인링 없는 그림의 가짜 원 0.64
const CHAINRING_SUPPORT = 0.75;

export function findChainring(wk: Work, approx: Vec2, R: number, debug?: (support: number, r: number) => void): Vec2 | null {
  const { w, h, gx, gy, mag, norm } = wk;
  const win = R * 0.6;
  const x0 = Math.max(2, Math.floor(approx.x - win * 1.6)), x1 = Math.min(w - 3, Math.ceil(approx.x + win * 1.6));
  const y0 = Math.max(2, Math.floor(approx.y - win * 1.6)), y1 = Math.min(h - 3, Math.ceil(approx.y + win * 1.6));
  const edges: number[] = [];
  for (let y = y0; y <= y1; y++) for (let x = x0; x <= x1; x++) if (mag[y * w + x] > norm * 0.35) edges.push(y * w + x);
  if (edges.length < 30) return null;
  const bw = x1 - x0 + 1, bh = y1 - y0 + 1;
  const acc = new Uint16Array(bw * bh);
  let best = { s: 0, x: 0, y: 0, r: 0 };
  for (let r = Math.round(R * 0.2); r <= Math.round(R * 0.45); r += 1) {
    acc.fill(0);
    for (const i of edges) {
      const m = mag[i], ux = gx[i] / m, uy = gy[i] / m;
      const x = i % w, y = (i / w) | 0;
      for (const sg of [1, -1]) {
        const cx = Math.round(x + ux * r * sg) - x0, cy = Math.round(y + uy * r * sg) - y0;
        if (cx < 0 || cy < 0 || cx >= bw || cy >= bh) continue;
        acc[cy * bw + cx]++;
      }
    }
    for (let y = 1; y < bh - 1; y++) for (let x = 1; x < bw - 1; x++) {
      const gxw = x + x0, gyw = y + y0;
      if (Math.hypot(gxw - approx.x, gyw - approx.y) > win) continue;
      const i = y * bw + x;
      const v = acc[i - bw - 1] + acc[i - bw] + acc[i - bw + 1] + acc[i - 1] + acc[i] + acc[i + 1] + acc[i + bw - 1] + acc[i + bw] + acc[i + bw + 1];
      const sc = v / (2 * Math.PI * r);
      if (sc > best.s) best = { s: sc, x: gxw, y: gyw, r };
    }
  }
  if (!best.r) return null;
  // 확인: 그 원 둘레의 대부분에 경계가 있어야 함
  let hit = 0, tot = 0;
  for (let k = 0; k < 90; k++) {
    const a = (k / 90) * Math.PI * 2;
    const x = Math.round(best.x + Math.cos(a) * best.r), y = Math.round(best.y + Math.sin(a) * best.r);
    if (x < 1 || y < 1 || x >= w - 1 || y >= h - 1) continue;
    tot++;
    let ok = false;
    for (let dr = -1; dr <= 1 && !ok; dr++) {
      const xx = Math.round(best.x + Math.cos(a) * (best.r + dr)), yy = Math.round(best.y + Math.sin(a) * (best.r + dr));
      const i = yy * w + xx;
      if (Math.abs(gx[i] * Math.cos(a) + gy[i] * Math.sin(a)) > norm * 0.3) ok = true;
    }
    if (ok) hit++;
  }
  debug?.(tot ? hit / tot : 0, best.r);
  // 반지름이 탐색 하한에 걸리면 체인링이 아니라 작은 곡선을 잡은 것
  if (best.r <= Math.round(R * 0.2) + 1) return null;
  return tot && hit / tot > CHAINRING_SUPPORT ? { x: best.x, y: best.y } : null;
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
function tubeScore(wk: Work, P: Vec2, Q: Vec2, rLo: number, rHi: number, taper = false, N = 18): { s: number; r0: number; r1: number } {
  const dx = Q.x - P.x, dy = Q.y - P.y, len = Math.hypot(dx, dy);
  if (len < 4) return { s: 0, r0: rLo, r1: rLo };
  const nx = -dy / len, ny = dx / len;
  const steps = 7;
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

/**
 * 튜브 한 구간. 곧은 튜브는 구간 1개(key = id), 휜 튜브는 2차 베지어를 4구간으로(key = 튜브 id, f0~f1 = 튜브 안 위치).
 * 굵기·중심 보정은 key 단위로 저장한다.
 */
interface TubeDef { id: string; key: string; f0: number; f1: number; P: Vec2; Q: Vec2; d: [number, number]; w: number; n?: number }

const CURVE_SEGS = 4;

/** 직선 P→Q 의 왼쪽 법선 */
function leftNormal(P: Vec2, Q: Vec2) {
  const dx = Q.x - P.x, dy = Q.y - P.y, len = Math.hypot(dx, dy) || 1;
  return { nx: -dy / len, ny: dx / len, len };
}

/** 휜 튜브의 가운데 점 (관절점 보정 핸들 위치) */
export function bendMid(P: Vec2, Q: Vec2, bend: number): Vec2 {
  const { nx, ny, len } = leftNormal(P, Q);
  return { x: (P.x + Q.x) / 2 + nx * bend * len, y: (P.y + Q.y) / 2 + ny * bend * len };
}

function curveDefs(id: string, P: Vec2, Q: Vec2, d: [number, number], w: number, bend: number): TubeDef[] {
  if (Math.abs(bend) < 0.004) return [{ id, key: id, f0: 0, f1: 1, P, Q, d, w }];
  const { nx, ny, len } = leftNormal(P, Q);
  // 2차 베지어: 제어점을 가운데에서 2·bend·len 만큼 → 곡선 가운데가 bend·len 만큼 벗어남
  const C = { x: (P.x + Q.x) / 2 + nx * 2 * bend * len, y: (P.y + Q.y) / 2 + ny * 2 * bend * len };
  const at = (t: number) => ({
    x: (1 - t) * (1 - t) * P.x + 2 * (1 - t) * t * C.x + t * t * Q.x,
    y: (1 - t) * (1 - t) * P.y + 2 * (1 - t) * t * C.y + t * t * Q.y,
  });
  const out: TubeDef[] = [];
  for (let k = 0; k < CURVE_SEGS; k++) {
    out.push({ id: `${id}#c${k}`, key: id, f0: k / CURVE_SEGS, f1: (k + 1) / CURVE_SEGS, P: at(k / CURVE_SEGS), Q: at((k + 1) / CURVE_SEGS), d, w: w / CURVE_SEGS, n: 8 });
  }
  return out;
}

/** 휠 수 있는 튜브의 양 끝 (곡선 시작·끝) */
export function baseLine(j0: DetectedJoints, id: BendTube): { P: Vec2; Q: Vec2 } {
  const j = { ...j0, ttHead: j0.ttHead ?? 0.12, dtHead: j0.dtHead ?? 0.15 };
  switch (id) {
    case 'chain_stays': return { P: j.rearAxle, Q: j.bb };
    case 'seat_stays': return { P: j.rearAxle, Q: lerp(j.seatTop, j.bb, j.ssJoin) };
    case 'seat_tube': return { P: j.bb, Q: j.seatTop };
    case 'top_tube': return { P: lerp(j.seatTop, j.bb, j.ttJoin), Q: lerp(j.headTop, j.headBottom, j.ttHead) };
    case 'down_tube': return { P: j.bb, Q: lerp(j.headBottom, j.headTop, j.dtHead) };
  }
}

/**
 * 자동 맞추기에서 허용하는 최대 휨. 시트튜브·스테이는 실제로 흔히 휘지만(에어로·클래식),
 * 탑·다운튜브는 드물고 에어로 튜브의 넓어지는 모양을 휨으로 착각하기 쉬워 자동으로는 휘지 않음.
 * 손으로는(관절점 보정의 흰 점) 모든 튜브를 ±0.2 까지.
 */
const BEND_LIMIT: Record<BendTube, number> = { seat_tube: 0.12, seat_stays: 0.12, chain_stays: 0.1, top_tube: 0, down_tube: 0 };

const TUBE_D: Record<BendTube, { d: [number, number]; w: number }> = {
  chain_stays: { d: [12, 32], w: 0.5 },
  seat_stays: { d: [10, 28], w: 0.6 },
  seat_tube: { d: [24, 46], w: 1 },
  top_tube: { d: [20, 64], w: 1 },
  down_tube: { d: [26, 90], w: 1 },
};

/** 관절점 → 튜브 구간들 (좌표계 무관). 포크는 휨을 반영해 두 구간 */
export function tubeLines(j0: DetectedJoints): TubeDef[] {
  const j = { ...j0, ttHead: j0.ttHead ?? 0.12, dtHead: j0.dtHead ?? 0.15 };
  const forkTop = lerp(j.headBottom, j.headTop, -0.12);
  const fdx = j.frontAxle.x - forkTop.x, fdy = j.frontAxle.y - forkTop.y, fl = Math.hypot(fdx, fdy) || 1;
  const fwd = j.frontAxle.x >= j.rearAxle.x ? 1 : -1;
  let nx = -fdy / fl, ny = fdx / fl;
  if (nx * fwd < 0) { nx = -nx; ny = -ny; }
  const forkMid = { x: forkTop.x + fdx * 0.55 + nx * j.forkBend * fl, y: forkTop.y + fdy * 0.55 + ny * j.forkBend * fl };
  const out: TubeDef[] = [];
  for (const id of BEND_TUBES) {
    const { P, Q } = baseLine(j, id);
    out.push(...curveDefs(id, P, Q, TUBE_D[id].d, TUBE_D[id].w, j.bends?.[id] ?? 0));
  }
  out.push(
    { id: 'head_tube', key: 'head_tube', f0: 0, f1: 1, P: j.headBottom, Q: j.headTop, d: [30, 70], w: 0.7 },
    { id: 'fork_blades', key: 'fork_blades', f0: 0, f1: 1, P: forkTop, Q: forkMid, d: [16, 48], w: 0.4 },
    { id: 'fork_blades#2', key: 'fork_blades#2', f0: 0, f1: 1, P: forkMid, Q: j.frontAxle, d: [12, 44], w: 0.4 },
  );
  return out;
}

type PKey = 'bb' | 'seatTop' | 'headTop' | 'headBottom' | 'rearAxle' | 'frontAxle';

function totalScore(wk: Work, j: DetectedJoints, j0: DetectedJoints, pxPerMm: number, R: number, prior: number) {
  let s = 0;
  for (const t of tubeLines(j)) s += tubeScore(wk, t.P, t.Q, (t.d[0] / 2) * pxPerMm, (t.d[1] / 2) * pxPerMm, false, t.n ?? 18).s * t.w;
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
  // 곧은 튜브가 괜히 휘지 않도록 휨에 약한 벌점
  for (const id of BEND_TUBES) pen += 0.3 * ((j.bends?.[id] ?? 0) / 0.12) ** 2;
  return s - prior * pen;
}

/** 좌표 하강: 관절점(2D) + 접합 위치·포크 휨(1D) */
function descend(wk: Work, j0: DetectedJoints, pxPerMm: number, R: number, opts: { steps: number[]; prior: number; fixed?: PKey[]; moveAxles?: boolean; bends?: boolean }) {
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
      if (opts.bends !== false) {
        for (const id of BEND_TUBES) {
          if (!BEND_LIMIT[id]) continue;
          const d = 0.03 * Math.max(0.25, stepK / 0.06);
          for (const sg of [1, -1]) {
            const lim = BEND_LIMIT[id];
            const v = Math.max(-lim, Math.min(lim, (j.bends?.[id] ?? 0) + sg * d));
            const cand = { ...j, bends: { ...j.bends, [id]: v } };
            const s = totalScore(wk, cand, j0, pxPerMm, R, opts.prior);
            if (s > cur + 1e-6) { cur = s; j.bends = cand.bends; improved = true; }
          }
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

/**
 * 프레임 색 추정: 메인 튜브(시트·다운·탑) 중심선 주변(단면 ±0.5r)을 샘플링해
 * 색상(hue) 히스토그램(채도 가중)의 최빈 묶음 = 프레임 색. 데칼·배경·반사광은 소수라 밀려난다.
 * 유채색 묶음이 충분하지 않으면 무채색 프레임으로 보고 null.
 */
function frameColor(wk: Work, lines: TubeDef[], pxPerMm: number): [number, number, number] | null {
  const samples: [number, number, number][] = [];
  for (const t of lines) {
    if (!['seat_tube', 'down_tube', 'top_tube'].includes(t.key)) continue;
    const dx = t.Q.x - t.P.x, dy = t.Q.y - t.P.y, len = Math.hypot(dx, dy) || 1;
    const nx = -dy / len, ny = dx / len;
    const r = (t.d[0] / 2) * pxPerMm;
    for (let i = 0; i < 30; i++) {
      const u = 0.15 + (0.7 * i) / 29;
      for (const o of [-0.5, -0.25, 0, 0.25, 0.5]) {
        const c = labAt(wk, t.P.x + dx * u + nx * r * o, t.P.y + dy * u + ny * r * o);
        if (c) samples.push(c);
      }
    }
  }
  if (samples.length < 30) return null;
  const B = 24;
  const hist = new Float32Array(B);
  const binOf = (c: number[]) => Math.floor(((Math.atan2(c[2], c[1]) + Math.PI) / (2 * Math.PI)) * B) % B;
  let chromatic = 0;
  for (const c of samples) {
    const C = Math.hypot(c[1], c[2]);
    if (C < 0.03 || c[0] < 0.08 || c[0] > 0.97) continue;
    chromatic++;
    hist[binOf(c)] += C;
  }
  // 흰·은색 프레임에 비친 하늘빛 정도로는 유채색 프레임으로 보지 않음
  if (chromatic < samples.length * 0.45) return null;
  // 이웃 칸 합으로 최빈 묶음
  let bestB = 0, bestV = -1;
  for (let k = 0; k < B; k++) {
    const v = hist[k] + 0.5 * (hist[(k + 1) % B] + hist[(k + B - 1) % B]);
    if (v > bestV) { bestV = v; bestB = k; }
  }
  const pick = samples.filter((c) => {
    const C = Math.hypot(c[1], c[2]);
    if (C < 0.03) return false;
    const d = Math.abs(binOf(c) - bestB);
    return Math.min(d, B - d) <= 1;
  });
  if (pick.length < 15) return null;
  const med = (k: number) => { const v = pick.map((c) => c[k]).sort((p, q) => p - q); return v[Math.floor(v.length / 2)]; };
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
  // 메탈릭·유광 튜브는 빛 받는 면(밝은 파랑)과 그늘 면(어두운 남색)의 밝기·채도 차이가 크다.
  // 그래서 밝기는 넓게 허용하고 '색상(hue)'이 같은지로 판정 (초록 잎·회색 길은 색상이 달라 걸러짐)
  const fHue = Math.atan2(fc[2], fc[1]), fC = Math.hypot(fc[1], fc[2]);
  const isFrame = (c: [number, number, number] | null) => {
    if (!c) return false;
    if ((c[0] - fc[0]) ** 2 * 0.15 + (c[1] - fc[1]) ** 2 + (c[2] - fc[2]) ** 2 < tol2) return true;
    const C = Math.hypot(c[1], c[2]);
    // 푸른빛 아스팔트·그늘 같은 약한 채도는 제외
    if (C < Math.max(0.035, fC * 0.45) || c[0] < 0.08 || c[0] > 0.97) return false;
    let dh = Math.abs(Math.atan2(c[2], c[1]) - fHue);
    if (dh > Math.PI) dh = 2 * Math.PI - dh;
    return dh < 0.45;
  };
  const dMax = rHi * 1.35;
  const scan = (cx: number, cy: number, sg: number): number | null => {
    let last = 0;
    for (let d = 0; d <= dMax; d += 0.5) {
      if (isFrame(labAt(wk, cx + nx * d * sg, cy + ny * d * sg))) { last = d; continue; }
      // 반사광·데칼 글자 같은 끊김은 건너뜀 (튜브 최대 반지름 안에 프레임 색이 다시 나오면 계속)
      let resumed = false;
      for (let k = 0.5; k <= Math.max(3, rHi * 0.6) && d + k <= dMax; k += 0.5) {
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
  if (first.length >= 6 && second.length >= 6) {
    const ra = rad(first), rb = rad(second);
    // 앞뒤 차이가 너무 크면 데칼·부품 때문에 잘못 잰 것 → 일정한 굵기
    if (Math.abs(rb - ra) / rm < 0.35) {
      const slope = (rb - ra) / 0.5;
      r0 = rm - slope * 0.5; r1 = rm + slope * 0.5;
    }
  }
  return { off, r0, r1, nx, ny };
}

const median = (v: number[]) => { const x = v.slice().sort((p, q) => p - q); return x[Math.floor(x.length / 2)]; };

/** 튜브 구간들 → 원본 해상도 TubeSegment (key 별 반지름 [시작, 끝] 을 f 로 보간, 중심 보정은 법선 방향) */
function segmentsFromDefs(
  lines: TubeDef[], scale: number,
  radiusOf: (key: string) => [number, number],
  shiftOf: (t: TubeDef, f: number) => Vec2,
): { id: string; segs: TubeSegment[] }[] {
  const tubes: { id: string; segs: TubeSegment[] }[] = [];
  for (const t of lines) {
    const r = radiusOf(t.key);
    const s0 = shiftOf(t, t.f0), s1 = shiftOf(t, t.f1);
    const seg: TubeSegment = {
      p0: { x: t.P.x * scale + s0.x, y: t.P.y * scale + s0.y },
      p1: { x: t.Q.x * scale + s1.x, y: t.Q.y * scale + s1.y },
      radius0: r[0] + (r[1] - r[0]) * t.f0, radius1: r[0] + (r[1] - r[0]) * t.f1,
    };
    const base = t.key.split('#')[0];
    const ex = tubes.find((x) => x.id === base);
    if (ex) ex.segs.push(seg); else tubes.push({ id: base, segs: [seg] });
  }
  joinForkSegments(tubes);
  return tubes;
}

/** 법선 방향 중심 이동 (f 위치에서 [시작,끝] 보간) */
function normalShift(t: TubeDef, off: NOff | undefined, f: number): Vec2 {
  const [o0, o1] = offPair(off);
  const o = o0 + (o1 - o0) * f;
  const { nx, ny } = leftNormal(t.P, t.Q);
  return { x: nx * o, y: ny * o };
}

/** 관절점 → 최종 튜브 (반지름·중심 보정 추정, 원본 해상도) */
function buildResult(wk: Work, j: DetectedJoints, pxPerMm: number, fixedRadii?: Record<string, [number, number]>, fixedNoff?: Record<string, NOff>, legacyOffsets?: Record<string, Vec2>) {
  const inv = 1 / wk.f;
  const up = (p: Vec2): Vec2 => ({ x: p.x * inv, y: p.y * inv });
  const radii: Record<string, [number, number]> = {};
  const noff: Record<string, NOff> = {};
  const lines = tubeLines(j);
  // 색 보정은 유채색 프레임에서만: 검정·흰색·회색은 반사광 때문에 밝기가 크게 변해 배경과 구분이 안 됨
  const fc0 = fixedRadii ? null : frameColor(wk, lines, pxPerMm);
  const fc = fc0 && Math.hypot(fc0[1], fc0[2]) > 0.045 ? fc0 : null;
  const keys = Array.from(new Set(lines.map((t) => t.key)));
  for (const key of keys) {
    const group = lines.filter((t) => t.key === key);
    if (fixedRadii?.[key]) { radii[key] = fixedRadii[key]; noff[key] = fixedNoff?.[key] ?? 0; continue; }
    const subs = group.map((t) => {
      const rLo = (t.d[0] / 2) * pxPerMm, rHi = (t.d[1] / 2) * pxPerMm;
      const ref = fc ? refineByColor(wk, t.P, t.Q, rLo, rHi, fc) : null;
      if (ref) return { a: ref.r0, b: ref.r1, off: ref.off, ref: true };
      const sc = tubeScore(wk, t.P, t.Q, rLo, rHi, group.length === 1);
      return { a: sc.r0, b: sc.r1, off: 0, ref: false };
    });
    let r0: number, r1: number, off: number;
    if (subs.length === 1) { r0 = subs[0].a; r1 = subs[0].b; off = subs[0].off; }
    else {
      // 휜 튜브: 구간별 결과를 모아 앞·뒤 반지름과 하나의 중심 보정값으로
      const rs = subs.map((x) => (x.a + x.b) / 2);
      const m = median(rs);
      r0 = rs[0]; r1 = rs[rs.length - 1];
      if (Math.abs(r1 - r0) / m > 0.35) { r0 = m; r1 = m; }
      const offs = subs.filter((x) => x.ref).map((x) => x.off);
      off = offs.length ? median(offs) : 0;
    }
    // 덜 덮으면 원래 색이 비쳐 더 눈에 띄므로 약간 여유
    radii[key] = [r0 * inv * 1.06, r1 * inv * 1.06];
    noff[key] = off * inv;
  }
  const tubes = segmentsFromDefs(lines, inv, (k) => radii[k] ?? [10, 10], (t, f) => {
    const lo = legacyOffsets?.[t.key];
    if (lo && fixedNoff?.[t.key] === undefined) return lo;
    return normalShift(t, noff[t.key], f);
  });
  const dt = Math.max(radii['down_tube'][0], radii['seat_tube'][0]);
  const bbR = fixedRadii?.['bb_shell']?.[0] ?? Math.max(dt * 1.1, 21 * pxPerMm * inv);
  radii['bb_shell'] = [bbR, bbR];
  const bb = up(j.bb);
  tubes.push({ id: 'bb_shell', segs: [{ p0: { x: bb.x - 1, y: bb.y }, p1: { x: bb.x + 1, y: bb.y }, radius0: bbR, radius1: bbR }] });
  const joints: DetectedJoints = {
    ...j, rearAxle: up(j.rearAxle), frontAxle: up(j.frontAxle), bb, seatTop: up(j.seatTop), headTop: up(j.headTop), headBottom: up(j.headBottom),
  };
  return { joints, radii, tubes, noff };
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
  let best: { joints: DetectedJoints; score: number; facing: 'right' | 'left'; preset: number; ring: boolean } | null = null;
  for (const facing of ['right', 'left'] as const) {
    const rear = facing === 'right' ? wheels.rear.c : wheels.front.c;
    const front = facing === 'right' ? wheels.front.c : wheels.rear.c;
    // 체인링(= BB) 찾기: 프리셋들의 BB 예상 위치 평균 근처에서
    const bbGuess = PRESETS.map((_, p) => templateJoints(rear, front, p, facing, 0.07).bb)
      .reduce((a, b) => ({ x: a.x + b.x / PRESETS.length, y: a.y + b.y / PRESETS.length }), { x: 0, y: 0 });
    const ring = findChainring(wk, bbGuess, R);
    for (let p = 0; p < PRESETS.length; p++) {
      // 일반 시트스테이 / 드롭 시트스테이 두 가지 출발점
      for (const ss of [0.07, 0.28]) {
        const j0 = templateJoints(rear, front, p, facing, ss);
        if (ring) j0.bb = ring;
        const r = descend(wk, j0, pxPerMm, R, { steps: [0.12, 0.06, 0.03, 0.015], prior: 0.6, fixed: ring ? ['bb'] : undefined });
        if (!best || r.score > best.score) best = { ...r, facing, preset: p, ring: !!ring };
      }
    }
  }
  if (!best) return { ok: false, reason: '프레임을 찾지 못했습니다.' };
  // 마무리 미세 조정 (바퀴 축은 원 검출 결과가 더 정확하므로 고정)
  const fin = descend(wk, best.joints, pxPerMm, R, { steps: [0.008], prior: 0.6, fixed: best.ring ? ['bb'] : undefined });
  const res = buildResult(wk, fin.joints, pxPerMm);
  const inv = 1 / wk.f;
  const sumW = tubeLines(fin.joints).reduce((a, t) => a + t.w, 0);
  return {
    ok: true,
    skeleton: {
      joints: res.joints, radii: res.radii, noff: res.noff, facing: best.facing,
      wheels: [wheels.rear, wheels.front].map((c) => ({ c: { x: c.c.x * inv, y: c.c.y * inv }, r: c.r * inv, rx: (c.rx ?? c.r) * inv })),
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
export function snapSkeleton(wk: Work, sk: Skeleton, wheelDiameterMm: number, opts: { snap: boolean; pinned: PKey[]; keepRadii?: boolean; bends?: boolean }): { skeleton: Skeleton; tubes: { id: string; segs: TubeSegment[] }[] } {
  const f = wk.f;
  const R = (sk.wheels.length ? (sk.wheels[0].r + sk.wheels[sk.wheels.length - 1].r) / 2 : 340) * f;
  const pxPerMm = R / (wheelDiameterMm / 2);
  let j = scaleJoints(sk.joints, f);
  if (opts.snap) {
    j = descend(wk, j, pxPerMm, R, { steps: [0.02, 0.01, 0.005], prior: 2.5, fixed: opts.pinned, bends: opts.bends }).joints;
  }
  const res = buildResult(wk, j, pxPerMm, opts.keepRadii ? sk.radii : undefined, opts.keepRadii ? sk.noff ?? {} : undefined, opts.keepRadii ? sk.offsets : undefined);
  return { skeleton: { ...sk, joints: res.joints, radii: res.radii, noff: res.noff, offsets: undefined }, tubes: res.tubes };
}

/** 골격 → 튜브 (반지름 그대로, 작업 이미지 없이) */
export function skeletonTubes(sk: Skeleton): { id: string; segs: TubeSegment[] }[] {
  const tubes = segmentsFromDefs(tubeLines(sk.joints), 1, (k) => sk.radii[k] ?? [10, 10], (t, f) => {
    if (sk.noff) return normalShift(t, sk.noff[t.key], f);
    return sk.offsets?.[t.key] ?? { x: 0, y: 0 };
  });
  const bbR = sk.radii['bb_shell']?.[0] ?? 20;
  tubes.push({ id: 'bb_shell', segs: [{ p0: { x: sk.joints.bb.x - 1, y: sk.joints.bb.y }, p1: { x: sk.joints.bb.x + 1, y: sk.joints.bb.y }, radius0: bbR, radius1: bbR }] });
  return tubes;
}

/** 가장자리 손잡이를 둘 위치 (튜브 안 비율) */
export const EDGE_F: [number, number] = [0.2, 0.8];

/** 골격 튜브(key)의 f 위치 정보: 중심선 점, 왼쪽 법선, 반지름, 중심 이동 (원본 해상도 px) */
export function tubeFrame(sk: Skeleton, key: string, f: number): { pt: Vec2; nx: number; ny: number; r: number; o: number } | null {
  const defs = tubeLines(sk.joints).filter((t) => t.key === key);
  if (!defs.length) return null;
  const d = defs.find((t) => f >= t.f0 && f <= t.f1) ?? defs[defs.length - 1];
  const u = (f - d.f0) / (d.f1 - d.f0 || 1);
  const { nx, ny } = leftNormal(d.P, d.Q);
  const r = sk.radii[key] ?? [10, 10];
  const [o0, o1] = sk.noff ? offPair(sk.noff[key]) : [0, 0];
  return { pt: { x: d.P.x + (d.Q.x - d.P.x) * u, y: d.P.y + (d.Q.y - d.P.y) * u }, nx, ny, r: r[0] + (r[1] - r[0]) * f, o: o0 + (o1 - o0) * f };
}

/** 가장자리 손잡이 위치: side +1 = 왼쪽 법선 쪽, -1 = 반대쪽 */
export function edgePoint(sk: Skeleton, key: string, f: number, side: 1 | -1): Vec2 | null {
  const fr = tubeFrame(sk, key, f);
  if (!fr) return null;
  const d = fr.o + side * fr.r;
  return { x: fr.pt.x + fr.nx * d, y: fr.pt.y + fr.ny * d };
}

/**
 * 한쪽 가장자리만 옮기기 (반대쪽 가장자리와 다른 끝은 그대로).
 * f 위치의 가장자리를 마우스 위치로 → 그 위치의 반지름·중심 이동을 다시 계산하고,
 * 두 손잡이 위치(EDGE_F) 값으로 튜브 시작·끝 값을 선형으로 다시 정한다.
 */
export function setTubeEdge(sk: Skeleton, key: string, f: number, side: 1 | -1, w: Vec2): void {
  const at = (ff: number) => tubeFrame(sk, key, ff)!;
  const [fa, fb] = EDGE_F;
  const A = at(fa), B = at(fb);
  if (!A || !B) return;
  const cur = f === fa ? A : B;
  const dMouse = (w.x - cur.pt.x) * cur.nx + (w.y - cur.pt.y) * cur.ny;
  const other = cur.o - side * cur.r; // 반대쪽 가장자리 (고정)
  let rNew = Math.abs(dMouse - other) / 2;
  rNew = Math.max(1, rNew);
  const oNew = (dMouse + other) / 2;
  const vals = { ra: A.r, rb: B.r, oa: A.o, ob: B.o };
  if (f === fa) { vals.ra = rNew; vals.oa = oNew; } else { vals.rb = rNew; vals.ob = oNew; }
  const k = (fb - fa);
  const lin = (va: number, vb: number): [number, number] => [va - ((vb - va) * fa) / k, vb + ((vb - va) * (1 - fb)) / k];
  const [r0, r1] = lin(vals.ra, vals.rb);
  sk.radii = { ...sk.radii, [key]: [Math.max(1, r0), Math.max(1, r1)] };
  sk.noff = { ...(sk.noff ?? {}), [key]: lin(vals.oa, vals.ob) };
}

/** 가장자리를 손볼 수 있는 튜브(key) */
export const EDGE_KEYS = ['top_tube', 'down_tube', 'seat_tube', 'head_tube', 'seat_stays', 'chain_stays', 'fork_blades', 'fork_blades#2'];

export type { Work, PKey };
export { prepare };

/**
 * 탑튜브 접합 비율의 최솟값: 이보다 작으면 탑튜브 윗면이 시트튜브 끝보다 위로 튀어나옴.
 * (경륜 프레임처럼 시트튜브 끝과 탑튜브 윗면이 맞붙는 '플러시' 위치가 이 값)
 */
export function minTtJoin(sk: Skeleton): number {
  const j = sk.joints;
  const ux = j.seatTop.x - j.bb.x, uy = j.seatTop.y - j.bb.y, st = Math.hypot(ux, uy) || 1;
  const { P, Q } = baseLine(j, 'top_tube');
  const vx = Q.x - P.x, vy = Q.y - P.y, vl = Math.hypot(vx, vy) || 1;
  const sin = Math.abs(ux * vy - uy * vx) / (st * vl);
  const r = sk.radii['top_tube']?.[0] ?? 0;
  return Math.min(0.5, r / Math.max(0.2, sin) / st);
}

/** 시트튜브 끝을 탑튜브 윗면에 맞붙이기 (탑튜브는 그대로, 시트튜브 끝만 축을 따라 이동) */
export function flushSeatTop(sk: Skeleton): Skeleton {
  const out: Skeleton = structuredClone(sk);
  const j = out.joints;
  const J = lerp(j.seatTop, j.bb, j.ttJoin);
  const ux = j.seatTop.x - j.bb.x, uy = j.seatTop.y - j.bb.y, st = Math.hypot(ux, uy) || 1;
  const { P, Q } = baseLine(j, 'top_tube');
  const vx = Q.x - P.x, vy = Q.y - P.y, vl = Math.hypot(vx, vy) || 1;
  const sin = Math.max(0.2, Math.abs(ux * vy - uy * vx) / (st * vl));
  const d = (out.radii['top_tube']?.[0] ?? 0) / sin;
  j.seatTop = { x: J.x + (ux / st) * d, y: J.y + (uy / st) * d };
  const nl = Math.hypot(j.seatTop.x - j.bb.x, j.seatTop.y - j.bb.y) || 1;
  const keepSs = lerp(sk.joints.seatTop, sk.joints.bb, sk.joints.ssJoin);
  j.ttJoin = d / nl;
  j.ssJoin = Math.max(0, Math.min(0.7, ((keepSs.x - j.seatTop.x) * (j.bb.x - j.seatTop.x) + (keepSs.y - j.seatTop.y) * (j.bb.y - j.seatTop.y)) / (nl * nl)));
  return out;
}
