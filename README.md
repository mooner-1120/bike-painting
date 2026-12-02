# 🚲 자전거 프레임 도색 시뮬레이터

자전거 프레임(파라메트릭 평면도 / 측면 도면 / 실제 사진)을 입력하고 **실제 도색 공정 순서대로**
(베이스 → 마스킹 → 도장 → 마스킹 제거 → 데칼 → 클리어) 작업했을 때의 완성 모습을 미리 보는 웹 앱입니다.
서버 없이 브라우저에서만 동작하는 정적 SPA입니다. 계획서: [`docs/bike-paint-simulator-plan.md`](docs/bike-paint-simulator-plan.md)

## 웹에서 바로 사용

https://mooner-1120.github.io/bike-painting/ — `main`에 push하면 GitHub Actions가 테스트·빌드 후 GitHub Pages로 자동 배포합니다
(최초 1회: 저장소 Settings → Pages → Source를 **GitHub Actions**로 설정).

## 로컬 실행

```bash
npm install
npm run dev      # 개발 서버
npm test         # 엔진 단위 테스트 (Vitest)
npm run build    # 타입 검사 + 정적 빌드 (dist/)
```

## 사용법

1. **새로 만들기**에서 입력 모드를 고릅니다.
   - **A. 파라메트릭**: 프리셋 5종(로드, 픽시/트랙, 그래블, 하드테일 MTB, 크로몰리 러그 클래식). "프레임 · 파트" 탭에서 지오메트리·튜브 지름을 바꾸면 즉시 반영됩니다.
   - **B. 도면**: SVG / PNG / JPG / PDF(첫 페이지). SVG의 `id` / `class` / `data-part`가 파트 이름(`top_tube`, `down_tube` …)이면 자동 매핑됩니다. 그 외에는 파트를 고르고 닫힌 영역을 클릭(🪣)하면 됩니다.
   - **C. 사진**: 측면 사진. 🪄 마술봉(색 유사 영역, 반경 제한), 📐 튜브 라인(튜브 양 끝 2점 → 폭 자동 추정), 브러시/지우개로 파트를 지정합니다. 원본 사진의 밝기·반사를 유지한 채 색을 바꿉니다.
2. **공정** 탭에서 `+ 스텝 추가`로 도장 / 띠 테이프 / 다각형·브러시·글자 마스킹 / 마스킹 제거 / 데칼 / 클리어를 쌓습니다. 드래그로 순서 변경, ●로 숨김, ⏵로 "여기까지 보기".
3. 오른쪽 **속성** 패널에서 색(HEX·HSL·RAL 근사·최근 색·스포이드), 마감(솔리드/메탈릭/펄/캔디/크롬/형광/로우), 페이드, 테이프 위치(t·폭 mm·각도·반복), 데칼 위치/회전/곡면 감김 등을 편집합니다.
4. 하단 **공정 타임라인**으로 작업 중간 상태(테이프가 붙어 있는 모습 등)를 보고, **Before/After** 슬라이더로 비교합니다.
5. **저장**(JSON 파일, 브라우저 자동 저장은 항상 동작) / **내보내기**(PNG, 투명 배경) / **작업지시서**(공정·색 HEX·RAL 근사·테이프 위치 mm, 인쇄/PDF).

단축키: 휠 확대/축소 · 드래그(이동 도구)/스페이스+드래그/우클릭 드래그 이동 · `Ctrl+Z` / `Ctrl+Shift+Z` · `Esc` 도구 해제 · `Delete` 스텝 삭제 · 다각형은 더블클릭/Enter로 완료.

## 구조

