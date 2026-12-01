// 배경 + 휠 + (사진) + 도색 결과 + (도면 선) 합성
import type { WheelInfo } from '../sources/parametric/buildParts';
import type { Background } from '../state/projectStore';

export function imageDataCanvas(img: ImageData, reuse?: HTMLCanvasElement): HTMLCanvasElement {
  const c = reuse ?? document.createElement('canvas');
  if (c.width !== img.width || c.height !== img.height) { c.width = img.width; c.height = img.height; }
  c.getContext('2d')!.putImageData(img, 0, 0);
  return c;
}

export function drawBackground(ctx: CanvasRenderingContext2D, W: number, H: number, bg: Background) {
  if (bg === 'white') { ctx.fillStyle = '#ffffff'; ctx.fillRect(0, 0, W, H); return; }
  if (bg === 'dark') { ctx.fillStyle = '#1c1e22'; ctx.fillRect(0, 0, W, H); return; }
  if (bg === 'studio') {
    const g = ctx.createRadialGradient(W * 0.5, H * 0.42, H * 0.1, W * 0.5, H * 0.5, W * 0.75);
    g.addColorStop(0, '#fbfbfb'); g.addColorStop(0.6, '#e3e4e6'); g.addColorStop(1, '#c4c6ca');
    ctx.fillStyle = g; ctx.fillRect(0, 0, W, H);
    return;
  }
  const sky = ctx.createLinearGradient(0, 0, 0, H * 0.72);
  sky.addColorStop(0, '#7fb6e8'); sky.addColorStop(1, '#dbeaf4');
  ctx.fillStyle = sky; ctx.fillRect(0, 0, W, H * 0.72);
  const gr = ctx.createLinearGradient(0, H * 0.72, 0, H);
  gr.addColorStop(0, '#9aa38a'); gr.addColorStop(1, '#6b7560');
  ctx.fillStyle = gr; ctx.fillRect(0, H * 0.72, W, H * 0.28);
  // 먼 산
  ctx.fillStyle = 'rgba(110,135,160,0.45)';
  ctx.beginPath(); ctx.moveTo(0, H * 0.72);
  for (let x = 0; x <= W; x += W / 12) ctx.lineTo(x, H * (0.62 + 0.06 * Math.sin(x * 0.004) + 0.03 * Math.sin(x * 0.011)));
  ctx.lineTo(W, H * 0.72); ctx.fill();
}

export function drawWheels(ctx: CanvasRenderingContext2D, wheels: WheelInfo[], shadow: boolean) {
  if (!wheels.length) return;
  if (shadow) {
    const groundY = Math.max(...wheels.map((w) => w.c.y + w.r));
    const x0 = Math.min(...wheels.map((w) => w.c.x)), x1 = Math.max(...wheels.map((w) => w.c.x));
    const g = ctx.createRadialGradient((x0 + x1) / 2, groundY, 10, (x0 + x1) / 2, groundY, (x1 - x0) * 0.9);
    g.addColorStop(0, 'rgba(0,0,0,0.28)'); g.addColorStop(1, 'rgba(0,0,0,0)');
    ctx.save();
    ctx.translate(0, groundY); ctx.scale(1, 0.06); ctx.translate(0, -groundY);
    ctx.fillStyle = g;
    ctx.beginPath(); ctx.arc((x0 + x1) / 2, groundY, (x1 - x0) * 0.9, 0, Math.PI * 2); ctx.fill();
    ctx.restore();
  }
  for (const w of wheels) {
    const rimR = w.r - w.tire;
    ctx.save();
    // 스포크
    ctx.strokeStyle = 'rgba(120,124,130,0.85)';
    ctx.lineWidth = 1.6;
    for (let i = 0; i < 32; i++) {
      const a = (i / 32) * Math.PI * 2;
      const side = i % 2 ? 1 : -1;
      const ha = a + side * 0.18;
      ctx.beginPath();
      ctx.moveTo(w.c.x + Math.cos(ha) * 22, w.c.y + Math.sin(ha) * 22);
      ctx.lineTo(w.c.x + Math.cos(a) * (rimR - 6), w.c.y + Math.sin(a) * (rimR - 6));
      ctx.stroke();
    }
    // 림
    ctx.lineWidth = 16;
    ctx.strokeStyle = '#3b3e44';
    ctx.beginPath(); ctx.arc(w.c.x, w.c.y, rimR - 8, 0, Math.PI * 2); ctx.stroke();
    ctx.lineWidth = 3; ctx.strokeStyle = '#8b9099';
    ctx.beginPath(); ctx.arc(w.c.x, w.c.y, rimR - 14, 0, Math.PI * 2); ctx.stroke();
    // 타이어
    ctx.lineWidth = w.tire;
    const tg = ctx.createRadialGradient(w.c.x, w.c.y, rimR, w.c.x, w.c.y, w.r);
    tg.addColorStop(0, '#2a2b2e'); tg.addColorStop(0.5, '#3a3b3f'); tg.addColorStop(1, '#1d1e20');
    ctx.strokeStyle = tg;
    ctx.beginPath(); ctx.arc(w.c.x, w.c.y, w.r - w.tire / 2, 0, Math.PI * 2); ctx.stroke();
    // 허브
    ctx.fillStyle = '#9ca1a8';
    ctx.beginPath(); ctx.arc(w.c.x, w.c.y, 24, 0, Math.PI * 2); ctx.fill();
    ctx.fillStyle = '#5d6168';
    ctx.beginPath(); ctx.arc(w.c.x, w.c.y, 9, 0, Math.PI * 2); ctx.fill();
    ctx.restore();
  }
}

export interface ComposeInput {
  width: number;
  height: number;
  background: Background | 'transparent';
  wheels: WheelInfo[];
  showWheels: boolean;
  photo?: HTMLCanvasElement | null;
  frame: HTMLCanvasElement;
  lineArt?: HTMLCanvasElement | null;
}

export function compose(ctx: CanvasRenderingContext2D, c: ComposeInput) {
  ctx.clearRect(0, 0, c.width, c.height);
  if (c.background !== 'transparent' && !c.photo) drawBackground(ctx, c.width, c.height, c.background);
  if (c.photo) ctx.drawImage(c.photo, 0, 0);
  if (c.showWheels) drawWheels(ctx, c.wheels, c.background !== 'transparent');
  ctx.drawImage(c.frame, 0, 0);
  if (c.lineArt) ctx.drawImage(c.lineArt, 0, 0);
}
