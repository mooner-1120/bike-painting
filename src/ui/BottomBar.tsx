import { useStore, type Background } from '../state/projectStore';

/** PC: 화면 아래 막대 (타임라인 + 보기 설정) */
export function BottomBar() {
  return (
    <footer className="bottombar">
      <Timeline />
      <ViewOptions />
    </footer>
  );
}

/** 공정 타임라인: 스텝 i 까지만 보기 */
export function Timeline() {
  const steps = useStore((s) => s.doc.steps);
  const upTo = useStore((s) => s.ui.upTo);
  const st = useStore.getState;
  const n = steps.length;
  const cur = upTo ?? n;
  const curStep = cur > 0 ? steps[cur - 1] : null;
  return (
      <div className="timeline">
        <span className="label">공정 타임라인</span>
        <button className="mini" onClick={() => st().setUi({ upTo: Math.max(0, cur - 1) })} disabled={cur <= 0}>◀</button>
        <input type="range" min={0} max={n} step={1} value={cur} onChange={(e) => { const v = +e.target.value; st().setUi({ upTo: v >= n ? null : v }); }} />
        <button className="mini" onClick={() => { const v = cur + 1; st().setUi({ upTo: v >= n ? null : v }); }} disabled={cur >= n}>▶</button>
        <span className="tl-label">
          {cur === 0 ? '스텝 0: 작업 전' : `스텝 ${cur}/${n}: ${curStep?.label ?? ''}`}
          {upTo !== null && <button className="mini" onClick={() => st().setUi({ upTo: null })}>끝까지</button>}
        </span>
      </div>
  );
}

/** 보기 설정: 비교·테이프·단차·휠/배경 + 상태 */
export function ViewOptions() {
  const ui = useStore((s) => s.ui);
  const kind = useStore((s) => s.doc.source.kind);
  const st = useStore.getState;
  return (
      <div className="opts">
        <label className="chk"><input type="checkbox" checked={ui.compare} onChange={(e) => st().setUi({ compare: e.target.checked })} />Before/After</label>
        <label className="chk"><input type="checkbox" checked={ui.showTape} onChange={(e) => st().setUi({ showTape: e.target.checked })} />테이프 표시</label>
        <label className="chk"><input type="checkbox" checked={ui.edgeShadow} onChange={(e) => st().setUi({ edgeShadow: e.target.checked })} />도막 단차</label>
        {kind === 'parametric' ? (
          <label className="chk"><input type="checkbox" checked={ui.showWheels} onChange={(e) => st().setUi({ showWheels: e.target.checked })} />휠 표시</label>
        ) : (
          <select value={ui.sourceBg} title="도장 작업 화면에서 휠 등을 숨깁니다" onChange={(e) => st().setUi({ sourceBg: e.target.value as typeof ui.sourceBg })}>
            <option value="original">{kind === 'photo' ? '원본 사진' : '도면 선 전체'}</option>
            <option value="noWheels">휠 지우기</option>
            <option value="frameOnly">프레임만</option>
          </select>
        )}
        {(kind !== 'photo' || ui.sourceBg === 'frameOnly') && (
          <select value={ui.background} onChange={(e) => st().setUi({ background: e.target.value as Background })}>
            <option value="white">배경: 흰색</option>
            <option value="studio">배경: 스튜디오</option>
            <option value="outdoor">배경: 야외</option>
            <option value="dark">배경: 어두움</option>
          </select>
        )}
        <span className="status">{ui.status}</span>
        <span className="perf">{ui.renderMs} ms</span>
      </div>
  );
}
