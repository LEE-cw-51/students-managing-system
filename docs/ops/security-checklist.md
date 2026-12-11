# 배포 전 운영 보안 점검표

강사에게 서비스를 열기 전, 그리고 큰 변경을 배포하기 전마다 위에서부터 차례로 확인합니다.
근거: 계획 "6. 운영 보안 점검".

표시:

- **[코드 확인]**: 저장소 코드·설정만으로 확인할 수 있는 항목입니다. 2026-11-28에 에이전트가 확인했고, 코드가 바뀌면 다시 확인합니다.
- **[사람 확인]**: Supabase·Vercel 대시보드나 운영 DB에서 사람이 직접 봐야 하는 항목입니다. 에이전트는 대시보드에 접근할 수 없어 확인하지 않았습니다.

---

## 1. Supabase 프로젝트 멤버

- [ ] **[사람 확인]** Supabase 대시보드 → Organization / Project Settings → Members에서 멤버 목록을 봅니다. 운영자 본인과 꼭 필요한 사람만 남기고, 역할은 가장 낮은 것(Developer/Read-only)으로 둡니다. Owner는 한 명입니다.
- [ ] **[사람 확인]** 모든 멤버 계정에 2단계 인증(MFA)이 켜져 있는지 확인합니다. 가능하면 조직 설정에서 MFA를 필수로 합니다.
- [ ] **[사람 확인]** 퇴사·계약 종료한 사람의 멤버 권한과, 그 사람이 알던 DB 비밀번호를 바로 회수(재설정)합니다.
- [ ] **[사람 확인]** 운영자가 SQL Editor나 psql로 운영 DB를 직접 열어 본 경우, 날짜·이유·조회한 표를 따로 기록합니다(계획 "4. 감사 로그": 운영자 직접 접근 기록). 앱의 `lms.audit_logs`에는 이 접근이 남지 않습니다.

## 2. `service_role` 키

- [x] **[코드 확인]** 앱은 Supabase JS 클라이언트를 쓰지 않고 `DATABASE_URL`로 Postgres에 바로 붙습니다(`lib/db.js`). 코드 어디에서도 `service_role` 키(`SUPABASE_SERVICE_ROLE_KEY` 등)를 읽지 않습니다. `service_role`은 마이그레이션 SQL의 `grant` 대상 역할 이름으로만 나옵니다.
- [x] **[코드 확인]** `NEXT_PUBLIC_` 환경 변수가 없습니다. `'use client'` 파일은 `lib/client-api.js`, `lib/report-client.js`, `lib/format.js`, `lib/term.js`, `lib/time.js`, `lib/exam-planner.js`, `src/00_Core.js`, `src/04_SchoolExams.js`만 가져오며, 이들은 `process.env`나 `lib/db.js`·`lib/store.js`·`lib/accounts.js` 같은 서버 모듈을 가져오지 않습니다.
- [x] **[코드 확인]** `npm run build` 결과물의 브라우저 번들(`.next/static`)에 `DATABASE_URL`, `AUTH_SECRET`, `AI_API_KEY`, `ANTHROPIC_API_KEY`, `service_role`, `postgres://`, `sk-ant-`, `sk-or-` 문자열이 없습니다.
- [ ] **[사람 확인]** Vercel 환경 변수에 `service_role` 키나 Supabase `anon` 키가 들어 있지 않은지 확인합니다. 이 앱에는 필요 없으므로 있으면 지웁니다.
- [ ] **[사람 확인]** `service_role` 키가 채팅·문서·스크린샷·다른 저장소에 노출된 적이 있으면 Supabase 대시보드 → Project Settings → API에서 키를 다시 발급합니다(JWT secret 재발급은 다른 연동도 끊으니 영향 범위를 먼저 확인).
- [ ] **[사람 확인]** `DATABASE_URL`의 DB 사용자가 `postgres`(슈퍼유저)가 아니라 앱 전용 역할(`lms_app`, 마이그레이션이 권한을 주는 역할)인지 확인합니다. `lms_app`은 `lms.audit_logs`에 select·insert만 할 수 있어야 감사 기록을 앱이 지우지 못합니다.

