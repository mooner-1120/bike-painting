# 자전거 프레임 도색 시뮬레이터 — 구현 계획서

> 이 문서는 Claude Code에 그대로 넣고 단계별로 구현을 지시하기 위한 계획서입니다.
> 각 Phase는 독립적으로 동작하는 결과물을 만들고, 끝에 **완료 기준(Acceptance)** 이 있습니다.
> Claude Code에는 "이 계획서의 Phase N을 구현해줘"처럼 한 단계씩 지시하세요.

---

## 0. 목표와 범위

### 목표
자전거 프레임 이미지(평면 측면도 / 투상도 / 실제 사진)를 입력하면, **실제 도색 공정 순서대로**
(베이스 → 마스킹 → 도장 → 마스킹 제거 → 데칼 → 클리어) 작업했을 때의 대략적인 완성 모습을 보여주는 웹 앱.

### 입력 모드 3가지 (구현 순서 = 난이도 순)
| 모드 | 입력 | 파트(튜브) 분리 방법 | 사실감 | 난이도 |
|---|---|---|---|---|
| **A. 파라메트릭 평면도** | 지오메트리 수치 입력 또는 프리셋 | 앱이 직접 생성 (완벽한 분리) | 중 (가상 음영) | 낮음 |
| **B. 투상도(측면 도면)** | SVG / PNG / PDF 측면 도면 | SVG 경로 매핑 또는 클릭 영역 채우기 | 중 | 중 |
| **C. 실제 사진** | 측면 사진 JPG/PNG | AI 분할(SAM) + 브러시 보정 | 높음 (실제 빛 반영) | 높음 |

세 모드 모두 결과적으로 **"파트별 마스크 + 음영맵"** 이라는 같은 내부 형식으로 변환되고,
그 이후의 도색 엔진은 공통으로 사용한다. ← 이 구조가 핵심.

### 비목표 (하지 않음)
- 3D 모델 회전 뷰 (추후 확장 항목으로만 남김)
- 정확한 색 재현 보장 (모니터 표시용 근사치)
- 휠·구동계 등 프레임 외 부품 도색 (포크는 포함)

---

## 1. 기술 스택

| 영역 | 선택 | 이유 |
|---|---|---|
| 빌드 | Vite + React 18 + TypeScript | 빠른 개발, Claude Code 친화적 |
| 상태관리 | Zustand (+ immer) | 레이어/공정 스택 관리, undo/redo 쉬움 |
| 렌더링 | Canvas 2D (OffscreenCanvas) + 필요 시 WebGL(PixiJS 또는 raw shader) | 마스크 합성은 Canvas 2D로 충분, 메탈릭/펄 효과는 셰이더 |
| 벡터 처리 | SVG + `Path2D`, `paper.js`(불리언 연산용, 선택) | 마스킹 테이프 형상, 파트 경로 |
| 이미지 분할 (모드 C) | `@huggingface/transformers` (transformers.js) + SlimSAM 모델 | 브라우저에서 서버 없이 클릭 기반 분할 |
| 색 변환 | `culori` | sRGB ↔ OKLab/LAB 변환, 색 혼합 |
| PDF 입력 (모드 B) | `pdfjs-dist` | 도면 PDF 첫 페이지 래스터화 |
| UI | Tailwind CSS + Radix UI(또는 shadcn/ui) | 패널/슬라이더/컬러피커 |
| 저장 | 프로젝트 JSON + IndexedDB(`idb-keyval`) | 이미지 포함 프로젝트 로컬 저장 |
| 테스트 | Vitest (엔진 로직), Playwright (스모크) | |

서버 없음. 전부 브라우저에서 동작하는 정적 SPA.

---

## 2. 핵심 개념 & 데이터 모델

### 2.1 파트 (Part)
프레임을 구성하는 도색 단위.
```
top_tube, down_tube, seat_tube, head_tube,
seat_stays(L/R 합쳐서 하나), chain_stays, bb_shell,
fork_blades, fork_crown, steerer(선택), dropouts, lugs(러그 프레임용, 선택)
```
사용자가 파트를 합치거나(예: "메인 삼각") 새로 만들 수 있어야 함.

