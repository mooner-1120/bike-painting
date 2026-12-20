// 현재 렌더 결과(씬 캔버스)를 다른 UI(내보내기, 스포이드, 작업지시서)와 공유
import type { FrameBundle } from './renderer';

export const scene: {
  bundle: FrameBundle | null;
  after: HTMLCanvasElement;
  before: HTMLCanvasElement;
  frameLayer: HTMLCanvasElement;
  width: number;
  height: number;
  redraw: () => void;
  fit: () => void;
  /** 현재 화면 확대 배율 (점검용) */
  getZoom: () => number;
} = {
  bundle: null,
  after: document.createElement('canvas'),
  before: document.createElement('canvas'),
  frameLayer: document.createElement('canvas'),
  width: 0,
  height: 0,
  redraw: () => {},
  fit: () => {},
  getZoom: () => 1,
};

// 디버그/스모크 테스트용
(window as any).__bps = scene;
