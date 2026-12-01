// 가상 튜브 음영 (모드 A/B) — 계획서 2.5절
import type { ClearFinish, Finish } from '../../types';

export interface Sheen { w: number; strength: number; env: number }
export const SHEEN: Record<ClearFinish, Sheen> = {
  gloss: { w: 0.006, strength: 1.15, env: 0.32 },
  satin: { w: 0.05, strength: 0.3, env: 0.1 },
  matte: { w: 0.35, strength: 0.06, env: 0 },
};

/** 클리어 없이 도료 자체의 기본 광택 */
export function defaultSheen(f: Finish): ClearFinish {
  if (f === 'candy') return 'gloss';
  return 'satin';
}

const HL_POS = 0.42; // 하이라이트 띠 위치 (u)

/** 반사 환경: u(-1 그림자쪽 ~ 1 광원쪽) → 선형 RGB 밝기 */
export function envColor(u: number, out: number[]): void {
  const sky = Math.max(0, Math.min(1, (u - 0.05) / 0.55));
  const skyS = sky * sky * (3 - 2 * sky);
  const horizon = Math.exp(-((u - 0.06) * (u - 0.06)) / 0.003);
  const ground = u < 0.06 ? 0.55 + 0.45 * (u + 1) / 1.06 : 0;
  out[0] = (0.78 * skyS + 0.3 * ground * 0.75) * (1 - 0.85 * horizon);
  out[1] = (0.86 * skyS + 0.3 * ground * 0.62) * (1 - 0.85 * horizon);
  out[2] = (1.0 * skyS + 0.3 * ground * 0.5) * (1 - 0.85 * horizon);
}

export interface ShadeInput {
  u: number; q: number;
  r: number; g: number; b: number;   // 도장 색 (linear)
  finish: Finish | 'bare';
  sheen: ClearFinish | null;         // null → 도료 기본
  flake: number;                     // 0~1 이 픽셀 플레이크 값 (해시)
  flakeOn: boolean;
  pearl: [number, number, number] | null;
}

const env: number[] = [0, 0, 0];

/** 결과를 out에 기록 (linear RGB) */
export function shadeSynthetic(p: ShadeInput, out: number[]): void {
  const u = p.u;
  const nz = Math.sqrt(Math.max(0, 1 - p.q * p.q));
  const lambert = Math.max(0, 0.55 * u + 0.83 * nz);
  const diffuse = 0.26 + 0.74 * lambert;
  const ao = 1 - 0.55 * Math.pow(p.q, 7);
  let r = p.r, g = p.g, b = p.b;
  const finish = p.finish;
  const sheenKey: ClearFinish = p.sheen ?? (finish === 'bare' ? 'satin' : defaultSheen(finish));
  const sh = SHEEN[sheenKey];
  const spec = Math.exp(-((u - HL_POS) * (u - HL_POS)) / sh.w) * sh.strength * (0.4 + 0.6 * nz);
  envColor(u, env);
  const fres = 0.02 + 0.6 * Math.pow(1 - nz, 3);

  if (finish === 'chrome' || finish === 'raw' || finish === 'bare') {
    const mirror = finish === 'chrome' ? 1 : finish === 'raw' ? 0.45 : 0.3;
    const tint = finish === 'chrome' ? [r, g, b] : [0.6 + 0.4 * r, 0.6 + 0.4 * g, 0.6 + 0.4 * b];
    const base = finish === 'chrome' ? 0.04 : 0.2;
    const streak = Math.exp(-((u - 0.55) * (u - 0.55)) / (finish === 'chrome' ? 0.0015 : 0.02)) * (finish === 'chrome' ? 1.6 : 0.6);
    const brushed = finish === 'chrome' ? 0 : (p.flake - 0.5) * 0.08;
    for (let c = 0; c < 3; c++) {
      out[c] = (tint[c] * (base * diffuse + mirror * env[c] * 1.05 + streak) + brushed) * ao;
    }
    if (finish !== 'chrome') {
      // 무도장 금속은 약간의 확산 성분
      for (let c = 0; c < 3; c++) out[c] = out[c] * 0.75 + tint[c] * 0.18 * diffuse * ao;
    }
    return;
  }

  if (finish === 'pearl' && p.pearl) {
    const t = Math.max(0, Math.min(1, (1 - nz - 0.05) / 0.75)) * 0.85;
    r += (p.pearl[0] - r) * t; g += (p.pearl[1] - g) * t; b += (p.pearl[2] - b) * t;
  }

  let dr: number, dg: number, db: number;
  if (finish === 'metallic' || finish === 'pearl') {
    const flop = finish === 'metallic' ? 0.16 + 1.0 * Math.pow(nz, 1.6) : 0.3 + 0.8 * nz;
    const k = flop * (0.35 + 0.65 * lambert);
    dr = r * k; dg = g * k; db = b * k;
  } else if (finish === 'candy') {
    const k = (0.12 + 1.05 * Math.pow(nz, 1.3)) * diffuse;
    // 가장자리로 갈수록 착색이 진해짐 (두께 효과)
    const depth = 1 + 0.8 * (1 - nz);
    dr = Math.pow(r, depth) * k; dg = Math.pow(g, depth) * k; db = Math.pow(b, depth) * k;
  } else if (finish === 'fluoro') {
    const k = 0.62 + 0.5 * diffuse;
    dr = r * k * 1.08; dg = g * k * 1.08; db = b * k * 1.08;
  } else {
    dr = r * diffuse; dg = g * diffuse; db = b * diffuse;
  }

  // 스펙큘러 / 환경 반사 (메탈릭은 하이라이트가 도료색으로 물듦)
  const metallicTint = finish === 'metallic' ? 0.55 : finish === 'pearl' ? 0.25 : 0;
  const sr = 1 - metallicTint + metallicTint * r, sg = 1 - metallicTint + metallicTint * g, sb = 1 - metallicTint + metallicTint * b;
  const envK = sh.env * fres * 2.2;
  dr += spec * sr + env[0] * envK;
  dg += spec * sg + env[1] * envK;
  db += spec * sb + env[2] * envK;

  if (p.flakeOn) {
    // 플레이크: 각 입자가 무작위 기울기를 가져 특정 u에서 반짝임
    const facet = p.flake * 2 - 1;
    const glint = Math.exp(-((facet - (u - 0.2) * 1.1) * (facet - (u - 0.2) * 1.1)) / 0.03);
    const amp = (finish === 'pearl' ? 0.25 : 0.5) * glint * (0.25 + lambert);
    dr += amp * (0.25 + 0.75 * r); dg += amp * (0.25 + 0.75 * g); db += amp * (0.25 + 0.75 * b);
  }

  out[0] = dr * ao; out[1] = dg * ao; out[2] = db * ao;
}