### 2.2 소스 → 공통 형식
```ts
type SourceKind = 'parametric' | 'drawing' | 'photo';

interface FrameCanvas {
  width: number; height: number;           // 작업 해상도 (예: 2400 x 1500)
  parts: PartGeometry[];
  baseImage?: ImageBitmap;                 // 모드 C: 원본 사진 / 모드 B: 도면 선
  lineArt?: ImageBitmap;                   // 모드 B: 도면 외곽선 오버레이
}

interface PartGeometry {
  id: string; name: string;
  mask: ImageBitmap | Path2D;              // 알파 마스크 (래스터) 또는 벡터 경로
  axis?: { p0: Vec2; p1: Vec2; radius0: number; radius1: number }; // 튜브 중심선(데칼 정렬, 가상 음영용)
  shading: ShadingMap;                     // 아래 참고
}

// 음영맵: 도색 후 밝기/하이라이트를 결정하는 그레이스케일 정보
interface ShadingMap {
  kind: 'synthetic' | 'photo';
  luminance: Float32Array | ImageBitmap;   // 0~1, 픽셀별 '빛을 받는 정도'
  normalAcross?: Float32Array;             // 튜브 단면 방향 위치 -1~1 (synthetic만), 하이라이트/플레이크 계산용
}
```

### 2.3 도색 공정 스택 (Process Stack) — 이 앱의 핵심
레이어가 아니라 **실제 작업 순서**를 기록한다. 렌더러는 위에서부터 순서대로 시뮬레이션한다.

```ts
type Step =
  | { type: 'paint';  id; label; targetParts: string[] | 'all'; paint: PaintSpec; coverage?: GradientSpec }
  | { type: 'mask';   id; label; shape: MaskShape; parts: string[] | 'all' }   // 마스킹 테이프/종이 붙이기
  | { type: 'unmask'; id; label; maskIds: string[] | 'all' }                     // 마스킹 제거
  | { type: 'decal';  id; label; decal: DecalSpec }
  | { type: 'clear';  id; label; finish: 'gloss' | 'satin' | 'matte' };         // 클리어 코트

interface PaintSpec {
  color: string;               // HEX
  finish: 'solid' | 'metallic' | 'pearl' | 'candy' | 'chrome' | 'raw' | 'fluoro';
  flakeSize?: number;          // metallic/pearl
  flakeDensity?: number;
  pearlShift?: string;         // pearl: 각도에 따라 보이는 2차 색
  opacity?: number;            // candy는 반투명 → 아래층이 비침
}

interface GradientSpec {       // 페이드(그라데이션) 도장
  type: 'linear' | 'along-tube';
  from: Vec2; to: Vec2;        // 또는 튜브 축 기준 t0~t1
  softness: number;            // 스프레이 경계 부드러움
}

type MaskShape =
  | { kind: 'stripe'; part: string; t: number; width: number; angle: number }   // 튜브 축 기준 띠 테이프
  | { kind: 'polygon'; points: Vec2[] }                                           // 자유 다각형
  | { kind: 'brush'; bitmap: ImageBitmap }                                        // 직접 칠한 마스크
  | { kind: 'text' | 'svg'; source: string; transform: Transform2D };             // 글자/로고 마스킹 (리버스 레터링)

interface DecalSpec {
  source: { kind: 'svg' | 'png' | 'text'; data: string; font?: string; color?: string };
  anchor: { part: string; t: number; offset: number };  // 튜브 축 위 위치(0~1), 축 수직 오프셋
  scale: number; rotation: number; alignToTube: boolean;
  wrap: number;              // 0~1, 튜브 곡면 감김 정도 (가장자리 압축)
  underClear: boolean;       // 클리어 아래(true) / 위(false, 스티커 느낌)
}
```

