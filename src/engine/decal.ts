// 데칼/글자 마스크 배치: 화면 픽셀 → 튜브 축 좌표 → (곡면 감김 역변환) → 데칼 이미지 좌표.
// 계획서의 메시 워프 대신 픽셀 단위 역매핑을 사용한다 (결과는 동일, 구현이 단순).
import type { DecalPlacement } from '../types';
import { axisPoint, type CompiledFrame } from './compile';

export interface RasterImage { w: number; h: number; data: Uint8ClampedArray }

export type DecalSampleFn = (k: number, r: number, g: number, b: number, a: number) => void;

export function mapPlacement(cf: CompiledFrame, pl: DecalPlacement, img: RasterImage, cb: DecalSampleFn) {
  const pi = cf.partIds.indexOf(pl.anchor.part);
  if (pi < 0 || !img.w || !img.h) return;
  const widthMm = Math.max(1, pl.widthMm);
  const heightMm = (widthMm * img.h) / img.w;
  const rot = (pl.rotation * Math.PI) / 180;
  const cs = Math.cos(rot), sn = Math.sin(rot);
  const list = cf.partPixels[pi];
  const hasAxis = cf.partAxis[pi].length > 0;
  const align = pl.alignToTube && hasAxis;
  const s0 = pl.anchor.t * cf.partLen[pi];
  const anchor = align ? null : axisPoint(cf, pi, pl.anchor.t, pl.anchor.offset);
  const wrap = Math.max(0, Math.min(1, pl.wrap));
  const W = cf.width;
  const { data, w: iw, h: ih } = img;

  for (let n = 0; n < list.length; n++) {
    const k = list[n];
    let x: number, y: number;
    if (align) {
      x = cf.s[k] - s0;
      const dd = cf.d[k];
      let dflat = dd;
      if (wrap > 0) {
        const rr = cf.r[k];
        const ratio = Math.max(-1, Math.min(1, dd / rr));
        dflat = dd + (rr * Math.asin(ratio) - dd) * wrap;
      }
      y = dflat - pl.anchor.offset;
    } else {
      if (!anchor) return;
      const px = cf.pix[k] % W, py = (cf.pix[k] / W) | 0;
      x = (px + 0.5 - anchor.p.x) * cf.scale;
      y = -(py + 0.5 - anchor.p.y) * cf.scale;
    }
    const xr = x * cs + y * sn;
    const yr = -x * sn + y * cs;
    let uu = xr / widthMm + 0.5;
    const vv = 0.5 - yr / heightMm;
    if (uu < 0 || uu >= 1 || vv < 0 || vv >= 1) continue;
    if (pl.flip) uu = 1 - uu;
    // 쌍선형 샘플
    const fx = uu * iw - 0.5, fy = vv * ih - 0.5;
    const x0 = Math.max(0, Math.floor(fx)), y0 = Math.max(0, Math.floor(fy));
    const x1 = Math.min(iw - 1, x0 + 1), y1 = Math.min(ih - 1, y0 + 1);
    const tx = Math.max(0, fx - x0), ty = Math.max(0, fy - y0);
    const i00 = (y0 * iw + x0) * 4, i10 = (y0 * iw + x1) * 4, i01 = (y1 * iw + x0) * 4, i11 = (y1 * iw + x1) * 4;
    const w00 = (1 - tx) * (1 - ty) * data[i00 + 3], w10 = tx * (1 - ty) * data[i10 + 3];
    const w01 = (1 - tx) * ty * data[i01 + 3], w11 = tx * ty * data[i11 + 3];
    const aw = w00 + w10 + w01 + w11;
    if (aw <= 0.5) continue;
    const r = (data[i00] * w00 + data[i10] * w10 + data[i01] * w01 + data[i11] * w11) / aw;
    const g = (data[i00 + 1] * w00 + data[i10 + 1] * w10 + data[i01 + 1] * w01 + data[i11 + 1] * w11) / aw;
    const b = (data[i00 + 2] * w00 + data[i10 + 2] * w10 + data[i01 + 2] * w01 + data[i11 + 2] * w11) / aw;
    cb(k, r, g, b, aw / 255);
  }
}
