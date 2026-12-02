// 모드 B/C 공통: 클릭 영역 채우기 · 브러시 · 축 추정
import type { TubeSegment, Vec2 } from '../../types';
import { rasterShapes } from '../../engine/raster';
import { byteToLin, linearToOklab } from '../../engine/color';

/** 어두운 선 → 1 (투명 픽셀은 배경) */
export function binarizeLines(img: ImageData, threshold = 0.55): Uint8Array {
  const { width: W, height: H, data } = img;
  const out = new Uint8Array(W * H);
  for (let i = 0; i < W * H; i++) {
    const a = data[i * 4 + 3] / 255;
    const l = (0.299 * data[i * 4] + 0.587 * data[i * 4 + 1] + 0.114 * data[i * 4 + 2]) / 255;
    const lum = l * a + (1 - a); // 투명은 흰색 취급
    out[i] = lum < threshold ? 1 : 0;
  }
  return out;
}

function morph(src: Uint8Array, W: number, H: number, dilate: boolean): Uint8Array {
  const out = new Uint8Array(W * H);
  for (let y = 0; y < H; y++) {
    for (let x = 0; x < W; x++) {
      const i = y * W + x;
      let v = src[i];
      if (dilate ? !v : v) {
        const l = x > 0 ? src[i - 1] : src[i], r = x < W - 1 ? src[i + 1] : src[i];
        const u = y > 0 ? src[i - W] : src[i], d = y < H - 1 ? src[i + W] : src[i];
        v = dilate ? (l | r | u | d) : (l & r & u & d);
      }
      out[i] = v;
    }
  }
  return out;
}

export function dilate(m: Uint8Array, W: number, H: number, n: number) { let r = m; for (let i = 0; i < n; i++) r = morph(r, W, H, true); return r; }
export function erode(m: Uint8Array, W: number, H: number, n: number) { let r = m; for (let i = 0; i < n; i++) r = morph(r, W, H, false); return r; }

/** 영역용 모폴로지 닫기 (구멍·가는 틈 메우기) */
export function closing(m: Uint8Array, W: number, H: number, n: number): Uint8Array {
  return n > 0 ? erode(dilate(m, W, H, n), W, H, n) : m;
}

/**
 * 도면 선 틈 메우기 (계획서 6장): 선을 n px 굵게(dilate) 해서 장벽으로 사용.
 * 1px 선의 틈은 closing 으로는 막히지 않으므로 dilate 를 쓴다 → 약 2n px 틈까지 막힘.
 * 채운 영역은 growIntoLines(…, n + 1) 로 원래 선 중심까지 되돌려 확장한다.
 */
export function closeGaps(lines: Uint8Array, W: number, H: number, n: number): Uint8Array {
  return n > 0 ? dilate(lines, W, H, n) : lines;
}

/** 장벽(1) 안쪽 영역 플러드필. 이미지 테두리에 닿으면 배경으로 보고 null */
export function floodRegion(barrier: Uint8Array, W: number, H: number, sx: number, sy: number, rejectBorder = true): Uint8Array | null {
  const out = new Uint8Array(W * H);
  const start = sy * W + sx;
  if (barrier[start]) return null;
  const stack = new Int32Array(W * H);
  let sp = 0;
  stack[sp++] = start; out[start] = 1;
  let touches = false;
  while (sp) {
    const i = stack[--sp];
    const x = i % W, y = (i / W) | 0;
    if (x === 0 || y === 0 || x === W - 1 || y === H - 1) touches = true;
    if (x > 0 && !out[i - 1] && !barrier[i - 1]) { out[i - 1] = 1; stack[sp++] = i - 1; }
    if (x < W - 1 && !out[i + 1] && !barrier[i + 1]) { out[i + 1] = 1; stack[sp++] = i + 1; }
    if (y > 0 && !out[i - W] && !barrier[i - W]) { out[i - W] = 1; stack[sp++] = i - W; }
    if (y < H - 1 && !out[i + W] && !barrier[i + W]) { out[i + W] = 1; stack[sp++] = i + W; }
  }
  if (touches && rejectBorder) return null;
  return out;
}

