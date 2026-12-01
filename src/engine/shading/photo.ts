// 사진 음영 (모드 C) — 원본 밝기 구조를 유지한 채 목표색으로 재매핑 (계획서 2.5 / 6장)
import type { ClearFinish, Finish } from '../../types';
import { linearToOklab, oklabToLinear } from '../color';
import type { PhotoStats } from '../compile';

const RANGE: Record<ClearFinish, number> = { gloss: 0.38, satin: 0.3, matte: 0.22 };
const HL_KEEP: Record<ClearFinish, number> = { gloss: 1, satin: 0.55, matte: 0.15 };

export function shadePhoto(
  L: number, st: PhotoStats,
  r: number, g: number, b: number,
  finish: Finish, sheen: ClearFinish,
  flake: number, flakeOn: boolean,
  pearl: [number, number, number] | null,
  out: number[],
): void {
  if (finish === 'pearl' && pearl) {
    const t = Math.max(0, Math.min(1, (st.p50 - L) / (st.p50 - st.p5 + 0.02))) * 0.7;
    r += (pearl[0] - r) * t; g += (pearl[1] - g) * t; b += (pearl[2] - b) * t;
  }
  const [Lt, at, bt] = linearToOklab(Math.max(0, r), Math.max(0, g), Math.max(0, b));
  let range = RANGE[sheen];
  if (finish === 'metallic' || finish === 'chrome') range *= 1.25;
  const spread = st.p95 - st.p5 + 0.02;
  let Ln = Lt + ((L - st.p50) / spread) * range;
  // 강한 반사(상위 퍼센타일)는 원래 밝기 유지 + 채도 감소
  const h = Math.max(0, Math.min(1, (L - st.p95) / (st.p99 - st.p95 + 0.01)));
  const keep = h * HL_KEEP[sheen];
  Ln = Ln + (Math.max(Ln, L) - Ln) * keep;
  let chroma = 1 - keep * 0.85;
  if (finish === 'chrome' || finish === 'raw') chroma *= 0.3;
  Ln = Math.max(0.02, Math.min(0.99, Ln));
  const c = oklabToLinear(Ln, at * chroma, bt * chroma);
  out[0] = Math.max(0, c[0]); out[1] = Math.max(0, c[1]); out[2] = Math.max(0, c[2]);
  if (flakeOn) {
    const amp = (flake > 0.82 ? (flake - 0.82) * 4 : 0) * (0.3 + Math.max(0, L - st.p50) * 2);
    out[0] += amp; out[1] += amp; out[2] += amp;
  }
}
