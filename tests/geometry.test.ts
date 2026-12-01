import { describe, expect, it } from 'vitest';
import { computeGeometry, CROWN_STACK } from '../src/sources/parametric/geometry';
import { PRESETS } from '../src/sources/parametric/presets';
import { buildParametric } from '../src/sources/parametric/buildParts';

const road = PRESETS[0].params;

describe('geometry', () => {
  it('체인스테이 길이와 BB 드롭이 맞다', () => {
    const p = computeGeometry(road);
    expect(Math.hypot(p.rearAxle.x, p.rearAxle.y)).toBeCloseTo(road.chainstayLength, 6);
    expect(p.rearAxle.y).toBeCloseTo(road.bbDrop, 6);
    expect(p.frontAxle.y).toBeCloseTo(road.bbDrop, 6);
  });

  it('시트튜브 길이와 시트각이 맞다', () => {
    const p = computeGeometry(road);
    expect(Math.hypot(p.seatTop.x, p.seatTop.y)).toBeCloseTo(road.seatTubeLength, 6);
    const ang = (Math.atan2(p.seatTop.y, -p.seatTop.x) * 180) / Math.PI;
    expect(ang).toBeCloseTo(road.seatAngle, 6);
  });

  it('헤드튜브 각도·길이가 맞다', () => {
    const p = computeGeometry(road);
    const dx = p.headTop.x - p.headBottom.x, dy = p.headTop.y - p.headBottom.y;
    expect(Math.hypot(dx, dy)).toBeCloseTo(road.headTubeLength, 6);
    expect((Math.atan2(dy, -dx) * 180) / Math.PI).toBeCloseTo(road.headAngle, 6);
  });

  it('유효 탑튜브 = 헤드튜브 상단 높이에서 시트튜브 연장선까지의 수평거리', () => {
    const p = computeGeometry(road);
    const seatX = -p.headTop.y / Math.tan((road.seatAngle * Math.PI) / 180);
    expect(p.headTop.x - seatX).toBeCloseTo(road.topTubeLength, 6);
  });

  it('포크 오프셋: 앞 액슬이 조향축에서 오프셋만큼 떨어져 있다', () => {
    const p = computeGeometry(road);
    // 조향축 위 점(headBottom)과 방향 steerUp → 액슬까지 수직거리
    const vx = p.frontAxle.x - p.headBottom.x, vy = p.frontAxle.y - p.headBottom.y;
    const perp = vx * p.forkForward.x + vy * p.forkForward.y;
    expect(perp).toBeCloseTo(road.forkOffset, 6);
    const along = -(vx * p.steerUp.x + vy * p.steerUp.y);
    expect(along).toBeCloseTo(Math.sqrt(road.forkLength ** 2 - road.forkOffset ** 2) + CROWN_STACK, 6);
  });

  it('휠베이스가 현실적인 범위', () => {
    for (const pr of PRESETS) {
      const p = computeGeometry(pr.params);
      const wb = p.frontAxle.x - p.rearAxle.x;
      expect(wb).toBeGreaterThan(900);
      expect(wb).toBeLessThan(1300);
    }
  });

  it('모든 프리셋이 캔버스 안에 파트를 만든다', () => {
    for (const pr of PRESETS) {
      const { frame } = buildParametric(pr.params);
      for (const part of frame.parts) {
        expect(part.mask.w).toBeGreaterThan(0);
        expect(part.mask.x0).toBeGreaterThanOrEqual(0);
        expect(part.mask.x0 + part.mask.w).toBeLessThanOrEqual(frame.width);
      }
    }
  });
});
