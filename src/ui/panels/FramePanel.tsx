import { useStore } from '../../state/projectStore';
import { PARAM_FIELDS, PRESETS } from '../../sources/parametric/presets';
import { summarize, type GeometryParams } from '../../sources/parametric/geometry';
import { Field, Slider } from './controls';
import { PART_DEFS, partName } from '../../types';
import { RegionEdit, rebuildLines, regionState } from '../../state/regions';
import { scene } from '../../app/scene';
import { AUTO_PARTS, applySkeleton, runAutoDetect } from '../../app/autoDetectRunner';
import { flushSeatTop } from '../../sources/region/autoDetect';

export function FramePanel() {
  const source = useStore((s) => s.doc.source);
  return (
    <div className="panel frame-panel">
      {source.kind === 'parametric' ? <ParametricEditor /> : <RegionEditor />}
      <PartsList />
    </div>
  );
}

function ParametricEditor() {
  const source = useStore((s) => s.doc.source);
  if (source.kind !== 'parametric') return null;
  const st = useStore.getState;
  const p = source.params;
  const set = (patch: Partial<GeometryParams>, key?: string) =>
    st().setDoc((d) => (d.source.kind === 'parametric' ? { ...d, source: { ...d.source, params: { ...d.source.params, ...patch } } } : d), key);
  const groups = Array.from(new Set(PARAM_FIELDS.map((f) => f.group)));
  const sum = summarize(p);
  return (
    <>
      <div className="panel-head"><span>파라메트릭 프레임</span></div>
      <Field label="프리셋">
        <select
          value={source.presetId}
          onChange={(e) => {
            const pr = PRESETS.find((x) => x.id === e.target.value)!;
            st().setDoc((d) => ({ ...d, source: { kind: 'parametric', presetId: pr.id, params: { ...pr.params } } }));
          }}
        >
          {PRESETS.map((x) => <option key={x.id} value={x.id}>{x.name}</option>)}
        </select>
      </Field>
      <div className="summary">휠베이스 {sum.wheelbase.toFixed(0)} · 스택 {sum.stack.toFixed(0)} · 리치 {sum.reach.toFixed(0)} mm</div>
      <div className="btn-row">
        <Field label="포크 형태">
          <select value={p.forkStyle} onChange={(e) => set({ forkStyle: e.target.value as any })}>
            <option value="straight">스트레이트</option>
            <option value="curved">커브 (클래식)</option>
          </select>
        </Field>
        <label className="chk"><input type="checkbox" checked={p.lugs} onChange={(e) => set({ lugs: e.target.checked })} />러그</label>
      </div>
      {groups.map((g) => (
        <details key={g} open={g.startsWith('지오')}>
          <summary>{g}</summary>
          {PARAM_FIELDS.filter((f) => f.group === g).map((f) => (
            <Slider key={f.key} label={f.label} value={p[f.key] as number} min={f.min} max={f.max} step={f.step} onChange={(v) => set({ [f.key]: v } as any, 'geo:' + f.key)} />
          ))}
        </details>
      ))}
    </>
  );
}