### 2.4 렌더링 파이프라인 (공정 시뮬레이션)
```
paintBuffer = 원본 상태 (모드 C: 원본 사진 색 / 그 외: 무도장 회색 금속)
activeMasks = []

for step in steps:
  paint  → 적용영역 = 파트마스크 ∩ NOT(union(activeMasks)) [× 그라데이션 알파]
           paintBuffer = composite(paintBuffer, paint, 적용영역)
           (candy/반투명은 아래색과 곱하기 혼합)
  mask   → activeMasks.push(shape → 래스터 마스크)
  unmask → activeMasks에서 제거 (그 아래 이전 색이 드러남 — 별도 처리 불필요, 애초에 칠해지지 않았으므로)
  decal  → 데칼 레이어 버퍼에 그림 (underClear 여부 기록)
  clear  → 마감 속성 기록

최종 = shade(paintBuffer, shadingMap, finish) + 데칼 + 클리어 하이라이트
       + (마스크가 아직 붙어 있으면 테이프 텍스처 오버레이로 표시)
```
- **공정 타임라인 슬라이더**: 스텝 i까지만 렌더하면 "작업 중간 모습"을 볼 수 있음 (마스킹 테이프 붙은 상태 등).
- 성능: 각 스텝 결과를 캐시하고, 수정된 스텝 이후만 재계산.

### 2.5 셰이딩 (색을 '칠한 것처럼' 보이게 하는 부분)
**모드 A/B (synthetic)**: 튜브 축과 반지름으로 단면 위치 `u ∈ [-1, 1]`을 픽셀마다 계산.
- 확산광: `L = 0.55 + 0.45 * cos(u * π/2 - lightAngle)`
- 하이라이트 띠: `spec = exp(-((u - h)^2) / w)` — finish별 `w`, 강도 다름
  - gloss: 좁고 강함 / satin: 넓고 약함 / matte: 거의 없음 / chrome: 강한 다중 반사 띠
- 메탈릭: 블루 노이즈 플레이크 × (spec 영역에서 더 반짝)
- 펄: `u`에 따라 color → pearlShift로 색상 보간
- 외곽 1~2px 어두운 테두리 (앰비언트 오클루전 느낌)

**모드 C (photo)**: 원본 사진의 밝기를 그대로 음영으로 사용.
- 파트 영역의 원본을 OKLab으로 변환 → L 채널 추출
- **밝기 정규화**: 영역의 L 분포(5~95 퍼센타일)를 목표색 L 주변 범위로 재매핑
  → 검은 프레임을 흰색으로 칠해도 음영이 유지되도록 하는 핵심 처리
- 새 색: `Lnew = remap(Lorig)`, `a,b = 목표색 a,b` (하이라이트 영역은 채도 감소)
- 원본의 강한 반사(L 상위 3%)는 별도 하이라이트 레이어로 분리해 위에 얹음
- finish 변경 시 하이라이트 레이어 강도/블러만 조정 (사진이라 완벽하진 않음 — 문서에 명시)

---

## 3. 화면 구성 (UI)

```
┌──────────────────────────────────────────────────────────────┐
│ 상단바: 프로젝트명 | 새로만들기(모드 선택) | 저장 | 내보내기 | Undo/Redo │
├────────────┬───────────────────────────────────┬─────────────┤
│ 좌측 패널   │            캔버스 (줌/팬)           │ 우측 패널    │
│ - 파트 목록  │                                    │ 선택 스텝     │
│   (가시성,   │   [Before/After 비교 슬라이더]       │ 속성 편집     │
│    선택)    │                                    │ - 색/마감     │
│ - 공정 스택  │                                    │ - 마스크 형상  │
│   (드래그로  │                                    │ - 데칼 변형    │
│    순서변경) │                                    │              │
├────────────┴───────────────────────────────────┴─────────────┤
│ 하단: 공정 타임라인 슬라이더 (스텝 0 ─●─── N)  | 배경(흰/스튜디오/야외) │
└──────────────────────────────────────────────────────────────┘
```

툴: 선택, 마스킹(띠/다각형/브러시/글자), 데칼 배치, 스포이드, 페이드 핸들, 파트 브러시 보정(모드 C).

---

## 4. 디렉터리 구조

