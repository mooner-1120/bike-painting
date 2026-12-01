import type { GeometryParams } from './geometry';

export interface GeometryPreset { id: string; name: string; params: GeometryParams }

const base: GeometryParams = {
  wheelDiameter: 680, tireWidth: 28,
  seatTubeLength: 540, topTubeLength: 550, headAngle: 73, seatAngle: 73.5,
  headTubeLength: 150, chainstayLength: 408, bbDrop: 70, forkLength: 370, forkOffset: 45,
  ttDia: 31.8, dtDia: 38, stDia: 31.8, htDiaTop: 44, htDiaBottom: 52, ssDia: 16, csDia: 22, forkDia: 30,
  forkStyle: 'straight', lugs: false,
};

export const PRESETS: GeometryPreset[] = [
  { id: 'road', name: '로드 (에어로/카본풍)', params: { ...base } },
  {
    id: 'track', name: '픽시 / 트랙',
    params: { ...base, seatTubeLength: 545, topTubeLength: 545, headAngle: 74, seatAngle: 74, headTubeLength: 120,
      chainstayLength: 395, bbDrop: 58, forkLength: 365, forkOffset: 32, ttDia: 28.6, dtDia: 31.8, stDia: 28.6,
      htDiaTop: 36, htDiaBottom: 36, ssDia: 14, csDia: 19, forkDia: 26, tireWidth: 23, wheelDiameter: 668 },
  },
  {
    id: 'gravel', name: '그래블',
    params: { ...base, seatTubeLength: 520, topTubeLength: 560, headAngle: 71, seatAngle: 73.5, headTubeLength: 160,
      chainstayLength: 430, bbDrop: 75, forkLength: 395, forkOffset: 50, tireWidth: 42, wheelDiameter: 708, forkStyle: 'straight' },
  },
  {
    id: 'mtb', name: '하드테일 MTB (29)',
    params: { ...base, wheelDiameter: 750, tireWidth: 58, seatTubeLength: 430, topTubeLength: 620, headAngle: 66,
      seatAngle: 75, headTubeLength: 110, chainstayLength: 435, bbDrop: 60, forkLength: 560, forkOffset: 44,
      ttDia: 38, dtDia: 48, stDia: 34.9, htDiaTop: 48, htDiaBottom: 58, ssDia: 18, csDia: 24, forkDia: 38 },
  },
  {
    id: 'classic', name: '크로몰리 러그 클래식',
    params: { ...base, seatTubeLength: 560, topTubeLength: 555, headAngle: 73, seatAngle: 73, headTubeLength: 160,
      chainstayLength: 420, bbDrop: 70, forkLength: 372, forkOffset: 50, ttDia: 25.4, dtDia: 28.6, stDia: 28.6,
      htDiaTop: 31.8, htDiaBottom: 31.8, ssDia: 14, csDia: 19, forkDia: 24, tireWidth: 25, wheelDiameter: 672,
      forkStyle: 'curved', lugs: true },
  },
];

export const PARAM_FIELDS: { key: keyof GeometryParams; label: string; min: number; max: number; step: number; group: string }[] = [
  { key: 'seatTubeLength', label: '시트튜브 길이', min: 350, max: 650, step: 5, group: '지오메트리 (mm / °)' },
  { key: 'topTubeLength', label: '유효 탑튜브', min: 450, max: 700, step: 5, group: '지오메트리 (mm / °)' },
  { key: 'headAngle', label: '헤드각', min: 62, max: 76, step: 0.5, group: '지오메트리 (mm / °)' },
  { key: 'seatAngle', label: '시트각', min: 70, max: 78, step: 0.5, group: '지오메트리 (mm / °)' },
  { key: 'headTubeLength', label: '헤드튜브 길이', min: 80, max: 240, step: 5, group: '지오메트리 (mm / °)' },
  { key: 'chainstayLength', label: '체인스테이', min: 370, max: 480, step: 1, group: '지오메트리 (mm / °)' },
  { key: 'bbDrop', label: 'BB 드롭', min: 20, max: 90, step: 1, group: '지오메트리 (mm / °)' },
  { key: 'forkLength', label: '포크 길이(A-C)', min: 340, max: 600, step: 5, group: '지오메트리 (mm / °)' },
  { key: 'forkOffset', label: '포크 오프셋', min: 25, max: 65, step: 1, group: '지오메트리 (mm / °)' },
  { key: 'wheelDiameter', label: '휠 외경', min: 500, max: 780, step: 2, group: '휠' },
  { key: 'tireWidth', label: '타이어 폭', min: 18, max: 70, step: 1, group: '휠' },
  { key: 'ttDia', label: '탑튜브 지름', min: 20, max: 60, step: 0.1, group: '튜브 지름 (mm)' },
  { key: 'dtDia', label: '다운튜브 지름', min: 20, max: 70, step: 0.1, group: '튜브 지름 (mm)' },
  { key: 'stDia', label: '시트튜브 지름', min: 20, max: 50, step: 0.1, group: '튜브 지름 (mm)' },
  { key: 'htDiaTop', label: '헤드튜브 상단', min: 25, max: 65, step: 0.1, group: '튜브 지름 (mm)' },
  { key: 'htDiaBottom', label: '헤드튜브 하단', min: 25, max: 70, step: 0.1, group: '튜브 지름 (mm)' },
  { key: 'ssDia', label: '시트스테이', min: 10, max: 30, step: 0.1, group: '튜브 지름 (mm)' },
  { key: 'csDia', label: '체인스테이', min: 12, max: 35, step: 0.1, group: '튜브 지름 (mm)' },
  { key: 'forkDia', label: '포크 블레이드', min: 18, max: 45, step: 0.1, group: '튜브 지름 (mm)' },
];
