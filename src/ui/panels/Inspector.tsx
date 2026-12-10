import { useStore } from '../../state/projectStore';
import { scene } from '../../app/scene';
import { ColorField } from '../ColorField';
import { Field, PartMulti, PartSelect, Slider } from './controls';
import type { DecalPlacement, DecalSource, Finish, Step } from '../../types';
import { readAsDataURL } from '../../sources/region/importImage';
import { uid } from '../../state/uid';
import { decalToMask, maskToDecal } from '../../state/stepFactory';

const FINISHES: { v: Finish; l: string }[] = [
  { v: 'solid', l: '솔리드' }, { v: 'metallic', l: '메탈릭' }, { v: 'pearl', l: '펄' }, { v: 'candy', l: '캔디 (반투명)' },
  { v: 'chrome', l: '크롬' }, { v: 'fluoro', l: '형광' }, { v: 'raw', l: '로우 (무도장 금속)' },
];
const FONTS = [
  'Arial Black, Impact, sans-serif', 'Impact, sans-serif', 'Georgia, serif', 'Times New Roman, serif',
  'Helvetica, Arial, sans-serif', 'Courier New, monospace', 'Brush Script MT, cursive', 'Futura, Century Gothic, sans-serif',
];

export function Inspector() {
  const step = useStore((s) => s.doc.steps.find((x) => x.id === s.ui.selectedStepId) ?? null);
  const steps = useStore((s) => s.doc.steps);
  const tool = useStore((s) => s.ui.tool);
  useStore((s) => s.ui.renderTick);
  const st = useStore.getState;
  const partIds = scene.bundle?.cf.partIds ?? [];

  if (!step) {
    return (
      <div className="panel inspector">
        <div className="panel-head"><span>속성</span></div>
        <div className="empty-note">
          왼쪽 공정 스택에서 스텝을 선택하면 속성을 편집할 수 있습니다.
          <ul>
            <li>휠: 확대/축소 · 드래그/스페이스+드래그: 이동</li>
            <li>Ctrl+Z / Ctrl+Shift+Z: 실행 취소/다시 실행</li>
            <li>하단 타임라인으로 작업 중간 상태 확인</li>
          </ul>
        </div>
      </div>
    );
  }

  const up = (fn: (s: any) => Step, key?: string) => st().updateStep(step.id, fn, key);
  const idx = steps.findIndex((s) => s.id === step.id);

  return (
    <div className="panel inspector">
      <div className="panel-head"><span>속성 — {idx + 1}번 스텝</span></div>
      <Field label="이름">
        <input type="text" value={step.label} onChange={(e) => up((s) => ({ ...s, label: e.target.value }), 'label')} />
      </Field>

      {step.type === 'paint' && (
        <>
          <ColorField value={step.paint.color} label="색" onChange={(c) => up((s) => ({ ...s, paint: { ...s.paint, color: c } }), 'color')} />
          <button className="mini" onClick={() => st().setUi({ tool: tool === 'eyedropper' ? 'pan' : 'eyedropper' })}>{tool === 'eyedropper' ? '스포이드 취소' : '💧 스포이드'}</button>
          <Field label="마감 (도료 종류)">
            <select value={step.paint.finish} onChange={(e) => up((s) => ({ ...s, paint: { ...s.paint, finish: e.target.value } }))}>
              {FINISHES.map((f) => <option key={f.v} value={f.v}>{f.l}</option>)}
            </select>
          </Field>
          {(step.paint.finish === 'metallic' || step.paint.finish === 'pearl') && (
            <>
              <Slider label="플레이크 크기" value={step.paint.flakeSize ?? 1} min={1} max={5} step={1} unit="px" onChange={(v) => up((s) => ({ ...s, paint: { ...s.paint, flakeSize: v } }), 'flake')} />
              <Slider label="플레이크 밀도" value={step.paint.flakeDensity ?? (step.paint.finish === 'pearl' ? 0.25 : 0.4)} min={0} max={1} step={0.01} onChange={(v) => up((s) => ({ ...s, paint: { ...s.paint, flakeDensity: v } }), 'flakeD')} />
            </>
          )}
          {step.paint.finish === 'pearl' && (
            <ColorField label="펄 2차색 (각도에 따라 보이는 색)" value={step.paint.pearlShift ?? '#7fc8ff'} onChange={(c) => up((s) => ({ ...s, paint: { ...s.paint, pearlShift: c } }), 'pearl')} />
          )}
          <Slider label={step.paint.finish === 'candy' ? '착색 강도' : '불투명도'} value={step.paint.opacity ?? (step.paint.finish === 'candy' ? 0.85 : 1)} min={0} max={1} step={0.01} onChange={(v) => up((s) => ({ ...s, paint: { ...s.paint, opacity: v } }), 'op')} />
          <Field label="대상 파트"><PartMulti partIds={partIds} value={step.targetParts} onChange={(v) => up((s) => ({ ...s, targetParts: v }))} /></Field>
          <Field label="페이드 (그라데이션)">
            <select
              value={step.coverage?.type ?? 'none'}
              onChange={(e) => {
                const v = e.target.value;
                const W = scene.width, H = scene.height;
                up((s) => ({
                  ...s,
                  coverage: v === 'none' ? undefined : v === 'linear'
                    ? { type: 'linear', from: { x: W * 0.65, y: H * 0.45 }, to: { x: W * 0.4, y: H * 0.5 }, noise: 0.3 }
                    : { type: 'along-tube', t0: 0.3, t1: 0.7, noise: 0.3 },
                }));
              }}
            >
              <option value="none">없음 (전체 도장)</option>
              <option value="linear">선형 (캔버스 핸들)</option>
              <option value="along-tube">튜브 축 따라</option>
            </select>
          </Field>
          {step.coverage?.type === 'linear' && (
            <div className="hint">캔버스의 노란 핸들을 드래그하세요. <button className="mini" onClick={() => st().setUi({ tool: 'fade' })}>새로 그리기</button></div>
          )}
          {step.coverage?.type === 'along-tube' && (
            <>
              <Slider label="시작 t (도료 없음)" value={step.coverage.t0} min={0} max={1} step={0.01} onChange={(v) => up((s) => ({ ...s, coverage: { ...s.coverage, t0: v } }), 't0')} />
              <Slider label="끝 t (완전 도장)" value={step.coverage.t1} min={0} max={1} step={0.01} onChange={(v) => up((s) => ({ ...s, coverage: { ...s.coverage, t1: v } }), 't1')} />
            </>
          )}
          {step.coverage && (
            <Slider label="스프레이 입자감" value={step.coverage.noise} min={0} max={1} step={0.01} onChange={(v) => up((s) => ({ ...s, coverage: { ...s.coverage, noise: v } }), 'noise')} />
          )}
        </>
      )}

      {step.type === 'mask' && (
        <>
          <Field label="마스킹 재료 (경계)">
            <select value={step.edge} onChange={(e) => up((s) => ({ ...s, edge: e.target.value }))}>
              <option value="tape">마스킹 테이프 (날카로운 경계)</option>
              <option value="paper">마스킹 종이 (살짝 번짐)</option>
            </select>
          </Field>
          {step.shape.kind === 'stripe' && (() => {
            const sh = step.shape;
            const upS = (patch: object, key: string) => up((s) => ({ ...s, shape: { ...s.shape, ...patch } }), key);
            return (
              <>
                <Field label="파트"><PartSelect partIds={partIds} value={sh.part} onChange={(v) => up((s) => ({ ...s, parts: [v], shape: { ...s.shape, part: v } }))} /></Field>
                <Slider label="위치 t (축 시작 → 끝)" value={sh.t} min={0} max={1} step={0.005} onChange={(v) => upS({ t: v }, 'st')} />
                <Slider label="폭" value={sh.width} min={1} max={150} step={0.5} unit="mm" onChange={(v) => upS({ width: v }, 'sw')} />
                <Slider label="각도" value={sh.angle} min={-60} max={60} step={1} unit="°" onChange={(v) => upS({ angle: v }, 'sa')} />
                <Slider label="반복 개수" value={sh.count} min={1} max={12} step={1} onChange={(v) => upS({ count: v }, 'sc')} />
                <Slider label="간격" value={sh.gap} min={0} max={100} step={0.5} unit="mm" onChange={(v) => upS({ gap: v }, 'sg')} />
              </>
            );
          })()}
          {step.shape.kind === 'polygon' && (
            <>
              <div className="hint">점 {step.shape.points.length}개 · 점을 드래그해 편집</div>
              <div className="btn-row">
                <button className={tool === 'polygon' ? 'primary' : ''} onClick={() => st().setUi({ tool: tool === 'polygon' ? 'pan' : 'polygon' })}>{tool === 'polygon' ? '점 찍기 완료' : '점 찍기'}</button>
                <button onClick={() => up((s) => ({ ...s, shape: { ...s.shape, points: s.shape.points.slice(0, -1) } }))}>마지막 점 삭제</button>
                <button onClick={() => up((s) => ({ ...s, shape: { ...s.shape, points: [] } }))}>모두 지우기</button>
              </div>
              <Field label="적용 파트"><PartMulti partIds={partIds} value={step.parts} onChange={(v) => up((s) => ({ ...s, parts: v }))} /></Field>
            </>
          )}
          {step.shape.kind === 'brush' && (
            <>
              <div className="btn-row">
                <button className={tool === 'brush' ? 'primary' : ''} onClick={() => st().setUi({ tool: tool === 'brush' ? 'pan' : 'brush' })}>{tool === 'brush' ? '브러시 끄기' : '🖌 칠하기'}</button>
                <button onClick={() => up((s) => ({ ...s, shape: { ...s.shape, strokes: s.shape.strokes.slice(0, -1) } }))}>마지막 획 취소</button>
                <button onClick={() => up((s) => ({ ...s, shape: { ...s.shape, strokes: [] } }))}>모두 지우기</button>
              </div>
              <BrushSize />
              <Field label="적용 파트"><PartMulti partIds={partIds} value={step.parts} onChange={(v) => up((s) => ({ ...s, parts: v }))} /></Field>
            </>
          )}
          {step.shape.kind === 'text' && (
            <>
              <SourceEditor src={step.shape.source} onChange={(src, key) => up((s) => ({ ...s, shape: { ...s.shape, source: src } }), key)} maskMode />
              {step.shape.source.kind !== 'text' && (
                <Field label="마스크로 쓸 부분" hint="투명 배경이 아니면(흰 바탕 로고 등) 어두운 부분 / 밝은 부분을 고르세요.">
                  <select value={step.shape.maskMode ?? 'alpha'} onChange={(e) => up((s) => ({ ...s, shape: { ...s.shape, maskMode: e.target.value } }))}>
                    <option value="alpha">투명하지 않은 부분</option>
                    <option value="dark">어두운 부분</option>
                    <option value="light">밝은 부분</option>
                  </select>
                </Field>
              )}
              <PlacementEditor pl={step.shape.placement} partIds={partIds} onChange={(pl, key) => up((s) => ({ ...s, parts: [pl.anchor.part], shape: { ...s.shape, placement: pl } }), key)} />
              <div className="hint">마스크 아래는 이전 색(베이스)이 데칼 모양으로 남습니다 — 리버스 레터링·로고 마스킹.</div>
              <button onClick={() => convertMaskToDecal(step.id)}>↩ 데칼로 되돌리기</button>
            </>
          )}
        </>
      )}

      {step.type === 'unmask' && (
        <Field label="제거할 마스킹">
          <label className="chk"><input type="checkbox" checked={step.maskIds === 'all'} onChange={(e) => up((s) => ({ ...s, maskIds: e.target.checked ? 'all' : [] }))} />붙어 있는 모든 마스킹</label>
          {step.maskIds !== 'all' && steps.slice(0, idx).filter((s) => s.type === 'mask').map((m) => (
            <label key={m.id} className="chk">
              <input
                type="checkbox"
                checked={(step.maskIds as string[]).includes(m.id)}
                onChange={(e) => up((s) => ({ ...s, maskIds: e.target.checked ? [...s.maskIds, m.id] : s.maskIds.filter((x: string) => x !== m.id) }))}
              />
              {m.label}
            </label>
          ))}
        </Field>
      )}

      {step.type === 'decal' && (
        <>
          <SourceEditor src={step.decal.source} onChange={(src, key) => up((s) => ({ ...s, decal: { ...s.decal, source: src } }), key)} />
          <PlacementEditor pl={step.decal} partIds={partIds} onChange={(pl, key) => up((s) => ({ ...s, decal: { ...s.decal, ...pl } }), key)} />
          <button className="primary" onClick={() => convertDecalToMask(step.id)} title="데칼 모양대로 마스킹 → 그 위에 칠한 뒤 마스킹을 떼면 아래 색이 데칼 모양으로 남습니다">▥ 이 데칼을 마스킹으로 사용</button>
          <Field label="클리어 코트와의 순서">
            <select value={step.decal.underClear ? 'under' : 'over'} onChange={(e) => up((s) => ({ ...s, decal: { ...s.decal, underClear: e.target.value === 'under' } }))}>
              <option value="under">클리어 아래 (하이라이트가 데칼 위로 지나감)</option>
              <option value="over">클리어 위 (스티커 느낌)</option>
            </select>
          </Field>
        </>
      )}

      {step.type === 'clear' && (
        <Field label="클리어 마감">
          <select value={step.finish} onChange={(e) => up((s) => ({ ...s, finish: e.target.value, label: s.label.match(/클리어$/) ? ({ gloss: '유광', satin: '반광', matte: '무광' } as any)[e.target.value] + ' 클리어' : s.label }))}>
            <option value="gloss">유광 (Gloss)</option>
            <option value="satin">반광 (Satin)</option>
            <option value="matte">무광 (Matte)</option>
          </select>
        </Field>
      )}
    </div>
  );
}

