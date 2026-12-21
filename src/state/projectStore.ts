// Zustand: 프로젝트 문서(source, steps) + undo/redo + UI 상태
import { create } from 'zustand';
import type { Step } from '../types';
import type { GeometryParams } from '../sources/parametric/geometry';
import { PRESETS } from '../sources/parametric/presets';
import { buildScheme } from '../data/schemePresets';
import { PARAM_H, PARAM_W } from '../sources/parametric/buildParts';
import { uid } from './uid';
import { regionState, type RegionEdit } from './regions';
import type { Skeleton } from '../sources/region/autoDetect';

export type SourceSpec =
  | { kind: 'parametric'; presetId: string; params: GeometryParams }
  | { kind: 'drawing' | 'photo'; width: number; height: number; scale: number /* mm/px */; scaleSet?: boolean };

export interface Doc { name: string; source: SourceSpec; steps: Step[] }

export type Tool = 'pan' | 'joints' | 'polygon' | 'brush' | 'eyedropper' | 'fade' | 'decal' | 'region' | 'regionLine' | 'regionBrush' | 'regionErase' | 'scale';
export type Background = 'white' | 'studio' | 'outdoor' | 'dark';

export interface UiState {
  selectedStepId: string | null;
  hoverPart: string | null;
  activePart: string;           // 영역 지정 대상 파트 (모드 B/C)
  tool: Tool;
  upTo: number | null;          // null = 전체
  compare: boolean;
  comparePos: number;
  background: Background;
  showWheels: boolean;
  showLineArt: boolean;
  showTape: boolean;
  edgeShadow: boolean;
  hiddenParts: string[];
  brushSize: number;            // px
  wandTol: number;
  wandRadius: number;
  wheelDiameterMm: number;      // 자동 맞추기: 바퀴 외경(타이어 포함)
  autoBusy: boolean;
  jointSnap: boolean;
  selTube: string | null;
  scalePx: number | null;       // 스케일 지정: 찍은 두 점 사이 px (길이 입력 대기)       // 관절점 보정: 가장자리를 손볼 튜브
  photoClean: number;           // 사진: 원래 데칼·로고 지우기 강도 0~1           // 관절점을 놓으면 경계에 자동 맞춤
  sourceBg: 'original' | 'noWheels' | 'frameOnly'; // 사진/도면 배경: 원본 / 휠 지우기 / 프레임만           // 마술봉 최대 반경 px
  gapClose: number;             // 도면 틈 메우기 px
  recentColors: string[];
  regionVersion: number;
  status: string;
  renderMs: number;
  renderTick: number;
}

/** 되돌리기 기록: 문서 스냅샷 또는 영역 마스크(바뀐 파트의 이전 배열) */
export type HistEntry =
  | { kind: 'doc'; doc: Doc }
  | { kind: 'regions'; masks: Map<string, Uint8Array | undefined>; skeleton?: { value: Skeleton | undefined } };

interface Store {
  doc: Doc;
  past: HistEntry[];
  future: HistEntry[];
  coalesce: { key: string; t: number } | null;
  ui: UiState;
  setDoc: (fn: (d: Doc) => Doc, coalesceKey?: string) => void;
  loadDoc: (d: Doc) => void;
  undo: () => void;
  redo: () => void;
  addStep: (s: Step) => void;
  updateStep: (id: string, fn: (s: Step) => Step, coalesceKey?: string) => void;
  removeStep: (id: string) => void;
  moveStep: (from: number, to: number) => void;
  duplicateStep: (id: string) => void;
  setUi: (p: Partial<UiState>) => void;
  pushRecentColor: (c: string) => void;
  bumpRegions: () => void;
  /** 영역 편집 확정 → 되돌리기 기록에 추가 */
  commitRegionEdit: (e: RegionEdit) => void;
}

export function defaultDoc(): Doc {
  const preset = PRESETS[0];
  const steps = buildScheme('demo', { width: PARAM_W, height: PARAM_H, partIds: ['top_tube', 'down_tube', 'seat_tube', 'head_tube', 'seat_stays', 'chain_stays', 'bb_shell', 'fork_blades', 'fork_crown', 'dropouts'] });
  return { name: '새 프로젝트', source: { kind: 'parametric', presetId: preset.id, params: { ...preset.params } }, steps };
}

const HISTORY_LIMIT = 120;
const REGION_HISTORY_LIMIT = 40; // 마스크 기록은 커서 따로 제한

function trimHistory(past: HistEntry[]): HistEntry[] {
  let p = past.length > HISTORY_LIMIT ? past.slice(-HISTORY_LIMIT) : past;
  let n = p.filter((e) => e.kind === 'regions').length;
  while (n > REGION_HISTORY_LIMIT) {
    const i = p.findIndex((e) => e.kind === 'regions');
    p = p.slice(i + 1);
    n--;
  }
  return p;
}

/** 영역 기록 항목을 적용하고, 반대 방향 항목을 돌려준다 */
function swapRegions(e: Extract<HistEntry, { kind: 'regions' }>): HistEntry {
  const rd = regionState.data;
  const cur = new Map<string, Uint8Array | undefined>();
  if (!rd) return { kind: 'regions', masks: cur };
  e.masks.forEach((arr, id) => {
    cur.set(id, rd.masks.get(id));
    if (arr) rd.masks.set(id, arr); else rd.masks.delete(id);
  });
  let sk: { value: Skeleton | undefined } | undefined;
  if (e.skeleton) { sk = { value: rd.skeleton }; rd.skeleton = e.skeleton.value; }
  return { kind: 'regions', masks: cur, skeleton: sk };
}

