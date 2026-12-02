// 자동 튜브 맞추기 실행 (Worker) → 파트 마스크로 반영 (되돌리기 가능)
import type { DetectResult } from '../sources/region/autoDetect';
import { rasterShapes } from '../engine/raster';
import { RegionEdit, regionState } from '../state/regions';
import { useStore } from '../state/projectStore';

// 나중에 칠한 파트가 겹치는 픽셀을 가져감 (파라메트릭 모드와 같은 순서)
const ORDER = ['seat_stays', 'chain_stays', 'fork_blades', 'down_tube', 'top_tube', 'seat_tube', 'head_tube', 'bb_shell'];

export function runAutoDetect(opts: { confirmReplace: boolean }): Promise<DetectResult | null> {
  const rd = regionState.data;
  const st = useStore.getState();
  if (!rd || st.ui.autoBusy) return Promise.resolve(null);
  if (opts.confirmReplace && rd.masks.size && !confirm('지금까지 지정한 파트를 자동 결과로 바꿀까요? (Ctrl+Z로 되돌릴 수 있습니다)')) return Promise.resolve(null);
  st.setUi({ autoBusy: true, status: '자동 튜브 맞추기 시작…' });
  return new Promise((resolve) => {
    const worker = new Worker(new URL('../sources/region/autoDetect.worker.ts', import.meta.url), { type: 'module' });
    const data = rd.image.data.slice();
    worker.onmessage = (e) => {
      if (e.data.type === 'progress') { useStore.getState().setUi({ status: e.data.msg }); return; }
      worker.terminate();
      const r = e.data.result as DetectResult;
      const s = useStore.getState();
      if (regionState.data !== rd) { s.setUi({ autoBusy: false }); resolve(null); return; }
      if (!r.ok) {
        s.setUi({ autoBusy: false, status: '자동 맞추기 실패: ' + r.reason });
        resolve(r);
        return;
      }
      const edit = new RegionEdit(rd);
      edit.clearAll();
      const W = rd.width, H = rd.height;
      for (const id of ORDER) {
        const t = r.tubes.find((x) => x.id === id);
        if (!t) continue;
        const am = rasterShapes([{ kind: 'capsule', seg: t.seg }], W, H);
        const m = edit.writable(id);
        const others = Array.from(rd.masks.keys()).filter((o) => o !== id);
        for (let y = 0; y < am.h; y++) {
          for (let x = 0; x < am.w; x++) {
            if (am.data[y * am.w + x] < 128) continue;
            const i = (am.y0 + y) * W + am.x0 + x;
            m[i] = 255;
            for (const o of others) if (rd.masks.get(o)![i]) edit.writable(o)[i] = 0;
          }
        }
      }
      const src = s.doc.source;
      if (src.kind !== 'parametric' && !src.scaleSet) {
        s.setDoc((d) => (d.source.kind === 'parametric' ? d : { ...d, source: { ...d.source, scale: r.scale } }));
      }
      s.commitRegionEdit(edit);
      const pct = Math.round(r.confidence * 100);
      s.setUi({
        autoBusy: false,
        tool: 'pan',
        status: `자동 지정 완료 (${r.preset} 형태 기준, 경계 일치도 ${pct}%) — 어긋난 곳은 튜브 라인·브러시로 고치거나 Ctrl+Z`,
      });
      resolve(r);
    };
    worker.onerror = (err) => {
      worker.terminate();
      useStore.getState().setUi({ autoBusy: false, status: '자동 맞추기 오류: ' + err.message });
      resolve(null);
    };
    worker.postMessage({ width: rd.width, height: rd.height, data, wheelDiameterMm: useStore.getState().ui.wheelDiameterMm }, [data.buffer]);
  });
}
