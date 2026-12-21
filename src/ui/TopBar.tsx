import { useRef, useState } from 'react';
import { defaultDoc, useStore } from '../state/projectStore';
import { PRESETS } from '../sources/parametric/presets';
import { PARAM_H, PARAM_W } from '../sources/parametric/buildParts';
import { buildScheme } from '../data/schemePresets';
import { importFile, svgPartMasks, releaseCanvas } from '../sources/region/importImage';
import { regionState, setRegionImage } from '../state/regions';
import { deserialize, saveFile, saveToFile, type ProjectFile } from '../io/projectFile';
import { scene } from '../app/scene';
import { compose, imageDataCanvas } from '../io/compose';
import { buildWorkSheet, type WorkSheet } from '../io/workSheet';
import { uid } from '../state/uid';
import { runAutoDetect } from '../app/autoDetectRunner';
import { getSourceLayers } from '../app/sourceLayers';

/** 사진·도면 파일로 새 프로젝트 시작 (실패 시 throw) */
async function openSourceFile(f: File, mode: 'drawing' | 'photo') {
  const st = useStore.getState;
  const imp = await importFile(f, mode);
  const data = setRegionImage(mode, imp.image, imp.dataUrl, st().ui.gapClose);
  let auto = 0;
  if (imp.svgText) {
    const masks = await svgPartMasks(imp.svgText, imp.image.width, imp.image.height);
    masks.forEach((m, id) => data.masks.set(id, m));
    auto = masks.size;
  }
  // 기본 스케일: 이미지 가로 ≈ 자전거 전장 1750mm 가정
  const scale = 1750 / imp.image.width;
  st().loadDoc({
    name: f.name.replace(/\.[^.]+$/, ''),
    source: { kind: mode, width: imp.image.width, height: imp.image.height, scale },
    steps: [{ id: uid(), type: 'paint', label: '베이스', targetParts: 'all', paint: { color: '#f2f2ee', finish: 'solid' } }],
  });
  st().setUi({ tool: 'region', activePart: 'top_tube', hiddenParts: [], showLineArt: true, status: auto ? `SVG에서 파트 ${auto}개 자동 매핑됨` : '파트를 선택하고 이미지를 클릭해 영역을 지정하세요' });
  st().bumpRegions();
  // SVG 자동 매핑이 없으면 바로 자동 튜브 맞추기
  if (!auto) runAutoDetect({ confirmReplace: false });
}

/** 파일 앞부분으로 종류 판별 (아이폰은 accept 를 무시하고 아무 파일이나 넘겨줄 수 있음) */
async function sniff(f: File): Promise<'json' | 'svg' | 'pdf' | 'image'> {
  const head = new Uint8Array(await f.slice(0, 512).arrayBuffer());
  const text = new TextDecoder().decode(head).replace(/^\uFEFF/, '').trimStart();
  if (text.startsWith('%PDF')) return 'pdf';
  if (text.startsWith('{')) return 'json';
  if (/^(<\?xml[^>]*>\s*)?(<!--[\s\S]*?-->\s*)*(<!DOCTYPE svg[^>]*>\s*)?<svg/i.test(text) || /\.svg$/i.test(f.name)) return 'svg';
  return 'image';
}