export const useStore = create<Store>((set, get) => ({
  doc: defaultDoc(),
  past: [],
  future: [],
  coalesce: null,
  ui: {
    selectedStepId: null, hoverPart: null, activePart: 'top_tube', tool: 'pan', upTo: null,
    compare: false, comparePos: 0.5, background: 'studio', showWheels: true, showLineArt: true,
    showTape: true, edgeShadow: true, hiddenParts: [], brushSize: 14, wandTol: 0.08, wandRadius: 320, wheelDiameterMm: 680, autoBusy: false, jointSnap: false, selTube: null, scalePx: null, photoClean: 0.8, sourceBg: 'original', gapClose: 2,
    recentColors: [], regionVersion: 0, status: '', renderMs: 0, renderTick: 0,
  },

  setDoc: (fn, coalesceKey) => {
    const { doc, past, coalesce } = get();
    const next = fn(doc);
    if (next === doc) return;
    const now = Date.now();
    const merge = coalesceKey && coalesce && coalesce.key === coalesceKey && now - coalesce.t < 1200 && past[past.length - 1]?.kind === 'doc';
    set({
      doc: next,
      past: merge ? past : trimHistory([...past, { kind: 'doc', doc }]),
      future: [],
      coalesce: coalesceKey ? { key: coalesceKey, t: now } : null,
    });
  },
  loadDoc: (d) => set((s) => ({ doc: d, past: [], future: [], coalesce: null, ui: { ...s.ui, selectedStepId: null, upTo: null } })),
  undo: () => {
    const { past, doc, future, ui } = get();
    const e = past[past.length - 1];
    if (!e) return;
    if (e.kind === 'doc') {
      set({ doc: e.doc, past: past.slice(0, -1), future: [{ kind: 'doc', doc }, ...future], coalesce: null });
    } else {
      const back = swapRegions(e);
      set({ past: past.slice(0, -1), future: [back, ...future], coalesce: null, ui: { ...ui, regionVersion: ui.regionVersion + 1, status: '파트 지정 되돌림' } });
    }
  },
  redo: () => {
    const { past, doc, future, ui } = get();
    const e = future[0];
    if (!e) return;
    if (e.kind === 'doc') {
      set({ doc: e.doc, future: future.slice(1), past: [...past, { kind: 'doc', doc }], coalesce: null });
    } else {
      const back = swapRegions(e);
      set({ future: future.slice(1), past: [...past, back], coalesce: null, ui: { ...ui, regionVersion: ui.regionVersion + 1, status: '파트 지정 다시 실행' } });
    }
  },
  addStep: (s) => {
    const { ui } = get();
    get().setDoc((d) => {
      const idx = ui.selectedStepId ? d.steps.findIndex((x) => x.id === ui.selectedStepId) : -1;
      const steps = d.steps.slice();
      steps.splice(idx >= 0 ? idx + 1 : steps.length, 0, s);
      return { ...d, steps };
    });
    set((st) => ({ ui: { ...st.ui, selectedStepId: s.id, upTo: null } }));
  },
  updateStep: (id, fn, coalesceKey) =>
    get().setDoc((d) => ({ ...d, steps: d.steps.map((s) => (s.id === id ? fn(s) : s)) }), coalesceKey ? coalesceKey + id : undefined),
  removeStep: (id) => {
    get().setDoc((d) => ({ ...d, steps: d.steps.filter((s) => s.id !== id) }));
    set((st) => ({ ui: { ...st.ui, selectedStepId: st.ui.selectedStepId === id ? null : st.ui.selectedStepId } }));
  },
  moveStep: (from, to) =>
    get().setDoc((d) => {
      if (from === to || from < 0 || to < 0 || from >= d.steps.length || to >= d.steps.length) return d;
      const steps = d.steps.slice();
      const [m] = steps.splice(from, 1);
      steps.splice(to, 0, m);
      return { ...d, steps };
    }),
  duplicateStep: (id) => {
    const s = get().doc.steps.find((x) => x.id === id);
    if (!s) return;
    const copy = { ...structuredClone(s), id: uid(), label: s.label + ' (복제)' };
    get().addStep(copy);
  },
  setUi: (p) => set((s) => ({ ui: { ...s.ui, ...p } })),
  pushRecentColor: (c) => set((s) => ({ ui: { ...s.ui, recentColors: [c, ...s.ui.recentColors.filter((x) => x !== c)].slice(0, 12) } })),
  bumpRegions: () => set((s) => ({ ui: { ...s.ui, regionVersion: s.ui.regionVersion + 1 } })),
  commitRegionEdit: (e) => {
    if (!e.changed) return;
    set((s) => ({
      past: trimHistory([...s.past, { kind: 'regions', masks: e.before, skeleton: e.skeletonBefore ?? undefined }]),
      future: [],
      coalesce: null,
      ui: { ...s.ui, regionVersion: s.ui.regionVersion + 1 },
    }));
  },
}));

export const selectedStep = (s: Store) => s.doc.steps.find((x) => x.id === s.ui.selectedStepId) ?? null;
