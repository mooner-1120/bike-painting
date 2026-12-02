// 프로젝트 JSON 저장/불러오기 + IndexedDB 자동 저장
import { get as idbGet, set as idbSet } from 'idb-keyval';
import type { Doc } from '../state/projectStore';
import { regionState, setRegionImage } from '../state/regions';
import { decodeRLE, encodeRLE } from '../sources/region/regionFill';
import { imageFromDataURL } from '../sources/region/importImage';
import type { Skeleton } from '../sources/region/autoDetect';

export interface ProjectFile {
  app: 'bike-paint-sim';
  version: 1;
  doc: Doc;
  region?: { kind: 'drawing' | 'photo'; width: number; height: number; image: string; masks: Record<string, string>; skeleton?: Skeleton };
}

export function serialize(doc: Doc): ProjectFile {
  const f: ProjectFile = { app: 'bike-paint-sim', version: 1, doc };
  const r = regionState.data;
  if (doc.source.kind !== 'parametric' && r) {
    const masks: Record<string, string> = {};
    r.masks.forEach((m, id) => { masks[id] = encodeRLE(m); });
    f.region = { kind: r.kind, width: r.width, height: r.height, image: r.imageDataUrl, masks, skeleton: r.skeleton };
  }
  return f;
}

export async function deserialize(f: ProjectFile, gapClose: number): Promise<Doc> {
  if (f.app !== 'bike-paint-sim' || !f.doc) throw new Error('프로젝트 파일 형식이 아닙니다');
  if (f.region && f.doc.source.kind !== 'parametric') {
    const img = await imageFromDataURL(f.region.image, f.region.width, f.region.height);
    const data = setRegionImage(f.region.kind, img, f.region.image, gapClose);
    for (const [id, rle] of Object.entries(f.region.masks)) data.masks.set(id, decodeRLE(rle, f.region.width * f.region.height));
    data.skeleton = f.region.skeleton;
  }
  return f.doc;
}

export function downloadBlob(blob: Blob, name: string) {
  const a = document.createElement('a');
  a.href = URL.createObjectURL(blob);
  a.download = name;
  a.click();
  setTimeout(() => URL.revokeObjectURL(a.href), 2000);
}

export function saveToFile(doc: Doc) {
  const blob = new Blob([JSON.stringify(serialize(doc))], { type: 'application/json' });
  downloadBlob(blob, (doc.name || 'project').replace(/[\\/:*?"<>|]/g, '_') + '.bikepaint.json');
}

const AUTOSAVE_KEY = 'bike-paint-sim:autosave';
export async function autosave(doc: Doc) {
  try { await idbSet(AUTOSAVE_KEY, serialize(doc)); } catch { /* 저장소 사용 불가 */ }
}
export async function loadAutosave(): Promise<ProjectFile | null> {
  try { return ((await idbGet(AUTOSAVE_KEY)) as ProjectFile) ?? null; } catch { return null; }
}
