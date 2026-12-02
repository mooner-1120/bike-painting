import { describe, expect, it } from 'vitest';
import { RegionEdit, type RegionData } from '../src/state/regions';

const rd = (): RegionData => ({
  kind: 'photo', width: 4, height: 2, image: {} as ImageData, imageDataUrl: '', lines: null, barrier: null, lineArt: null,
  masks: new Map([['top_tube', new Uint8Array(8).fill(255)]]),
});

describe('RegionEdit (copy-on-write)', () => {
  it('원본 배열은 바뀌지 않고 before 에 남는다', () => {
    const d = rd();
    const orig = d.masks.get('top_tube')!;
    const e = new RegionEdit(d);
    e.writable('top_tube')[0] = 0;
    expect(orig[0]).toBe(255);
    expect(d.masks.get('top_tube')![0]).toBe(0);
    expect(e.before.get('top_tube')).toBe(orig);
  });
  it('같은 편집에서 지운 뒤 다시 쓸 수 있다', () => {
    const d = rd();
    const e = new RegionEdit(d);
    e.remove('top_tube');
    const m = e.writable('top_tube');
    expect(m).toBeInstanceOf(Uint8Array);
    expect(m[0]).toBe(0);
    expect(e.before.get('top_tube')![0]).toBe(255);
  });
});