## 3. Vercel 환경 변수

- [x] **[코드 확인]** 코드가 읽는 환경 변수는 모두 `.env.example`에 있습니다(서버: `DATABASE_URL`, `AUTH_SECRET`, `ADMIN_EMAIL`, `LMS_PASSWORD`, `REQUIRE_ADMIN_2FA`, `LMS_TZ`, `AI_API_KEY`, `OPENAI_API_KEY`, `AI_MODEL`, `AI_BASE_URL`, `AI_HTTP_REFERER`, `AI_APP_NAME`, `ANTHROPIC_API_KEY`, `AGENT_MODEL`, `AGENT_RATE_LIMIT_PER_HOUR`, `MCP_RATE_LIMIT_PER_HOUR` / 개발: `LMS_STORE` / 스크립트: `ADMIN_PASSWORD` / 테스트: `TEST_DATABASE_URL`, `LIVE_AGENT_EVAL`). `.env.example`에는 실제 값이 없습니다.
- [x] **[코드 확인]** git이 추적하는 env 파일은 `.env.example` 하나뿐이고, 과거 커밋에도 `.env`·`.env.local`이 들어간 적이 없습니다. `.gitignore`가 `.env`, `.env.local`, `.env.*.local`을 막습니다.
- [ ] **[사람 확인]** Vercel → Project → Settings → Environment Variables에서 `DATABASE_URL`, `AUTH_SECRET`, `AI_API_KEY`, `ANTHROPIC_API_KEY`가 **Sensitive**(값을 다시 볼 수 없는 암호화 변수)로 저장되어 있는지 확인합니다. 아니면 지우고 Sensitive로 다시 만듭니다.
- [ ] **[사람 확인]** Production과 Preview 환경의 값을 나눕니다. Preview 배포가 운영 DB(`DATABASE_URL`)와 운영 `AUTH_SECRET`을 쓰지 않게 합니다.
- [ ] **[사람 확인]** `LMS_STORE`, `TEST_DATABASE_URL`, `LIVE_AGENT_EVAL`은 Vercel에 넣지 않습니다. 첫 관리자를 만든 뒤에는 `ADMIN_EMAIL`, `LMS_PASSWORD`를 지웁니다.
- [ ] **[사람 확인]** Vercel 팀 멤버를 최소화하고, 모든 멤버에게 2단계 인증이 켜져 있는지 확인합니다.

## 4. 마이그레이션 적용 순서

운영 DB 마이그레이션 기록이 로컬 파일과 어긋나 있으므로 `supabase db push` 대신 SQL Editor(또는 psql)에서 파일 내용을 실행합니다. 모든 파일은 다시 실행해도 안전합니다. 자세한 계정 단계와 복구는 README "계정 마이그레이션 적용 순서"를 따릅니다. `main`에 병합하면 앱은 바로 배포되지만 SQL은 자동으로 실행되지 않습니다. `supabase/migrations/`의 새 파일(1–5번)은 새 코드가 그 표·열을 바로 쓰므로 **병합하기 전에** 실행합니다. 7번 `supabase/rollout/20261114_accounts_contract.sql`은 이 규칙에 넣지 않습니다. `lms.kv`의 기본 키를 바꾸므로, 6번에서 예전 배포로 가는 요청이 없음을 확인한 **뒤에만** 실행합니다. 예전 배포가 요청을 받는 동안 실행하면 예전 코드는 저장할 수 없습니다.

