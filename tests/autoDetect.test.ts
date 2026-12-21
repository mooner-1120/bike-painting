import { describe, expect, it } from 'vitest';
import { buildParametric } from '../src/sources/parametric/buildParts';
import { PRESETS } from '../src/sources/parametric/presets';
import { compileFrame } from '../src/engine/compile';
import { Simulator } from '../src/engine/simulate';
import { detectFrame, prepare, snapSkeleton } from '../src/sources/region/autoDetect';
import type { Step, Vec2 } from '../src/types';

/** 파라메트릭 렌더 + 바퀴를 그린 합성 '사진' */
function synthPhoto(presetId: string, mirror = false) {
  const params = PRESETS.find((p) => p.id === presetId)!.params;
  const { frame, wheels } = buildParametric(params);
  const cf = compileFrame(frame);
  const steps: Step[] = [
    { id: 'k', label: 'black', type: 'paint', targetParts: 'all', paint: { color: '#141416', finish: 'solid' } },
    { id: 'c', label: 'clear', type: 'clear', finish: 'gloss' },
  ];
  const fr = new Simulator(cf, () => null).render(steps, 2, { showTape: false, edgeShadow: false }).rgba;
  const W = frame.width, H = frame.height;
  const data = new Uint8ClampedArray(W * H * 4);
  for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) {
    const i = (y * W + x) * 4;
    let c = [214 - y * 0.03, 220 - y * 0.03, 228 - y * 0.02];
    for (const w of wheels) {
      const d = Math.hypot(x - w.c.x, y - w.c.y);
      if (d <= w.r && d >= w.r - w.tire) c = [38, 38, 40];
      else if (d < w.r - w.tire && d >= w.r - w.tire - 16) c = [70, 72, 78];
      else if (d < 22) c = [150, 152, 156];
    }
    const a = fr[i + 3] / 255;
    for (let k = 0; k < 3; k++) data[i + k] = fr[i + k] * a + c[k] * (1 - a);
    data[i + 3] = 255;
  }
  const truth = {
    bb: frame.parts.find((p) => p.id === 'down_tube')!.axis[0].p0,
    headBottom: frame.parts.find((p) => p.id === 'head_tube')!.axis[0].p0,
    headTop: frame.parts.find((p) => p.id === 'head_tube')!.axis[0].p1,
    seatTop: frame.parts.find((p) => p.id === 'seat_tube')!.axis[0].p1,
    rearAxle: wheels[0].c, frontAxle: wheels[1].c,
  };
  if (mirror) {
    for (let y = 0; y < H; y++) for (let x = 0; x < W / 2; x++) {
      const a = (y * W + x) * 4, b = (y * W + (W - 1 - x)) * 4;
      for (let k = 0; k < 4; k++) { const t = data[a + k]; data[a + k] = data[b + k]; data[b + k] = t; }
    }
    for (const k of Object.keys(truth) as (keyof typeof truth)[]) truth[k] = { x: W - 1 - truth[k].x, y: truth[k].y };
  }
  return { input: { width: W, height: H, data, wheelDiameterMm: params.wheelDiameter }, truth, wheelbase: Math.abs(wheels[1].c.x - wheels[0].c.x), scale: frame.scale };
}

const dist = (a: Vec2, b: Vec2) => Math.hypot(a.x - b.x, a.y - b.y);

