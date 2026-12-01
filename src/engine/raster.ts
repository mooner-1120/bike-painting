// 순수 TS 래스터라이저 (캔버스 의존 없음 → Vitest에서 동작)
import type { AlphaMask, TubeSegment, Vec2 } from '../types';

export type Shape =
  | { kind: 'capsule'; seg: TubeSegment }
  | { kind: 'circle'; c: Vec2; r: number }
  | { kind: 'polygon'; points: Vec2[] };

function shapeBounds(sh: Shape) {
  if (sh.kind === 'capsule') {
    const r = Math.max(sh.seg.radius0, sh.seg.radius1);
    return {
      x0: Math.min(sh.seg.p0.x, sh.seg.p1.x) - r, y0: Math.min(sh.seg.p0.y, sh.seg.p1.y) - r,
      x1: Math.max(sh.seg.p0.x, sh.seg.p1.x) + r, y1: Math.max(sh.seg.p0.y, sh.seg.p1.y) + r,
    };
  }
  if (sh.kind === 'circle') return { x0: sh.c.x - sh.r, y0: sh.c.y - sh.r, x1: sh.c.x + sh.r, y1: sh.c.y + sh.r };
  const xs = sh.points.map((p) => p.x), ys = sh.points.map((p) => p.y);
  return { x0: Math.min(...xs), y0: Math.min(...ys), x1: Math.max(...xs), y1: Math.max(...ys) };
}

/** 부호 있는 거리 → 커버리지 (내부 +) */
export function capsuleCoverage(seg: TubeSegment, x: number, y: number): number {
  const dx = seg.p1.x - seg.p0.x, dy = seg.p1.y - seg.p0.y;
  const len2 = dx * dx + dy * dy || 1;
  let t = ((x - seg.p0.x) * dx + (y - seg.p0.y) * dy) / len2;
  t = t < 0 ? 0 : t > 1 ? 1 : t;
  const r = seg.radius0 + (seg.radius1 - seg.radius0) * t;
  const dist = Math.hypot(x - seg.p0.x - dx * t, y - seg.p0.y - dy * t);
  const c = r - dist + 0.5;
  return c < 0 ? 0 : c > 1 ? 1 : c;
}

/** 점-다각형: 내부 여부 + 가장 가까운 변까지 거리 */
export function polygonSigned(points: Vec2[], x: number, y: number): number {
  let inside = false, minD = Infinity;
  for (let i = 0, j = points.length - 1; i < points.length; j = i++) {
    const a = points[i], b = points[j];
    if ((a.y > y) !== (b.y > y) && x < ((b.x - a.x) * (y - a.y)) / (b.y - a.y) + a.x) inside = !inside;
    const dx = b.x - a.x, dy = b.y - a.y;
    const l2 = dx * dx + dy * dy || 1;
    let t = ((x - a.x) * dx + (y - a.y) * dy) / l2;
    t = t < 0 ? 0 : t > 1 ? 1 : t;
    const d = Math.hypot(x - a.x - dx * t, y - a.y - dy * t);
    if (d < minD) minD = d;
  }
  return inside ? minD : -minD;
}

function coverage(sh: Shape, x: number, y: number): number {
  if (sh.kind === 'capsule') return capsuleCoverage(sh.seg, x, y);
  if (sh.kind === 'circle') {
    const c = sh.r - Math.hypot(x - sh.c.x, y - sh.c.y) + 0.5;
    return c < 0 ? 0 : c > 1 ? 1 : c;
  }
  const c = polygonSigned(sh.points, x, y) + 0.5;
  return c < 0 ? 0 : c > 1 ? 1 : c;
}

/** 여러 도형의 합집합 마스크 (픽셀 중심 샘플, 1px AA) */
export function rasterShapes(shapes: Shape[], W: number, H: number): AlphaMask {
  if (!shapes.length) return { x0: 0, y0: 0, w: 0, h: 0, data: new Uint8Array(0) };
  let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity;
  const bs = shapes.map(shapeBounds);
  for (const b of bs) { x0 = Math.min(x0, b.x0); y0 = Math.min(y0, b.y0); x1 = Math.max(x1, b.x1); y1 = Math.max(y1, b.y1); }
  x0 = Math.max(0, Math.floor(x0) - 1); y0 = Math.max(0, Math.floor(y0) - 1);
  x1 = Math.min(W - 1, Math.ceil(x1) + 1); y1 = Math.min(H - 1, Math.ceil(y1) + 1);
  const w = Math.max(0, x1 - x0 + 1), h = Math.max(0, y1 - y0 + 1);
  const data = new Uint8Array(w * h);
  shapes.forEach((sh, si) => {
    const b = bs[si];
    const sx0 = Math.max(x0, Math.floor(b.x0) - 1), sx1 = Math.min(x1, Math.ceil(b.x1) + 1);
    const sy0 = Math.max(y0, Math.floor(b.y0) - 1), sy1 = Math.min(y1, Math.ceil(b.y1) + 1);
    for (let y = sy0; y <= sy1; y++) {
      for (let x = sx0; x <= sx1; x++) {
        const c = coverage(sh, x + 0.5, y + 0.5);
        if (c <= 0) continue;
        const i = (y - y0) * w + (x - x0);
        const v = Math.round(c * 255);
        if (v > data[i]) data[i] = v;
      }
    }
  });
  return { x0, y0, w, h, data };
}

/** 전체 캔버스 크기 Uint8 마스크 → AlphaMask (bbox로 잘라냄) */
export function fullMaskToAlpha(mask: Uint8Array, W: number, H: number): AlphaMask {
  let x0 = W, y0 = H, x1 = -1, y1 = -1;
  for (let y = 0; y < H; y++) {
    const row = y * W;
    for (let x = 0; x < W; x++) {
      if (mask[row + x]) {
        if (x < x0) x0 = x; if (x > x1) x1 = x;
        if (y < y0) y0 = y; if (y > y1) y1 = y;
      }
    }
  }
  if (x1 < 0) return { x0: 0, y0: 0, w: 0, h: 0, data: new Uint8Array(0) };
  const w = x1 - x0 + 1, h = y1 - y0 + 1;
  const data = new Uint8Array(w * h);
  for (let y = 0; y < h; y++) data.set(mask.subarray((y0 + y) * W + x0, (y0 + y) * W + x0 + w), y * w);
  return { x0, y0, w, h, data };
}