1. [ ] **[사람 확인]** `supabase/migrations/20260914120000_lms_schema.sql` (기본 표, 이미 운영 중이면 생략)
2. [ ] **[사람 확인]** `supabase/migrations/20261110000000_login_attempts.sql` (없으면 새 코드는 로그인을 받지 않음)
3. [ ] **[사람 확인]** `supabase/migrations/20261114000000_accounts.sql` (계정 1단계 expand)
4. [x] **[사람 확인]** `supabase/migrations/20261128000000_audit_logs.sql` — **새 코드를 배포하기 전에** 실행합니다. 감사 기록은 학생 조회·수정과 같은 트랜잭션에 쓰므로, 표가 없으면 학생 조회·수정 요청이 실패합니다. (2026-12-10 적용. 배포보다 늦어 12-07~12-10에 학생 조회·상담·커넥터가 실패했습니다)
5. [x] **[사람 확인]** `supabase/migrations/20261128100000_two_factor.sql` — 예전 코드는 새 열을 무시하므로 배포 전에 실행해도 됩니다. `REQUIRE_ADMIN_2FA`를 켜기 전에는 반드시 실행합니다. (2026-12-10 적용)
6. [ ] **[사람 확인]** 새 코드 배포 → 몇 분 뒤 Vercel 로그에서 예전 배포로 가는 요청이 없는지 확인
7. [ ] **[사람 확인]** `supabase/rollout/20261114_accounts_contract.sql` — **6번 확인 뒤에만** 실행합니다. 병합 전에 실행하지 않습니다. `lms.kv` 기본 키가 `(workspace_id, name)`으로 바뀌고, 이후 예전 코드는 저장할 수 없습니다. 강사 초대는 이 단계 뒤에만 가능합니다.
8. [x] **[사람 확인]** 적용 후 SQL Editor에서 `select count(*) from lms.audit_logs;`가 오류 없이 돌고, `\d lms.users`(또는 Table Editor)에 `totp_*` 열이 있는지 확인합니다. (2026-12-10 확인)

## 5. 관리자 2단계 인증 (`REQUIRE_ADMIN_2FA`)

- [x] **[코드 확인]** `REQUIRE_ADMIN_2FA=1`(또는 `true`/`yes`/`on`)이면 관리자는 2단계 인증 없이 로그인을 마칠 수 없고, 설정 화면에서 끌 수도 없습니다(`lib/accounts.js` `adminTwoFactorRequired`). 이미 로그인한 세션은 끊지 않습니다.
- [x] **[코드 확인]** 관리자가 다른 사용자의 2단계 인증을 해제하면 감사 로그에 `admin.user_two_factor_reset`(대상: 사용자 id만)으로 남습니다. 자기 자신은 이 경로로 해제할 수 없습니다.
- [ ] **[사람 확인]** 순서: 4-5번 마이그레이션 적용 → 모든 관리자가 설정 → 계정 보안에서 2단계 인증을 켜고 복구 코드를 안전한 곳에 보관 → 그다음 Vercel에 `REQUIRE_ADMIN_2FA=1`을 넣고 재배포. 미리 켜지 않으면 비밀번호만 아는 사람이 로그인 중 대신 설정할 수 있습니다.
- [ ] **[사람 확인]** 관리자가 둘 이상이면 서로의 2단계 인증을 해제해 줄 수 있습니다. 관리자가 한 명뿐이면 복구 코드 보관이 유일한 복구 수단입니다.

## 6. `AUTH_SECRET` 교체 시 영향

`AUTH_SECRET`은 `openssl rand -hex 32`로 만든 긴 무작위 값이어야 하고, 유출이 의심될 때만 바꿉니다. 바꾸면 다음이 한꺼번에 일어납니다.

- [ ] 모든 로그인 세션(`lms_session`)과 2단계 인증 대기 쿠키(`lms_pending`)가 무효가 되어 모든 사용자가 다시 로그인합니다.
- [ ] Claude 커넥터(OAuth 클라이언트 ID·인가 코드·액세스·갱신 토큰)가 모두 무효가 되어 강사마다 커넥터를 다시 연결해야 합니다.
- [ ] 기기 쿠키(`lms_device`)가 무효가 되어 로그인 시도 제한이 한동안 IP별·이메일별로 셉니다.
- [ ] **2단계 인증 시크릿을 읽을 수 없게 됩니다.** 인증 앱 코드는 더 이상 맞지 않으므로 각자 복구 코드로 로그인한 뒤 다시 설정하거나, 관리자가 계정 관리에서 2단계 인증을 해제해야 합니다(복구 코드는 `AUTH_SECRET`과 무관해 계속 쓸 수 있음). `REQUIRE_ADMIN_2FA=1`이면 관리자 복구 코드가 없을 때 잠길 수 있으니 교체 전에 복구 코드를 확인합니다.
- [ ] 감사 로그의 `ip_hash` 키가 바뀌어, 교체 전후의 같은 IP를 서로 비교할 수 없습니다.
- [ ] 초대·비밀번호 재설정 링크와 비밀번호 해시는 `AUTH_SECRET`과 무관해 그대로 동작합니다.
- [ ] **[사람 확인]** 교체는 Vercel의 Production 값만 바꾸고 재배포합니다. 교체 일시와 이유를 운영 기록에 남깁니다.