```
bike-paint-sim/
├─ CLAUDE.md                      # Claude Code용 작업 규칙 (아래 9장 내용)
├─ src/
│  ├─ app/                        # App.tsx, 레이아웃, 라우팅 없음
│  ├─ state/
│  │  ├─ projectStore.ts          # Zustand: source, parts, steps, selection
│  │  └─ history.ts               # undo/redo (patch 기반)
│  ├─ sources/
│  │  ├─ parametric/
│  │  │  ├─ geometry.ts           # 지오메트리 수치 → 관절점 좌표
│  │  │  ├─ presets.ts            # 로드/MTB/픽시/그래블/BMX 프리셋
│  │  │  └─ buildParts.ts         # 튜브 → PartGeometry (경로 + axis)
│  │  ├─ drawing/
│  │  │  ├─ importSvg.ts          # SVG path id/클래스 → 파트 매핑
│  │  │  ├─ importRaster.ts       # PNG/PDF → 선 추출(이진화)
│  │  │  └─ regionFill.ts         # 클릭 플러드필(틈 메우기 포함) → 파트 마스크
│  │  └─ photo/
│  │     ├─ samWorker.ts          # Web Worker: transformers.js SlimSAM
│  │     ├─ segmentFlow.ts        # 클릭 포인트 → 마스크 → 파트 지정
│  │     ├─ refineBrush.ts        # 마스크 추가/삭제 브러시, 엣지 페더
│  │     └─ estimateAxis.ts       # 마스크 → 주성분분석으로 튜브 축 추정(데칼 정렬용)
│  ├─ engine/
│  │  ├─ simulate.ts              # 2.4 파이프라인, 스텝 캐시
│  │  ├─ masks.ts                 # MaskShape → 래스터, 불리언 연산
│  │  ├─ paint.ts                 # finish별 합성
│  │  ├─ shading/
│  │  │  ├─ synthetic.ts          # 가상 튜브 음영
│  │  │  └─ photo.ts              # OKLab 밝기 재매핑, 하이라이트 분리
│  │  ├─ decal.ts                 # 축 정렬, 곡면 감김 왜곡(메시 워프)
│  │  ├─ finishes/                # metallic.ts, pearl.ts, candy.ts, chrome.ts
│  │  └─ noise.ts                 # 블루노이즈 플레이크 텍스처
│  ├─ ui/
│  │  ├─ CanvasView.tsx           # 줌/팬, 오버레이(핸들, 테이프 표시)
│  │  ├─ panels/ (PartsPanel, StepStack, Inspector, Timeline)
│  │  └─ tools/  (MaskTool, DecalTool, FadeTool, BrushTool, Eyedropper)
│  ├─ data/
│  │  ├─ ralClassic.json          # RAL 클래식 근사 HEX 팔레트
│  │  └─ schemePresets.json       # 레트로 스트라이프, 페이드, 팀컬러 등 예시 공정
│  └─ io/
│     ├─ projectFile.ts           # JSON 저장/불러오기 (이미지는 base64 또는 IndexedDB 키)
│     ├─ exportPng.ts             # 고해상도 PNG, 투명 배경 옵션
│     └─ workSheet.ts             # 도색 작업지시서(공정·색·테이프 위치) PDF/HTML 출력
├─ public/models/                 # (선택) SAM 모델 로컬 캐시
└─ tests/
```

---

## 5. 단계별 구현 계획 (Phases)

### Phase 1 — 프로젝트 뼈대 + 파라메트릭 프레임 (모드 A)
**작업**
1. Vite + React + TS + Tailwind + Zustand 세팅, 3패널 레이아웃, 캔버스 줌/팬.
2. `geometry.ts`: 입력값 → 관절점 계산
   - 입력: 휠 크기, 시트튜브 길이, 탑튜브(유효) 길이, 헤드각, 시트각, 헤드튜브 길이, 체인스테이 길이, BB 드롭, 포크 길이(axle-to-crown), 포크 오프셋, 튜브 지름들
   - 출력: BB, 시트 클러스터, 헤드튜브 상/하단, 리어 액슬, 프론트 액슬, 포크 크라운
3. `buildParts.ts`: 각 튜브를 지름이 있는 사다리꼴(테이퍼 가능) + 접합부 라운드로 생성 → Path2D + axis.
4. 프리셋 5종(로드, 픽시/트랙, 그래블, 하드테일 MTB, 크로몰리 러그 클래식).
5. 휠/타이어는 회색 실루엣으로만 그림(도색 불가, 표시 on/off).
6. 무도장 상태를 synthetic 셰이딩으로 렌더 (Phase 2 엔진의 기초).

