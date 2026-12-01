// 튜브 → PartGeometry (테이퍼 캡슐 + 접합부 라운드)
import { partName, type FrameCanvas, type PartGeometry, type TubeSegment, type Vec2 } from '../../types';
import { rasterShapes, type Shape } from '../../engine/raster';
import { computeGeometry, type GeometryParams } from './geometry';

export const PARAM_W = 2400;
export const PARAM_H = 1500;
export const PX_PER_MM = 1.1;

export interface WheelInfo { c: Vec2; r: number; tire: number }
export interface ParametricFrame { frame: FrameCanvas; wheels: WheelInfo[] }

const add = (a: Vec2, b: Vec2, k = 1): Vec2 => ({ x: a.x + b.x * k, y: a.y + b.y * k });
const sub = (a: Vec2, b: Vec2): Vec2 => ({ x: a.x - b.x, y: a.y - b.y });
const norm = (a: Vec2): Vec2 => { const l = Math.hypot(a.x, a.y) || 1; return { x: a.x / l, y: a.y / l }; };

export function buildParametric(g: GeometryParams): ParametricFrame {
  const P = computeGeometry(g);
  const k = PX_PER_MM;
  const R = g.wheelDiameter / 2;
  const xmin = P.rearAxle.x - R, xmax = P.frontAxle.x + R;
  const ymin = Math.min(P.rearAxle.y, P.frontAxle.y) - R;
  const ymax = Math.max(P.seatTop.y, P.headTop.y, P.rearAxle.y + R, P.frontAxle.y + R);
  const ox = PARAM_W / 2 - ((xmin + xmax) / 2) * k;
  const oy = PARAM_H / 2 + ((ymin + ymax) / 2) * k;
  const px = (p: Vec2): Vec2 => ({ x: ox + p.x * k, y: oy - p.y * k });
  const seg = (a: Vec2, b: Vec2, d0: number, d1 = d0): TubeSegment => ({ p0: px(a), p1: px(b), radius0: (d0 / 2) * k, radius1: (d1 / 2) * k });

  const parts: { id: string; segs: TubeSegment[] }[] = [];

  // 체인스테이 / 시트스테이
  const toBB = norm(sub(P.bb, P.rearAxle));
  const toSS = norm(sub(P.ssTop, P.rearAxle));
  parts.push({ id: 'chain_stays', segs: [seg(add(P.rearAxle, toBB, 14), P.bb, g.csDia * 0.72, g.csDia)] });
  parts.push({ id: 'seat_stays', segs: [seg(add(P.rearAxle, toSS, 14), P.ssTop, g.ssDia * 0.8, g.ssDia)] });

  // 포크 블레이드
  const bladeTop = add(P.crown, P.steerUp, -8);
  if (g.forkStyle === 'curved') {
    const ctrl = add(add(bladeTop, sub(P.frontAxle, bladeTop), 0.6), P.forkForward, -g.forkOffset * 0.55);
    const n = 6;
    const pts: Vec2[] = [];
    for (let i = 0; i <= n; i++) {
      const t = i / n, it = 1 - t;
      pts.push({
        x: it * it * bladeTop.x + 2 * it * t * ctrl.x + t * t * P.frontAxle.x,
        y: it * it * bladeTop.y + 2 * it * t * ctrl.y + t * t * P.frontAxle.y,
      });
    }
    const segs: TubeSegment[] = [];
    for (let i = 0; i < n; i++) {
      const d0 = g.forkDia * (1 - 0.4 * (i / n)), d1 = g.forkDia * (1 - 0.4 * ((i + 1) / n));
      segs.push(seg(pts[i], pts[i + 1], d0, d1));
    }
    parts.push({ id: 'fork_blades', segs });
  } else {
    parts.push({ id: 'fork_blades', segs: [seg(bladeTop, P.frontAxle, g.forkDia, g.forkDia * 0.7)] });
  }

  // 메인 삼각
  const ttFront = add(P.headTop, P.steerUp, -Math.max(16, g.ttDia * 0.65));
  const dtTop = add(P.headBottom, P.steerUp, Math.max(18, g.dtDia * 0.6));
  parts.push({ id: 'down_tube', segs: [seg(P.bb, dtTop, g.dtDia, g.dtDia * 0.95)] });
  parts.push({ id: 'top_tube', segs: [seg(P.seatCluster, ttFront, g.ttDia * 0.92, g.ttDia)] });
  parts.push({ id: 'seat_tube', segs: [seg(P.bb, add(P.seatTop, P.seatDir, 6), g.stDia)] });
  parts.push({ id: 'head_tube', segs: [seg(add(P.headBottom, P.steerUp, -2), add(P.headTop, P.steerUp, 2), g.htDiaBottom, g.htDiaTop)] });

  // 포크 크라운
  const crownC = add(P.crown, P.steerUp, 3);
  const cw = g.forkDia * 0.75;
  parts.push({ id: 'fork_crown', segs: [seg(add(crownC, P.forkForward, -cw), add(crownC, P.forkForward, cw), g.forkDia * 0.62)] });

  // BB 쉘 (측면에서 원)
  const bbR = Math.max(21, g.dtDia / 2 + 2);
  parts.push({ id: 'bb_shell', segs: [seg(add(P.bb, { x: -1, y: 0 }, 1), add(P.bb, { x: 1, y: 0 }, 1), bbR * 2)] });

  // 드롭아웃
  const bladeDir = norm(sub(bladeTop, P.frontAxle));
  parts.push({
    id: 'dropouts',
    segs: [
      seg(P.rearAxle, add(P.rearAxle, toBB, 26), 19, 15),
      seg(P.rearAxle, add(P.rearAxle, toSS, 26), 19, 13),
      seg(P.frontAxle, add(P.frontAxle, bladeDir, 22), 15, 12),
    ],
  });

  // 러그 (클래식)
  if (g.lugs) {
    const sleeve = (from: Vec2, dir: Vec2, len: number, dia: number) => seg(from, add(from, dir, len), dia + 3.2, dia + 2.4);
    const ttDir = norm(sub(P.seatCluster, ttFront));
    const dtDir = norm(sub(P.bb, dtTop));
    const stDown = { x: -P.seatDir.x, y: -P.seatDir.y };
    parts.push({
      id: 'lugs',
      segs: [
        sleeve(ttFront, ttDir, 42, g.ttDia),
        seg(add(P.headTop, P.steerUp, -30), add(P.headTop, P.steerUp, 1), g.htDiaTop + 3.2),
        sleeve(dtTop, dtDir, 48, g.dtDia),
        seg(add(P.headBottom, P.steerUp, -1), add(P.headBottom, P.steerUp, 30), g.htDiaBottom + 3.2),
        sleeve(add(P.seatTop, P.seatDir, 6), stDown, 50, g.stDia),
        sleeve(P.seatCluster, { x: -ttDir.x, y: -ttDir.y }, 36, g.ttDia),
        sleeve(P.bb, norm(sub(dtTop, P.bb)), 52, g.dtDia),
        sleeve(P.bb, P.seatDir, 46, g.stDia),
        sleeve(P.bb, { x: -toBB.x, y: -toBB.y }, 42, g.csDia),
      ],
    });
  }

  const geos: PartGeometry[] = parts.map((p) => {
    const shapes: Shape[] = p.segs.map((s) => ({ kind: 'capsule', seg: s }));
    return {
      id: p.id,
      name: partName(p.id),
      mask: rasterShapes(shapes, PARAM_W, PARAM_H),
      axis: p.segs,
      shading: { kind: 'synthetic' },
    };
  });

  const wheels: WheelInfo[] = [P.rearAxle, P.frontAxle].map((c) => ({ c: px(c), r: R * k, tire: g.tireWidth * k }));
  return { frame: { width: PARAM_W, height: PARAM_H, scale: 1 / k, parts: geos }, wheels };
}
