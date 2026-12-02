// 실제 사진 흉내: 부품·케이블·질감 배경·노이즈·흐림이 있는 합성 사진
import { buildParametric } from '../src/sources/parametric/buildParts';
import { PRESETS } from '../src/sources/parametric/presets';
import { compileFrame } from '../src/engine/compile';
import { Simulator } from '../src/engine/simulate';
import { computeGeometry } from '../src/sources/parametric/geometry';
import { hash2, valueNoise } from '../src/engine/noise';
import type { Step, Vec2 } from '../src/types';

export interface SynthOpts { preset: string; mirror?: boolean; clutter?: boolean; color?: string; bg?: 'plain' | 'texture' | 'foliage'; seed?: number }

export function synthPhoto(o: SynthOpts) {
  const params = PRESETS.find((p) => p.id === o.preset)!.params;
  const { frame, wheels } = buildParametric(params);
  const cf = compileFrame(frame);
  const steps: Step[] = [
    { id: 'k', label: 'paint', type: 'paint', targetParts: 'all', paint: { color: o.color ?? '#141416', finish: 'solid' } },
    { id: 'c', label: 'clear', type: 'clear', finish: 'gloss' },
  ];
  const fr = new Simulator(cf, () => null).render(steps, 2, { showTape: false, edgeShadow: false }).rgba;
  const W = frame.width, H = frame.height;
  const seed = o.seed ?? 1;
  const data = new Uint8ClampedArray(W * H * 4);
  // 좌표 변환 (mm → px) : 축 두 점에서 역산
  const G = computeGeometry(params);
  const k = 1 / frame.scale;
  const ox = wheels[0].c.x - G.rearAxle.x * k, oy = wheels[0].c.y + G.rearAxle.y * k;
  const px = (p: Vec2): Vec2 => ({ x: ox + p.x * k, y: oy - p.y * k });

  // 1) 배경
  for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) {
    const i = (y * W + x) * 4;
    let c: number[];
    if (o.bg === 'foliage') {
      // 어두운 나무숲 + 햇빛 받은 잎 반점 (프레임과 대비가 낮은 배경)
      const n = valueNoise(x / 40, y / 40, seed) * 0.6 + valueNoise(x / 9, y / 9, seed + 5) * 0.4;
      const sun = valueNoise(x / 14, y / 14, seed + 9) > 0.78 ? 60 : 0;
      c = y < H * 0.62 ? [20 + 40 * n + sun * 0.6, 45 + 70 * n + sun, 20 + 30 * n + sun * 0.3] : [70 + 30 * n, 72 + 30 * n, 74 + 30 * n];
    } else if (o.bg === 'texture') {
      const n = valueNoise(x / 90, y / 90, seed) * 0.6 + valueNoise(x / 25, y / 25, seed + 3) * 0.4;
      c = y < H * 0.68 ? [150 + 70 * n, 160 + 60 * n, 170 + 50 * n] : [95 + 60 * n, 90 + 50 * n, 80 + 40 * n];
    } else c = [214 - y * 0.03, 220 - y * 0.03, 228 - y * 0.02];
    data[i] = c[0]; data[i + 1] = c[1]; data[i + 2] = c[2]; data[i + 3] = 255;
  }
  const put = (x: number, y: number, c: number[], a = 1) => {
    x = Math.round(x); y = Math.round(y);
    if (x < 0 || y < 0 || x >= W || y >= H) return;
    const i = (y * W + x) * 4;
    for (let j = 0; j < 3; j++) data[i + j] = data[i + j] * (1 - a) + c[j] * a;
  };
  const line = (a: Vec2, b: Vec2, w: number, c: number[]) => {
    const n = Math.ceil(Math.hypot(b.x - a.x, b.y - a.y));
    for (let s = 0; s <= n; s++) {
      const t = s / Math.max(1, n), x = a.x + (b.x - a.x) * t, y = a.y + (b.y - a.y) * t;
      for (let dy = -w; dy <= w; dy++) for (let dx = -w; dx <= w; dx++) if (dx * dx + dy * dy <= w * w) put(x + dx, y + dy, c);
    }
  };
  // 2) 바퀴 (타이어·림·스포크·디스크)
  for (const w of wheels) {
    for (let a = 0; a < 32; a++) {
      const ang = (a / 32) * Math.PI * 2;
      line(w.c, { x: w.c.x + Math.cos(ang) * (w.r - w.tire - 14), y: w.c.y + Math.sin(ang) * (w.r - w.tire - 14) }, 1, [120, 122, 126]);
    }
    for (let y = Math.floor(w.c.y - w.r); y <= w.c.y + w.r; y++) for (let x = Math.floor(w.c.x - w.r); x <= w.c.x + w.r; x++) {
      const d = Math.hypot(x - w.c.x, y - w.c.y);
      if (d <= w.r && d >= w.r - w.tire) put(x, y, [38 + 10 * hash2(x >> 2, y >> 2, 5), 38, 40]);
      else if (d < w.r - w.tire && d >= w.r - w.tire - 18) put(x, y, [60, 62, 68]);
      else if (o.clutter && d < 90 && d > 70) put(x, y, [170, 172, 176]); // 디스크 로터
      else if (d < 24) put(x, y, [150, 152, 156]);
    }
  }
  // 3) 프레임
  for (let i = 0; i < W * H; i++) {
    const a = fr[i * 4 + 3] / 255;
    if (a > 0) for (let j = 0; j < 3; j++) data[i * 4 + j] = fr[i * 4 + j] * a + data[i * 4 + j] * (1 - a);
  }
  if (o.clutter) {
    const st = px(G.seatTop), bb = px(G.bb), ht = px(G.headTop);
    // 시트포스트 + 안장
    const sp = px({ x: G.seatTop.x + G.seatDir.x * 180, y: G.seatTop.y + G.seatDir.y * 180 });
    line(st, sp, 13, [185, 188, 192]);
    line({ x: sp.x - 150, y: sp.y - 10 }, { x: sp.x + 110, y: sp.y - 4 }, 22, [25, 25, 27]);
    // 스템 + 핸들 + 스페이서
    const sx = px({ x: G.headTop.x + G.steerUp.x * 40, y: G.headTop.y + G.steerUp.y * 40 });
    line(ht, sx, 18, [50, 50, 54]);
    const hb = { x: sx.x + 120, y: sx.y + 8 };
    line(sx, hb, 15, [40, 40, 44]);
    line(hb, { x: hb.x + 30, y: hb.y + 110 }, 14, [40, 40, 44]);
    // 체인링 + 크랭크
    for (let y = Math.floor(bb.y - 120); y <= bb.y + 120; y++) for (let x = Math.floor(bb.x - 120); x <= bb.x + 120; x++) {
      const d = Math.hypot(x - bb.x, y - bb.y);
      if (d < 115 && d > 92) put(x, y, [70, 72, 76]);
    }
    line(bb, { x: bb.x + 90, y: bb.y + 150 }, 14, [60, 62, 66]);
    // 체인 (체인링 아래 → 뒷바퀴 카세트)
    const ra = wheels[0].c;
    line({ x: bb.x, y: bb.y + 105 }, { x: ra.x, y: ra.y + 45 }, 4, [55, 55, 58]);
    line({ x: bb.x, y: bb.y - 105 }, { x: ra.x, y: ra.y - 45 }, 4, [55, 55, 58]);
    // 케이블 (헤드 → 다운튜브 아래)
    for (let t = 0; t <= 1; t += 0.002) {
      const x = ht.x - 60 + (bb.x - ht.x + 80) * t + 40 * Math.sin(t * 3), y = ht.y + 20 + (bb.y - ht.y) * t + 30 * Math.sin(t * 2.2);
      for (let dy = -3; dy <= 3; dy++) put(x, y + dy, [30, 30, 32]);
    }
    // 물통 케이지 + 물통 (다운튜브 위)
    const dmid = { x: bb.x + (ht.x - bb.x) * 0.45, y: bb.y + (ht.y - bb.y) * 0.45 };
    line({ x: dmid.x - 50, y: dmid.y - 60 }, { x: dmid.x + 20, y: dmid.y - 130 }, 30, [40, 130, 200]);
  }
  // 4) 노이즈 + 약한 흐림 효과(단순 노이즈만)
  for (let i = 0; i < W * H; i++) {
    const n = (hash2(i % W, (i / W) | 0, seed + 11) - 0.5) * 14;
    for (let j = 0; j < 3; j++) data[i * 4 + j] = data[i * 4 + j] + n;
  }
  const truth = {
    bb: px(G.bb), headBottom: px(G.headBottom), headTop: px(G.headTop), seatTop: px(G.seatTop),
    rearAxle: wheels[0].c, frontAxle: wheels[1].c,
  };
  if (o.mirror) {
    for (let y = 0; y < H; y++) for (let x = 0; x < W / 2; x++) {
      const a = (y * W + x) * 4, b = (y * W + (W - 1 - x)) * 4;
      for (let q = 0; q < 4; q++) { const t = data[a + q]; data[a + q] = data[b + q]; data[b + q] = t; }
    }
    for (const kk of Object.keys(truth) as (keyof typeof truth)[]) truth[kk] = { x: W - 1 - truth[kk].x, y: truth[kk].y };
  }
  const axes = Object.fromEntries(frame.parts.map((p) => [p.id, p.axis]));
  if (o.mirror) for (const id of Object.keys(axes)) axes[id] = axes[id].map((sg: any) => ({ ...sg, p0: { x: W - 1 - sg.p0.x, y: sg.p0.y }, p1: { x: W - 1 - sg.p1.x, y: sg.p1.y } }));
  return { axes, input: { width: W, height: H, data, wheelDiameterMm: params.wheelDiameter }, truth, wheelbase: Math.abs(wheels[1].c.x - wheels[0].c.x), scale: frame.scale };
}