**완료 기준**
- 프리셋 선택 시 그럴듯한 측면 프레임이 보이고, 수치를 바꾸면 즉시 형태가 변함.
- 파트 목록에서 파트에 마우스를 올리면 캔버스에서 해당 튜브가 하이라이트됨.
- `geometry.ts` 단위 테스트(각도/길이 → 좌표) 통과.

### Phase 2 — 도색 엔진 코어 (단색 + 마감 + 공정 스택)
**작업**
1. `Step` 타입, 공정 스택 UI(추가/삭제/드래그 순서변경/숨김), undo/redo.
2. `simulate.ts`: paint 스텝만 먼저 구현, 스텝 결과 캐시.
3. synthetic 셰이딩 + finish: solid, metallic, pearl, candy, chrome, matte/satin/gloss 클리어.
4. 컬러 피커(HEX, HSL) + RAL 근사 팔레트 + 최근 사용 색.
5. Before/After 비교 슬라이더.

**완료 기준**
- "전체 흰색 → 탑튜브만 빨강 메탈릭 → 유광 클리어" 공정을 만들면 기대한 모습이 나옴.
- 메탈릭/펄/캔디가 서로 눈에 띄게 다르게 보임. 캔디는 아래 베이스색에 따라 색이 달라짐.
- 2400px 캔버스에서 스텝 하나 수정 후 재렌더 200ms 이하(일반 노트북 기준 목표).

### Phase 3 — 마스킹 & 페이드
**작업**
1. 마스크 툴 4종
   - **띠 테이프**: 파트 선택 → 튜브 축을 따라 위치(t)·폭·각도 지정. 여러 줄 빠르게 추가(간격 지정 반복).
   - **다각형**: 클릭으로 점 찍기, 점 편집.
   - **브러시**: 자유 마스크.
   - **글자/로고 마스크**: 텍스트 입력 또는 SVG → 리버스 레터링(베이스색이 글자로 남는 방식).
2. mask/unmask 스텝 + 테이프가 붙어 있는 상태 표시(반투명 베이지 + 질감).
3. 공정 타임라인 슬라이더 (스텝 i까지만 렌더).
4. 페이드 도장: 선형/튜브축 그라데이션, 경계 부드러움, 스프레이 노이즈(약간의 입자감).
5. 마스크 경계 옵션: 날카로움(테이프) / 살짝 번짐(종이 마스킹) / 단차 그림자(클리어 아래 색 경계 미세 그림자).

**완료 기준**
- "흰색 베이스 → 다운튜브에 띠 테이프 3줄 → 파랑 도장 → 테이프 제거" 시 흰 줄무늬 3개가 남음.
- 타임라인을 움직이면 테이프가 붙은 중간 상태를 볼 수 있음.
- 글자 마스크로 다운튜브에 베이스색 브랜드명이 남는 리버스 레터링이 됨.

### Phase 4 — 데칼
**작업**
1. 데칼 소스: SVG 업로드, PNG(투명) 업로드, 텍스트(웹폰트 선택, 외곽선/그림자 옵션).
2. 배치: 파트 앵커(t, offset), 튜브 축 자동 정렬, 이동/회전/스케일 핸들, 좌우반전.
3. 곡면 감김: 축에 수직 방향으로 `x' = sin(x · wrap · π/2)` 형태의 메시 워프 → 튜브 가장자리에서 압축되고 셰이딩 적용.
4. 클리어 아래/위 선택: 아래면 하이라이트가 데칼 위에도 지나감, 위면 데칼이 살짝 떠 보이는 가장자리 처리.
5. 데칼 색 변경(단색 SVG는 fill 일괄 교체).

**완료 기준**
- 다운튜브 데칼이 튜브 각도에 맞춰 자동 정렬되고, 튜브를 벗어나는 부분은 잘림.
- wrap 값을 올리면 데칼 위아래 가장자리가 눌려 보여 튜브에 붙은 느낌이 남.

