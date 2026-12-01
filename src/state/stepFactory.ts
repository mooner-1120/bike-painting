import type { MaskShape, Step } from '../types';
import { uid } from './uid';
import { fitTextWidth } from '../engine/compile';

export type NewStepKind = 'paint' | 'stripe' | 'polygon' | 'brush' | 'text-mask' | 'unmask' | 'decal-text' | 'decal-image' | 'clear';

export const NEW_STEP_MENU: { kind: NewStepKind; label: string; icon: string }[] = [
  { kind: 'paint', label: '도장', icon: '🎨' },
  { kind: 'stripe', label: '띠 테이프', icon: '▥' },
  { kind: 'polygon', label: '다각형 마스킹', icon: '⬠' },
  { kind: 'brush', label: '브러시 마스킹', icon: '🖌' },
  { kind: 'text-mask', label: '글자 마스킹 (리버스)', icon: 'Ａ' },
  { kind: 'unmask', label: '마스킹 제거', icon: '✂' },
  { kind: 'decal-text', label: '텍스트 데칼', icon: 'T' },
  { kind: 'decal-image', label: 'SVG/PNG 데칼', icon: '🖼' },
  { kind: 'clear', label: '클리어 코트', icon: '✦' },
];

export function createStep(kind: NewStepKind, partIds: string[], preferPart?: string | null, dia: (part: string) => number = () => 35): Step {
  const part = preferPart && partIds.includes(preferPart) ? preferPart : partIds.includes('down_tube') ? 'down_tube' : partIds[0] ?? 'down_tube';
  const placement = { anchor: { part, t: 0.5, offset: 0 }, widthMm: fitTextWidth(dia(part), 'BRAND'), rotation: 0, alignToTube: true, wrap: 0.6, flip: false };
  const mask = (label: string, shape: MaskShape, parts: string[] | 'all' = 'all'): Step => ({ id: uid(), type: 'mask', label, shape, parts, edge: 'tape' });
  switch (kind) {
    case 'paint':
      return { id: uid(), type: 'paint', label: '도장', targetParts: 'all', paint: { color: '#d62828', finish: 'solid' } };
    case 'stripe':
      return mask('띠 테이프', { kind: 'stripe', part, t: 0.3, width: 12, angle: 0, count: 1, gap: 8 }, [part]);
    case 'polygon':
      return mask('다각형 마스킹', { kind: 'polygon', points: [] });
    case 'brush':
      return mask('브러시 마스킹', { kind: 'brush', strokes: [] });
    case 'text-mask':
      return mask('글자 마스킹', { kind: 'text', source: { kind: 'text', data: 'BRAND', font: 'Arial Black, Impact, sans-serif', bold: true }, placement }, [part]);
    case 'unmask':
      return { id: uid(), type: 'unmask', label: '마스킹 제거', maskIds: 'all' };
    case 'decal-text':
      return { id: uid(), type: 'decal', label: '텍스트 데칼', decal: { ...placement, widthMm: fitTextWidth(dia(part), 'BICYCLE'), source: { kind: 'text', data: 'BICYCLE', font: 'Arial Black, Impact, sans-serif', bold: true, color: '#ffffff' }, underClear: true } };
    case 'decal-image':
      return { id: uid(), type: 'decal', label: '이미지 데칼', decal: { ...placement, widthMm: 120, source: { kind: 'svg', data: SAMPLE_SVG }, underClear: true } };
    case 'clear':
      return { id: uid(), type: 'clear', label: '유광 클리어', finish: 'gloss' };
  }
}

export const SAMPLE_SVG = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 200 100"><path fill="#111" d="M10 50 L60 10 L60 35 L190 35 L190 65 L60 65 L60 90 Z"/></svg>`;

export const STEP_ICON: Record<Step['type'], string> = { paint: '🎨', mask: '▥', unmask: '✂', decal: 'T', clear: '✦' };
