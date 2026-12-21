// 이미지/도면 파일 → ImageData (브라우저 전용)
import { PART_DEFS } from '../../types';

/**
 * 작업 해상도 상한. 휴대폰(손가락 입력)은 캔버스 메모리 한도가 작아(아이폰 사파리는 페이지 전체 수백 MB)
 * 1600x1200 으로 낮춘다. 2400x1600 캔버스 한 장이 약 15MB.
 */
const small = () => typeof matchMedia !== 'undefined' && matchMedia('(pointer: coarse)').matches;
export const maxSize = () => (small() ? { w: 1600, h: 1200 } : { w: 2400, h: 1600 });

function fitSize(w: number, h: number) {
  const M = maxSize();
  const k = Math.min(M.w / w, M.h / h, w < M.w / 2 ? M.w / w : 1);
  return { w: Math.max(1, Math.round(w * Math.min(k, 4))), h: Math.max(1, Math.round(h * Math.min(k, 4))) };
}

/** 다 쓴 캔버스의 메모리를 바로 돌려줌 (아이폰은 GC 를 기다리다 한도를 넘기 쉬움) */
export function releaseCanvas(c: HTMLCanvasElement) { c.width = 0; c.height = 0; }

function ctx2d(c: HTMLCanvasElement, opts?: CanvasRenderingContext2DSettings) {
  const ctx = c.getContext('2d', opts);
  if (!ctx) throw new Error('캔버스를 만들 수 없습니다 (기기 메모리 부족). 다른 탭을 닫거나 더 작은 사진으로 해 보세요');
  return ctx;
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
    im.decoding = 'async';
    im.onload = () => res(im);
    im.onerror = () => rej(new Error('이미지를 읽지 못했습니다. HEIC 등 지원하지 않는 형식이면 JPG/PNG 로 바꿔 주세요 (아이폰: 설정 → 카메라 → 포맷 → 높은 호환성)'));
    im.src = src;
  });
}

function drawToImageData(src: CanvasImageSource, w: number, h: number, background?: string): ImageData {
  const c = document.createElement('canvas');
  c.width = w; c.height = h;
  try {
    const ctx = ctx2d(c, { willReadFrequently: true });
    if (background) { ctx.fillStyle = background; ctx.fillRect(0, 0, w, h); }
    ctx.drawImage(src, 0, 0, w, h);
    return ctx.getImageData(0, 0, w, h);
  } finally {
    releaseCanvas(c);
  }
}

export interface ImportedImage {
  image: ImageData;
  dataUrl: string;      // 저장용 (작업 해상도로 재인코딩)
  svgText?: string;
}

export function imageDataToDataURL(img: ImageData, type = 'image/png', q?: number): string {
  const c = document.createElement('canvas');
  c.width = img.width; c.height = img.height;
  try {
    ctx2d(c).putImageData(img, 0, 0);
    return c.toDataURL(type, q);
  } finally {
    releaseCanvas(c);
  }
}

export async function imageFromDataURL(url: string, w: number, h: number): Promise<ImageData> {
  const im = await loadImage(url);
  return drawToImageData(im, w, h);
}

/**
 * 사진 디코딩. 환경마다 막히는 길이 달라(앱 안 웹뷰의 blob: 차단, 오래된 사파리 등) 차례로 시도:
 * 1) 파일 URL(blob:)  2) createImageBitmap  3) data URL
 */
async function decodeRaster(file: File, bg?: string): Promise<ImageData> {
  const errors: string[] = [];
  const draw = (src: CanvasImageSource, w0: number, h0: number) => {
    const { w, h } = fitSize(w0 || 1600, h0 || 1000);
    return drawToImageData(src, w, h, bg);
  };
  let url: string | null = null;
  try {
    url = URL.createObjectURL(file);
    const im = await loadImage(url);
    return draw(im, im.naturalWidth, im.naturalHeight);
  } catch (e: any) { errors.push('blob: ' + (e?.message ?? e)); }
  finally { if (url) URL.revokeObjectURL(url); }
  if (typeof createImageBitmap === 'function') {
    try {
      const bm = await createImageBitmap(file);
      try { return draw(bm, bm.width, bm.height); } finally { bm.close(); }
    } catch (e: any) { errors.push('bitmap: ' + (e?.message ?? e)); }
  }
  try {
    const im = await loadImage(await readAsDataURL(file));
    return draw(im, im.naturalWidth, im.naturalHeight);
  } catch (e: any) { errors.push('dataURL: ' + (e?.message ?? e)); }
  console.warn('decodeRaster failed', errors);
  throw new Error(`사진을 읽지 못했습니다 (${file.type || '형식 모름'}, ${(file.size / 1048576).toFixed(1)}MB). JPG/PNG 로 바꿔 보시거나, 아이폰이면 설정 → 카메라 → 포맷 → 높은 호환성. [${errors.map((x) => x.split(':')[0]).join('/')}]`);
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
  let image: ImageData;
  if (isSvg) {
    const im = await loadImage('data:image/svg+xml;charset=utf-8,' + encodeURIComponent(svgText!));
    const { w, h } = fitSize(im.naturalWidth || 1600, im.naturalHeight || 1000);
    image = drawToImageData(im, w, h, mode === 'drawing' ? '#ffffff' : undefined);
  } else {
    image = await decodeRaster(file, mode === 'drawing' ? '#ffffff' : undefined);
  }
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
