// 지오메트리 수치 → 관절점 좌표 (mm, BB 원점, y 위쪽 +)
import type { Vec2 } from '../../types';

export interface GeometryParams {
  wheelDiameter: number;    // 타이어 포함 외경
  tireWidth: number;
  seatTubeLength: number;   // BB 중심 ~ 시트튜브 끝(c-t)
  topTubeLength: number;    // 유효(수평) 탑튜브
  headAngle: number;        // deg
  seatAngle: number;        // deg
  headTubeLength: number;
  chainstayLength: number;
  bbDrop: number;
  forkLength: number;       // axle-to-crown
  forkOffset: number;
  ttDia: number; dtDia: number; stDia: number;
  htDiaTop: number; htDiaBottom: number;
  ssDia: number; csDia: number; forkDia: number;
  forkStyle: 'curved' | 'straight';
  lugs: boolean;
}

export interface FramePoints {
  bb: Vec2;
  rearAxle: Vec2;
  frontAxle: Vec2;
  seatTop: Vec2;
  seatCluster: Vec2;   // 탑튜브-시트튜브 접합
  ssTop: Vec2;         // 시트스테이 상단 접합
  headTop: Vec2;
  headBottom: Vec2;
  crown: Vec2;
  steerUp: Vec2;       // 조향축 단위 벡터(위)
  forkForward: Vec2;   // 조향축 수직(앞)
  seatDir: Vec2;       // 시트튜브 단위 벡터(위)
}

const rad = (d: number) => (d * Math.PI) / 180;
const add = (a: Vec2, b: Vec2, k = 1): Vec2 => ({ x: a.x + b.x * k, y: a.y + b.y * k });

export const CROWN_STACK = 12; // 하단 헤드셋 스택(mm)

export function computeGeometry(g: GeometryParams): FramePoints {
  const bb = { x: 0, y: 0 };
  const drop = g.bbDrop;
  const csH = Math.sqrt(Math.max(0, g.chainstayLength ** 2 - drop ** 2));
  const rearAxle = { x: -csH, y: drop };

  const sa = rad(g.seatAngle);
  const seatDir = { x: -Math.cos(sa), y: Math.sin(sa) };
  const seatTop = add(bb, seatDir, g.seatTubeLength);

  const ha = rad(g.headAngle);
  const steerUp = { x: -Math.cos(ha), y: Math.sin(ha) };
  const forkForward = { x: Math.sin(ha), y: Math.cos(ha) };

  const axisLen = Math.sqrt(Math.max(0, g.forkLength ** 2 - g.forkOffset ** 2));
  // 앞 액슬 기준 상대 위치
  const crownRel = add(add({ x: 0, y: 0 }, forkForward, -g.forkOffset), steerUp, axisLen);
  const headBottomRel = add(crownRel, steerUp, CROWN_STACK);
  const headTopRel = add(headBottomRel, steerUp, g.headTubeLength);
  const headTopY = drop + headTopRel.y;
  // 유효 탑튜브: 헤드튜브 상단 높이에서 시트튜브 연장선까지의 수평 거리
  const seatXAtY = (y: number) => -y / Math.tan(sa);
  const headTopX = seatXAtY(headTopY) + g.topTubeLength;
  const frontAxle = { x: headTopX - headTopRel.x, y: drop };

  const crown = add(frontAxle, crownRel);
  const headBottom = add(frontAxle, headBottomRel);
  const headTop = add(frontAxle, headTopRel);
  const seatCluster = add(seatTop, seatDir, -Math.max(18, g.ttDia * 0.6));
  const ssTop = add(seatTop, seatDir, -Math.max(30, g.ttDia * 0.6 + g.ssDia * 1.4));

  return { bb, rearAxle, frontAxle, seatTop, seatCluster, ssTop, headTop, headBottom, crown, steerUp, forkForward, seatDir };
}

/** 휠베이스 등 요약 수치 */
export function summarize(g: GeometryParams) {
  const p = computeGeometry(g);
  const stack = p.headTop.y;
  const reach = p.headTop.x;
  return {
    wheelbase: p.frontAxle.x - p.rearAxle.x,
    stack,
    reach,
    frontCenter: Math.hypot(p.frontAxle.x, p.frontAxle.y),
  };
}