/** 영역을 선 안쪽까지 확장 (선 픽셀로만 성장) */
export function growIntoLines(region: Uint8Array, lines: Uint8Array, W: number, H: number, n: number): Uint8Array {
  let r = region;
  for (let i = 0; i < n; i++) {
    const d = morph(r, W, H, true);
    for (let j = 0; j < d.length; j++) if (d[j] && !r[j] && !lines[j]) d[j] = 0;
    r = d;
  }
  return r;
}

/** 사진용 마술봉: OKLab 거리 기준 연결 영역 */
export function magicWand(img: ImageData, sx: number, sy: number, tol: number, maxR = Infinity): Uint8Array {
  const { width: W, height: H, data } = img;
  const lab = (i: number) => linearToOklab(byteToLin(data[i * 4]), byteToLin(data[i * 4 + 1]), byteToLin(data[i * 4 + 2]));
  const out = new Uint8Array(W * H);
  const seen = new Uint8Array(W * H);
  const start = sy * W + sx;
  const s = lab(start);
  const stack = new Int32Array(W * H);
  let sp = 0;
  stack[sp++] = start; seen[start] = 1;
  const t2 = tol * tol;
  const edge2 = (tol * 0.45) ** 2;
  const r2 = maxR * maxR;
  while (sp) {
    const i = stack[--sp];
    const c = lab(i);
    out[i] = 1;
    const x = i % W, y = (i / W) | 0;
    const nb = [x > 0 ? i - 1 : -1, x < W - 1 ? i + 1 : -1, y > 0 ? i - W : -1, y < H - 1 ? i + W : -1];
    for (const j of nb) {
      if (j < 0 || seen[j]) continue;
      const jx = j % W - sx, jy = ((j / W) | 0) - sy;
      if (jx * jx + jy * jy > r2) continue;
      const n = lab(j);
      // 튜브는 음영 때문에 밝기가 크게 변하므로 밝기 차이 가중치를 낮춤
      const ds = (n[0] - s[0]) ** 2 * 0.45 + (n[1] - s[1]) ** 2 + (n[2] - s[2]) ** 2;
      const dn = (n[0] - c[0]) ** 2 + (n[1] - c[1]) ** 2 + (n[2] - c[2]) ** 2;
      if (ds < t2 && dn < edge2) { seen[j] = 1; stack[sp++] = j; }
    }
  }
  return out;
}

/** 마술봉 결과 보정: 하이라이트 줄·구멍 메우기(닫기) 후, 느슨한 색 조건으로 가장자리 최대 4px 확장 */
export function refineWand(region: Uint8Array, img: ImageData, sx: number, sy: number, tol: number): Uint8Array {
  const { width: W, height: H, data } = img;
  let r = closing(region, W, H, 3);
  const lab = (i: number) => linearToOklab(byteToLin(data[i * 4]), byteToLin(data[i * 4 + 1]), byteToLin(data[i * 4 + 2]));
  const s = lab(sy * W + sx);
  const loose = (tol * 3) ** 2;
  for (let pass = 0; pass < 4; pass++) {
    const d = dilate(r, W, H, 1);
    for (let i = 0; i < d.length; i++) {
      if (!d[i] || r[i]) continue;
      const c = lab(i);
      // 어두운 가장자리(AO)와 밝은 반사는 밝기 차이를 덜 엄격하게
      const ds = (c[0] - s[0]) ** 2 * 0.15 + (c[1] - s[1]) ** 2 + (c[2] - s[2]) ** 2;
      if (ds > loose) d[i] = 0;
    }
    r = d;
  }
  return r;
}

export function circleHasAny(mask: Uint8Array, W: number, H: number, cx: number, cy: number, r: number): boolean {
  const x0 = Math.max(0, Math.floor(cx - r)), x1 = Math.min(W - 1, Math.ceil(cx + r));
  const y0 = Math.max(0, Math.floor(cy - r)), y1 = Math.min(H - 1, Math.ceil(cy + r));
  for (let y = y0; y <= y1; y++)
    for (let x = x0; x <= x1; x++)
      if (mask[y * W + x] && (x + 0.5 - cx) ** 2 + (y + 0.5 - cy) ** 2 <= r * r) return true;
  return false;
}