export function TopBar() {
  const name = useStore((s) => s.doc.name);
  const canUndo = useStore((s) => s.past.length > 0);
  const canRedo = useStore((s) => s.future.length > 0);
  const st = useStore.getState;
  const [dialog, setDialog] = useState(false);
  const [exportOpen, setExportOpen] = useState(false);
  const [sheet, setSheet] = useState<WorkSheet | null>(null);
  const loadRef = useRef<HTMLInputElement>(null);

  async function load(f: File) {
    try {
      const kind = await sniff(f);
      if (kind !== 'json') {
        // 사진·도면을 골랐으면 그대로 새 프로젝트로 연다
        st().setUi({ status: `불러오는 중… (${f.name || '파일'})` });
        await openSourceFile(f, kind === 'image' ? 'photo' : 'drawing');
        return;
      }
      const json = JSON.parse(await f.text()) as ProjectFile;
      const doc = await deserialize(json, st().ui.gapClose);
      if (doc.source.kind === 'parametric') regionState.data = null;
      st().loadDoc(doc);
      st().bumpRegions();
      st().setUi({ status: '프로젝트를 불러왔습니다' });
    } catch (e: any) {
      st().setUi({ status: '불러오기 실패: ' + (e?.message ?? e) });
    }
  }

  return (
    <header className="topbar">
      <div className="brand">🚲 도색 시뮬레이터</div>
      <input className="proj-name" value={name} onChange={(e) => st().setDoc((d) => ({ ...d, name: e.target.value }), 'name')} />
      <button onClick={() => setDialog(true)}>새로 만들기</button>
      <button onClick={async () => st().setUi({ status: await saveToFile(st().doc) })} title="프로젝트 JSON 파일로 저장 (자동 저장은 브라우저에 계속됨)">저장</button>
      <button onClick={() => loadRef.current?.click()} title="저장한 프로젝트(JSON) 또는 사진·도면 파일 열기">불러오기</button>
      <input ref={loadRef} type="file" accept=".json,application/json,image/*,.svg,.pdf,application/pdf" className="file-offscreen" onChange={(e) => { const f = e.target.files?.[0]; if (f) load(f); e.target.value = ''; }} />
      <div className="add-wrap">
        <button onClick={() => setExportOpen(!exportOpen)}>내보내기 ▾</button>
        {exportOpen && <ExportMenu onClose={() => setExportOpen(false)} />}
      </div>
      <button
        onClick={() => {
          const b = scene.bundle;
          if (!b) return;
          const src = st().doc.source;
          setSheet(buildWorkSheet(st().doc, b.cf, scene.after.toDataURL('image/jpeg', 0.85), src.kind === 'parametric' || !!src.scaleSet));
        }}
      >작업지시서</button>
      <span className="spacer" />
      <button className="tb-undo" disabled={!canUndo} onClick={() => st().undo()} title="되돌리기 (Ctrl+Z / ⌘Z) — 공정·색·파트 지정 모두">↶ 되돌리기</button>
      <button className="tb-undo" disabled={!canRedo} onClick={() => st().redo()} title="다시 실행 (Ctrl+Shift+Z 또는 Ctrl+Y)">↷ 다시 실행</button>
      {dialog && <NewProjectDialog onClose={() => setDialog(false)} />}
      {sheet && <WorkSheetModal sheet={sheet} onClose={() => setSheet(null)} />}
    </header>
  );
}