```
src/
├─ types.ts                 # 데이터 모델 (계획서 2장)
├─ engine/                  # 순수 TS (React 무관, Vitest)
│  ├─ compile.ts            # FrameCanvas → 픽셀 단위 표현(파트, 축 좌표 s/d, 단면 u)
│  ├─ simulate.ts           # 공정 파이프라인 + 접두사 해시 스텝 캐시 + 최종 셰이딩
│  ├─ masks.ts / decal.ts   # 마스크 래스터화, 데칼 축 정렬·곡면 감김(픽셀 역매핑)
│  ├─ shading/synthetic.ts  # 가상 튜브 음영 (모드 A/B)
│  ├─ shading/photo.ts      # OKLab 밝기 재매핑 + 하이라이트 유지 (모드 C)
│  └─ color.ts, noise.ts, raster.ts
├─ sources/parametric/      # geometry.ts, presets.ts, buildParts.ts
├─ sources/region/          # 도면/사진: 플러드필, 마술봉, 튜브 라인, PCA 축 추정, 파일 가져오기
├─ state/                   # Zustand 스토어(undo/redo), 영역 마스크, 스텝 팩토리
├─ ui/                      # CanvasView(줌/팬/도구/오버레이), 패널들
├─ data/                    # RAL 근사 팔레트, 스킴 프리셋(레트로 3선, 투톤, 페이드, 캔디, 리버스 레터링)
└─ io/                      # 프로젝트 JSON/IndexedDB, 합성, 작업지시서
```

## 계획서 대비 변경점

| 항목 | 계획 | 구현 | 이유 |
|---|---|---|---|
| `PartGeometry.axis` | 단일 선분 | `TubeSegment[]` (폴리라인) | 커브 포크, 드롭아웃·러그처럼 여러 캡슐로 된 파트 |
| 브러시 마스크 | `ImageBitmap` | 획 목록 `{points, radius}[]` | JSON 저장·undo 가능 |
| 글자/로고 마스크 | `transform: Transform2D` | 데칼과 같은 튜브 앵커 배치 | 리버스 레터링이 튜브를 따라 정렬되도록 |
| 데칼 크기 | `scale` | `widthMm` (가로 mm) | 작업지시서에 그대로 쓸 수 있는 단위 |
| `GradientSpec` | `from/to` + `softness` | linear(from→to) / along-tube(t0→t1) + `noise`(스프레이 입자감) | 경계 부드러움은 from–to 거리로 표현 |
| 띠 테이프 | 1줄 | `count` / `gap` 반복 필드 추가 | "여러 줄 빠르게 추가" 요구 |
| 데칼 곡면 왜곡 | 메시 워프(32×8) | 픽셀 단위 역매핑 (asin) | 동일 결과, 구현 단순·정확 |
| 캔디 | 곱하기 혼합 | Beer–Lambert 투과(색^두께) | 흰 베이스 위 캔디가 분홍으로 뜨는 문제 |
| UI | Tailwind + Radix | 일반 CSS | 의존성 최소화 |
| 색 변환 | culori | 자체 OKLab 구현(`engine/color.ts`) | 필요한 변환이 적음 |
| Web Worker | 대형 연산 | 미사용 (메인 스레드) | 2400px 캔버스에서 재렌더 30~100ms로 충분 |

## 아직 구현되지 않은 것 / 알려진 한계

- **SAM(transformers.js) 자동 분할 미포함** — 사진 모드는 계획서 7번 항목의 폴백(마술봉·튜브 라인·브러시)으로 동작합니다. 검은 프레임과 검은 타이어처럼 색이 같은 물체가 붙어 있으면 마술봉이 번지므로 반경을 줄이거나 튜브 라인 도구를 쓰세요.
- 사진 원근 보정(호모그래피), 기존 데칼 지우기(인페인팅), 변형 비교(2~4안 나란히), Phase 8 확장(스플래터, 러그 라이닝, 3D)은 아직 없습니다.
- PNG 2x/4x는 2400px 렌더를 확대한 출력입니다.
- 모니터·조명에 따라 실제 도료 색과 다르게 보일 수 있으며 RAL 값은 근사치입니다. 측면 2D 뷰라 반대쪽 면은 표현되지 않습니다. 사진 모드의 크롬/거울 마감은 원본 반사 기준이라 부정확합니다.
