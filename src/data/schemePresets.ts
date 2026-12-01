// 스킴 프리셋 = 공정 스택 (파트 id 기준이라 어느 모드에도 적용)
import type { Step } from '../types';
import { uid } from '../state/uid';
import { fitTextWidth } from '../engine/compile';

export interface SchemeContext { width: number; height: number; partIds: string[]; dia?: (part: string) => number }
export interface SchemePreset { id: string; name: string; build: (c: SchemeContext) => Step[] }

const paint = (label: string, color: string, finish: any, targetParts: string[] | 'all' = 'all', extra: any = {}): Step =>
  ({ id: uid(), type: 'paint', label, targetParts, paint: { color, finish, ...extra.paint }, ...(extra.coverage ? { coverage: extra.coverage } : {}) });

const stripe = (label: string, part: string, t: number, width: number, count = 1, gap = 8): Step =>
  ({ id: uid(), type: 'mask', label, parts: [part], edge: 'tape', shape: { kind: 'stripe', part, t, width, angle: 0, count, gap } });

const unmask = (label = '마스킹 제거'): Step => ({ id: uid(), type: 'unmask', label, maskIds: 'all' });
const clear = (finish: 'gloss' | 'satin' | 'matte' = 'gloss'): Step =>
  ({ id: uid(), type: 'clear', label: finish === 'gloss' ? '유광 클리어' : finish === 'satin' ? '반광 클리어' : '무광 클리어', finish });

const textDecal = (label: string, text: string, part: string, t: number, widthMm: number, color: string, underClear = true): Step => ({
  id: uid(), type: 'decal', label,
  decal: {
    source: { kind: 'text', data: text, font: 'Arial Black, Impact, sans-serif', bold: true, color },
    anchor: { part, t, offset: 0 }, widthMm, rotation: 0, alignToTube: true, wrap: 0.6, flip: false, underClear,
  },
});

export const SCHEMES: SchemePreset[] = [
  {
    id: 'demo', name: '기본 데모 (마감 비교)',
    build: (c) => [
      paint('베이스: 화이트', '#f4f4f0', 'solid'),
      stripe('다운튜브 띠 테이프 ×3', 'down_tube', 0.12, 10, 3, 10),
      paint('다운튜브: 블루 메탈릭', '#1d4fd8', 'metallic', ['down_tube', 'bb_shell']),
      unmask(),
      paint('탑튜브: 캔디 레드', '#e0102a', 'candy', ['top_tube', 'head_tube'], { paint: { opacity: 0.9 } }),
      paint('시트튜브·스테이: 펄', '#e8e2f0', 'pearl', ['seat_tube', 'seat_stays', 'chain_stays'], { paint: { pearlShift: '#68c4ff' } }),
      paint('포크: 크롬', '#e8e8ea', 'chrome', ['fork_blades', 'fork_crown']),
      textDecal('데칼: 다운튜브 로고', 'VELOCE', 'down_tube', 0.6, fitTextWidth(c.dia?.('down_tube') ?? 38, 'VELOCE'), '#ffffff'),
      clear('gloss'),
    ],
  },
  {
    id: 'retro3', name: '레트로 3선 스트라이프',
    // 같은 중심에서 점점 넓은 테이프를 덮어가며 칠함 → 레드/오렌지/옐로/오렌지/레드 띠
    build: () => [
      paint('1색: 옐로', '#ffc400', 'solid'),
      stripe('옐로 띠 보호', 'down_tube', 0.28, 14),
      stripe('옐로 띠 보호 (시트튜브)', 'seat_tube', 0.55, 14),
      paint('2색: 오렌지', '#ff6a13', 'solid'),
      stripe('오렌지 띠 보호', 'down_tube', 0.28, 28),
      stripe('오렌지 띠 보호 (시트튜브)', 'seat_tube', 0.55, 28),
      paint('3색: 레드', '#d7261e', 'solid'),
      stripe('레드 띠 보호', 'down_tube', 0.28, 42),
      stripe('레드 띠 보호 (시트튜브)', 'seat_tube', 0.55, 42),
      paint('메인: 네이비', '#14213d', 'solid'),
      unmask(),
      clear('gloss'),
    ],
  },
  {
    id: 'twotone', name: '투톤 분할 (앞/뒤)',
    build: (c) => [
      paint('뒤쪽: 매트 블랙', '#1b1b1d', 'solid'),
      paint('앞쪽: 올리브', '#6b7a3a', 'solid', 'all', {
        coverage: { type: 'linear', from: { x: c.width * 0.47, y: 0 }, to: { x: c.width * 0.475, y: 0 }, noise: 0 },
      }),
      clear('matte'),
    ],
  },
  {
    id: 'fade', name: '프레임 전체 페이드',
    build: (c) => [
      paint('베이스: 오렌지', '#ff6a00', 'metallic'),
      paint('페이드: 퍼플', '#6a00ff', 'metallic', 'all', {
        coverage: { type: 'linear', from: { x: c.width * 0.62, y: c.height * 0.4 }, to: { x: c.width * 0.38, y: c.height * 0.55 }, noise: 0.35 },
      }),
      clear('gloss'),
    ],
  },
  {
    id: 'dtfade', name: '다운튜브 페이드',
    build: () => [
      paint('베이스: 화이트', '#f6f6f6', 'solid'),
      paint('다운튜브 페이드: 틸', '#00a6a6', 'solid', ['down_tube'], { coverage: { type: 'along-tube', t0: 0.25, t1: 0.75, noise: 0.4 } }),
      clear('gloss'),
    ],
  },
  {
    id: 'candy', name: '캔디 오버 실버',
    build: () => [
      paint('베이스: 실버 메탈릭', '#c8ccd2', 'metallic', 'all', { paint: { flakeDensity: 0.6 } }),
      paint('캔디 레드', '#d4001a', 'candy', 'all', { paint: { opacity: 0.9 } }),
      clear('gloss'),
    ],
  },
  {
    id: 'reverse', name: '리버스 레터링',
    build: (c) => [
      paint('베이스: 화이트', '#ffffff', 'solid'),
      {
        id: uid(), type: 'mask', label: '글자 마스킹 (다운튜브)', parts: ['down_tube'], edge: 'tape',
        shape: { kind: 'text', source: { kind: 'text', data: 'BRAND', font: 'Arial Black, Impact, sans-serif', bold: true },
          placement: { anchor: { part: 'down_tube', t: 0.55, offset: 0 }, widthMm: fitTextWidth(c.dia?.('down_tube') ?? 38, 'BRAND'), rotation: 0, alignToTube: true, wrap: 0.5, flip: false } },
      },
      paint('메인: 블랙', '#121212', 'solid'),
      unmask(),
      clear('gloss'),
    ],
  },
];

/** 존재하지 않는 파트를 참조하는 스텝은 제외 */
export function buildScheme(id: string, c: SchemeContext): Step[] {
  const s = SCHEMES.find((x) => x.id === id);
  if (!s) return [];
  const steps = s.build(c);
  return steps.filter((st) => {
    if (st.type === 'paint' && st.targetParts !== 'all') return st.targetParts.some((p) => c.partIds.includes(p));
    if (st.type === 'mask' && st.shape.kind === 'stripe') return c.partIds.includes(st.shape.part);
    return true;
  });
}
