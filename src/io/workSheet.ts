// 도색 작업지시서 (인쇄용 HTML)
import { nearestRal } from '../data/ral';
import type { CompiledFrame } from '../engine/compile';
import type { Doc } from '../state/projectStore';
import { partName, type Step } from '../types';

const FINISH_KO: Record<string, string> = {
  solid: '솔리드', metallic: '메탈릭', pearl: '펄', candy: '캔디', chrome: '크롬', raw: '무도장(로우)', fluoro: '형광',
  gloss: '유광', satin: '반광', matte: '무광',
};

const esc = (s: string) => s.replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]!));

function parts(p: string[] | 'all') { return p === 'all' ? '전체' : p.map(partName).join(', '); }

function stepDetail(s: Step, cf: CompiledFrame): string {
  const len = (id: string) => cf.partLen[cf.partIds.indexOf(id)] ?? 0;
  switch (s.type) {
    case 'paint': {
      const ral = nearestRal(s.paint.color);
      const sw = `<span class="sw" style="background:${s.paint.color}"></span>`;
      let t = `${sw}<b>${s.paint.color.toUpperCase()}</b> (근사 ${ral.code} ${ral.name}) · ${FINISH_KO[s.paint.finish]} · 대상: ${parts(s.targetParts)}`;
      if (s.paint.finish === 'pearl' && s.paint.pearlShift) t += ` · 펄 2차색 ${s.paint.pearlShift}`;
      if (s.paint.finish === 'candy') t += ` · 투과 ${Math.round((s.paint.opacity ?? 0.85) * 100)}%`;
      if (s.coverage?.type === 'along-tube') t += `<br>페이드: 각 파트 축 ${Math.round(s.coverage.t0 * 100)}% → ${Math.round(s.coverage.t1 * 100)}% 지점`;
      if (s.coverage?.type === 'linear') {
        const d = Math.hypot(s.coverage.to.x - s.coverage.from.x, s.coverage.to.y - s.coverage.from.y) * cf.scale;
        t += `<br>페이드: 선형, 전이 구간 약 ${Math.round(d)} mm`;
      }
      return t;
    }
    case 'mask': {
      const sh = s.shape;
      const edge = s.edge === 'tape' ? '마스킹 테이프' : '마스킹 종이';
      if (sh.kind === 'stripe') {
        const L = len(sh.part);
        const rows: string[] = [];
        for (let c = 0; c < Math.max(1, sh.count); c++) {
          const center = sh.t * L + c * (sh.width + sh.gap);
          rows.push(`${c + 1}번: 중심 ${Math.round(center)} mm (테이프 ${Math.round(center - sh.width / 2)}~${Math.round(center + sh.width / 2)} mm)`);
        }
        return `${edge} 띠 · ${partName(sh.part)} (축 시작점 기준, 전체 ${Math.round(L)} mm) · 폭 ${sh.width} mm · 각도 ${sh.angle}°<br>${rows.join('<br>')}`;
      }
      if (sh.kind === 'text') {
        const L = len(sh.placement.anchor.part);
        return `${sh.source.kind === 'text' ? `글자 마스크 "${esc(sh.source.data.slice(0, 40))}"` : sh.source.kind === 'svg' ? '로고(SVG) 마스크' : '이미지 마스크'} · ${partName(sh.placement.anchor.part)} 중심 ${Math.round(sh.placement.anchor.t * L)} mm · 가로 ${sh.placement.widthMm} mm`;
      }
      if (sh.kind === 'polygon') return `${edge} 자유 형상 (점 ${sh.points.length}개) · 대상 ${parts(s.parts)}`;
      return `${edge} 브러시 영역 · 대상 ${parts(s.parts)}`;
    }
    case 'unmask':
      return s.maskIds === 'all' ? '모든 마스킹 제거' : `선택 마스킹 ${s.maskIds.length}개 제거`;
    case 'decal': {
      const d = s.decal;
      const L = len(d.anchor.part);
      const what = d.source.kind === 'text' ? `텍스트 "${esc(d.source.data)}"` : d.source.kind.toUpperCase() + ' 이미지';
      return `${what} · ${partName(d.anchor.part)} 중심 ${Math.round(d.anchor.t * L)} mm, 오프셋 ${d.anchor.offset} mm · 가로 ${d.widthMm} mm · 회전 ${d.rotation}° · ${d.underClear ? '클리어 아래' : '클리어 위(스티커)'}`;
    }
    case 'clear':
      return `클리어 코트 · ${FINISH_KO[s.finish]}`;
  }
}

const TYPE_KO: Record<string, string> = { paint: '도장', mask: '마스킹', unmask: '마스킹 제거', decal: '데칼', clear: '클리어' };

export interface WorkSheet { title: string; css: string; body: string; html: string }

/** 앱 안 창에서 보여줄 작업지시서 (CSS 는 .ws 안으로 한정) + 파일로 저장할 전체 HTML */
export function buildWorkSheet(doc: Doc, cf: CompiledFrame, imageUrl: string, hasScale: boolean): WorkSheet {
  const rows = doc.steps
    .filter((s) => !s.hidden)
    .map((s, i) => `<tr><td>${i + 1}</td><td>${TYPE_KO[s.type]}</td><td>${esc(s.label)}</td><td>${stepDetail(s, cf)}</td><td class="chk"></td></tr>`)
    .join('');
  const title = `${doc.name} — 도색 작업지시서`;
  const css = `
.ws{font-family:system-ui,'Apple SD Gothic Neo','Malgun Gothic',sans-serif;color:#222;background:#fff;padding:24px}
.ws h1{font-size:20px;margin:0 0 4px}
.ws .meta{color:#666;font-size:12px;margin-bottom:12px}
.ws img{width:100%;max-height:420px;object-fit:contain;border:1px solid #ddd;border-radius:6px;background:#f4f4f4}
.ws .tbl{overflow-x:auto}
.ws table{width:100%;border-collapse:collapse;margin-top:16px;font-size:13px}
.ws th,.ws td{border:1px solid #ccc;padding:6px 8px;vertical-align:top;text-align:left}
.ws th{background:#f0f0f0}
.ws td:first-child{width:28px;text-align:center}
.ws .chk{width:40px}
.ws .sw{display:inline-block;width:14px;height:14px;border:1px solid #888;vertical-align:-2px;margin-right:6px;border-radius:3px}
.ws .note{font-size:11px;color:#777;margin-top:12px}`;
  const body = `<h1>${esc(title)}</h1>
<div class="meta">작성: ${new Date().toLocaleString('ko-KR')} · 공정 ${doc.steps.filter((s) => !s.hidden).length}단계 · ${hasScale ? '치수는 mm 기준' : '치수는 추정 스케일 기준(도면 스케일 미지정)'}</div>
<img src="${imageUrl}" alt="완성 예상도">
<div class="tbl"><table><thead><tr><th>#</th><th>공정</th><th>이름</th><th>내용</th><th>완료</th></tr></thead><tbody>${rows}</tbody></table></div>
<p class="note">· 테이프 위치는 각 파트 축의 시작점(왼쪽 끝, 수직에 가까운 튜브는 아래쪽 끝)에서 잰 거리입니다.<br>
· RAL 값은 화면 색에 가장 가까운 근사치이며 실제 도료 색과 다를 수 있습니다.</p>`;
  const html = `<!doctype html><html lang="ko"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>${esc(title)}</title><style>body{margin:0}${css}</style></head><body><div class="ws">${body}</div></body></html>`;
  return { title, css, body, html };
}
