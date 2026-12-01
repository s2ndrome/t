# 톡 — 내 AI 캐릭터 메신저

카카오톡 느낌(zin♥부르부르 테마)으로 내가 만든 AI 캐릭터와 대화하는 개인 웹앱.
사이트: **https://s2ndrome.github.io/t/**

- 채팅: 메시지를 보내고 4초 뒤 AI가 말풍선 여러 개로 한 번에 답장 (20초~1분)
- 사진 보내기, 꾹 눌러 하트·수정·복사·삭제, 하트 모아 보기, 검색, `*OOC: 지시*`
- 편지: 하루 한 통 + 답장·답글
- 설정 (RisuAI처럼 전부 직접): 캐릭터 설명 · 상황/세계관 · 첫 메시지 · 말투 예시 · 페르소나 ·
  메인 프롬프트 · 문체 · 형식 규칙 · 절대 규칙 · 작가 노트 · **로어북**(키워드/보조 키워드/항상/순서) ·
  **정규식**(AI 답 찾아 바꾸기) · 모델 · 생각 단계 · temperature/top_p/top_k · 최대 토큰 · 각종 한도 · 기억
- 캐릭터 카드 가져오기: SillyTavern/RisuAI v2·v3 JSON, PNG 카드 (내보내기도 됨)
- `data/` 아래는 전부 AES-256-GCM 암호화 (`ENC1.`로 시작)

## 설치

1. 이 코드가 저장소의 **`main`** 브랜치에 있어야 해요 (AI 실행과 사이트가 `main`을 씀).
2. **GitHub Pages**: Settings → Pages → Deploy from a branch → `main` / `(root)` → Save
3. **Gemini 키**: https://aistudio.google.com → Get API key → 복사 →
   Settings → Secrets and variables → Actions → New repository secret → `GEMINI_API_KEY`
   (다른 프로젝트 키를 `GEMINI_API_KEY_2`~`_4`로 더 넣으면 한도 찼을 때 차례로 씀)
   **버텍스를 쓰려면** (선택, 유료·크레딧 차감): Google Cloud → IAM → 서비스 계정 → 역할 **Vertex AI User** → 키 → JSON 만들기 →
   그 파일 내용을 **통째로** Secret `VERTEX_JSON`에 붙여넣기. 그 프로젝트에 Vertex AI API가 켜져 있어야 함.
   모델 이름은 Vertex AI Model Garden의 ID. 둘 다 있으면 설정 → AI 옵션 → "먼저 쓸 곳"에서 순서 선택 (먼저 쓴 쪽이 안 되면 다른 쪽으로)
4. **GitHub 토큰**: 프사 → Settings → Developer settings → Personal access tokens → Fine-grained tokens →
   Only select repositories: 이 저장소 → Permissions: **Contents** · **Actions** = Read and write → 복사
5. 사이트 열기 → 토큰 넣기 → **새 열쇠 만들기** → Secret `VAULT_KEY`로 저장 + 메모장에 따로 보관
6. 설정 → 이름 · 캐릭터 · 모델 이름(AI Studio 모델 목록에서 복사) 저장
7. 채팅에서 "안녕" → 1분 안에 답이 오면 성공. 안 오면 Actions 탭 → update → 빨간 실행 → 로그 맨 아래 확인
8. 다른 기기: 토큰 + **같은 열쇠** 넣기. 폰은 공유 → "홈 화면에 추가"

토큰은 만료되면 새로 만들어 설정 → 이 기기에서 바꾸면 돼요. 열쇠를 잃어버리면 대화를 못 엽니다.

## 공개 저장소에서 남이 볼 수 있는 것 / 없는 것

- 못 봄: 대화·편지·기억·설정·프롬프트·로어북·사진 (전부 암호화), AI에게 보낸 요청 종류(암호화), Gemini 키
- 실행 기록(Actions)에는 아무 내용도 안 찍히고, 커밋 메시지는 전부 `update`, 사진 파일 이름은 무작위
- 그래도 보이는 것: **언제** 실행·저장했는지(시각), 파일 크기, 월별 보관 파일 이름(`chat-2026-11.json`)
- 문제를 찾을 때는 실패한 실행의 맨 아래에 `모델N · 키N: HTTP 404` 같은 짧은 이유만 나와요

## 알림 · 먼저 연락하기

- **답장 알림**: 설정 → 이 기기 → 알림 켜기 (아이폰은 사파리 공유 → 홈 화면에 추가한 앱에서, iOS 16.4+) → 테스트 알림
  - 답장 · 편지 · 답글 · 먼저 연락이 저장되면 Actions가 등록된 기기로 웹 푸시를 보냄. 알림용 열쇠는 `data/push.json`에 암호화
- **먼저 연락하기**: 설정 → 먼저 연락하기 켜기. Actions가 한 시간마다 확인해서 N시간 연락이 없으면 (방해 금지 시간 제외, 하루 최대 N번, 매시간 반반 확률) 캐릭터가 먼저 보냄
  - 한 시간마다 도는 실행은 저장소의 **기본 브랜치(main)**에서만 동작

## 먼저 연락하기 정확하게 (구글 Cloud Scheduler · 무료 3개)

GitHub 예약 실행은 바쁘면 자주 건너뛰어서(이틀에 3번 돈 적도 있음), 구글 Cloud Scheduler가 20분마다 `tick`을 깨우게 한다.
`tick`은 AI를 부르지 않고 "지금 먼저 보낼지"만 정하고, 보낼 때만 `ai.yml`을 실행한다.

1. GitHub 토큰 하나 더 만들기 (이것만을 위한 것): Fine-grained tokens → 이 저장소만 → Permissions: **Actions: Read and write** (다른 건 없음) → 복사
2. Google Cloud 콘솔 위 검색창에 **Cloud Scheduler** → (처음이면 API 사용 설정) → **작업 만들기**
   - 이름: `tick` · 리전: `asia-northeast3 (서울)` · 빈도: `*/20 * * * *` · 시간대: 한국 표준시
   - 대상 유형: **HTTP** · URL: `https://api.github.com/repos/s2ndrome/t/actions/workflows/tick.yml/dispatches` · HTTP 메서드: **POST**
   - 본문: `{"ref":"main"}`
   - HTTP 헤더 추가: `Authorization` = `Bearer 1번에서복사한토큰` · `Accept` = `application/vnd.github+json` · `Content-Type` = `application/json`
   - 만들기 → 목록에서 ⋮ → **강제 실행** → 상태가 "성공"이면 끝 (GitHub Actions에 `tick` 실행이 생김)
3. 사이트 설정 → 먼저 연락하기: 켜기 + 방식(오래 연락 없을 때만 / **자유: 아무 때나**) + 하루 평균 · 하루 최대 · 방해 금지 시간(비우면 밤에도)