export function paintCircle(mask: Uint8Array, W: number, H: number, cx: number, cy: number, r: number, value: number) {
  const x0 = Math.max(0, Math.floor(cx - r)), x1 = Math.min(W - 1, Math.ceil(cx + r));
  const y0 = Math.max(0, Math.floor(cy - r)), y1 = Math.min(H - 1, Math.ceil(cy + r));
  for (let y = y0; y <= y1; y++)
    for (let x = x0; x <= x1; x++)
      if ((x + 0.5 - cx) ** 2 + (y + 0.5 - cy) ** 2 <= r * r) mask[y * W + x] = value;
}

/** 마스크 픽셀 PCA → 주축 + 폭(반지름). 앞/뒤 1/3 구간 폭으로 테이퍼 반영 */
export function estimateAxis(mask: Uint8Array, W: number, H: number): TubeSegment[] {
  let n = 0, mx = 0, my = 0;
  for (let i = 0; i < mask.length; i++) if (mask[i]) { n++; mx += i % W; my += (i / W) | 0; }
  if (n < 20) return [];
  mx /= n; my /= n;
  let sxx = 0, syy = 0, sxy = 0;
  for (let i = 0; i < mask.length; i++) {
    if (!mask[i]) continue;
    const dx = (i % W) - mx, dy = ((i / W) | 0) - my;
    sxx += dx * dx; syy += dy * dy; sxy += dx * dy;
  }
  const ang = 0.5 * Math.atan2(2 * sxy, sxx - syy);
  const ux = Math.cos(ang), uy = Math.sin(ang);
  const along: number[] = [], perp: number[] = [];
  for (let i = 0; i < mask.length; i++) {
    if (!mask[i]) continue;
    const dx = (i % W) + 0.5 - mx, dy = ((i / W) | 0) + 0.5 - my;
    along.push(dx * ux + dy * uy);
    perp.push(Math.abs(-dx * uy + dy * ux));
  }
  const sorted = along.slice().sort((a, b) => a - b);
  const a0 = sorted[Math.floor(sorted.length * 0.01)], a1 = sorted[Math.floor(sorted.length * 0.99)];
  const third = (a1 - a0) / 3;
  const rAt = (lo: number, hi: number) => {
    const v: number[] = [];
    for (let i = 0; i < along.length; i++) if (along[i] >= lo && along[i] <= hi) v.push(perp[i]);
    if (!v.length) return 1;
    v.sort((a, b) => a - b);
    return Math.max(1, v[Math.floor(v.length * 0.95)]);
  };
  const r0 = rAt(a0, a0 + third), r1 = rAt(a1 - third, a1);
  // 원형(BB 쉘 등)에 가까우면 짧은 축
  return [{
    p0: { x: mx + ux * (a0 + Math.min(r0, third)), y: my + uy * (a0 + Math.min(r0, third)) },
    p1: { x: mx + ux * (a1 - Math.min(r1, third)), y: my + uy * (a1 - Math.min(r1, third)) },
    radius0: r0, radius1: r1,
  }];
}

/** 마스크 RLE 직렬화 (프로젝트 저장용) */
export function encodeRLE(mask: Uint8Array): string {
  const runs: number[] = [];
  let cur = 0, len = 0;
  for (let i = 0; i < mask.length; i++) {
    const v = mask[i] ? 1 : 0;
    if (v === cur) len++;
    else { runs.push(len); cur = v; len = 1; }
  }
  runs.push(len);
  return runs.join(',');
}
export function decodeRLE(s: string, size: number): Uint8Array {
  const out = new Uint8Array(size);
  let pos = 0, v = 0;
  for (const part of s.split(',')) {
    const n = parseInt(part, 10) || 0;
    if (v) out.fill(255, pos, Math.min(size, pos + n));
    pos += n; v ^= 1;
  }
  return out;
}