function RegionEditor() {
  const ui = useStore((s) => s.ui);
  const source = useStore((s) => s.doc.source);
  const st = useStore.getState;
  const rd = regionState.data;
  if (source.kind === 'parametric') return null;
  const isPhoto = source.kind === 'photo';
  const counts = new Map<string, number>();
  rd?.masks.forEach((m, id) => { let n = 0; for (let i = 0; i < m.length; i += 7) if (m[i]) n++; counts.set(id, n * 7); });
  const tools: [typeof ui.tool, string][] = [['region', isPhoto ? '🪄 마술봉' : '🪣 영역 채우기'], ['regionLine', '📐 튜브 라인 (2점)'], ['regionBrush', '🖌 브러시'], ['regionErase', '⌫ 지우개'], ['pan', '✋ 이동']];

  return (
    <>
      <div className="panel-head"><span>{isPhoto ? '사진 — 파트 지정' : '도면 — 파트 지정'}</span></div>
      {!rd && <div className="hint warn">이미지가 없습니다. 상단 "새로 만들기"에서 파일을 불러오세요.</div>}
      <div className="hint">1) 아래에서 파트를 고르고 2) 캔버스의 해당 튜브를 클릭하세요. Alt+클릭으로 빼기. 곧은 튜브는 "튜브 라인"으로 양 끝을 찍는 것이 가장 깔끔합니다.</div>
      <div className="auto-box">
        <button className="primary" disabled={!rd || ui.autoBusy} onClick={() => runAutoDetect({ confirmReplace: true })}>
          {ui.autoBusy ? '분석 중…' : '🤖 자동 튜브 맞추기'}
        </button>
        <Slider label="바퀴 외경 (타이어 포함)" value={ui.wheelDiameterMm} min={400} max={800} step={1} unit="mm" onChange={(v) => st().setUi({ wheelDiameterMm: v })} />
        <div className="hint">바퀴 두 개가 모두 보이는 측면 사진에서 바퀴를 찾아 프레임 튜브를 자동으로 맞춥니다. 바퀴 외경으로 mm 스케일도 정합니다 (700C ≈ 680, 29er ≈ 750).</div>
        {rd?.skeleton && <JointTools />}
      </div>
      <div className="tool-row">
        {tools.map(([t, l]) => (
          <button key={t} className={ui.tool === t ? 'primary' : ''} onClick={() => st().setUi({ tool: t })}>{l}</button>
        ))}
      </div>
      {isPhoto ? (
        <>
          <Slider label="마술봉 허용 오차" value={ui.wandTol} min={0.01} max={0.3} step={0.005} onChange={(v) => st().setUi({ wandTol: v })} />
          <Slider label="마술봉 반경 (번짐 방지)" value={ui.wandRadius} min={50} max={2000} step={10} unit="px" onChange={(v) => st().setUi({ wandRadius: v })} />
          <div className="hint">검은 프레임과 타이어처럼 색이 같은 물체가 붙어 있으면 영역이 번집니다. 반경을 줄여 튜브를 따라 여러 번 클릭하고, 넘친 부분은 지우개로 정리하세요.</div>
        </>
      ) : (
        <>
          <Slider label="선 틈 메우기" value={ui.gapClose} min={0} max={6} step={1} unit="px" onChange={(v) => { st().setUi({ gapClose: v }); if (rd) { rebuildLines(rd, v); st().bumpRegions(); } }} />
          <label className="chk"><input type="checkbox" checked={ui.showLineArt} onChange={(e) => st().setUi({ showLineArt: e.target.checked })} />도면 선 오버레이</label>
        </>
      )}
      <Slider label="브러시 반경" value={ui.brushSize} min={2} max={120} step={1} unit="px" onChange={(v) => st().setUi({ brushSize: v })} />
      <div className="assign-list">
        {PART_DEFS.filter((p) => p.id !== 'lugs' || counts.has('lugs')).map((p) => (
          <label key={p.id} className={'assign' + (ui.activePart === p.id ? ' active' : '')}>
            <input type="radio" name="activePart" checked={ui.activePart === p.id} onChange={() => st().setUi({ activePart: p.id, tool: ui.tool.startsWith('region') ? ui.tool : 'region' })} />
            <span className="nm">{p.name}</span>
            <span className="cnt">{counts.get(p.id) ? (counts.get(p.id)! / 1000).toFixed(1) + 'k px' : '—'}</span>
            {counts.get(p.id) ? (
              <button className="icon" title="이 파트 비우기" onClick={(e) => { e.preventDefault(); const ed = new RegionEdit(rd!); ed.remove(p.id); st().commitRegionEdit(ed); }}>✕</button>
            ) : null}
          </label>
        ))}
      </div>
      <Field label="스케일 (mm / px)" hint="테이프 폭·데칼 크기의 mm 환산에 사용. 길이를 아는 두 점으로 지정하면 정확합니다.">
        <div className="btn-row">
          <input
            type="number" step={0.01} value={Number(source.scale.toFixed(4))}
            onChange={(e) => { const v = parseFloat(e.target.value); if (v > 0) st().setDoc((d) => (d.source.kind === 'parametric' ? d : { ...d, source: { ...d.source, scale: v, scaleSet: true } }), 'scale'); }}
          />
          <button className={ui.tool === 'scale' ? 'primary' : ''} onClick={() => st().setUi({ tool: 'scale', scalePx: null })}>📏 두 점 지정</button>
        </div>
        {ui.scalePx && <ScaleInput px={ui.scalePx} />}
      </Field>
      {isPhoto && (
        <Slider label="원래 데칼·로고 지우기" value={ui.photoClean} min={0} max={1} step={0.05} onChange={(v) => st().setUi({ photoClean: v })} />
      )}
      {isPhoto && <div className="hint">사진 모드는 원본 밝기로 음영을 만듭니다. 크롬·거울 마감은 원본 반사 기준이라 부정확할 수 있습니다.</div>}
    </>
  );
}

