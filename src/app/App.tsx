import { useEffect, useState } from 'react';
import { TopBar } from '../ui/TopBar';
import { BottomBar } from '../ui/BottomBar';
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

  useEffect(() => { if (kind !== 'parametric') setTab('frame'); }, [kind]);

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
