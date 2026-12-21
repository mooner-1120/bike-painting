import { useEffect, useRef, useState } from 'react';
import { useStore } from '../state/projectStore';
import { getFrame, invalidateAssets } from '../app/renderer';
import { setAssetReadyHandler } from '../app/assets';
import { scene } from '../app/scene';
import { releaseCanvas } from '../sources/region/importImage';
import { isCoarse } from '../app/useNarrow';
import { getSourceLayers } from '../app/sourceLayers';
import { applySkeleton } from '../app/autoDetectRunner';
import { BEND_TUBES, EDGE_F, EDGE_KEYS, baseLine, bendMid, edgePoint, minTtJoin, setTubeEdge, skeletonTubes, tubeFrame, type BendTube, type PKey, type Skeleton } from '../sources/region/autoDetect';
import { compose, imageDataCanvas } from '../io/compose';
import { axisPoint, projectToAxis } from '../engine/compile';
import { RegionEdit, regionState } from '../state/regions';
import { circleHasAny, floodRegion, growIntoLines, magicWand, paintCircle, refineWand, tubeFromLine } from '../sources/region/regionFill';
import { rgbToHex } from '../engine/color';
import type { Step, Vec2 } from '../types';
import { partName } from '../types';

interface View { zoom: number; ox: number; oy: number }

const tintCache = new Map<string, HTMLCanvasElement>();
function partTint(key: string, partIndex: number, color: [number, number, number, number]): HTMLCanvasElement | null {
  const b = scene.bundle;
  if (!b || partIndex < 0) return null;
  const ck = `${b.key}:${key}:${partIndex}:${color.join(',')}`;
  let c = tintCache.get(ck);
  if (c) return c;
  const { cf } = b;
  const img = new ImageData(cf.width, cf.height);
  const list = cf.partPixels[partIndex];
  for (let n = 0; n < list.length; n++) {
    const g = cf.pix[list[n]] * 4;
    img.data[g] = color[0]; img.data[g + 1] = color[1]; img.data[g + 2] = color[2]; img.data[g + 3] = color[3];
  }
  c = imageDataCanvas(img);
  // 전체 크기 캔버스라 많이 쌓이면 휴대폰 메모리 한도를 넘김: 오래된 것부터 버리고 메모리 반환
  while (tintCache.size >= 6) { const k0 = tintCache.keys().next().value!; releaseCanvas(tintCache.get(k0)!); tintCache.delete(k0); }
  tintCache.set(ck, c);
  return c;
}

let photoCanvas: { v: number; c: HTMLCanvasElement } | null = null;