## 7. 의존성 점검 (`npm audit`)

- [ ] **[코드 확인, 배포마다 반복]** 배포 전에 `npm audit --omit=dev`를 실행합니다. high·critical이 있으면 배포 전에 고치고, moderate 이하는 영향 범위를 보고 다음 배포까지 처리합니다. `npm audit fix --force`는 메이저 버전을 바꿀 수 있으니 쓰지 않고, 바꾼 뒤에는 `npm test`와 `npm run build`를 다시 돌립니다.
- 2026-11-28 결과: high 0, critical 0, **moderate 1 — `next` 16.0.0–16.4.4**(현재 16.4.3; `use cache`·이미지 최적화·Edge 런타임 쿠키 관련 권고 7건, 16.4.4 이후 버전에서 해결). `next build`도 같은 이유로 업그레이드를 권고합니다. 아직 고치지 않았습니다.

## 8. 백업 보관과 파기

- [ ] **[사람 확인]** Supabase 대시보드 → Database → Backups에서 현재 플랜의 일일 백업 보관 기간과 PITR 사용 여부를 확인합니다(플랜마다 다름).
- [ ] **[사람 확인]** 그 기간을 `docs/legal/privacy-policy.md`, `docs/legal/terms.md`, `docs/legal/dpa.md`의 `[백업 파기 기한]` 자리에 넣습니다. 앱에서 학생 완전 파기나 작업공간 삭제를 해도 백업에는 그 기간 동안 남는다는 점을 처리방침에 적습니다.
- [ ] **[사람 확인]** 백업 복원 연습을 한 번 해 봅니다(새 프로젝트나 브랜치로 복원, 운영 DB 덮어쓰기 금지).
- [ ] **[사람 확인]** `lms.audit_logs` 보관 기간을 정하고, 지난 행을 지우는 작업은 운영자가 `postgres` 역할로 SQL Editor에서 합니다(앱 역할은 지울 수 없음).

## 9. 테스트

- [x] **[코드 확인]** `npm test` (2026-11-28: 812 통과, 0 실패, 1 건너뜀 — `LIVE_AGENT_EVAL=1`일 때만 도는 실제 AI 평가).
- [x] **[코드 확인]** `npm run build` 성공. 경고는 README에 적힌 `lib/monthly-pdf.js` Turbopack 파일 추적 경고뿐입니다.
- [ ] **[사람 확인]** 실제 Postgres에서 마이그레이션 순서를 검사합니다. **버려도 되는 임시 서버에서만** 실행합니다(테스트가 DB를 만들고 지움). 2026-11-28에는 Docker가 실행 중이 아니어서 돌리지 못했습니다.

  ```bash
  docker run --rm -d -e POSTGRES_PASSWORD=pg -p 54329:5432 postgres:17
  TEST_DATABASE_URL=postgres://postgres:pg@localhost:54329/postgres npm run test:pg
  # PowerShell: $env:TEST_DATABASE_URL="postgres://postgres:pg@localhost:54329/postgres"; npm run test:pg
  ```

## 10. 정식 오픈 전

- [ ] **[사람 확인]** 강사 2~3명 베타에서 가입·초대·2단계 인증·학생 파기·작업공간 삭제·내보내기 흐름을 실제로 확인합니다(계획 "7. 베타 운영").
- [ ] **[사람 확인]** 외부 보안 점검(침투 테스트)을 한 번 받습니다.