function BrushSize() {
  const v = useStore((s) => s.ui.brushSize);
  return <Slider label="브러시 반경" value={v} min={2} max={120} step={1} unit="px" onChange={(x) => useStore.getState().setUi({ brushSize: x })} />;
}

function SourceEditor({ src, onChange, textOnly, maskMode }: { src: DecalSource; onChange: (s: DecalSource, key?: string) => void; textOnly?: boolean; maskMode?: boolean }) {
  return (
    <>
      {!textOnly && (
        <Field label="데칼 소스">
          <select
            value={src.kind}
            onChange={(e) => {
              const k = e.target.value as DecalSource['kind'];
              onChange(k === 'text' ? { kind: 'text', data: 'BICYCLE', font: FONTS[0], bold: true, color: '#ffffff' } : { kind: k, data: '' });
            }}
          >
            <option value="text">텍스트</option>
            <option value="svg">SVG 파일</option>
            <option value="png">이미지 (PNG·JPG)</option>
          </select>
        </Field>
      )}
      {src.kind === 'text' ? (
        <>
          <Field label={maskMode ? '마스킹할 글자' : '텍스트'}>
            <input type="text" value={src.data} onChange={(e) => onChange({ ...src, data: e.target.value }, 'text')} />
          </Field>
          <Field label="글꼴">
            <select value={src.font} onChange={(e) => onChange({ ...src, font: e.target.value })}>
              {FONTS.map((f) => <option key={f} value={f}>{f.split(',')[0]}</option>)}
            </select>
          </Field>
          <div className="btn-row">
            <label className="chk"><input type="checkbox" checked={!!src.bold} onChange={(e) => onChange({ ...src, bold: e.target.checked })} />굵게</label>
            <label className="chk"><input type="checkbox" checked={!!src.italic} onChange={(e) => onChange({ ...src, italic: e.target.checked })} />기울임</label>
          </div>
          {!maskMode && (
            <>
              <ColorField label="글자 색" value={src.color ?? '#ffffff'} onChange={(c) => onChange({ ...src, color: c }, 'dcolor')} />
              <Slider label="외곽선 두께" value={src.outlineWidth ?? 0} min={0} max={15} step={0.5} unit="%" onChange={(v) => onChange({ ...src, outlineWidth: v }, 'ow')} />
              {(src.outlineWidth ?? 0) > 0 && <ColorField label="외곽선 색" value={src.outlineColor ?? '#000000'} onChange={(c) => onChange({ ...src, outlineColor: c }, 'oc')} />}
            </>
          )}
        </>
      ) : (
        <>
          <Field label="파일 업로드">
            <input
              type="file"
              accept={src.kind === 'svg' ? '.svg,image/svg+xml' : maskMode ? 'image/png,image/jpeg,image/webp' : 'image/png,image/webp'}
              onChange={async (e) => {
                const f = e.target.files?.[0];
                if (!f) return;
                onChange({ ...src, data: src.kind === 'svg' ? await f.text() : await readAsDataURL(f) });
              }}
            />
          </Field>
          {src.kind === 'svg' && (
            <>
              <label className="chk"><input type="checkbox" checked={!!src.color} onChange={(e) => onChange({ ...src, color: e.target.checked ? '#ffffff' : undefined })} />단색으로 색 바꾸기 (fill 일괄 교체)</label>
              {src.color && <ColorField value={src.color} onChange={(c) => onChange({ ...src, color: c }, 'svgc')} />}
            </>
          )}
          {!src.data && <div className="hint warn">파일을 선택하세요.</div>}
        </>
      )}
    </>
  );
}