### Phase 5 — 투상도 입력 (모드 B)
**작업**
1. **SVG 도면**: path/group의 id·class 이름으로 파트 자동 매핑(`top_tube` 등 규칙 문서화), 매핑 안 된 path는 클릭해서 파트 지정.
2. **PNG/PDF 도면**: 이진화 → 선 두께 보정(모폴로지 닫기로 1~3px 틈 메우기) → 클릭 플러드필로 폐곡선 영역을 파트로 지정.
3. 영역에서 축 추정(`estimateAxis.ts`: 마스크 픽셀 PCA → 주축, 폭 → 반지름) → synthetic 셰이딩/데칼 정렬에 사용.
4. 도면 외곽선(lineArt)을 도색 위에 옵션으로 오버레이 (도면 느낌 유지 on/off).
5. 스케일 지정: 도면 위 두 점 클릭 + 실제 길이(mm) 입력 → 테이프 폭 등을 mm 단위로 입력 가능.

**완료 기준**
- 일반적인 측면 라인 도면 PNG에서 클릭 10번 이내로 주요 파트를 모두 지정할 수 있음.
- 지정 후 Phase 2~4의 기능이 모드 A와 동일하게 동작.

### Phase 6 — 사진 입력 (모드 C)
**작업**
1. 업로드 → 원근 보정(선택: 네 점 지정 호모그래피), 작업 해상도로 리사이즈.
2. `samWorker.ts`: transformers.js로 SlimSAM(예: `Xenova/slimsam-77-uniform`) 로드(최초 1회 다운로드, 진행률 표시), 이미지 임베딩 1회 계산.
3. 파트 지정 플로우: 파트 선택 → 해당 튜브 위 클릭(포함 포인트) / Alt+클릭(제외 포인트) → 마스크 미리보기 → 확정.
   - 케이블, 물통 케이지, 브레이크 등은 제외 포인트로 빼거나 "도색 제외" 파트로 지정.
4. 브러시로 마스크 보정, 엣지 페더 1~2px.
5. photo 셰이딩(2.5절): OKLab 밝기 재매핑 + 하이라이트 레이어 분리.
6. 원본 프레임의 기존 데칼 처리: "기존 데칼 지우기" = 해당 영역 밝기를 주변 값으로 인페인팅(간단한 diffusion fill)한 후 도색.
7. 모델 로딩 실패/저사양 대비: SAM 없이 브러시+자동 엣지 스냅(마그네틱 올가미)만으로도 작업 가능하게 폴백.

**완료 기준**
- 측면 사진의 검정 프레임을 흰색/노랑으로 칠해도 튜브 입체감과 반사가 유지되어 보임.
- 메인 삼각 파트 지정이 클릭 몇 번으로 가능(모델 로딩 후).
- 모델 없이도 수동 마스크로 같은 결과를 얻을 수 있음.

### Phase 7 — 저장, 내보내기, 프리셋
**작업**
1. 프로젝트 저장/불러오기(JSON + IndexedDB, 자동 저장).
2. PNG 내보내기(1x/2x/4x, 투명 배경, 배경 선택: 흰 스튜디오/그라데이션/야외 사진).
3. **도색 작업지시서**: 공정 순서, 각 스텝 색(HEX/RAL 근사), 마감, 테이프 위치(mm, 기준점에서의 거리), 데칼 크기 → 인쇄용 HTML/PDF.
4. 스킴 프리셋: 레트로 3선 스트라이프, 투톤 분할, 다운튜브 페이드, 스플래터, 캔디 오버 실버 등. 프리셋 = 공정 스택 JSON (파트 id 기준이라 어느 모드에도 적용).
5. 변형 비교: 현재 공정 복제 → 색만 바꾼 2~4개 안을 나란히 보기.

**완료 기준**
- 저장 → 새로고침 → 불러오기 후 동일 결과.
- 작업지시서에 테이프 위치가 mm로 표기됨(스케일 지정된 경우).

