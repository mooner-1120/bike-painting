# Bike Paint Simulator — 작업 규칙
- 기준 문서: docs/bike-paint-simulator-plan.md. 데이터 모델(2장)과 파이프라인(2.4)을 임의로 바꾸지 말 것. 바꿔야 하면 먼저 이유를 설명하고 README "계획 대비 변경점"에 기록.
- 모든 입력 모드는 FrameCanvas/PartGeometry로 변환되고, engine/은 소스 종류를 몰라야 한다 (shading.kind만 분기).
- engine/ 코드는 React에 의존하지 않는 순수 TS. 단위 테스트(Vitest) 필수.
- 무거운 연산(SAM, 대형 마스크 연산)은 Web Worker에서.
- 스텝 결과 캐시를 깨지 않도록, 스텝 수정 시 해당 인덱스 이후만 무효화 (Simulator 접두사 해시 캐시).
- 좌표계: 캔버스 픽셀 좌표, 원점 좌상단. mm 변환은 project scale(mm/px)로만.
- 각 Phase 완료 시: npm run build, npm test 통과 확인 후 변경 요약 보고.
- UI 문구는 한국어.
