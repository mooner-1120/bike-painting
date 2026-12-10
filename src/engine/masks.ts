// MaskShape → 프레임 픽셀 단위 커버리지 (Float32Array, 길이 N)
import type { MaskStep } from '../types';
import type { CompiledFrame } from './compile';
import { mapPlacement, type RasterImage } from './decal';
import { hash2 } from './noise';
import type { DecalSource } from '../types';

export type SourceResolver = (src: DecalSource) => RasterImage | null;

export function partFlags(cf: CompiledFrame, parts: string[] | 'all'): Uint8Array {
  const f = new Uint8Array(cf.partIds.length);
  cf.partIds.forEach((id, i) => {
    if (parts === 'all') f[i] = id === 'exclude' ? 0 : 1;
    else f[i] = parts.includes(id) ? 1 : 0;
  });
  return f;
}

/** null = 아직 준비 안 된 소스(비동기 로드 중) */
export function rasterizeMask(cf: CompiledFrame, step: MaskStep, resolve: SourceResolver): Float32Array | null {
  const out = new Float32Array(cf.N);
  const sh = step.shape;
  const paper = step.edge === 'paper';
  const pxmm = 1 / cf.scale;
  const W = cf.width;

  if (sh.kind === 'stripe') {
    const pi = cf.partIds.indexOf(sh.part);
    if (pi < 0) return out;
    const a = (sh.angle * Math.PI) / 180;
    const ca = Math.cos(a), sa = Math.sin(a);
    const len = cf.partLen[pi];
    const half = sh.width / 2;
    const soft = paper ? 2.5 : 1; // px
    const count = Math.max(1, Math.round(sh.count || 1));
    const list = cf.partPixels[pi];
    for (let n = 0; n < list.length; n++) {
      const k = list[n];
      let best = 0;
      for (let c = 0; c < count; c++) {
        const s0 = sh.t * len + c * (sh.width + (sh.gap || 0));
        const dist = Math.abs((cf.s[k] - s0) * ca + cf.d[k] * sa);
        let edge = (half - dist) * pxmm;
        if (paper) edge += (hash2(cf.pix[k] % W, (cf.pix[k] / W) | 0, 7) - 0.5) * 1.6;
        const cv = Math.max(0, Math.min(1, edge / soft + 0.5));
        if (cv > best) best = cv;
      }
      out[k] = best;
    }
    return out;
  }

  const flags = partFlags(cf, step.parts);

  if (sh.kind === 'polygon') {
    if (sh.points.length < 3) return out;
    const pts = sh.points;
    const soft = paper ? 3 : 1;
    let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity;
    for (const p of pts) { x0 = Math.min(x0, p.x); y0 = Math.min(y0, p.y); x1 = Math.max(x1, p.x); y1 = Math.max(y1, p.y); }
    for (let k = 0; k < cf.N; k++) {
      if (!flags[cf.part[k]]) continue;
      const x = (cf.pix[k] % W) + 0.5, y = ((cf.pix[k] / W) | 0) + 0.5;
      if (x < x0 - soft || x > x1 + soft || y < y0 - soft || y > y1 + soft) continue;
      let inside = false, minD = Infinity;
      for (let i = 0, j = pts.length - 1; i < pts.length; j = i++) {
        const A = pts[i], B = pts[j];
        if ((A.y > y) !== (B.y > y) && x < ((B.x - A.x) * (y - A.y)) / (B.y - A.y) + A.x) inside = !inside;
        const dx = B.x - A.x, dy = B.y - A.y;
        const l2 = dx * dx + dy * dy || 1;
        let t = ((x - A.x) * dx + (y - A.y) * dy) / l2;
        t = t < 0 ? 0 : t > 1 ? 1 : t;
        const d = Math.hypot(x - A.x - dx * t, y - A.y - dy * t);
        if (d < minD) minD = d;
      }
      let sd = inside ? minD : -minD;
      if (paper) sd += (hash2(x | 0, y | 0, 11) - 0.5) * 1.5;
      out[k] = Math.max(0, Math.min(1, sd / soft + 0.5));
    }
    return out;
  }

  if (sh.kind === 'brush') {
    const soft = paper ? 2.5 : 1;
    for (const st of sh.strokes) {
      const pts = st.points;
      const r = st.radius;
      for (let i = 0; i < pts.length; i++) {
        const A = pts[i], B = pts[Math.min(pts.length - 1, i + 1)];
        const bx0 = Math.max(0, Math.floor(Math.min(A.x, B.x) - r - soft)), bx1 = Math.min(W - 1, Math.ceil(Math.max(A.x, B.x) + r + soft));
        const by0 = Math.max(0, Math.floor(Math.min(A.y, B.y) - r - soft)), by1 = Math.min(cf.height - 1, Math.ceil(Math.max(A.y, B.y) + r + soft));
        const dx = B.x - A.x, dy = B.y - A.y, l2 = dx * dx + dy * dy;
        for (let y = by0; y <= by1; y++) {
          for (let x = bx0; x <= bx1; x++) {
            const k = cf.grid[y * W + x];
            if (k < 0 || !flags[cf.part[k]]) continue;
            let t = l2 ? ((x + 0.5 - A.x) * dx + (y + 0.5 - A.y) * dy) / l2 : 0;
            t = t < 0 ? 0 : t > 1 ? 1 : t;
            const d = Math.hypot(x + 0.5 - A.x - dx * t, y + 0.5 - A.y - dy * t);
            const cv = Math.max(0, Math.min(1, (r - d) / soft + 0.5));
            if (cv > out[k]) out[k] = cv;
          }
        }
      }
    }
    return out;
  }

  // 데칼(글자·SVG·이미지) 모양 마스크 (리버스 레터링, 로고 마스킹)
  const img = resolve(sh.source);
  if (!img) return null;
  const mode = sh.source.kind === 'text' ? 'alpha' : sh.maskMode ?? 'alpha';
  mapPlacement(cf, sh.placement, img, (k, r, g, b, a) => {
    if (!flags[cf.part[k]] && sh.placement.anchor.part !== cf.partIds[cf.part[k]]) return;
    let c = a;
    if (mode !== 'alpha') {
      // 배경이 있는 이미지: 밝기로 모양을 정함 (가장자리는 부드럽게)
      const lum = (0.299 * r + 0.587 * g + 0.114 * b) / 255;
      const v = mode === 'dark' ? 1 - lum : lum;
      c = a * Math.max(0, Math.min(1, (v - 0.35) / 0.3));
    }
    if (c > out[k]) out[k] = c;
  });
  return out;
}