describe('자동 튜브 맞추기', () => {
  for (const [preset, mirror] of [['road', false], ['mtb', false], ['road', true]] as const) {
    it(`${preset}${mirror ? ' (좌우 반전)' : ''}: 바퀴·관절점을 찾는다`, () => {
      const { input, truth, wheelbase, scale } = synthPhoto(preset, mirror);
      const t0 = performance.now();
      const r = detectFrame(input);
      const ms = performance.now() - t0;
      expect(r.ok).toBe(true);
      if (!r.ok) return;
      const J = r.skeleton.joints;
      const errs = {
        rearAxle: dist(J.rearAxle, truth.rearAxle), frontAxle: dist(J.frontAxle, truth.frontAxle),
        bb: dist(J.bb, truth.bb), headTop: dist(J.headTop, truth.headTop),
        headBottom: dist(J.headBottom, truth.headBottom), seatTop: dist(J.seatTop, truth.seatTop),
      };
      console.log(preset, mirror ? 'mirror' : '', r.skeleton.facing, r.preset, `${ms.toFixed(0)}ms`, 'conf', r.confidence.toFixed(2),
        'scale', r.scale.toFixed(3), 'vs', scale.toFixed(3), Object.fromEntries(Object.entries(errs).map(([k, v]) => [k, Math.round(v)])));
      expect(r.skeleton.facing).toBe(mirror ? 'left' : 'right');
      expect(errs.rearAxle).toBeLessThan(wheelbase * 0.02);
      expect(errs.frontAxle).toBeLessThan(wheelbase * 0.02);
      expect(errs.bb).toBeLessThan(wheelbase * 0.04);
      expect(errs.headTop).toBeLessThan(wheelbase * 0.05);
      expect(errs.headBottom).toBeLessThan(wheelbase * 0.05);
      expect(errs.seatTop).toBeLessThan(wheelbase * 0.08);
      expect(Math.abs(r.scale - scale) / scale).toBeLessThan(0.08);
    }, 30000);
  }

  it('바퀴가 없으면 실패를 알린다', () => {
    const W = 400, H = 300;
    const data = new Uint8ClampedArray(W * H * 4).fill(200);
    const r = detectFrame({ width: W, height: H, data, wheelDiameterMm: 680 });
    expect(r.ok).toBe(false);
  });
});

describe('관절점 보정 (snapSkeleton)', () => {
  it('어긋난 점은 경계로 돌아오고, 고정한 점은 그대로 있다', () => {
    const { input, truth } = synthPhoto('road');
    const r = detectFrame(input);
    if (!r.ok) throw new Error('detect failed');
    const wk = prepare(input);
    const moved = structuredClone(r.skeleton);
    moved.joints.headTop = { x: moved.joints.headTop.x + 50, y: moved.joints.headTop.y - 30 };
    // 1) 고정 없이 스냅 → 원래 위치 근처로 복귀
    const back = snapSkeleton(wk, moved, input.wheelDiameterMm, { snap: true, pinned: [] });
    expect(dist(back.skeleton.joints.headTop, truth.headTop)).toBeLessThan(25);
    // 2) 사용자가 옮긴 점으로 고정 → 그 점은 유지, 튜브는 거기 연결
    const pinned = snapSkeleton(wk, moved, input.wheelDiameterMm, { snap: true, pinned: ['headTop'] });
    expect(dist(pinned.skeleton.joints.headTop, moved.joints.headTop)).toBeLessThan(0.01);
    const ht = pinned.tubes.find((t) => t.id === 'head_tube')!.segs[0];
    expect(dist(ht.p1, moved.joints.headTop)).toBeLessThan(0.01);
    // 3) keepRadii: 굵기 유지
    const kept = snapSkeleton(wk, r.skeleton, input.wheelDiameterMm, { snap: false, pinned: [], keepRadii: true });
    expect(kept.skeleton.radii['down_tube']).toEqual(r.skeleton.radii['down_tube']);
    // 4) 자동 맞춤 끔(기본): 옮긴 점 하나만 바뀌고 나머지 점·굵기는 전부 그대로
    const one = snapSkeleton(wk, moved, input.wheelDiameterMm, { snap: false, pinned: ['headTop'], keepRadii: true });
    const pts = (j: object) => Object.entries(j).filter(([, v]) => v && typeof v === 'object' && 'x' in v) as [string, Vec2][];
    const before = new Map(pts(moved.joints));
    for (const [k, v] of pts(one.skeleton.joints)) expect(dist(v, before.get(k)!)).toBeLessThan(0.01);
    expect(JSON.stringify(one.skeleton.joints.bends ?? {})).toBe(JSON.stringify(moved.joints.bends ?? {}));
    expect(one.skeleton.radii).toEqual(moved.radii);
  }, 30000);
});

