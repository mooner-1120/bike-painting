// 데칼/글자 소스 → RasterImage (브라우저 캔버스 사용). 비동기 소스는 로드 후 onReady 호출.
import type { DecalSource } from '../types';
import type { RasterImage } from '../engine/decal';

const cache = new Map<string, RasterImage | 'loading' | 'error'>();
let onReady: () => void = () => {};
export function setAssetReadyHandler(fn: () => void) { onReady = fn; }

function canvas(w: number, h: number) {
  const c = document.createElement('canvas');
  c.width = Math.max(1, Math.round(w)); c.height = Math.max(1, Math.round(h));
  return c;
}

function rasterText(src: DecalSource): RasterImage {
  const size = 200;
  const font = `${src.italic ? 'italic ' : ''}${src.bold ? '900 ' : '500 '}${size}px ${src.font || 'sans-serif'}`;
  const probe = canvas(4, 4).getContext('2d')!;
  probe.font = font;
  const text = src.data || ' ';
  const m = probe.measureText(text);
  const ow = ((src.outlineWidth ?? 0) / 100) * size;
  const pad = Math.ceil(ow + 8);
  const asc = m.actualBoundingBoxAscent || size * 0.8;
  const desc = m.actualBoundingBoxDescent || size * 0.2;
  const w = Math.ceil(m.width + pad * 2), h = Math.ceil(asc + desc + pad * 2);
  const c = canvas(w, h);
  const ctx = c.getContext('2d', { willReadFrequently: true })!;
  ctx.font = font;
  ctx.textBaseline = 'alphabetic';
  if (ow > 0) {
    ctx.lineJoin = 'round';
    ctx.lineWidth = ow * 2;
    ctx.strokeStyle = src.outlineColor || '#000';
    ctx.strokeText(text, pad, pad + asc);
  }
  ctx.fillStyle = src.color || '#ffffff';
  ctx.fillText(text, pad, pad + asc);
  const d = ctx.getImageData(0, 0, c.width, c.height);
  return { w: d.width, h: d.height, data: d.data };
}

export function recolorSvg(svg: string, color: string): string {
  return svg
    .replace(/fill\s*=\s*"(?!none)[^"]*"/gi, `fill="${color}"`)
    .replace(/fill\s*:\s*(?!none)[^;"}]+/gi, `fill:${color}`)
    .replace(/<svg\b/i, `<svg fill="${color}"`);
}

function loadAsync(key: string, url: string, maxW = 1600) {
  cache.set(key, 'loading');
  const im = new Image();
  im.onload = () => {
    let w = im.naturalWidth || 800, h = im.naturalHeight || 400;
    const k = Math.min(maxW / w, 4);
    w *= k; h *= k;
    const c = canvas(w, h);
    const ctx = c.getContext('2d', { willReadFrequently: true })!;
    ctx.drawImage(im, 0, 0, c.width, c.height);
    const d = ctx.getImageData(0, 0, c.width, c.height);
    cache.set(key, { w: d.width, h: d.height, data: d.data });
    onReady();
  };
  im.onerror = () => { cache.set(key, 'error'); onReady(); };
  im.src = url;
}

const EMPTY: RasterImage = { w: 1, h: 1, data: new Uint8ClampedArray(4) };

export function resolveSource(src: DecalSource): RasterImage | null {
  const key = JSON.stringify(src);
  const hit = cache.get(key);
  if (hit === 'loading') return null;
  if (hit === 'error') return EMPTY;
  if (hit) return hit;
  if (src.kind === 'text') {
    const r = rasterText(src);
    cache.set(key, r);
    return r;
  }
  if (!src.data) return EMPTY;
  if (src.kind === 'svg') {
    let svg = src.data;
    if (src.color) svg = recolorSvg(svg, src.color);
    loadAsync(key, 'data:image/svg+xml;charset=utf-8,' + encodeURIComponent(svg));
    return null;
  }
  loadAsync(key, src.data);
  return null;
}
