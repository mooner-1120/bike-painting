// Zustand: 프로젝트 문서(source, steps) + undo/redo + UI 상태
import { create } from 'zustand';
import type { Step } from '../types';
import type { GeometryParams } from '../sources/parametric/geometry';
import { PRESETS } from '../sources/parametric/presets';
import { buildScheme } from '../data/schemePresets';
import { PARAM_H, PARAM_W } from '../sources/parametric/buildParts';
import { uid } from './uid';

export type SourceSpec =
  | { kind: 'parametric'; presetId: string; params: GeometryParams }
  | { kind: 'drawing' | 'photo'; width: number; height: number; scale: number /* mm/px */; scaleSet?: boolean };

export interface Doc { name: string; source: SourceSpec; steps: Step[] }

export type Tool = 'pan' | 'polygon' | 'brush' | 'eyedropper' | 'fade' | 'decal' | 'region' | 'regionLine' | 'regionBrush' | 'regionErase' | 'scale';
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
  wandRadius: number;           // 마술봉 최대 반경 px
  gapClose: number;             // 도면 틈 메우기 px
  recentColors: string[];
  regionVersion: number;
  status: string;
  renderMs: number;
  renderTick: number;
}

interface Store {
  doc: Doc;
  past: Doc[];
  future: Doc[];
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
}

export function defaultDoc(): Doc {
  const preset = PRESETS[0];
  const steps = buildScheme('demo', { width: PARAM_W, height: PARAM_H, partIds: ['top_tube', 'down_tube', 'seat_tube', 'head_tube', 'seat_stays', 'chain_stays', 'bb_shell', 'fork_blades', 'fork_crown', 'dropouts'] });
  return { name: '새 프로젝트', source: { kind: 'parametric', presetId: preset.id, params: { ...preset.params } }, steps };
}

const HISTORY_LIMIT = 120;

export const useStore = create<Store>((set, get) => ({
  doc: defaultDoc(),
  past: [],
  future: [],
  coalesce: null,
  ui: {
    selectedStepId: null, hoverPart: null, activePart: 'top_tube', tool: 'pan', upTo: null,
    compare: false, comparePos: 0.5, background: 'studio', showWheels: true, showLineArt: true,
    showTape: true, edgeShadow: true, hiddenParts: [], brushSize: 14, wandTol: 0.08, wandRadius: 320, gapClose: 2,
    recentColors: [], regionVersion: 0, status: '', renderMs: 0, renderTick: 0,
  },

  setDoc: (fn, coalesceKey) => {
    const { doc, past, coalesce } = get();
    const next = fn(doc);
    if (next === doc) return;
    const now = Date.now();
    const merge = coalesceKey && coalesce && coalesce.key === coalesceKey && now - coalesce.t < 1200;
    set({
      doc: next,
      past: merge ? past : [...past.slice(-HISTORY_LIMIT), doc],
      future: [],
      coalesce: coalesceKey ? { key: coalesceKey, t: now } : null,
    });
  },
  loadDoc: (d) => set((s) => ({ doc: d, past: [], future: [], coalesce: null, ui: { ...s.ui, selectedStepId: null, upTo: null } })),
  undo: () => {
    const { past, doc, future } = get();
    if (!past.length) return;
    set({ doc: past[past.length - 1], past: past.slice(0, -1), future: [doc, ...future], coalesce: null });
  },
  redo: () => {
    const { past, doc, future } = get();
    if (!future.length) return;
    set({ doc: future[0], future: future.slice(1), past: [...past, doc], coalesce: null });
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
}));

export const selectedStep = (s: Store) => s.doc.steps.find((x) => x.id === s.ui.selectedStepId) ?? null;
