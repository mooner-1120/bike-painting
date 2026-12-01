import { describe, expect, it } from 'vitest';
import { closeGaps, decodeRLE, encodeRLE, estimateAxis, floodRegion, growIntoLines, magicWand, tubeFromLine } from '../src/sources/region/regionFill';
import { rasterShapes } from '../src/engine/raster';

const W = 200, H = 120;
/** 가로로 누운 튜브(중심 y=60, 반지름 12) 외곽선만 그린 도면 */
function drawing(gapAt = -1): Uint8Array {
  const m = new Uint8Array(W * H);
  for (let x = 20; x <= 180; x++) {
    if (Math.abs(x - gapAt) > 1) m[48 * W + x] = 1;
    m[72 * W + x] = 1;
  }
  for (let y = 48; y <= 72; y++) { m[y * W + 20] = 1; m[y * W + 180] = 1; }
  return m;
}
function img(fill: (x: number, y: number) => [number, number, number]) {
  const data = new Uint8ClampedArray(W * H * 4);
  for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) {
    const [r, g, b] = fill(x, y); const i = (y * W + x) * 4;
    data[i] = r; data[i + 1] = g; data[i + 2] = b; data[i + 3] = 255;
  }
  return { width: W, height: H, data, colorSpace: 'srgb' } as unknown as ImageData;
}

describe('region (모드 B/C)', () => {
  it('닫힌 영역 플러드필 + 선 안쪽까지 확장', () => {
    const lines = drawing();
    const r = floodRegion(lines, W, H, 100, 60)!;
    expect(r).not.toBeNull();
    expect(r[60 * W + 100]).toBe(1);
    expect(r[30 * W + 100]).toBe(0);
    const g = growIntoLines(r, lines, W, H, 2);
    expect(g[48 * W + 100]).toBe(1); // 선 픽셀 포함
    expect(g[46 * W + 100]).toBe(0);
  });

  it('바깥(배경) 클릭은 거부', () => {
    expect(floodRegion(drawing(), W, H, 5, 5)).toBeNull();
  });

  it('틈 메우기: 3px 틈이 있으면 새지만 선을 2px 굵게 하면 닫힌다', () => {
    const lines = drawing(100);
    expect(floodRegion(lines, W, H, 100, 60)).toBeNull();
    expect(floodRegion(closeGaps(lines, W, H, 1), W, H, 100, 60)).toBeNull();
    const barrier = closeGaps(lines, W, H, 2);
    const r = floodRegion(barrier, W, H, 100, 60)!;
    expect(r).not.toBeNull();
    // 원래 선 위치까지 되돌려 확장 (반대편으로 넘어가지 않음)
    const g = growIntoLines(r, barrier, W, H, 3);
    expect(g[48 * W + 60]).toBe(1);
    expect(g[45 * W + 60]).toBe(0);
  });

  it('PCA 축 추정: 방향과 반지름', () => {
    const am = rasterShapes([{ kind: 'capsule', seg: { p0: { x: 30, y: 30 }, p1: { x: 170, y: 90 }, radius0: 10, radius1: 10 } }], W, H);
    const m = new Uint8Array(W * H);
    for (let y = 0; y < am.h; y++) for (let x = 0; x < am.w; x++) if (am.data[y * am.w + x] > 127) m[(am.y0 + y) * W + am.x0 + x] = 255;
    const [seg] = estimateAxis(m, W, H);
    const ang = Math.atan2(seg.p1.y - seg.p0.y, seg.p1.x - seg.p0.x);
    expect(Math.abs(Math.abs(ang) - Math.atan2(60, 140))).toBeLessThan(0.03);
    expect(seg.radius0).toBeGreaterThan(8);
    expect(seg.radius0).toBeLessThan(12);
  });

  it('RLE 왕복', () => {
    const m = new Uint8Array(1000);
    m.fill(255, 100, 300); m.fill(255, 999, 1000);
    expect(Array.from(decodeRLE(encodeRLE(m), 1000))).toEqual(Array.from(m));
  });

  it('마술봉은 반경 밖으로 번지지 않는다', () => {
    const im = img(() => [20, 20, 20]);
    const r = magicWand(im, 100, 60, 0.1, 30);
    expect(r[60 * W + 125]).toBe(1);
    expect(r[60 * W + 140]).toBe(0);
  });

  it('튜브 라인: 반사광 줄을 건너뛰고 폭을 추정', () => {
    // 파란 배경 위 검은 튜브 (y 48~72) + y=52 에 흰 하이라이트 줄
    const im = img((_x, y) => (y >= 48 && y <= 72 ? (y >= 52 && y <= 53 ? [240, 240, 240] : [25, 25, 28]) : [120, 170, 230]));
    const res = tubeFromLine(im, { x: 30, y: 60 }, { x: 170, y: 60 }, { tol: 0.1 })!;
    expect(res).not.toBeNull();
    expect(res.seg.radius0).toBeGreaterThan(11);
    expect(res.seg.radius0).toBeLessThan(14.5);
    expect(res.mask[50 * W + 100]).toBe(1);
    expect(res.mask[44 * W + 100]).toBe(0);
  });
});