/**
 * 튜브 라인 도구: 튜브 양 끝 두 점 → 수직 방향으로 경계를 찾아 폭(중앙값)을 추정한 캡슐 마스크.
 * 사진: 중심색과 크게 다른 픽셀에서 멈춤 / 도면: 선 픽셀(barrier)에서 멈춤.
 * 검은 프레임이 검은 타이어와 겹쳐도 중앙값이라 폭이 안정적이다.
 */
export function tubeFromLine(
  img: ImageData, a: Vec2, b: Vec2, opts: { tol: number; barrier?: Uint8Array | null; maxR?: number },
): { mask: Uint8Array; seg: TubeSegment } | null {
  const { width: W, height: H, data } = img;
  const dx = b.x - a.x, dy = b.y - a.y, len = Math.hypot(dx, dy);
  if (len < 6) return null;
  const ux = dx / len, uy = dy / len, nx = -uy, ny = ux;
  const maxR = opts.maxR ?? 140;
  const lab = (x: number, y: number) => {
    const i = (Math.round(y) * W + Math.round(x)) * 4;
    return linearToOklab(byteToLin(data[i]), byteToLin(data[i + 1]), byteToLin(data[i + 2]));
  };
  const inside = (x: number, y: number) => x >= 0 && y >= 0 && x < W - 1 && y < H - 1;
  const stop2 = (opts.tol * 2.5) ** 2;
  const scan = (cx: number, cy: number, sgn: number): number | null => {
    const c = lab(cx, cy);
    const far = (p: number[]) => (p[0] - c[0]) ** 2 * 0.25 + (p[1] - c[1]) ** 2 + (p[2] - c[2]) ** 2 > stop2;
    for (let d = 1; d <= maxR; d++) {
      const x = cx + nx * d * sgn, y = cy + ny * d * sgn;
      if (!inside(x, y)) return d;
      if (opts.barrier) { if (opts.barrier[Math.round(y) * W + Math.round(x)]) return d; continue; }
      if (far(lab(x, y))) {
        // 얇은 반사광 줄(하이라이트)은 건너뜀: 몇 px 안에 원래 표면색이 다시 나오면 계속
        let resumes = false;
        for (let k = 1; k <= 8 && d + k <= maxR; k++) {
          const x2 = cx + nx * (d + k) * sgn, y2 = cy + ny * (d + k) * sgn;
          if (!inside(x2, y2)) break;
          if (!far(lab(x2, y2))) { resumes = true; d += k; break; }
        }
        if (!resumes) return d - 0.5;
      }
    }
    return null;
  };
  const L: number[] = [], R: number[] = [];
  const n = 31;
  for (let i = 0; i < n; i++) {
    const t = 0.08 + (0.84 * i) / (n - 1);
    const cx = a.x + dx * t, cy = a.y + dy * t;
    if (!inside(cx, cy)) continue;
    const l = scan(cx, cy, 1), r = scan(cx, cy, -1);
    if (l !== null) L.push(l);
    if (r !== null) R.push(r);
  }
  if (L.length < 4 || R.length < 4) return null;
  const med = (v: number[]) => { const s = v.slice().sort((p, q) => p - q); return s[Math.floor(s.length / 2)]; };
  const hl = med(L), hr = med(R);
  const radius = (hl + hr) / 2 + (opts.barrier ? 1 : 0.5);
  const off = (hl - hr) / 2;
  const seg: TubeSegment = {
    p0: { x: a.x + nx * off, y: a.y + ny * off },
    p1: { x: b.x + nx * off, y: b.y + ny * off },
    radius0: radius, radius1: radius,
  };
  const am = rasterShapes([{ kind: 'capsule', seg }], W, H);
  const mask = new Uint8Array(W * H);
  for (let y = 0; y < am.h; y++)
    for (let x = 0; x < am.w; x++)
      if (am.data[y * am.w + x] >= 128) mask[(am.y0 + y) * W + am.x0 + x] = 1;
  return { mask, seg };
}