import { synthPhoto as synthClutter } from './clutter';
describe('체인링으로 BB 잡기', () => {
  it('체인링·크랭크가 BB를 가려도 BB를 정확히 찾는다', () => {
    const s = synthClutter({ preset: 'track', clutter: true, bg: 'foliage', color: '#1c2a5a' });
    const r = detectFrame(s.input);
    if (!r.ok) throw new Error('detect failed');
    expect(dist(r.skeleton.joints.bb, s.truth.bb)).toBeLessThan(s.wheelbase * 0.01);
  }, 30000);
});

import { EDGE_F, edgePoint, setTubeEdge, skeletonTubes } from '../src/sources/region/autoDetect';
describe('튜브 가장자리 한쪽만 조절', () => {
  it('끈 가장자리만 움직이고 반대쪽·다른 끝은 그대로', () => {
    const { input } = synthPhoto('road');
    const r = detectFrame(input);
    if (!r.ok) throw new Error('detect failed');
    const sk = structuredClone(r.skeleton);
    const [fa, fb] = EDGE_F;
    const L0 = edgePoint(sk, 'head_tube', fa, 1)!, R0 = edgePoint(sk, 'head_tube', fa, -1)!;
    const L1 = edgePoint(sk, 'head_tube', fb, 1)!, R1 = edgePoint(sk, 'head_tube', fb, -1)!;
    // 왼쪽 가장자리(앞쪽 손잡이)를 바깥으로 6px
    const dx = L0.x - R0.x, dy = L0.y - R0.y, l = Math.hypot(dx, dy);
    const target = { x: L0.x + (dx / l) * 6, y: L0.y + (dy / l) * 6 };
    setTubeEdge(sk, 'head_tube', fa, 1, target);
    expect(dist(edgePoint(sk, 'head_tube', fa, 1)!, target)).toBeLessThan(0.01);
    expect(dist(edgePoint(sk, 'head_tube', fa, -1)!, R0)).toBeLessThan(0.01);
    expect(dist(edgePoint(sk, 'head_tube', fb, 1)!, L1)).toBeLessThan(0.01);
    expect(dist(edgePoint(sk, 'head_tube', fb, -1)!, R1)).toBeLessThan(0.01);
    // 그려지는 튜브도 바뀜 (중심이 왼쪽으로 3px 이동 효과)
    const ht = skeletonTubes(sk).find((t) => t.id === 'head_tube')!.segs[0];
    expect(ht.radius0).toBeGreaterThan(r.skeleton.radii['head_tube'][0]);
  }, 30000);
});

import { flushSeatTop, minTtJoin, baseLine } from '../src/sources/region/autoDetect';
describe('경륜식 시트 클러스터 (시트튜브 끝 = 탑튜브 윗면)', () => {
  const sk = {
    joints: {
      rearAxle: { x: 100, y: 600 }, frontAxle: { x: 1100, y: 600 }, bb: { x: 500, y: 620 },
      seatTop: { x: 440, y: 150 }, headTop: { x: 980, y: 200 }, headBottom: { x: 1000, y: 330 },
      ssJoin: 0.1, ttJoin: 0.12, forkBend: 0, ttHead: 0.12, dtHead: 0.15,
    },
    radii: { top_tube: [14, 14] as [number, number] },
    wheels: [], facing: 'right' as const,
  } as any;
  it('탑튜브는 그대로, 시트튜브 끝이 탑튜브 윗면 높이로', () => {
    const before = baseLine(sk.joints, 'top_tube');
    const out = flushSeatTop(sk);
    const after = baseLine(out.joints, 'top_tube');
    expect(dist(after.P, before.P)).toBeLessThan(0.01);
    expect(dist(after.Q, before.Q)).toBeLessThan(0.01);
    // 시트튜브 끝에서 탑튜브 중심선까지 거리 = 반지름
    const { P, Q } = after, s = out.joints.seatTop;
    const d = Math.abs((Q.x - P.x) * (s.y - P.y) - (Q.y - P.y) * (s.x - P.x)) / Math.hypot(Q.x - P.x, Q.y - P.y);
    expect(d).toBeCloseTo(14, 0);
    expect(out.joints.ttJoin).toBeCloseTo(minTtJoin(out), 5);
  });
});