/** 작업지시서: 앱 안 창 (새 창·인쇄가 막힌 환경에서도 동작). HTML 파일로 저장해 인쇄할 수 있음 */
function WorkSheetModal({ sheet, onClose }: { sheet: WorkSheet; onClose: () => void }) {
  const inArtifact = !!(window as any).claude?.use;
  return (
    <div className="modal-back" onClick={onClose}>
      <div className="modal sheet-modal" onClick={(e) => e.stopPropagation()}>
        <div className="btn-row">
          <button className="primary" onClick={async () => useStore.getState().setUi({ status: await saveFile(new Blob([sheet.html], { type: 'text/html' }), sheet.title.replace(/[\\/:*?"<>|]/g, '_') + '.html') })}>HTML 파일로 저장</button>
          {!inArtifact && <button onClick={() => window.print()}>인쇄 / PDF</button>}
          <span className="spacer" />
          <button onClick={onClose}>닫기</button>
        </div>
        <style>{sheet.css}</style>
        <div className="ws" dangerouslySetInnerHTML={{ __html: sheet.body }} />
      </div>
    </div>
  );
}

function ExportMenu({ onClose }: { onClose: () => void }) {
  const [transparent, setTransparent] = useState(false);
  const [mult, setMult] = useState(1);
  const st = useStore.getState;
  const go = () => {
    const b = scene.bundle;
    if (!b) return;
    const W = scene.width, H = scene.height;
    const c = document.createElement('canvas');
    c.width = W * mult; c.height = H * mult;
    const ctx = c.getContext('2d')!;
    ctx.imageSmoothingQuality = 'high';
    ctx.scale(mult, mult);
    const s = st();
    const out = b.sim.render(s.doc.steps, s.ui.upTo ?? s.doc.steps.length, { showTape: s.ui.showTape, edgeShadow: s.ui.edgeShadow, hiddenParts: s.ui.hiddenParts, photoClean: s.ui.photoClean });
    const frame = imageDataCanvas(new ImageData(out.rgba.slice(), W, H));
    const layers = getSourceLayers(s.doc.source.kind, s.ui);
    compose(ctx, {
      width: W, height: H,
      background: transparent ? 'transparent' : s.ui.background,
      wheels: b.wheels, showWheels: s.ui.showWheels && s.doc.source.kind === 'parametric',
      photo: transparent ? null : layers.photo,
      frame,
      lineArt: layers.lineArt,
    });
    c.toBlob(async (blob) => { releaseCanvas(c); releaseCanvas(frame); if (!blob) { useStore.getState().setUi({ status: 'PNG 를 만들지 못했습니다 (메모리 부족일 수 있어요. 1x 로 해 보세요)' }); return; } useStore.getState().setUi({ status: await saveFile(blob, (s.doc.name || 'bike') + `_${mult}x.png`) }); }, 'image/png');
    onClose();
  };
  return (
    <div className="menu wide">
      <div className="label">PNG 내보내기</div>
      <label className="chk"><input type="checkbox" checked={transparent} onChange={(e) => setTransparent(e.target.checked)} />투명 배경 (프레임·휠만)</label>
      <div className="btn-row">
        {[1, 2, 4].map((m) => <button key={m} className={mult === m ? 'primary' : ''} onClick={() => setMult(m)}>{m}x</button>)}
      </div>
      <div className="hint">기본 해상도 {scene.width}×{scene.height}px. 2x/4x는 확대 출력입니다.</div>
      <button className="primary" onClick={go}>PNG 저장</button>
    </div>
  );
}

function NewProjectDialog({ onClose }: { onClose: () => void }) {
  const st = useStore.getState;
  const [busy, setBusy] = useState('');
  // 파일 입력은 accept 를 JSX 에 고정하고 <label> 로 직접 열기:
  // iOS(특히 앱 안 웹뷰)는 click() 직전에 바꾼 accept 를 무시해 사진이 흐리게(선택 불가) 보이는 경우가 있음
  const fileInput = (mode: 'drawing' | 'photo' | 'any', accept: string | undefined, label: string, cls = '') => (
    <label className={'btn-file ' + cls}>
      {label}
      <input type="file" accept={accept} className="file-offscreen"
        onChange={(e) => { const f = e.target.files?.[0]; e.target.value = ''; if (f) onFile(f, mode === 'drawing' || (mode === 'any' && /\.(svg|pdf)$/i.test(f.name)) ? 'drawing' : 'photo'); }} />
    </label>
  );

  const newParam = (presetId: string) => {
    const pr = PRESETS.find((p) => p.id === presetId)!;
    regionState.data = null;
    const d = defaultDoc();
    st().loadDoc({
      name: pr.name + ' 프로젝트',
      source: { kind: 'parametric', presetId, params: { ...pr.params } },
      steps: buildScheme('demo', { width: PARAM_W, height: PARAM_H, partIds: ['top_tube', 'down_tube', 'seat_tube', 'head_tube', 'seat_stays', 'chain_stays', 'bb_shell', 'fork_blades', 'fork_crown', 'dropouts', ...(pr.params.lugs ? ['lugs'] : [])] }) ?? d.steps,
    });
    st().setUi({ tool: 'pan', hiddenParts: [] });
    onClose();
  };

  const onFile = async (f: File, mode: 'drawing' | 'photo') => {
    setBusy(`불러오는 중… (${f.name || '사진'}, ${(f.size / 1048576).toFixed(1)}MB)`);
    try {
      await openSourceFile(f, mode);
      onClose();
    } catch (e: any) {
      const msg = '파일을 열 수 없습니다: ' + (e?.message ?? e);
      setBusy(msg);
      useStore.getState().setUi({ status: msg });
    }
  };

  return (
    <div className="modal-back" onClick={onClose}>
      <div className="modal" onClick={(e) => e.stopPropagation()}>
        <h2>새로 만들기</h2>
        <div className="modes">
          <section>
            <h3>A. 파라메트릭 평면도</h3>
            <p>지오메트리 수치로 프레임을 생성합니다. 파트 분리가 완벽합니다.</p>
            {PRESETS.map((p) => <button key={p.id} onClick={() => newParam(p.id)}>{p.name}</button>)}
          </section>
          <section>
            <h3>B. 투상도 (측면 도면)</h3>
            <p>SVG / PNG / JPG / PDF 측면 도면. 닫힌 영역을 클릭해 파트로 지정합니다. SVG의 id·class가 파트 이름(top_tube 등)이면 자동 매핑.</p>
            {fileInput('drawing', '.svg,.png,.jpg,.jpeg,.pdf,image/*,application/pdf', '도면 파일 선택…')}
          </section>
          <section>
            <h3>C. 실제 사진</h3>
            <p>측면 사진 JPG/PNG. 마술봉(색 유사 영역)과 브러시로 파트를 지정하면 원본 빛·반사를 유지한 채 칠합니다.</p>
            {fileInput('photo', 'image/*,.jpg,.jpeg,.png,.heic,.heif,.webp', '사진 파일 선택…')}
            <div className="hint small">파일이 흐리게 보여 고를 수 없으면 → {fileInput('any', undefined, '모든 파일에서 고르기', 'link')}</div>
          </section>
        </div>
        {busy && <div className="hint">{busy}</div>}
        <div className="btn-row right"><button onClick={onClose}>닫기</button></div>
      </div>
    </div>
  );
}