function PartsList() {
  const hidden = useStore((s) => s.ui.hiddenParts);
  const hover = useStore((s) => s.ui.hoverPart);
  useStore((s) => s.ui.renderTick);
  useStore((s) => s.ui.regionVersion);
  useStore((s) => s.doc.source);
  const st = useStore.getState;
  const cf = scene.bundle?.cf;
  if (!cf) return null;
  return (
    <>
      <div className="panel-head"><span>파트 목록</span></div>
      <ul className="parts">
        {cf.partIds.map((id, i) => (
          <li
            key={id}
            className={hover === id ? 'hover' : ''}
            onMouseEnter={() => st().setUi({ hoverPart: id })}
            onMouseLeave={() => st().setUi({ hoverPart: null })}
          >
            <button className="icon" title={hidden.includes(id) ? '보이기' : '숨기기'} onClick={() => st().setUi({ hiddenParts: hidden.includes(id) ? hidden.filter((x) => x !== id) : [...hidden, id] })}>
              {hidden.includes(id) ? '◌' : '●'}
            </button>
            <span className="nm">{partName(id)}</span>
            <span className="cnt">{cf.partLen[i] ? Math.round(cf.partLen[i]) + ' mm' : ''}</span>
          </li>
        ))}
      </ul>
    </>
  );
}

/** 자동 맞추기 결과 보정: 관절점 드래그 + 튜브 굵기 */
function JointTools() {
  const ui = useStore((s) => s.ui);
  const source = useStore((s) => s.doc.source);
  const st = useStore.getState;
  const sk = regionState.data?.skeleton;
  if (!sk || source.kind === 'parametric') return null;
  const mmPerPx = source.scale;
  const widthMm = (id: string) => {
    const r = sk.radii[id];
    return r ? Math.round((r[0] + r[1]) * mmPerPx * 10) / 10 : 0;
  };
  const setWidth = (id: string, mm: number) => {
    if (!(mm > 0)) return;
    const cur = widthMm(id);
    if (!cur) return;
    const k = mm / cur;
    const next = structuredClone(sk);
    for (const key of Object.keys(next.radii)) {
      if (key === id || key.startsWith(id + '#')) next.radii[key] = [next.radii[key][0] * k, next.radii[key][1] * k];
    }
    applySkeleton(next, { snap: false, pinned: [], keepRadii: true });
  };
  return (
    <>
      <button className={ui.tool === 'joints' ? 'primary' : ''} onClick={() => st().setUi({ tool: ui.tool === 'joints' ? 'pan' : 'joints' })}>
        🦴 {ui.tool === 'joints' ? '관절점 보정 끄기' : '관절점 끌어서 보정'}
      </button>
      <button title="탑튜브는 그대로 두고 시트튜브 끝을 탑튜브 윗면까지 내려 맞붙입니다 (경륜·트랙 프레임)" onClick={() => applySkeleton(flushSeatTop(sk), { snap: false, pinned: [], keepRadii: true })}>⊤ 시트튜브 끝을 탑튜브에 맞붙이기</button>
      <label className="chk"><input type="checkbox" checked={ui.jointSnap} onChange={(e) => st().setUi({ jointSnap: e.target.checked })} />점을 놓으면 나머지를 경계에 자동 맞춤</label>
      <details>
        <summary>튜브 굵기 (mm)</summary>
        {AUTO_PARTS.map((id) => (
          <div key={id} className="width-row">
            <span>{partName(id)}</span>
            <input type="number" step={0.5} defaultValue={widthMm(id)} key={id + widthMm(id)} onBlur={(e) => setWidth(id, parseFloat(e.target.value))} onKeyDown={(e) => { if (e.key === 'Enter') (e.target as HTMLInputElement).blur(); }} />
          </div>
        ))}
        <div className="hint">위치는 맞는데 폭만 다를 때 사용하세요. 엔터 또는 칸을 벗어나면 반영됩니다.</div>
      </details>
    </>
  );
}

/** 두 점을 찍은 뒤 실제 길이(mm) 입력 */
function ScaleInput({ px }: { px: number }) {
  const st = useStore.getState;
  const apply = (form: HTMLFormElement) => {
    const mm = parseFloat((form.elements.namedItem('scale-mm') as HTMLInputElement).value);
    if (!(mm > 0)) return;
    st().setDoc((d) => (d.source.kind === 'parametric' ? d : { ...d, source: { ...d.source, scale: mm / px, scaleSet: true } }));
    st().setUi({ scalePx: null, status: `스케일: ${(mm / px).toFixed(3)} mm/px` });
  };
  return (
    <form className="scale-input" onSubmit={(e) => { e.preventDefault(); apply(e.currentTarget); }}>
      <label htmlFor="scale-mm">두 점 사이 실제 길이 ({Math.round(px)} px)</label>
      <div className="btn-row">
        <input id="scale-mm" name="scale-mm" type="number" min={1} step={1} defaultValue={500} autoFocus />
        <span className="unit">mm</span>
        <button className="primary" type="submit">적용</button>
        <button type="button" onClick={() => st().setUi({ scalePx: null })}>취소</button>
      </div>
    </form>
  );
}