function PlacementEditor({ pl, partIds, onChange }: { pl: DecalPlacement; partIds: string[]; onChange: (p: DecalPlacement, key?: string) => void }) {
  const tool = useStore((s) => s.ui.tool);
  const set = (patch: Partial<DecalPlacement>, key?: string) => onChange({ ...pl, ...patch }, key);
  return (
    <>
      <Field label="파트">
        <PartSelect partIds={partIds} value={pl.anchor.part} onChange={(v) => set({ anchor: { ...pl.anchor, part: v } })} />
      </Field>
      <button className={'mini' + (tool === 'decal' ? ' primary' : '')} onClick={() => useStore.getState().setUi({ tool: tool === 'decal' ? 'pan' : 'decal' })}>
        {tool === 'decal' ? '이동 모드 끄기' : '✥ 캔버스에서 드래그로 이동'}
      </button>
      <Slider label="축 위치 t" value={pl.anchor.t} min={0} max={1} step={0.005} onChange={(v) => set({ anchor: { ...pl.anchor, t: v } }, 'pt')} />
      <Slider label="축 수직 오프셋" value={pl.anchor.offset} min={-40} max={40} step={0.5} unit="mm" onChange={(v) => set({ anchor: { ...pl.anchor, offset: v } }, 'po')} />
      <Slider label="가로 길이" value={pl.widthMm} min={10} max={600} step={1} unit="mm" onChange={(v) => set({ widthMm: v }, 'pw')} />
      <Slider label="회전" value={pl.rotation} min={-180} max={180} step={1} unit="°" onChange={(v) => set({ rotation: v }, 'pr')} />
      <Slider label="곡면 감김 (wrap)" value={pl.wrap} min={0} max={1} step={0.01} onChange={(v) => set({ wrap: v }, 'pwr')} />
      <div className="btn-row">
        <label className="chk"><input type="checkbox" checked={pl.alignToTube} onChange={(e) => set({ alignToTube: e.target.checked })} />튜브 축 자동 정렬</label>
        <label className="chk"><input type="checkbox" checked={pl.flip} onChange={(e) => set({ flip: e.target.checked })} />좌우 반전</label>
      </div>
    </>
  );
}

function convertDecalToMask(id: string) {
  const st = useStore.getState();
  st.setDoc((d) => ({ ...d, steps: decalToMask(d.steps, id, uid) }));
  st.setUi({ status: '데칼을 마스킹으로 바꿨습니다. 그 뒤에 도장 스텝을 넣으면 그 아래 색이 데칼 모양으로 남습니다 (Ctrl+Z로 되돌리기)' });
}

function convertMaskToDecal(id: string) {
  const st = useStore.getState();
  st.setDoc((d) => ({ ...d, steps: maskToDecal(d.steps, id) }));
  st.setUi({ status: '마스킹을 데칼로 되돌렸습니다' });
}
