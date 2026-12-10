// 데이터 모델 — 계획서 2장 기준. 변경점은 README "계획 대비 변경점"에 정리.

export interface Vec2 { x: number; y: number }

export type SourceKind = 'parametric' | 'drawing' | 'photo';

/** 튜브 중심선 한 구간 (캔버스 px). 곡선 포크처럼 여러 구간이 이어질 수 있다. */
export interface TubeSegment { p0: Vec2; p1: Vec2; radius0: number; radius1: number }

/** bbox 안에만 저장하는 알파 마스크 (0~255) */
export interface AlphaMask { x0: number; y0: number; w: number; h: number; data: Uint8Array }

export interface ShadingMap { kind: 'synthetic' | 'photo' }

export interface PartGeometry {
  id: string;
  name: string;
  mask: AlphaMask;
  /** 튜브 중심선 (데칼 정렬, 띠 테이프, 가상 음영용). 비어 있으면 평면 처리 */
  axis: TubeSegment[];
  shading: ShadingMap;
}

export interface FrameCanvas {
  width: number;
  height: number;
  /** mm / px */
  scale: number;
  /** 아래에서 위 순서 (뒤 파트가 겹치는 픽셀을 가져감) */
  parts: PartGeometry[];
  /** 모드 C: 원본 사진 RGBA (width*height*4) */
  photo?: Uint8ClampedArray;
}

// ───────────── 공정 스택 ─────────────

export type Finish = 'solid' | 'metallic' | 'pearl' | 'candy' | 'chrome' | 'raw' | 'fluoro';
export type ClearFinish = 'gloss' | 'satin' | 'matte';

export interface PaintSpec {
  color: string;
  finish: Finish;
  flakeSize?: number;     // 1~4 px
  flakeDensity?: number;  // 0~1
  pearlShift?: string;
  opacity?: number;       // 0~1 (캔디: 투과 착색 강도)
}

export type GradientSpec =
  | { type: 'linear'; from: Vec2; to: Vec2; noise: number }        // from: 도료 없음 → to: 완전 도장
  | { type: 'along-tube'; t0: number; t1: number; noise: number };  // 튜브 축 t0 → t1

export type MaskEdge = 'tape' | 'paper';

export interface DecalPlacement {
  anchor: { part: string; t: number; offset: number }; // t: 축 위치 0~1, offset: 축 수직 mm
  widthMm: number;
  rotation: number;      // deg
  alignToTube: boolean;
  wrap: number;          // 0~1 곡면 감김
  flip: boolean;
}

export interface DecalSource {
  kind: 'svg' | 'png' | 'text';
  data: string;          // text 내용 / svg 문자열 / 이미지(png·jpg·webp) dataURL
  font?: string;
  bold?: boolean;
  italic?: boolean;
  color?: string;        // 텍스트 색 / 단색 SVG 일괄 교체
  outlineColor?: string;
  outlineWidth?: number; // 글자 높이 대비 %
}

export type MaskShape =
  | { kind: 'stripe'; part: string; t: number; width: number; angle: number; count: number; gap: number }
  | { kind: 'polygon'; points: Vec2[] }
  | { kind: 'brush'; strokes: { points: Vec2[]; radius: number }[] }
  /**
   * 데칼(글자·SVG·이미지) 모양 마스킹 — 리버스 레터링, 로고 마스킹.
   * maskMode: alpha = 투명하지 않은 부분, dark = 어두운 부분(흰 바탕 검은 로고), light = 밝은 부분
   */
  | { kind: 'text'; source: DecalSource; placement: DecalPlacement; maskMode?: DecalMaskMode };

export type DecalMaskMode = 'alpha' | 'dark' | 'light';

export interface DecalSpec extends DecalPlacement {
  source: DecalSource;
  underClear: boolean;
}

interface StepBase { id: string; label: string; hidden?: boolean }

export type PaintStep = StepBase & { type: 'paint'; targetParts: string[] | 'all'; paint: PaintSpec; coverage?: GradientSpec };
export type MaskStep = StepBase & { type: 'mask'; shape: MaskShape; parts: string[] | 'all'; edge: MaskEdge };
export type UnmaskStep = StepBase & { type: 'unmask'; maskIds: string[] | 'all' };
export type DecalStep = StepBase & { type: 'decal'; decal: DecalSpec };
export type ClearStep = StepBase & { type: 'clear'; finish: ClearFinish };

export type Step = PaintStep | MaskStep | UnmaskStep | DecalStep | ClearStep;
export type StepType = Step['type'];

/** 파트 표준 id */
export const PART_DEFS: { id: string; name: string }[] = [
  { id: 'top_tube', name: '탑튜브' },
  { id: 'down_tube', name: '다운튜브' },
  { id: 'seat_tube', name: '시트튜브' },
  { id: 'head_tube', name: '헤드튜브' },
  { id: 'seat_stays', name: '시트스테이' },
  { id: 'chain_stays', name: '체인스테이' },
  { id: 'bb_shell', name: 'BB 쉘' },
  { id: 'fork_blades', name: '포크 블레이드' },
  { id: 'fork_crown', name: '포크 크라운' },
  { id: 'dropouts', name: '드롭아웃' },
  { id: 'lugs', name: '러그' },
  { id: 'exclude', name: '도색 제외' },
];

export const partName = (id: string) => PART_DEFS.find((p) => p.id === id)?.name ?? id;
