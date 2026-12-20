import { useEffect, useState } from 'react';
import { TopBar } from '../ui/TopBar';
import { BottomBar, Timeline, ViewOptions } from '../ui/BottomBar';
import { useNarrow } from './useNarrow';
import { CanvasView } from '../ui/CanvasView';
import { StepStack } from '../ui/panels/StepStack';
import { FramePanel } from '../ui/panels/FramePanel';
import { Inspector } from '../ui/panels/Inspector';
import { useStore } from '../state/projectStore';
import { autosave, deserialize, loadAutosave } from '../io/projectFile';
import { regionState } from '../state/regions';

export function App() {
  const kind = useStore((s) => s.doc.source.kind);
  const [tab, setTab] = useState<'steps' | 'frame'>('steps');
  const [restored, setRestored] = useState(false);

  // 잡히지 않은 오류를 화면 상태줄에 표시 (휴대폰엔 콘솔이 없음)
  useEffect(() => {
    const show = (m: unknown) => useStore.getState().setUi({ status: '오류: ' + String((m as any)?.message ?? m ?? '알 수 없음') });
    const onErr = (e: ErrorEvent) => show(e.error ?? e.message);
    const onRej = (e: PromiseRejectionEvent) => show(e.reason);
    window.addEventListener('error', onErr);
    window.addEventListener('unhandledrejection', onRej);
    return () => { window.removeEventListener('error', onErr); window.removeEventListener('unhandledrejection', onRej); };
  }, []);

  // 자동 저장 복원
  useEffect(() => {
    (async () => {
      const f = await loadAutosave();
      if (f) {
        try {
          const doc = await deserialize(f, useStore.getState().ui.gapClose);
          if (doc.source.kind !== 'parametric' && !regionState.data) throw new Error('이미지 없음');
          useStore.getState().loadDoc(doc);
          useStore.getState().bumpRegions();
          useStore.getState().setUi({ status: '이전 작업을 복원했습니다' });
        } catch { /* 무시 */ }
      }
      setRestored(true);
    })();
  }, []);

  // 자동 저장 (디바운스)
  useEffect(() => {
    if (!restored) return;
    let timer: number | undefined;
    const unsub = useStore.subscribe((s, prev) => {
      if (s.doc === prev.doc && s.ui.regionVersion === prev.ui.regionVersion) return;
      clearTimeout(timer);
      timer = window.setTimeout(() => autosave(useStore.getState().doc), 1200);
    });
    return () => { unsub(); clearTimeout(timer); };
  }, [restored]);

  useEffect(() => { if (kind !== 'parametric') { setTab('frame'); setMtab('frame'); } }, [kind]);

  // 휴대폰: 스텝을 고르면 속성 탭으로
  const narrow = useNarrow();
  const [mtab, setMtab] = useState<'steps' | 'frame' | 'props' | 'view'>('steps');
  const selectedStepId = useStore((s) => s.ui.selectedStepId);
  useEffect(() => { if (selectedStepId) setMtab('props'); }, [selectedStepId]);

  // 단축키
  useEffect(() => {
    const kd = (e: KeyboardEvent) => {
      // 글자를 입력하는 칸에서는 브라우저 기본 동작(입력 취소)을 그대로 둔다. 슬라이더·체크박스 등에서는 앱 되돌리기.
      const t = e.target as HTMLElement;
      const typing = t && (t.tagName === 'TEXTAREA' || (t.tagName === 'INPUT' && ['text', 'number', 'search', ''].includes((t as HTMLInputElement).type)));
      if (typing) return;
      if (t && t.tagName === 'SELECT' && !(e.ctrlKey || e.metaKey)) return;
      const st = useStore.getState();
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'z') { e.preventDefault(); e.shiftKey ? st.redo() : st.undo(); }
      else if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'y') { e.preventDefault(); st.redo(); }
      else if (e.key === 'Escape') st.setUi({ tool: 'pan' });
      else if (e.key === 'Delete' && st.ui.selectedStepId) st.removeStep(st.ui.selectedStepId);
      else if (e.key === 'Enter' && st.ui.tool === 'polygon') st.setUi({ tool: 'pan' });
    };
    window.addEventListener('keydown', kd);
    return () => window.removeEventListener('keydown', kd);
  }, []);

  if (narrow) {
    // 휴대폰: 캔버스+타임라인을 위에 고정, 아래는 탭 하나씩
    const tabs: [typeof mtab, string][] = [['steps', '공정'], ['frame', '프레임·파트'], ['props', '속성'], ['view', '보기']];
    return (
      <div className="app mobile">
        <TopBar />
        <div className="m-stage">
          <CanvasView />
          <Timeline />
        </div>
        <div className="tabs m-tabs">
          {tabs.map(([k, l]) => <button key={k} className={mtab === k ? 'on' : ''} onClick={() => setMtab(k)}>{l}</button>)}
        </div>
        <div className="m-panel">
          {mtab === 'steps' && <StepStack />}
          {mtab === 'frame' && <FramePanel />}
          {mtab === 'props' && <Inspector />}
          {mtab === 'view' && <div className="panel"><ViewOptions /></div>}
        </div>
      </div>
    );
  }

  return (
    <div className="app">
      <TopBar />
      <div className="main">
        <aside className="left">
          <div className="tabs">
            <button className={tab === 'steps' ? 'on' : ''} onClick={() => setTab('steps')}>공정</button>
            <button className={tab === 'frame' ? 'on' : ''} onClick={() => setTab('frame')}>프레임 · 파트</button>
          </div>
          <div className="scroll">{tab === 'steps' ? <StepStack /> : <FramePanel />}</div>
        </aside>
        <CanvasView />
        <aside className="right"><div className="scroll"><Inspector /></div></aside>
      </div>
      <BottomBar />
    </div>
  );
}