### Phase 8 (선택 확장)
- 스플래터/스페클 도장(랜덤 점 분포, 크기·밀도)
- 러그 라이닝(러그 테두리 핀스트라이프 자동 생성)
- 크롬 소켓/부분 크롬 표현
- 3D(three.js) 튜브 모델 위 동일 공정 적용 — 파라메트릭 모드의 axis 데이터 재사용
- 모바일 터치 대응

---

## 6. 알고리즘 메모 (구현 시 참고)

**튜브 단면 위치 u 계산 (synthetic)**
```
d = 픽셀에서 축 선분까지의 부호 있는 거리
r = 그 지점의 반지름 (테이퍼면 t로 보간)
u = clamp(d / r, -1, 1)
```
GPU로 옮길 경우 파트별 axis를 uniform으로 넘겨 프래그먼트 셰이더에서 계산.

**플러드필 틈 메우기 (모드 B)**
선 이미지를 dilate(n) → 플러드필 → 결과 영역을 dilate(n)하여 원래 선 안쪽까지 확장 → 선 마스크로 클립.

**OKLab 밝기 재매핑 (모드 C)**
```
Lsrc = 영역 내 L 값들, p5 = percentile(5), p95 = percentile(95)
Ltgt = 목표색의 L
range = 0.35 (finish에 따라 0.2~0.5)
Lnew = Ltgt + (L - median) / (p95 - p5) * range
하이라이트: L > p97 인 픽셀은 원래 밝기 유지 + 채도 0 → 반사광 유지
```

**데칼 곡면 왜곡**
데칼을 축 좌표계로 변환 → 수직 성분 v(−1~1)에 `v' = sin(v · wrap · π/2) / sin(wrap · π/2)` 적용 → 다시 화면 좌표로. 그리드 메시(예: 32×8)로 삼각형 단위 텍스처 매핑.

---

## 7. 알려진 한계 (UI에 안내)
- 모니터·사진 조명에 따라 실제 도료 색과 다르게 보일 수 있음 (RAL 값은 근사치).
- 사진 모드에서 크롬/거울 마감은 주변 반사가 원본 사진 기준이라 부정확함.
- 측면 2D 뷰라 반대쪽 면, 위/아래 면은 표현되지 않음.
- 사진 모드는 측면에 가까운 사진일수록 결과가 좋음.

---

## 8. Claude Code에 단계별로 줄 지시문 예시

```
1) 이 계획서(bike-paint-simulator-plan.md)를 읽고 CLAUDE.md를 9장 내용으로 만든 뒤, Phase 1을 구현해줘. 완료 기준을 테스트로 확인하고 결과를 요약해줘.
2) Phase 2를 구현해줘. 2.4 파이프라인과 2.5 synthetic 셰이딩을 따르고, finish별 차이가 보이는 데모 공정을 하나 기본값으로 넣어줘.
3) Phase 3을 구현해줘. 띠 테이프는 튜브 축 기준 t/폭/각도로 지정하게 해줘.
4) Phase 4 ...  (이후 동일)
```
한 Phase가 끝날 때마다 직접 실행해서 확인 → 수정사항 피드백 → 다음 Phase 진행을 권장.

---

## 9. CLAUDE.md 에 넣을 규칙 (초안)

```markdown
# Bike Paint Simulator — 작업 규칙
- 기준 문서: bike-paint-simulator-plan.md. 데이터 모델(2장)과 파이프라인(2.4)을 임의로 바꾸지 말 것. 바꿔야 하면 먼저 이유를 설명.
- 모든 입력 모드는 FrameCanvas/PartGeometry로 변환되고, engine/은 소스 종류를 몰라야 한다 (shading.kind만 분기).
- engine/ 코드는 React에 의존하지 않는 순수 TS. 단위 테스트(Vitest) 필수.
- 무거운 연산(SAM, 대형 마스크 연산)은 Web Worker에서.
- 스텝 결과 캐시를 깨지 않도록, 스텝 수정 시 해당 인덱스 이후만 무효화.
- 좌표계: 캔버스 픽셀 좌표, 원점 좌상단. mm 변환은 project.scale(mm/px)로만.
- 각 Phase 완료 시: npm run build, npm test 통과 확인 후 변경 요약 보고.
- UI 문구는 한국어.
```
