import { useState } from 'react';
import { useStore } from '../../state/projectStore';
import { NEW_STEP_MENU, STEP_ICON, createStep } from '../../state/stepFactory';
import { scene } from '../../app/scene';
import { tubeDiameter } from '../../engine/compile';
import { SCHEMES, buildScheme } from '../../data/schemePresets';
import type { Step } from '../../types';

function swatch(s: Step): string | null {
  if (s.type === 'paint') return s.paint.color;
  if (s.type === 'decal' && s.decal.source.kind === 'text') return s.decal.source.color ?? '#fff';
  return null;
}

export function StepStack() {
  const steps = useStore((s) => s.doc.steps);
  const sel = useStore((s) => s.ui.selectedStepId);
  const upTo = useStore((s) => s.ui.upTo);
  const hoverPart = useStore((s) => s.ui.hoverPart);
  const st = useStore.getState;
  const [menu, setMenu] = useState(false);
  const [dragIdx, setDragIdx] = useState<number | null>(null);
  const [overIdx, setOverIdx] = useState<number | null>(null);
  const shown = upTo ?? steps.length;

  const add = (kind: Parameters<typeof createStep>[0]) => {
    const ids = scene.bundle?.cf.partIds ?? [];
    const cf = scene.bundle?.cf;
    const step = createStep(kind, ids, hoverPart, (p) => (cf ? tubeDiameter(cf, p) : 35));
    st().addStep(step);
    if (kind === 'polygon') st().setUi({ tool: 'polygon', status: '캔버스를 클릭해 다각형 점을 찍으세요' });
    if (kind === 'brush') st().setUi({ tool: 'brush' });
    setMenu(false);
  };

  return (
    <div className="panel step-stack">
      <div className="panel-head">
        <span>공정 스택</span>
        <div className="add-wrap">
          <button className="primary mini" onClick={() => setMenu(!menu)}>+ 스텝 추가</button>
          {menu && (
            <div className="menu" onMouseLeave={() => setMenu(false)}>
              {NEW_STEP_MENU.map((m) => (
                <button key={m.kind} onClick={() => add(m.kind)}><span className="ic">{m.icon}</span>{m.label}</button>
              ))}
            </div>
          )}
        </div>
      </div>
      <ol className="steps">
        {steps.map((s, i) => {
          const sw = swatch(s);
          return (
            <li
              key={s.id}
              className={[
                s.id === sel ? 'sel' : '', s.hidden ? 'hidden' : '', i >= shown ? 'future' : '',
                overIdx === i && dragIdx !== null && dragIdx !== i ? (dragIdx < i ? 'drop-after' : 'drop-before') : '',
              ].join(' ')}
              draggable
              onDragStart={(e) => { setDragIdx(i); e.dataTransfer.effectAllowed = 'move'; }}
              onDragOver={(e) => { e.preventDefault(); setOverIdx(i); }}
              onDragEnd={() => { setDragIdx(null); setOverIdx(null); }}
              onDrop={(e) => { e.preventDefault(); if (dragIdx !== null) st().moveStep(dragIdx, i); setDragIdx(null); setOverIdx(null); }}
              onClick={() => st().setUi({ selectedStepId: s.id })}
            >
              <span className="num">{i + 1}</span>
              <span className="ic">{STEP_ICON[s.type]}</span>
              {sw && <span className="sw" style={{ background: sw }} />}
              <span className="lbl" title={s.label}>{s.label}</span>
              <span className="acts">
                <button className="icon" title={s.hidden ? '보이기' : '숨기기'} onClick={(e) => { e.stopPropagation(); st().updateStep(s.id, (x) => ({ ...x, hidden: !x.hidden })); }}>{s.hidden ? '◌' : '●'}</button>
                <button className="icon" title="여기까지 보기" onClick={(e) => { e.stopPropagation(); st().setUi({ upTo: i + 1 === steps.length ? null : i + 1 }); }}>⏵</button>
                <button className="icon" title="복제" onClick={(e) => { e.stopPropagation(); st().duplicateStep(s.id); }}>⧉</button>
                <button className="icon" title="삭제" onClick={(e) => { e.stopPropagation(); st().removeStep(s.id); }}>✕</button>
              </span>
            </li>
          );
        })}
        {!steps.length && <li className="empty">스텝이 없습니다. "+ 스텝 추가" 또는 아래 스킴 프리셋을 사용하세요.</li>}
      </ol>
      <div className="schemes">
        <div className="label">스킴 프리셋 (공정 교체)</div>
        <select
          value=""
          onChange={(e) => {
            const b = scene.bundle;
            if (!e.target.value || !b) return;
            if (steps.length && !confirm('현재 공정 스택을 프리셋으로 교체할까요? (실행 취소 가능)')) return;
            const ns = buildScheme(e.target.value, { width: b.cf.width, height: b.cf.height, partIds: b.cf.partIds, dia: (p) => tubeDiameter(b.cf, p) });
            st().setDoc((d) => ({ ...d, steps: ns }));
            st().setUi({ selectedStepId: null, upTo: null });
          }}
        >
          <option value="">프리셋 선택…</option>
          {SCHEMES.map((s) => <option key={s.id} value={s.id}>{s.name}</option>)}
        </select>
      </div>
    </div>
  );
}
