// 이미지/도면 파일 → ImageData (브라우저 전용)
import { PART_DEFS } from '../../types';

export const MAX_W = 2400;
export const MAX_H = 1600;

function fitSize(w: number, h: number) {
  const k = Math.min(MAX_W / w, MAX_H / h, w < 1200 ? 2400 / w : 1);
  return { w: Math.round(w * Math.min(k, 4)), h: Math.round(h * Math.min(k, 4)) };
}

export function readAsDataURL(file: Blob): Promise<string> {
  return new Promise((res, rej) => {
    const r = new FileReader();
    r.onload = () => res(r.result as string);
    r.onerror = rej;
    r.readAsDataURL(file);
  });
}

export function loadImage(src: string): Promise<HTMLImageElement> {
  return new Promise((res, rej) => {
    const im = new Image();
    im.onload = () => res(im);
    im.onerror = () => rej(new Error('이미지를 불러오지 못했습니다'));
    im.src = src;
  });
}

function drawToImageData(src: CanvasImageSource, w: number, h: number, background?: string): ImageData {
  const c = document.createElement('canvas');
  c.width = w; c.height = h;
  const ctx = c.getContext('2d', { willReadFrequently: true })!;
  if (background) { ctx.fillStyle = background; ctx.fillRect(0, 0, w, h); }
  ctx.drawImage(src, 0, 0, w, h);
  return ctx.getImageData(0, 0, w, h);
}

export interface ImportedImage {
  image: ImageData;
  dataUrl: string;      // 저장용 (작업 해상도로 재인코딩)
  svgText?: string;
}

export function imageDataToDataURL(img: ImageData, type = 'image/png', q?: number): string {
  const c = document.createElement('canvas');
  c.width = img.width; c.height = img.height;
  c.getContext('2d')!.putImageData(img, 0, 0);
  return c.toDataURL(type, q);
}

export async function imageFromDataURL(url: string, w: number, h: number): Promise<ImageData> {
  const im = await loadImage(url);
  return drawToImageData(im, w, h);
}

export async function importFile(file: File, mode: 'drawing' | 'photo'): Promise<ImportedImage> {
  const name = file.name.toLowerCase();
  if (name.endsWith('.pdf') || file.type === 'application/pdf') {
    const pdfjs = await import('pdfjs-dist');
    pdfjs.GlobalWorkerOptions.workerSrc = new URL('pdfjs-dist/build/pdf.worker.min.mjs', import.meta.url).toString();
    const doc = await pdfjs.getDocument({ data: await file.arrayBuffer() }).promise;
    const page = await doc.getPage(1);
    const vp0 = page.getViewport({ scale: 1 });
    const { w } = fitSize(vp0.width, vp0.height);
    const vp = page.getViewport({ scale: w / vp0.width });
    const c = document.createElement('canvas');
    c.width = Math.round(vp.width); c.height = Math.round(vp.height);
    const ctx = c.getContext('2d', { willReadFrequently: true })!;
    ctx.fillStyle = '#fff'; ctx.fillRect(0, 0, c.width, c.height);
    await page.render({ canvasContext: ctx, viewport: vp }).promise;
    const image = ctx.getImageData(0, 0, c.width, c.height);
    return { image, dataUrl: c.toDataURL('image/png') };
  }
  const isSvg = name.endsWith('.svg') || file.type === 'image/svg+xml';
  const svgText = isSvg ? await file.text() : undefined;
  const url = isSvg ? 'data:image/svg+xml;charset=utf-8,' + encodeURIComponent(svgText!) : await readAsDataURL(file);
  const im = await loadImage(url);
  const { w, h } = fitSize(im.naturalWidth || 1600, im.naturalHeight || 1000);
  const image = drawToImageData(im, w, h, mode === 'drawing' ? '#ffffff' : undefined);
  return {
    image,
    dataUrl: mode === 'photo' ? imageDataToDataURL(image, 'image/jpeg', 0.92) : imageDataToDataURL(image),
    svgText,
  };
}

/**
 * SVG 도면의 id / class / data-part 이름으로 파트 자동 매핑.
 * 예: <path id="top_tube">, <g class="down_tube">, <path data-part="fork_blades">
 */
export async function svgPartMasks(svgText: string, W: number, H: number): Promise<Map<string, Uint8Array>> {
  const out = new Map<string, Uint8Array>();
  const doc = new DOMParser().parseFromString(svgText, 'image/svg+xml');
  const root = doc.documentElement;
  if (root.nodeName !== 'svg') return out;
  for (const def of PART_DEFS) {
    const sel = `#${def.id}, .${def.id}, [data-part="${def.id}"], #${def.id.replace('_', '-')}`;
    let matched: Element[] = [];
    try { matched = Array.from(root.querySelectorAll(sel)); } catch { matched = []; }
    if (!matched.length) continue;
    const clone = root.cloneNode(true) as Element;
    // 모든 도형 숨기고 매칭 요소만 검정 채움
    const style = doc.createElementNS('http://www.w3.org/2000/svg', 'style');
    style.textContent = `* { visibility: hidden; } .__bps_on, .__bps_on * { visibility: visible !important; fill: #000 !important; stroke: #000 !important; }`;
    clone.insertBefore(style, clone.firstChild);
    const cloneMatched = Array.from(clone.querySelectorAll(sel));
    cloneMatched.forEach((el) => el.setAttribute('class', ((el.getAttribute('class') ?? '') + ' __bps_on').trim()));
    const txt = new XMLSerializer().serializeToString(clone);
    try {
      const im = await loadImage('data:image/svg+xml;charset=utf-8,' + encodeURIComponent(txt));
      const data = drawToImageData(im, W, H).data;
      const m = new Uint8Array(W * H);
      let any = false;
      for (let i = 0; i < W * H; i++) if (data[i * 4 + 3] > 100) { m[i] = 255; any = true; }
      if (any) out.set(def.id, m);
    } catch { /* 무시 */ }
  }
  return out;
}