export function CanvasView() {
  const wrapRef = useRef<HTMLDivElement>(null);
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const view = useRef<View>({ zoom: 0.4, ox: 0, oy: 0 });
  const drag = useRef<null | { kind: string; sx: number; sy: number; ox: number; oy: number; data?: any }>(null);
  const spaceDown = useRef(false);
  const mouseWorld = useRef<Vec2 | null>(null);
  const scaleClicks = useRef<Vec2[]>([]);
  const lineClicks = useRef<Vec2[]>([]);
  const brushTrail = useRef<Vec2[]>([]);
  const brushEdit = useRef<RegionEdit | null>(null);
  const jointDrag = useRef<{ key: JointHandle; sk: Skeleton } | null>(null);
  // 터치: 눌린 손가락들과 두 손가락 확대 상태
  const pointers = useRef(new Map<number, { x: number; y: number }>());
  const pinch = useRef<{ dist: number; mid: Vec2; view: View } | null>(null);
  const lastPolyAdd = useRef(0);
  const [assetTick, setAssetTick] = useState(0);
  const [cursor, setCursor] = useState('default');

  const doc = useStore((s) => s.doc);
  const ui = useStore((s) => s.ui);

  useEffect(() => {
    setAssetReadyHandler(() => { invalidateAssets(); setAssetTick((t) => t + 1); });
  }, []);

  // ───── 렌더 ─────
  useEffect(() => {
    const id = requestAnimationFrame(() => {
      const st = useStore.getState();
      const b = getFrame(st.doc.source, st.ui.regionVersion);
      scene.bundle = b;
      if (!b) { scene.width = 0; draw(); return; }
      const { cf } = b;
      const W = cf.width, H = cf.height;
      const fitNeeded = scene.width !== W || scene.height !== H;
      scene.width = W; scene.height = H;
      for (const c of [scene.after, scene.before, scene.frameLayer]) if (c.width !== W || c.height !== H) { c.width = W; c.height = H; }
      const steps = st.doc.steps;
      const upTo = st.ui.upTo ?? steps.length;
      const opts = { showTape: st.ui.showTape, edgeShadow: st.ui.edgeShadow, hiddenParts: st.ui.hiddenParts, photoClean: st.ui.photoClean };
      const layers = getSourceLayers(st.doc.source.kind, st.ui);
      const photo = layers.photo, lineArt = layers.lineArt;
      if (layers.note && st.ui.status !== layers.note) st.setUi({ status: layers.note });
      const base = { width: W, height: H, background: st.ui.background, wheels: b.wheels, showWheels: st.ui.showWheels && st.doc.source.kind === 'parametric', photo, lineArt };
      const out = b.sim.render(steps, upTo, opts);
      imageDataCanvas(new ImageData(out.rgba, W, H), scene.frameLayer);
      compose(scene.after.getContext('2d')!, { ...base, frame: scene.frameLayer });
      if (st.ui.compare) {
        const o2 = b.sim.render(steps, 0, opts);
        imageDataCanvas(new ImageData(o2.rgba, W, H), scene.frameLayer);
        compose(scene.before.getContext('2d')!, { ...base, frame: scene.frameLayer });
      }
      useStore.getState().setUi({ renderMs: Math.round(out.ms), renderTick: useStore.getState().ui.renderTick + 1 });
      if (fitNeeded) fit();
      draw();
    });
    return () => cancelAnimationFrame(id);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [doc.source, doc.steps, ui.upTo, ui.showTape, ui.edgeShadow, ui.hiddenParts, ui.background, ui.showWheels, ui.showLineArt, ui.sourceBg, ui.photoClean, ui.compare, ui.regionVersion, assetTick]);

  useEffect(() => { draw(); });

  useEffect(() => {
    const el = wrapRef.current!;
    const ro = new ResizeObserver(() => { resize(); draw(); });
    ro.observe(el);
    scene.redraw = draw;
    scene.fit = () => { fit(); draw(); };
    scene.getZoom = () => view.current.zoom;
    const kd = (e: KeyboardEvent) => {
      if (e.code === 'Space' && !(e.target instanceof HTMLInputElement) && !(e.target instanceof HTMLTextAreaElement)) { spaceDown.current = true; setCursor('grab'); e.preventDefault(); }
    };
    const ku = (e: KeyboardEvent) => { if (e.code === 'Space') { spaceDown.current = false; setCursor('default'); } };
    window.addEventListener('keydown', kd);
    window.addEventListener('keyup', ku);
    return () => { ro.disconnect(); window.removeEventListener('keydown', kd); window.removeEventListener('keyup', ku); };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  function resize() {
    const c = canvasRef.current!, w = wrapRef.current!;
    const dpr = window.devicePixelRatio || 1;
    c.width = Math.round(w.clientWidth * dpr);
    c.height = Math.round(w.clientHeight * dpr);
    c.style.width = w.clientWidth + 'px';
    c.style.height = w.clientHeight + 'px';
  }

  function fit() {
    const w = wrapRef.current;
    if (!w || !scene.width) return;
    const z = Math.min(w.clientWidth / scene.width, w.clientHeight / scene.height) * 0.96;
    view.current = { zoom: z, ox: (w.clientWidth - scene.width * z) / 2, oy: (w.clientHeight - scene.height * z) / 2 };
  }

  const toWorld = (e: { clientX: number; clientY: number }): Vec2 => {
    const r = canvasRef.current!.getBoundingClientRect();
    const v = view.current;
    return { x: (e.clientX - r.left - v.ox) / v.zoom, y: (e.clientY - r.top - v.oy) / v.zoom };
  };
  const toScreen = (p: Vec2): Vec2 => ({ x: p.x * view.current.zoom + view.current.ox, y: p.y * view.current.zoom + view.current.oy });

  function selected(): Step | null {
    const s = useStore.getState();
    return s.doc.steps.find((x) => x.id === s.ui.selectedStepId) ?? null;
  }

  function draw() {
    const c = canvasRef.current;
    if (!c) return;
    const ctx = c.getContext('2d')!;
    const dpr = window.devicePixelRatio || 1;
    ctx.setTransform(1, 0, 0, 1, 0, 0);
    ctx.fillStyle = '#2a2d33';
    ctx.fillRect(0, 0, c.width, c.height);
    if (!scene.width) {
      ctx.fillStyle = '#aab';
      ctx.font = `${14 * dpr}px sans-serif`;
      ctx.textAlign = 'center';
      const msg = useStore.getState().doc.source.kind === 'parametric' ? '' : '왼쪽 "프레임" 탭에서 파트를 선택하고 이미지 위를 클릭해 영역을 지정하세요';
      ctx.fillText(msg, c.width / 2, c.height / 2);
      if (regionState.data) {
        // 아직 파트가 없어도 원본 이미지는 보여준다
        const rd = regionState.data;
        const v = view.current;
        if (!photoCanvas || photoCanvas.v !== -1) photoCanvas = { v: -1, c: imageDataCanvas(rd.image) };
        if (v.zoom === 0.4 && v.ox === 0) {
          const w = wrapRef.current!;
          const z = Math.min(w.clientWidth / rd.width, w.clientHeight / rd.height) * 0.96;
          view.current = { zoom: z, ox: (w.clientWidth - rd.width * z) / 2, oy: (w.clientHeight - rd.height * z) / 2 };
        }
        ctx.setTransform(dpr * view.current.zoom, 0, 0, dpr * view.current.zoom, dpr * view.current.ox, dpr * view.current.oy);
        ctx.drawImage(photoCanvas.c, 0, 0);
        drawOverlays(ctx, dpr);
      }
      return;
    }
    const st = useStore.getState();
    const v = view.current;
    ctx.setTransform(dpr * v.zoom, 0, 0, dpr * v.zoom, dpr * v.ox, dpr * v.oy);
    ctx.imageSmoothingQuality = 'high';
    ctx.shadowColor = 'rgba(0,0,0,0.4)'; ctx.shadowBlur = 20;
    ctx.fillStyle = '#000';
    ctx.fillRect(0, 0, scene.width, scene.height);
    ctx.shadowBlur = 0;
    ctx.drawImage(scene.after, 0, 0);
    if (st.ui.compare) {
      const splitX = scene.width * st.ui.comparePos;
      ctx.save();
      ctx.beginPath(); ctx.rect(0, 0, splitX, scene.height); ctx.clip();
      ctx.drawImage(scene.before, 0, 0);
      ctx.restore();
      ctx.strokeStyle = '#fff'; ctx.lineWidth = 3 / v.zoom;
      ctx.beginPath(); ctx.moveTo(splitX, 0); ctx.lineTo(splitX, scene.height); ctx.stroke();
      ctx.fillStyle = '#fff';
      ctx.beginPath(); ctx.arc(splitX, scene.height / 2, 14 / v.zoom, 0, Math.PI * 2); ctx.fill();
      ctx.fillStyle = '#333'; ctx.font = `${12 / v.zoom}px sans-serif`; ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
      ctx.fillText('⇔', splitX, scene.height / 2);
      ctx.font = `bold ${14 / v.zoom}px sans-serif`; ctx.fillStyle = 'rgba(0,0,0,0.6)';
      ctx.textAlign = 'left'; ctx.fillText('BEFORE', 12 / v.zoom, 20 / v.zoom);
      ctx.textAlign = 'right'; ctx.fillText('AFTER', scene.width - 12 / v.zoom, 20 / v.zoom);
    }
    drawOverlays(ctx, dpr);
  }

  function drawOverlays(ctx: CanvasRenderingContext2D, _dpr: number) {
    const st = useStore.getState();
    const v = view.current;
    const b = scene.bundle;
    const lw = 1.5 / v.zoom;
    const regionMode = st.doc.source.kind !== 'parametric';
    if (b) {
      const hp = st.ui.hoverPart ? b.cf.partIds.indexOf(st.ui.hoverPart) : -1;
      const tint = partTint('hover', hp, [40, 200, 255, 90]);
      if (tint) ctx.drawImage(tint, 0, 0);
      if (regionMode && st.ui.tool.startsWith('region')) {
        const ap = b.cf.partIds.indexOf(st.ui.activePart);
        const t2 = partTint('active', ap, [255, 120, 30, 110]);
        if (t2) ctx.drawImage(t2, 0, 0);
        // 추정 축 표시
        b.cf.partAxis.forEach((ax) => {
          ctx.strokeStyle = 'rgba(255,255,255,0.7)'; ctx.lineWidth = lw; ctx.setLineDash([6 / v.zoom, 4 / v.zoom]);
          for (const s of ax) { ctx.beginPath(); ctx.moveTo(s.p0.x, s.p0.y); ctx.lineTo(s.p1.x, s.p1.y); ctx.stroke(); }
          ctx.setLineDash([]);
        });
      }
    }
    const s = selected();
    const touchScale = isCoarse() ? 1.6 : 1; // 손가락 입력이면 핸들을 크게
    const handle = (p: Vec2, color = '#ff3d7f', r0 = 7) => {
      const r = r0 * touchScale;
      ctx.fillStyle = color; ctx.strokeStyle = '#fff'; ctx.lineWidth = 2 / v.zoom;
      ctx.beginPath(); ctx.arc(p.x, p.y, r / v.zoom, 0, Math.PI * 2); ctx.fill(); ctx.stroke();
    };
    // 관절점 보정 도구: 골격(튜브 윤곽 + 바퀴) + 드래그 핸들
    const sk = jointDrag.current?.sk ?? regionState.data?.skeleton;
    if (st.ui.tool === 'joints' && sk) {
      ctx.save();
      ctx.lineWidth = 1.6 / v.zoom;
      ctx.strokeStyle = 'rgba(61, 214, 255, 0.95)';
      for (const t of skeletonTubes(sk)) {
        for (const g of t.segs) {
          const dx = g.p1.x - g.p0.x, dy = g.p1.y - g.p0.y, l = Math.hypot(dx, dy) || 1;
          const nx = -dy / l, ny = dx / l;
          ctx.beginPath();
          ctx.moveTo(g.p0.x + nx * g.radius0, g.p0.y + ny * g.radius0); ctx.lineTo(g.p1.x + nx * g.radius1, g.p1.y + ny * g.radius1);
          ctx.moveTo(g.p0.x - nx * g.radius0, g.p0.y - ny * g.radius0); ctx.lineTo(g.p1.x - nx * g.radius1, g.p1.y - ny * g.radius1);
          ctx.stroke();
        }
      }
      ctx.setLineDash([8 / v.zoom, 6 / v.zoom]);
      ctx.strokeStyle = 'rgba(255,255,255,0.6)';
      for (const w of sk.wheels) { ctx.beginPath(); ctx.arc(w.c.x, w.c.y, w.r, 0, Math.PI * 2); ctx.stroke(); }
      ctx.setLineDash([]);
      ctx.font = `bold ${12 / v.zoom}px sans-serif`;
      ctx.textBaseline = 'bottom';
      // 선택한 튜브: 노란 윤곽 + 가장자리 손잡이 사이 선
      if (st.ui.selTube) {
        const sel = st.ui.selTube;
        ctx.strokeStyle = '#ffd43d'; ctx.lineWidth = 2.5 / v.zoom;
        for (const f of EDGE_F) {
          const a = edgePoint(sk, sel, f, 1), b = edgePoint(sk, sel, f, -1);
          if (a && b) { ctx.beginPath(); ctx.moveTo(a.x, a.y); ctx.lineTo(b.x, b.y); ctx.stroke(); }
        }
        for (const side of [1, -1] as const) {
          ctx.beginPath();
          for (let i = 0; i <= 20; i++) {
            const pt = edgePoint(sk, sel, i / 20, side);
            if (pt) (i ? ctx.lineTo(pt.x, pt.y) : ctx.moveTo(pt.x, pt.y));
          }
          ctx.stroke();
        }
      }
      for (const h of jointHandles(sk, st.ui.selTube)) {
        if (h.key.startsWith('edge:')) {
          const r = (5 * touchScale) / v.zoom;
          ctx.fillStyle = '#ffd43d'; ctx.strokeStyle = '#000'; ctx.lineWidth = 1.5 / v.zoom;
          ctx.fillRect(h.p.x - r, h.p.y - r, 2 * r, 2 * r); ctx.strokeRect(h.p.x - r, h.p.y - r, 2 * r, 2 * r);
          continue;
        }
        const big = h.key in JOINT_LABEL;
        if (h.key.startsWith('bend:')) { handle(h.p, '#ffffff', 5); continue; }
        handle(h.p, big ? '#ff8c28' : '#3dd6ff', big ? 8 : 6);
        ctx.fillStyle = '#fff';
        ctx.strokeStyle = 'rgba(0,0,0,0.75)'; ctx.lineWidth = 3 / v.zoom;
        const lbl = h.label;
        // 접합 점 라벨은 반대쪽(왼쪽 아래)에 둬서 시트튜브 끝 라벨과 겹치지 않게
        const left = !big;
        ctx.textAlign = left ? 'right' : 'left';
        const lx = h.p.x + (left ? -11 : 11) / v.zoom, ly = h.p.y + (h.key === 'ssJoin' ? 18 : -6) / v.zoom;
        ctx.strokeText(lbl, lx, ly);
        ctx.fillText(lbl, lx, ly);
      }
      ctx.restore();
    }
    if (s?.type === 'mask' && s.shape.kind === 'polygon') {
      const pts = s.shape.points;
      if (pts.length) {
        ctx.strokeStyle = '#ff3d7f'; ctx.lineWidth = lw; ctx.setLineDash([5 / v.zoom, 4 / v.zoom]);
        ctx.beginPath(); pts.forEach((p, i) => (i ? ctx.lineTo(p.x, p.y) : ctx.moveTo(p.x, p.y)));
        if (st.ui.tool === 'polygon' && mouseWorld.current) ctx.lineTo(mouseWorld.current.x, mouseWorld.current.y);
        ctx.closePath(); ctx.stroke(); ctx.setLineDash([]);
        pts.forEach((p) => handle(p, '#ff3d7f', 5));
      }
    }
    if (s?.type === 'paint' && s.coverage?.type === 'linear') {
      const { from, to } = s.coverage;
      ctx.strokeStyle = '#ffd43d'; ctx.lineWidth = 2 / v.zoom;
      ctx.beginPath(); ctx.moveTo(from.x, from.y); ctx.lineTo(to.x, to.y); ctx.stroke();
      handle(from, '#888'); handle(to, '#ffd43d');
      ctx.fillStyle = '#fff'; ctx.font = `${12 / v.zoom}px sans-serif`;
      ctx.fillText('도료 없음', from.x + 10 / v.zoom, from.y - 10 / v.zoom);
      ctx.fillText('완전 도장', to.x + 10 / v.zoom, to.y - 10 / v.zoom);
    }
    const pl = s?.type === 'decal' ? s.decal : s?.type === 'mask' && s.shape.kind === 'text' ? s.shape.placement : null;
    if (pl && b) {
      const pi = b.cf.partIds.indexOf(pl.anchor.part);
      const ap = pi >= 0 ? axisPoint(b.cf, pi, pl.anchor.t, pl.anchor.offset) : null;
      if (ap) handle(ap.p, '#3dd6ff', 8);
    }
    if (st.ui.tool === 'regionLine') {
      lineClicks.current.forEach((p) => handle(p, '#ff8c28', 5));
      if (lineClicks.current.length === 1 && mouseWorld.current) {
        ctx.strokeStyle = '#ff8c28'; ctx.lineWidth = lw;
        ctx.beginPath(); ctx.moveTo(lineClicks.current[0].x, lineClicks.current[0].y); ctx.lineTo(mouseWorld.current.x, mouseWorld.current.y); ctx.stroke();
      }
    } else lineClicks.current = [];
    if (st.ui.tool === 'scale') {
      scaleClicks.current.forEach((p) => handle(p, '#ffd43d', 5));
      if (scaleClicks.current.length === 1 && mouseWorld.current) {
        ctx.strokeStyle = '#ffd43d'; ctx.lineWidth = lw;
        ctx.beginPath(); ctx.moveTo(scaleClicks.current[0].x, scaleClicks.current[0].y); ctx.lineTo(mouseWorld.current.x, mouseWorld.current.y); ctx.stroke();
      }
    }
    if (brushTrail.current.length) {
      ctx.fillStyle = st.ui.tool === 'regionErase' ? 'rgba(255,60,60,0.45)' : 'rgba(255,140,40,0.45)';
      for (const p of brushTrail.current) { ctx.beginPath(); ctx.arc(p.x, p.y, st.ui.brushSize, 0, Math.PI * 2); ctx.fill(); }
    }
    if (mouseWorld.current && (st.ui.tool === 'brush' || st.ui.tool === 'regionBrush' || st.ui.tool === 'regionErase')) {
      ctx.strokeStyle = '#fff'; ctx.lineWidth = lw;
      ctx.beginPath(); ctx.arc(mouseWorld.current.x, mouseWorld.current.y, st.ui.brushSize, 0, Math.PI * 2); ctx.stroke();
    }
  }

  // ───── 입력 ─────
  function hitHandle(p: Vec2, h: Vec2, r = 10) { return Math.hypot(p.x - h.x, p.y - h.y) * view.current.zoom < r * (isCoarse() ? 2.2 : 1); }

  /** 두 손가락: 시작 */
  function startPinch() {
    const [a, b] = Array.from(pointers.current.values());
    const r = canvasRef.current!.getBoundingClientRect();
    // 첫 손가락으로 시작한 동작 정리
    const d = drag.current;
    if (d?.kind === 'joint') jointDrag.current = null;
    if (d?.kind === 'regionBrush') onPointerUp();
    const st = useStore.getState();
    if (st.ui.tool === 'polygon' && Date.now() - lastPolyAdd.current < 400) {
      const s0 = selected();
      if (s0?.type === 'mask' && s0.shape.kind === 'polygon') st.updateStep(s0.id, (x) => (x.type === 'mask' && x.shape.kind === 'polygon' ? { ...x, shape: { ...x.shape, points: x.shape.points.slice(0, -1) } } : x), 'poly');
    }
    pinch.current = { dist: Math.hypot(a.x - b.x, a.y - b.y) || 1, mid: { x: (a.x + b.x) / 2 - r.left, y: (a.y + b.y) / 2 - r.top }, view: { ...view.current } };
    drag.current = { kind: 'pinch', sx: 0, sy: 0, ox: 0, oy: 0 };
  }

  function movePinch() {
    const p0 = pinch.current;
    if (!p0 || pointers.current.size < 2) return;
    const [a, b] = Array.from(pointers.current.values());
    const r = canvasRef.current!.getBoundingClientRect();
    const mid = { x: (a.x + b.x) / 2 - r.left, y: (a.y + b.y) / 2 - r.top };
    const z = Math.max(0.05, Math.min(20, (p0.view.zoom * Math.hypot(a.x - b.x, a.y - b.y)) / p0.dist));
    // 처음 두 손가락 가운데에 있던 그림 위치가 지금 가운데에 오도록 (확대 + 이동)
    const wx = (p0.mid.x - p0.view.ox) / p0.view.zoom, wy = (p0.mid.y - p0.view.oy) / p0.view.zoom;
    view.current = { zoom: z, ox: mid.x - wx * z, oy: mid.y - wy * z };
    draw();
  }

  function onPointerDown(e: React.PointerEvent) {
    (e.target as Element).setPointerCapture(e.pointerId);
    pointers.current.set(e.pointerId, { x: e.clientX, y: e.clientY });
    if (pointers.current.size >= 2) { if (pointers.current.size === 2) startPinch(); return; }
    const st = useStore.getState();
    const w = toWorld(e);
    const v = view.current;
    if (e.button === 1 || e.button === 2 || spaceDown.current) {
      drag.current = { kind: 'pan', sx: e.clientX, sy: e.clientY, ox: v.ox, oy: v.oy };
      return;
    }
    // 비교 슬라이더
    if (st.ui.compare && Math.abs(w.x - scene.width * st.ui.comparePos) * v.zoom < 14) {
      drag.current = { kind: 'compare', sx: 0, sy: 0, ox: 0, oy: 0 };
      return;
    }
    if (st.ui.tool === 'joints') {
      const sk = regionState.data?.skeleton;
      if (sk && !st.ui.autoBusy) {
        // 판정 범위 안에서 가장 가까운 점 (손가락은 범위가 넓어 여러 점이 겹치므로 목록 순서로 고르면 엉뚱한 점이 잡힘)
        let hit: { key: JointHandle; p: Vec2 } | null = null, bestD = Infinity;
        for (const h of jointHandles(sk, st.ui.selTube)) {
          if (!hitHandle(w, h.p, h.key.startsWith('edge:') ? 9 : 12)) continue;
          const bias = h.key.startsWith('edge:') ? -3 : h.key.startsWith('bend:') ? 4 : 0; // 화면 px
          const d = Math.hypot(w.x - h.p.x, w.y - h.p.y) * view.current.zoom + bias;
          if (d < bestD) { bestD = d; hit = h; }
        }
        if (hit) { jointDrag.current = { key: hit.key, sk: structuredClone(sk) }; drag.current = { kind: 'joint', sx: 0, sy: 0, ox: 0, oy: 0 }; return; }
        // 튜브 몸통 클릭 → 그 튜브 선택 (양쪽 가장자리 손잡이 표시)
        const picked = pickTube(sk, w);
        if (picked !== st.ui.selTube) st.setUi({ selTube: picked, status: picked ? `${partName(picked.split('#')[0])}: 노란 점을 끌어 한쪽 가장자리만 조절` : '' });
        if (picked) { draw(); return; }
      }
      drag.current = { kind: 'pan', sx: e.clientX, sy: e.clientY, ox: v.ox, oy: v.oy };
      return;
    }
    const s = selected();
    const b = scene.bundle;
    // 핸들 드래그
    if (s?.type === 'paint' && s.coverage?.type === 'linear') {
      if (hitHandle(w, s.coverage.from)) { drag.current = { kind: 'fadeFrom', sx: 0, sy: 0, ox: 0, oy: 0 }; return; }
      if (hitHandle(w, s.coverage.to)) { drag.current = { kind: 'fadeTo', sx: 0, sy: 0, ox: 0, oy: 0 }; return; }
    }
    if (s?.type === 'mask' && s.shape.kind === 'polygon' && st.ui.tool !== 'polygon') {
      const idx = s.shape.points.findIndex((p) => hitHandle(w, p, 8));
      if (idx >= 0) { drag.current = { kind: 'polyPt', sx: 0, sy: 0, ox: 0, oy: 0, data: idx }; return; }
    }
    const pl = s?.type === 'decal' ? s.decal : s?.type === 'mask' && s.shape.kind === 'text' ? s.shape.placement : null;
    if (pl && b) {
      const pi = b.cf.partIds.indexOf(pl.anchor.part);
      const ap = pi >= 0 ? axisPoint(b.cf, pi, pl.anchor.t, pl.anchor.offset) : null;
      if ((ap && hitHandle(w, ap.p, 12)) || st.ui.tool === 'decal') { drag.current = { kind: 'decal', sx: 0, sy: 0, ox: 0, oy: 0 }; moveDecal(w); return; }
    }

    switch (st.ui.tool) {
      case 'polygon':
        if (s?.type === 'mask' && s.shape.kind === 'polygon') {
          st.updateStep(s.id, (x) => (x.type === 'mask' && x.shape.kind === 'polygon' ? { ...x, shape: { ...x.shape, points: [...x.shape.points, w] } } : x), 'poly');
          lastPolyAdd.current = Date.now();
        }
        return;
      case 'brush':
        if (s?.type === 'mask' && s.shape.kind === 'brush') {
          const strokeKey = 'brush' + Date.now();
          st.updateStep(s.id, (x) => (x.type === 'mask' && x.shape.kind === 'brush' ? { ...x, shape: { ...x.shape, strokes: [...x.shape.strokes, { points: [w], radius: st.ui.brushSize }] } } : x), strokeKey);
          drag.current = { kind: 'brush', sx: 0, sy: 0, ox: 0, oy: 0, data: strokeKey };
        }
        return;
      case 'fade':
        if (s?.type === 'paint') {
          st.updateStep(s.id, (x) => (x.type === 'paint' ? { ...x, coverage: { type: 'linear', from: w, to: w, noise: x.coverage?.noise ?? 0.3 } } : x), 'fade');
          drag.current = { kind: 'fadeTo', sx: 0, sy: 0, ox: 0, oy: 0 };
        }
        return;
      case 'eyedropper': {
        const x = Math.floor(w.x), y = Math.floor(w.y);
        if (x < 0 || y < 0 || x >= scene.width || y >= scene.height) return;
        const d = scene.after.getContext('2d')!.getImageData(x, y, 1, 1).data;
        const hex = rgbToHex([d[0] / 255, d[1] / 255, d[2] / 255]);
        if (s?.type === 'paint') { st.updateStep(s.id, (z) => (z.type === 'paint' ? { ...z, paint: { ...z.paint, color: hex } } : z)); st.pushRecentColor(hex); }
        st.setUi({ status: `스포이드: ${hex}`, tool: 'pan' });
        return;
      }
      case 'region': regionClick(w, e.altKey); return;
      case 'regionLine': {
        lineClicks.current.push(w);
        if (lineClicks.current.length === 2) {
          const [a, c] = lineClicks.current;
          lineClicks.current = [];
          const rd = regionState.data;
          if (rd) {
            const res = tubeFromLine(rd.image, a, c, { tol: st.ui.wandTol, barrier: rd.kind === 'drawing' ? rd.barrier : null });
            if (!res) st.setUi({ status: '튜브 경계를 찾지 못했습니다. 튜브 중심선 양 끝을 클릭하세요' });
            else applyRegion(res.mask, e.altKey, true);
          }
        }
        draw();
        return;
      }
      case 'regionBrush':
      case 'regionErase':
        if (!regionState.data) return;
        brushEdit.current = new RegionEdit(regionState.data);
        brushTrail.current = [w];
        regionPaint(w);
        drag.current = { kind: 'regionBrush', sx: 0, sy: 0, ox: 0, oy: 0 };
        return;
      case 'scale': {
        scaleClicks.current.push(w);
        if (scaleClicks.current.length === 2) {
          const [a, c] = scaleClicks.current;
          const px = Math.hypot(c.x - a.x, c.y - a.y);
          scaleClicks.current = [];
          // 실제 길이는 패널의 입력칸에서 받음 (입력 창이 막힌 환경에서도 동작)
          if (px > 2) st.setUi({ scalePx: px, tool: 'pan', status: '왼쪽 패널에 두 점 사이 실제 길이(mm)를 입력하세요' });
        }
        draw();
        return;
      }
      default:
        drag.current = { kind: 'pan', sx: e.clientX, sy: e.clientY, ox: v.ox, oy: v.oy };
    }
  }

  function moveDecal(w: Vec2) {
    const st = useStore.getState();
    const s = selected();
    const b = scene.bundle;
    if (!s || !b) return;
    const part = s.type === 'decal' ? s.decal.anchor.part : s.type === 'mask' && s.shape.kind === 'text' ? s.shape.placement.anchor.part : null;
    if (!part) return;
    const pi = b.cf.partIds.indexOf(part);
    if (pi < 0) return;
    const pr = projectToAxis(b.cf, pi, w);
    const anchor = { part, t: Math.round(pr.t * 1000) / 1000, offset: Math.round(pr.offset * 10) / 10 };
    st.updateStep(s.id, (x) => {
      if (x.type === 'decal') return { ...x, decal: { ...x.decal, anchor } };
      if (x.type === 'mask' && x.shape.kind === 'text') return { ...x, shape: { ...x.shape, placement: { ...x.shape.placement, anchor } } };
      return x;
    }, 'decalmove');
  }

  function regionClick(w: Vec2, subtract: boolean) {
    const st = useStore.getState();
    const rd = regionState.data;
    if (!rd) return;
    const x = Math.floor(w.x), y = Math.floor(w.y);
    if (x < 0 || y < 0 || x >= rd.width || y >= rd.height) return;
    let region: Uint8Array | null;
    if (rd.kind === 'drawing') {
      region = floodRegion(rd.barrier!, rd.width, rd.height, x, y);
      if (!region) { st.setUi({ status: '선 위이거나 닫히지 않은 영역입니다 (틈 메우기 값을 올려 보세요)' }); return; }
      region = growIntoLines(region, rd.barrier!, rd.width, rd.height, st.ui.gapClose + 1);
    } else {
      region = refineWand(magicWand(rd.image, x, y, st.ui.wandTol, st.ui.wandRadius), rd.image, x, y, st.ui.wandTol);
    }
    applyRegion(region, subtract, false);
  }

  /** 영역을 활성 파트에 추가/제거. overwrite=true 면 다른 파트 영역도 가져옴 (되돌리기 가능) */
  function applyRegion(region: Uint8Array, subtract: boolean, overwrite: boolean) {
    const st = useStore.getState();
    const rd = regionState.data;
    if (!rd) return;
    const id = st.ui.activePart;
    const edit = new RegionEdit(rd);
    const next = edit.writable(id);
    // 기본: 이미 다른 파트에 지정된 픽셀은 건드리지 않음
    const otherIds = Array.from(rd.masks.keys()).filter((oid) => oid !== id);
    let count = 0;
    for (let i = 0; i < next.length; i++) {
      if (!region[i]) continue;
      if (subtract) { if (next[i]) { next[i] = 0; count++; } continue; }
      let taken = false;
      for (const oid of otherIds) {
        if (!rd.masks.get(oid)![i]) continue;
        if (overwrite) edit.writable(oid)[i] = 0;
        else { taken = true; break; }
      }
      if (taken || next[i]) continue;
      next[i] = 255;
      count++;
    }
    st.setUi({ status: `${partName(id)}: ${subtract ? '-' : '+'}${count.toLocaleString()} px` });
    st.commitRegionEdit(edit);
  }

  function regionPaint(w: Vec2) {
    const st = useStore.getState();
    const rd = regionState.data;
    const edit = brushEdit.current;
    if (!rd || !edit) return;
    const id = st.ui.activePart;
    const r = st.ui.brushSize;
    const erase = st.ui.tool === 'regionErase';
    if (erase) {
      const m = rd.masks.get(id);
      if (m && circleHasAny(m, rd.width, rd.height, w.x, w.y, r)) paintCircle(edit.writable(id), rd.width, rd.height, w.x, w.y, r, 0);
      return;
    }
    paintCircle(edit.writable(id), rd.width, rd.height, w.x, w.y, r, 255);
    // 브러시는 다른 파트 영역을 덮어씀 (한 픽셀 = 한 파트)
    Array.from(rd.masks.keys()).forEach((oid) => {
      if (oid === id) return;
      if (circleHasAny(rd.masks.get(oid)!, rd.width, rd.height, w.x, w.y, r)) paintCircle(edit.writable(oid), rd.width, rd.height, w.x, w.y, r, 0);
    });
  }

  function onPointerMove(e: React.PointerEvent) {
    if (pointers.current.has(e.pointerId)) pointers.current.set(e.pointerId, { x: e.clientX, y: e.clientY });
    if (drag.current?.kind === 'pinch') { movePinch(); return; }
    const w = toWorld(e);
    mouseWorld.current = w;
    const st = useStore.getState();
    const d = drag.current;
    if (d) {
      if (d.kind === 'pan') {
        view.current = { ...view.current, ox: d.ox + e.clientX - d.sx, oy: d.oy + e.clientY - d.sy };
      } else if (d.kind === 'compare') {
        st.setUi({ comparePos: Math.max(0, Math.min(1, w.x / scene.width)) });
      } else if (d.kind === 'fadeFrom' || d.kind === 'fadeTo') {
        const s = selected();
        if (s?.type === 'paint' && s.coverage?.type === 'linear') {
          const key = d.kind === 'fadeFrom' ? 'from' : 'to';
          st.updateStep(s.id, (x) => (x.type === 'paint' && x.coverage?.type === 'linear' ? { ...x, coverage: { ...x.coverage, [key]: w } } : x), 'fade');
        }
      } else if (d.kind === 'polyPt') {
        const s = selected();
        if (s?.type === 'mask' && s.shape.kind === 'polygon') {
          st.updateStep(s.id, (x) => (x.type === 'mask' && x.shape.kind === 'polygon' ? { ...x, shape: { ...x.shape, points: x.shape.points.map((p, i) => (i === d.data ? w : p)) } } : x), 'polypt');
        }
      } else if (d.kind === 'brush') {
        const s = selected();
        if (s?.type === 'mask' && s.shape.kind === 'brush') {
          const strokes = s.shape.strokes;
          const last = strokes[strokes.length - 1];
          const lp = last?.points[last.points.length - 1];
          if (last && lp && Math.hypot(lp.x - w.x, lp.y - w.y) > last.radius * 0.35) {
            st.updateStep(s.id, (x) => (x.type === 'mask' && x.shape.kind === 'brush'
              ? { ...x, shape: { ...x.shape, strokes: [...x.shape.strokes.slice(0, -1), { ...last, points: [...last.points, w] }] } } : x), d.data);
          }
        }
      } else if (d.kind === 'decal') {
        moveDecal(w);
      } else if (d.kind === 'joint' && jointDrag.current) {
        moveJoint(jointDrag.current.sk, jointDrag.current.key, w);
      } else if (d.kind === 'regionBrush') {
        brushTrail.current.push(w);
        regionPaint(w);
      }
      draw();
      return;
    }
    // 호버 파트
    const b = scene.bundle;
    let hp: string | null = null;
    if (b) {
      const x = Math.floor(w.x), y = Math.floor(w.y);
      if (x >= 0 && y >= 0 && x < b.cf.width && y < b.cf.height) {
        const k = b.cf.grid[y * b.cf.width + x];
        if (k >= 0) hp = b.cf.partIds[b.cf.part[k]];
      }
    }
    if (hp !== st.ui.hoverPart) st.setUi({ hoverPart: hp });
    const tool = st.ui.tool;
    setCursor(spaceDown.current ? 'grab' : tool === 'pan' ? (hp ? 'pointer' : 'grab') : tool === 'eyedropper' ? 'copy' : 'crosshair');
    if (tool !== 'pan') draw();
  }

  function onPointerEnd(e: React.PointerEvent) {
    pointers.current.delete(e.pointerId);
    if (drag.current?.kind === 'pinch') {
      // 한 손가락만 남아도 이동으로 바뀌지 않게 (그림이 튀지 않도록) 모두 뗄 때까지 끝
      if (pointers.current.size === 0) { drag.current = null; pinch.current = null; }
      return;
    }
    onPointerUp();
  }

  function onPointerUp() {
    const d = drag.current;
    drag.current = null;
    if (d?.kind === 'joint' && jointDrag.current) {
      const { key, sk } = jointDrag.current;
      jointDrag.current = null;
      // 접합 위치·휨은 사람이 정한 값 그대로 (자동 맞춤이 되돌리지 않도록 snap 끔)
      const junction = !(key in JOINT_LABEL);
      const st = useStore.getState();
      if (key.startsWith('edge:')) { applySkeleton(sk, { snap: false, pinned: [], keepRadii: true }); return; }
      // 자동 맞춤을 켜지 않았으면 옮긴 점만 바뀌고, 다른 점·튜브 굵기는 그대로
      const snap = st.ui.jointSnap && !junction;
      applySkeleton(sk, { snap, pinned: junction ? [] : [key as PKey], keepRadii: !snap });
      return;
    }
    if (d?.kind === 'regionBrush') {
      brushTrail.current = [];
      if (brushEdit.current) useStore.getState().commitRegionEdit(brushEdit.current);
      brushEdit.current = null;
    }
  }

  function onWheel(e: React.WheelEvent) {
    const r = canvasRef.current!.getBoundingClientRect();
    const mx = e.clientX - r.left, my = e.clientY - r.top;
    const v = view.current;
    const z = Math.max(0.05, Math.min(20, v.zoom * Math.exp(-e.deltaY * 0.0015)));
    view.current = { zoom: z, ox: mx - ((mx - v.ox) / v.zoom) * z, oy: my - ((my - v.oy) / v.zoom) * z };
    draw();
  }

  function onDoubleClick() {
    const st = useStore.getState();
    if (st.ui.tool === 'polygon') st.setUi({ tool: 'pan', status: '다각형 완료' });
  }

  const canUndo = useStore((s) => s.past.length > 0);
  const canRedo = useStore((s) => s.future.length > 0);
  const hoverLabel = ui.hoverPart ? partName(ui.hoverPart) : '';
  void toScreen;
  return (
    <div className="canvas-wrap" ref={wrapRef}>
      <canvas
        ref={canvasRef}
        style={{ cursor }}
        onPointerDown={onPointerDown}
        onPointerMove={onPointerMove}
        onPointerUp={onPointerEnd}
        onPointerCancel={onPointerEnd}
        onPointerLeave={() => { mouseWorld.current = null; if (useStore.getState().ui.hoverPart) useStore.getState().setUi({ hoverPart: null }); }}
        onWheel={onWheel}
        onDoubleClick={onDoubleClick}
        onContextMenu={(e) => e.preventDefault()}
      />
      <div className="canvas-hud">
        {hoverLabel && <span className="chip">{hoverLabel}</span>}
        {ui.tool !== 'pan' && <span className="chip tool">{TOOL_HINT[ui.tool]}</span>}
        <span className="hud-right">
          <button className="mini hud-m" onClick={() => useStore.getState().undo()} disabled={!canUndo} aria-label="되돌리기">↶</button>
          <button className="mini hud-m" onClick={() => useStore.getState().redo()} disabled={!canRedo} aria-label="다시 실행">↷</button>
          <button className="mini" onClick={() => { fit(); draw(); }} title="화면 맞춤">⤢ 맞춤</button>
        </span>
      </div>
      {ui.status && <div className="hud-status hud-m">{ui.status}</div>}
    </div>
  );
}

const TOOL_HINT: Record<string, string> = {
  pan: '',
  polygon: '다각형: 클릭(탭)으로 점 추가 · 더블클릭 또는 속성의 "점 찍기 완료"로 끝',
  brush: '브러시 마스크: 드래그해서 칠하기',
  eyedropper: '스포이드: 색을 집을 곳 클릭',
  fade: '페이드: 시작점(도료 없음)에서 끝점(완전 도장)으로 드래그',
  decal: '데칼: 드래그해서 튜브 위 위치 이동',
  region: '영역 채우기: 클릭 = 추가 · Alt+클릭 = 빼기',
  joints: '관절점 보정: 주황·파란 점을 끌어 위치를, 흰 점으로 휨을 맞추세요. 튜브를 클릭하면 노란 점으로 한쪽 가장자리만 조절',
  regionLine: '튜브 라인: 튜브 중심선의 양 끝을 차례로 클릭 (폭 자동 추정)',
  regionBrush: '파트 브러시: 드래그해서 영역 추가 (다른 파트 영역도 덮어씀)',
  regionErase: '파트 지우개: 드래그해서 영역 제거',
  scale: '스케일: 길이를 아는 두 점을 클릭',
};

type JointHandle = PKey | 'ssJoin' | 'ttJoin' | `bend:${BendTube}` | `edge:${string}`;
const JOINT_LABEL: Record<PKey, string> = { rearAxle: '뒤 축', frontAxle: '앞 축', bb: 'BB', seatTop: '시트튜브 끝', headTop: '헤드 위', headBottom: '헤드 아래' };

function jointHandles(sk: Skeleton, selTube: string | null = null): { key: JointHandle; p: Vec2; label: string }[] {
  const j = sk.joints;
  const on = (t: number) => ({ x: j.seatTop.x + (j.bb.x - j.seatTop.x) * t, y: j.seatTop.y + (j.bb.y - j.seatTop.y) * t });
  return [
    // 휨 핸들은 먼저(아래에) — 관절점과 겹치면 관절점이 우선 잡히도록
    ...BEND_TUBES.map((id) => {
      const { P, Q } = baseLine(j, id);
      return { key: `bend:${id}` as JointHandle, p: bendMid(P, Q, j.bends?.[id] ?? 0), label: '' };
    }),
    ...(Object.keys(JOINT_LABEL) as PKey[]).map((k) => ({ key: k as JointHandle, p: j[k], label: JOINT_LABEL[k] })),
    { key: 'ssJoin', p: on(j.ssJoin), label: '스테이 접합' },
    { key: 'ttJoin', p: on(j.ttJoin), label: '탑튜브 접합' },
    // 선택한 튜브의 가장자리 손잡이 (맨 위 = 가장 먼저 잡힘)
    ...(selTube ? EDGE_F.flatMap((f, fi) => ([1, -1] as const).map((side) => ({ key: `edge:${selTube}:${fi}:${side}` as JointHandle, p: edgePoint(sk, selTube, f, side)!, label: '' }))).filter((h) => h.p) : []),
  ];
}

/** 클릭한 위치의 튜브(key) — 가장자리를 손볼 대상 */
function pickTube(sk: Skeleton, w: Vec2): string | null {
  let best: string | null = null, bd = Infinity;
  for (const key of EDGE_KEYS) {
    for (let i = 0; i <= 24; i++) {
      const f = i / 24;
      const fr = tubeFrame(sk, key, f);
      if (!fr) break;
      const c = { x: fr.pt.x + fr.nx * fr.o, y: fr.pt.y + fr.ny * fr.o };
      const d = Math.hypot(w.x - c.x, w.y - c.y) - fr.r;
      if (d < bd) { bd = d; best = key; }
    }
  }
  return bd < 8 ? best : null;
}

function moveJoint(sk: Skeleton, key: JointHandle, w: Vec2) {
  const j = sk.joints;
  if (key.startsWith('edge:')) {
    const [, tube, fi, side] = key.split(':');
    setTubeEdge(sk, tube, EDGE_F[+fi], +side as 1 | -1, w);
    return;
  }
  if (key.startsWith('bend:')) {
    // 휨: 튜브 양 끝 직선에서 끈 점까지의 수직 거리 / 길이
    const id = key.slice(5) as BendTube;
    const { P, Q } = baseLine(j, id);
    const dx = Q.x - P.x, dy = Q.y - P.y, len = Math.hypot(dx, dy) || 1;
    const b = ((w.x - (P.x + Q.x) / 2) * (-dy / len) + (w.y - (P.y + Q.y) / 2) * (dx / len)) / len;
    j.bends = { ...j.bends, [id]: Math.abs(b) < 0.006 ? 0 : Math.max(-0.2, Math.min(0.2, b)) };
    return;
  }
  if (key === 'ssJoin' || key === 'ttJoin') {
    const dx = j.bb.x - j.seatTop.x, dy = j.bb.y - j.seatTop.y;
    const t = ((w.x - j.seatTop.x) * dx + (w.y - j.seatTop.y) * dy) / (dx * dx + dy * dy || 1);
    // 탑튜브는 시트튜브 끝 위로 튀어나오지 않음 (가장 위 = 경륜식으로 맞붙은 위치)
    j[key] = Math.max(key === 'ttJoin' ? minTtJoin(sk) : 0, Math.min(0.7, t));
    return;
  }
  const pk = key as PKey;
  // 접합 위치와 휨은 비율로 저장돼 있어, 점만 옮기면 이어진 튜브의 접합점·휨까지 따라 변함.
  // → 옮기기 전 절대 위치(접합점)와 절대 휨 크기(px)를 기억했다가 그대로 유지
  const lp = (a: Vec2, b: Vec2, t: number) => ({ x: a.x + (b.x - a.x) * t, y: a.y + (b.y - a.y) * t });
  const proj = (a: Vec2, b: Vec2, p: Vec2) => {
    const dx = b.x - a.x, dy = b.y - a.y;
    return ((p.x - a.x) * dx + (p.y - a.y) * dy) / (dx * dx + dy * dy || 1);
  };
  const clamp = (v: number, lo: number, hi: number) => Math.max(lo, Math.min(hi, v));
  const ttHead = j.ttHead ?? 0.12, dtHead = j.dtHead ?? 0.15;
  const keep = {
    ss: lp(j.seatTop, j.bb, j.ssJoin), tt: lp(j.seatTop, j.bb, j.ttJoin),
    th: lp(j.headTop, j.headBottom, ttHead), dh: lp(j.headBottom, j.headTop, dtHead),
  };
  const lenOf = (id: BendTube) => { const { P, Q } = baseLine(j, id); return Math.hypot(Q.x - P.x, Q.y - P.y) || 1; };
  const sag = Object.fromEntries(BEND_TUBES.map((id) => [id, (j.bends?.[id] ?? 0) * lenOf(id)]));
  j[pk] = { x: w.x, y: w.y };
  if (pk === 'seatTop' || pk === 'bb') {
    j.ssJoin = clamp(proj(j.seatTop, j.bb, keep.ss), 0, 0.7);
    j.ttJoin = proj(j.seatTop, j.bb, keep.tt);
    // 시트튜브 끝을 탑튜브까지 내리면 탑튜브는 그대로 두고 끝이 탑튜브 윗면에서 멈춤 (경륜식 맞붙임)
    const lo = minTtJoin(sk);
    if (j.ttJoin < lo) {
      const tl = j.seatTop, ux = tl.x - j.bb.x, uy = tl.y - j.bb.y, st0 = Math.hypot(ux, uy) || 1;
      const d = lo * st0; // 탑튜브 중심에서 시트튜브 끝까지 필요한 거리
      const along = proj(j.bb, j.seatTop, keep.tt) * st0; // BB에서 탑튜브 중심까지
      const L = along + d;
      j.seatTop = { x: j.bb.x + (ux / st0) * L, y: j.bb.y + (uy / st0) * L };
      j.ttJoin = clamp(proj(j.seatTop, j.bb, keep.tt), minTtJoin(sk), 0.7);
      j.ssJoin = clamp(proj(j.seatTop, j.bb, keep.ss), 0, 0.7);
    }
    j.ttJoin = clamp(j.ttJoin, 0, 0.7);
  }
  if (pk === 'headTop' || pk === 'headBottom') {
    j.ttHead = clamp(proj(j.headTop, j.headBottom, keep.th), 0, 0.6);
    j.dtHead = clamp(proj(j.headBottom, j.headTop, keep.dh), 0, 0.6);
  }
  if (j.bends) {
    const nb: typeof j.bends = {};
    for (const id of BEND_TUBES) if (j.bends[id]) nb[id] = clamp(sag[id] / lenOf(id), -0.2, 0.2);
    j.bends = nb;
  }
  if (pk === 'rearAxle' && sk.wheels[0]) sk.wheels[sk.facing === 'right' ? 0 : 1].c = { ...w };
  if (pk === 'frontAxle' && sk.wheels[1]) sk.wheels[sk.facing === 'right' ? 1 : 0].c = { ...w };
}
