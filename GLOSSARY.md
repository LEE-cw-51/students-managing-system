# 용어집

코드와 화면, 대화에서 같은 뜻으로 쓰는 도메인 용어입니다. 반 배정 조회는 `src/02_Assignments.js`가 이 정의대로 답합니다.

## 반 배정

- **배정** (`StudentClasses` 행): 학생이 한 반에 속하는 기간 한 건입니다. 정규 배정과 임시 배정이 있습니다.
  - 상태는 `현재`(끝나지 않음), `종료`(종료일까지), `임시`(시험대비 반 배정)입니다.
  - 종료일이 없는 `종료` 행은 어느 날도 덮지 않는 무효 행입니다.
- **정규 배정**: 임시 배정이 아니고, 시험대비 반이 아닌 반의 배정입니다.
- **임시 배정**: 시험대비 기간에 학생을 시험대비 반에 넣는 배정입니다. `source_class_id`가 그동안 빠지는 원래 정규 반을 가리킵니다.
  - 퇴원, 반에서 빼기, 반 종료, 배정 삭제로 원래 반이 끝나면 그 뒤까지 이어지는 임시 배정도 끝납니다. 그 기간에 다니는 다른 정규 반이 있으면 원래 반만 그 반으로 바꿉니다(퇴원 제외). 아니면 끝난 날에 마치고, 아직 시작하지 않았으면 지웁니다. 시험대비 반 수업 기록이 있으면 마지막 수업일까지 남깁니다.
- **다니는 반** (날짜 D): 날짜 D가 배정 기간 안에 드는 반입니다. 정규와 임시를 모두 포함하고, 시작 예정 배정은 빠집니다. 화면에 보이는 "현재 반"은 모두 이 뜻입니다. (`attending`)
- **시작 예정 반**: 아직 시작하지 않은 열린 정규 배정의 반입니다. 시작일이 D보다 뒤입니다. (`upcoming`)
- **열린 정규 배정**: 끝나지 않은 정규 배정입니다(상태 `현재`). 미래에 시작하는 배정도 포함합니다. 옮기기, 반에서 빼기, 시작일 변경의 대상입니다. (`openRegular`)
- **미배정**: 다니는 반도 시작 예정 반도 없는 재원생입니다. 저장하지 않고 계산합니다. (`isUnassigned`)

## 반 명단

- **반 구성원** (날짜 D): 날짜 D에 그 반 배정이 걸린 학생입니다. 반 목록 인원과 반 상세 인원에 씁니다. (`members`)
  - 임시 배정 학생은 포함하고, 그날 시험대비 반으로 빠진 학생은 뺍니다.
  - 휴원생은 포함합니다.
  - 퇴원생은 종료일이 있는 배정의 과거 날짜에만 포함합니다.
- **수업 기록 대상** (날짜 D): 반 구성원 중 휴원생을 뺀 학생입니다. 휴원생은 '휴원 명단'으로 따로 보여 줍니다. (`recordTargets`)
  - 수업 기록, 숙제, 보고서, 강의 계획, 반 개요·통계에 씁니다.
  - 퇴원생은 반 구성원 단계에서 이미 그 반을 다닌 과거 날짜로만 좁혀져 있습니다. 그래서 지난 기록에는 남습니다.
- **시험대비로 빠진 학생**: 그날 활성인 임시 배정의 `source_class_id`가 이 반인 학생입니다. 반 화면에는 표시를 붙여 남겨 둡니다. (`awayFrom`)

## 수업 기록

- **수업일 기록**: 하루 반 저장의 읽기·쓰기(`getTodayClassSession` / `saveTodaySession`)는 `src/10_ClassDay.js`만 합니다. 숙제 settle·prior 체크·당일 숙제 쓰기는 `createHomework`의 `applyClassDayHomework`가 맡기고, ClassDay는 그 결과로 학생 행 숙제 글·과제 등급을 채웁니다. 반 기록 ↔ Lessons 복사 규칙은 계속 `src/03_Sessions.js`입니다.
- **수업 기록·반 세션** (`Lessons` / `ClassSessions`): 학생 수업 행·반 세션·공지 읽기·쓰기는 `src/14_Lessons.js`(`createLessons`)만 합니다. 복사 locality는 `src/03_Sessions.js`에 남고, 수업일 화면은 ClassDay가 lessons 포트를 호출합니다.
- **반 기록(원본)과 학생 기록의 복사 필드**: 반 기록(`ClassSessions` 행)이 그날 반 값의 원본이고, 학생 수업 기록(`Lessons` 행)은 복사본을 가집니다. 복사와 역방향 반영은 `src/03_Sessions.js`만 합니다.
  - 진도는 개인 진도(`progress_own`)가 없는 학생에게, 숙제 글은 그 학생의 유효 숙제(반 공통 항목 + 개인 항목, `homework_replace_class`면 개인만)를 학생 기록에 복사합니다. 체크리스트가 없으면 학생 기록에 가장 많은 글을 씁니다.
  - **교재별 진도**(`book_progress`): 교재를 여러 권 쓰는 날의 진도입니다. `[{ book_id, name, text }]`이고 `name`은 저장할 때의 교재 이름이라, 교재를 목록에서 지워도 기록이 그대로 읽힙니다. 이때 `progress`는 목록에서 만든 값(`교재A: … · 교재B: …`)이므로 다시 쪼개지 않습니다. 목록이 비어 있으면 `progress`가 한 칸에 적은 진도입니다. 다른 글로 `progress`만 저장하면 목록은 비워집니다. 개인 진도는 교재별로 나누지 않고 한 칸입니다.
  - **반의 현재 진도**(`current_progress`)는 가장 최근 진도입니다. 교재별 진도이면 그날 나가지 않은 사용 중 교재는 마지막으로 나간 날의 진도로 채웁니다. 지난 날을 고칠 때는 손으로 고친 현재 진도를 덮지 않습니다. (`LMS.latestClassProgress`)
  - **개별 공지**(`student_notice`)는 학생 기록에만 두고, 반 공지·학생 피드백(`special_note`)과 별개입니다.
  - 난이도와 만점은 시험 본 학생(`test_status` `실시`)에게만 복사하고, 시험을 보지 않은 학생은 비웁니다. 학생이 따로 입력한 만점은 유지합니다.
  - **시험 범위**(`test_scope`)는 그날 반 테스트의 범위입니다. 반 기록이 원본이고, 그날 학생 기록 전부로 복사됩니다. 시험을 끄면 범위도 비웁니다. 일일 보고서는 응시하지 않은 학생에게도 범위가 있으면 테스트 줄 아래에 적습니다.
- **교재 목록**(`Classes.textbooks`): 반이 쓰는 교재 전부입니다. `[{ book_id, name, from, to }]`이고 `to`가 비면 **사용 중**입니다. 여러 권을 함께 쓸 수 있습니다. 이름은 `book_id`를 그대로 둔 채 언제든 고치고, 시작일은 비워도 됩니다. (`src/26_Textbooks.js`)
  - `textbook`(사용 중인 이름을 `, `로 이은 글)과 `textbook_history`(모든 기간)는 저장할 때 목록에서 다시 만드는 값입니다. 직접 고치거나 다시 쪼개지 않습니다.
  - 단원(`Classes.curriculum[]`)은 `book_id`로 교재에 속합니다. 교재를 목록에서 지우면 단원은 ‘교재 미지정’으로 남습니다. 단원의 **지금** 표시는 교재마다 따로입니다.
  - **교체**: 이전 교재는 새 시작일 전날에 끝납니다. 이전 교재가 바로 그날 시작했으면 같은 날 끝납니다. 이름만으로 바꾸는 요청(`textbook`, AI 비서)은 사용 중인 교재가 한 권 이하일 때만 받습니다.
  - **교재 이력 표시** (`textbook_timeline`): 반 화면이 받는 교재 이력 모양입니다. 교재 목록 순서(새 교재가 뒤)로 `label`(예: `개념원리 (2026-03-01 ~ 2026-06-30)`, 사용 중이면 `~ 사용 중`, 시작일이 없으면 `시작일 없음`)과 `current`(사용 중 여부)를 줍니다. 반 개요는 지난 교재만, 반 정보 수정은 전부 보여 주고, 둘 다 `label`을 그대로 씁니다. (`LMS.textbookTimeline`)
- **개별 교재** (`Students.textbooks`·`curriculum`·`class_books_too`): 개별 진도를 나가는 학생의 교재입니다. `[{ book_id, class_id, name, from, to }]`이고 `class_id`가 비면 학생이 다니는 **모든 반**에서 씁니다. 단원(`curriculum[]`)은 이름과 끝냄 표시만 있고 강의 계획에는 쓰지 않습니다. 반을 옮기면 그 반에서 사용 중인 개별 교재가 새 반으로 따라갑니다. (`src/28_StudentTextbooks.js`)
  - 그날 진도는 학생 기록의 `own_book_progress`(`[{ book_id, name, text }]`)가 원본입니다. **대신**(기본): 진도를 적은 날은 `progress_own` `Y`이고 `progress`·`book_progress`가 개별 교재 진도입니다. **함께**(`class_books_too` `Y`): 반 진도가 그대로 복사되고 개별 교재 진도가 뒤에 붙습니다(`LMS.withOwnBookProgress`). 칸을 모두 비우면 반 진도를 따릅니다. 다른 글로 `progress`만 저장하면 개별 교재 진도는 비워집니다.
  - 개인 숙제는 반 교재와 그 학생의 개별 교재 중에서 고릅니다. 반 숙제와 다른 학생은 쓸 수 없습니다. 교재 이름을 고치면 그 학생의 숙제 글과 진도 이름도 바뀌고, 교재를 지워도 기록은 남습니다.
- **학생 시험 통계**: 월간 보고서, 학생 개인 화면, 반 통계의 학생별 월 평균은 만점이 달라도 `(점수 ÷ 만점) × 100`입니다. 일일 보고서와 한 시험의 반 평균은 원점수입니다. 만점이 다른 날의 일일 보고서 반 평균은 비웁니다.
- **숙제 항목·확인** (`HomeworkItems` / `HomeworkChecks`): 반·개인 숙제 목록, 확인 등급, 주간 숙제 현황, 확인일 계산은 `src/13_Homework.js`(`createHomework`)만 합니다. 수업일 쓰기의 settle+persist 인터페이스는 `applyClassDayHomework`입니다. 반 기록 ↔ 숙제 글 복사는 계속 `src/03_Sessions.js`입니다. 수업일 화면은 ClassDay가 `applyClassDayHomework`와 읽기용 `getSessionHomework` 등을 호출합니다.
- **교재별 숙제** (`HomeworkItems.book_id`·`book_name`·`text`): 숙제 한 줄은 교재 하나 또는 **교재 외**(`book_id` 빈 값)에 속합니다. `text`는 적은 글, `title`은 거기서 만든 값입니다(`LMS.homeworkTitle`: 교재가 있으면 `쎈: 80~83쪽`). 교재가 정해지기 전 숙제는 교재 외로 읽습니다. 저장할 때 교재를 확인하는 규칙은 `LMS.resolveHomeworkItems`, 고친 줄이 어느 기존 항목(확인 등급)을 이어받는지는 `LMS.matchHomeworkRows`(`src/27_HomeworkItems.js`)에만 있습니다. 매칭은 **교재 범위**입니다(`item_id` → 같은 `book_id`+제목/본문 → 같은 `book_id`만); 동명 교재라도 제목만으로 다른 책의 등급이 넘어가지 않습니다. 수업일 화면의 settle+쓰기는 `applyClassDayHomework`이고, AI 비서는 같은 `resolveItems`·`previewDroppedChecks`를 씁니다. 교재 이름을 고치면(같은 `book_id`) 지난 진도와 숙제 글의 이름도 바뀌고, 이미 저장한 월간 보고서 글은 바뀌지 않습니다.
- **숙제 완료**: 등급이 A인 숙제 칸일 때만입니다(예전 값 `완료`는 A로 봄). B(보통)·C(미흡)는 모두 미완료이고(예전 값 `미완료`는 C), 미입력 칸은 완료도 미완료도 아닙니다. 숙제 기록의 완료 수·미완료 목록, 학생 숙제의 미완료 목록, 학생 배지의 숙제 미완료 날, 수업 기록의 숙제 완료 수, 오늘 화면의 숙제 미완료 학생 수가 모두 `LMS.isHomeworkDone`을 씁니다.
- **숙제 완료율** (%): 등급을 입력한 칸 중 숙제 완료(A) 칸의 비율입니다. 미입력 칸은 빼고, 숙제를 낸 날 그 반에 배정된 학생만 셉니다(지금 휴원·퇴원 여부는 보지 않음). 반·학생 개요, 통계, 숙제 기록, 강의 계획 AI 입력이 모두 숙제 통계(`LMS.homeworkStats` / Views `homeworkStats_`)를 통해 씁니다.
- **숙제 평균 점수** (점): 숙제 완료율과 같은 칸(등급을 입력한 칸, 그날 그 반 학생만)의 등급 점수 평균입니다. A 100, B 75, C 50(`LMS.ASSIGNMENT_POINTS`). 완료 여부가 아니라 얼마나 잘 했는지를 봅니다. 숙제 완료율 옆에 함께 보여 주고(반·학생 개요, 반 통계 추이, 숙제 기록 표, 학생 숙제 탭), 강의 계획 AI 입력에도 함께 넘깁니다.
- **결석 표시** (`LMS.ABSENT_MARK`, 화면에는 `결석`): 결석한 날에는 등급 대신 이 값을 저장합니다. 수업 기록의 과제 이행률(`assignment_completion`)과, 그날 확인했어야 할 지난 숙제의 확인 칸(`HomeworkChecks.status`) 둘 다입니다. 등급이 아니므로 숙제 완료·숙제 완료율·숙제 평균 점수·과제 A/B/C 횟수·숙제 미완료 목록 어디에도 들어가지 않고, 미입력(아직 확인 안 함)과 구분해 `결석`으로 보여 줍니다.
  - 출결이 바뀌면 따라갑니다. 결석으로 바꾸면 있던 등급은 `assignment_before_absent`·`status_before_absent`에 두고 결석 표시가 되며, 출석으로 되돌리면 그 등급으로(없었으면 미입력으로) 돌아갑니다. 수업 기록 쪽은 `src/14_Lessons.js`, 숙제 확인 쪽은 `src/13_Homework.js`의 `syncAbsences`만 합니다.
  - 결석한 날의 숙제를 나중에 확인해 학생 숙제 탭에서 등급을 넣으면 그 칸은 그 등급이 되어 통계에 들어갑니다. 그날 수업 기록의 과제 이행률은 결석 그대로입니다.
  - 숙제를 **낸 날** 결석한 학생은 다음 수업의 숙제 확인에서 기본값 A 대신 미입력으로 시작합니다(`prior_homework.absent_on_assigned`).
  - 일일 보고서는 결석 학생에게 "오늘 수업에 결석했습니다."를 적고 테스트·과제 이행률을 `결석`으로 씁니다. 월간 보고서의 과제 이행률 문장은 결석 횟수를 `(결석 n회 제외)`로 밝힙니다. v11에서 이미 저장된 결석 날의 기록을 이 값으로 바꿨습니다.
- **숙제 통계** (`LMS.homeworkStats`): 확인 칸 묶음에서 숙제 완료율·숙제 평균 점수와 칸별 `tone`을 한 번에 줍니다. 저장소에서 칸을 모을 때는 Views의 `homeworkStats_`가 같은 모양을 만듭니다. 반·학생 숙제 화면의 칸·항목에도 `tone`을 붙이며, 화면은 이 값만 칠합니다(`LMS.homeworkGradeTone`: A `ok`, B `warn`, C `danger`, 미입력 `muted`).
- **출석률** (%): 수업 기록 중 `결석`이 아닌 기록의 비율입니다. 기록이 없으면 비웁니다. 반·학생 개요, 반 통계, 강의 계획 AI 입력(학생별·반 전체)이 `LMS.attendanceRate`를 씁니다. 학생 출결 달력은 보강·미기록 칸이 섞여 있어 출석·결석 칸 수로 따로 셉니다.
- **과제 이행률** (A·B·C): 항목 등급(A 잘함, B 보통, C 미흡(안 한 숙제 포함)) 점수(A 100, B 75, C 50)의 평균을 구간으로 다시 매긴 글자입니다. 숙제 완료(A만)와는 다른 값입니다. 숙제 평균 점수와 같은 점수표를 쓰지만, 기간 전체가 아니라 수업일 하루의 학생 한 명 숙제를 글자로 매긴 값이고 수업 기록에 저장됩니다. 90 이상 A, 60 이상 B, 그 아래 C(`LMS.ASSIGNMENT_BANDS`). v10에서 A–F를 세 등급으로 줄였고(숙제 체크는 B·C·D → B, E·F → C). 수업 등급은 체크에서 계산된 것이면 체크로 다시 계산하고, 직접 고른 것은 글자를 따라 바꿉니다(2026-10-31까지의 C는 그때도 가장 낮은 등급이라 C). 바뀐 행의 예전 글자는 `status_before_v10`·`assignment_before_v10`에 남아 있습니다. 수업 기록과 일일 보고서에 씁니다.

## 상담일지

- **상담일지** (`CounselingNotes` 행): 읽기·쓰기·목록·삭제와 후속 할 일 연동은 `src/11_Counseling.js`(`createCounseling`)만 합니다. 직접 만든 할 일 수정·삭제는 서비스 할 일 칸에 남습니다.

## 보강

- **보강 일정** (`MakeupSessions` 행): 만들기·수정·취소와 제목 규칙은 `src/12_Makeup.js`(`createMakeup`)만 합니다. 달력 이벤트 조합(정규+보강)은 `src/20_Calendar.js`(`createCalendar`)가 맡습니다.

## 학생·반

- **학생** (`Students` 행): 목록·조회·만들기·수정·퇴원·학년 진급·일괄 상태는 `src/17_Students.js`(`createStudents`)만 합니다. 배정 생명주기 훅은 계속 `src/02_Assignments.js`입니다.
- **반·구성원** (`Classes` 행과 날짜별 명단): 만들기·수정·종료·삭제·구성원은 `src/18_Classes.js`(`createClasses`)만 합니다. 배정·시험대비 연동 훅은 Assignments/ExamPeriods에 남습니다.
- **반 종류** (`Classes.class_type`, `LMS.CLASS_TYPES`): `정규`, `시험대비`, `특강` 세 가지입니다.
- **특강**: 며칠~몇 주 단기 반입니다. `start_date`·`end_date` 안에서만 수업하고(`classMeetsOnDate`), 배정은 **정규 배정**입니다. 정규 반과 **병행**하며, 시험대비 휴강·임시 배정 대상이 아닙니다.
- **시험대비 반(등록)**: 반 탭에서 `시험대비` 종류로 등록합니다. 시작·종료일이 필수이고, 만들 때 겹치는 열린 `ExamPeriods`가 있으면 거기에 연결하고 없으면 기간을 자동으로 만듭니다(`findOrCreateForDates`). 학생은 반 상세에서 **임시 편성**합니다.

## 보고서

- **일일·월간 보고서**: 생성·저장·일괄 생성·월간 상태 목록·반 월간 통계(`getClassStats`)는 `src/15_Reports.js`(`createReports`)만 합니다. 수업·숙제·상담 데이터는 lessons/homework/counseling 포트를 읽습니다.

## 확정 강의 계획·달력·설정·스키마·셸

- **확정 강의 계획** (`ClassPlans` 행의 get/list/save/delete): `src/19_ClassPlans.js`(`createClassPlans`)만 합니다. 초안·분할·적용·휴강은 계속 `src/06_Plans.js`입니다.
- **달력** (`getCalendar`): 정규 수업 이벤트와 보강 이벤트를 한 구간에 모아 주는 것은 `src/20_Calendar.js`(`createCalendar`)만 합니다.
  - 홈 달력(주간/월간)이 그리는 `getCalendarView(start, end)`(최대 42일)는 이 이벤트에 할 일과 학교 시험(재원생 학교만, 다일 구간은 날짜별로 펼침)을 더해 `src/05_Views.js`가 만듭니다.
- **설정** (`Settings` 행): 읽기·병합 저장·키 단위 저장은 `src/21_Settings.js`(`createSettings`)만 합니다.
- **스키마** (`ensureSchema` / `_Meta` 버전): 마이그레이션은 `src/22_Schema.js`(`createSchema`)만 합니다.
- **셸 부트스트랩·룩업**: `getShellBootstrap`·`getLookups`는 `src/23_Shell.js`(`createShell`)만 합니다.

## 할 일

- **할 일·하루 일정** (`Tasks` 행과 오늘 수업 할 일 목록): 직접 할 일 CRUD·하루 일정·수업 할 일 목록은 `src/16_Tasks.js`(`createTasks`)만 합니다. 상담 후속 할 일 행의 만들기·고치기는 `src/11_Counseling.js`에 남습니다.
- **할 일** (`Tasks` 행): 예정일이 있는 일 한 건입니다. 상태는 `예정`, `완료`, `취소`입니다.
  - **출처**(`source`): `manual`(직접 추가) 또는 `counseling`(상담일지의 후속 할 일). 값이 없는 행은 `manual`로 봅니다. (`LMS.taskSource`)
- **상담 후속 할 일 보호**: 상담일지에서 생긴 할 일은 할 일로는 고치거나 지울 수 없고 상담일지에서 바꿉니다. 서비스의 할 일 수정·삭제, AI 쓰기 동작, 오늘 화면의 수정 버튼이 모두 `LMS.isTaskEditable`(`LMS.assertTaskEditable`)을 씁니다. 상태(완료·취소)는 출처와 관계없이 바꿀 수 있습니다.
- **지난 할 일**: 예정일이 기준 날짜보다 앞인데 아직 `예정`인 할 일입니다. 오늘 화면은 오늘 날짜에서만 따로 모아 보여 줍니다. (`LMS.isTaskOverdue`)
- **할 일 행** (`LMS.taskItem`): 하루 일정과 오늘 화면이 받는 할 일 모양입니다. 학생·반 이름과 함께 `editable`(상담 후속 할 일 보호)과 `overdue`(지난 할 일)를 줍니다. 화면은 이 값만 봅니다.
- **홈 달력**: 오늘 화면 위의 주간/월간 달력(`CalendarPanel`)입니다. 칸의 수업·보강·할 일·시험은 `getCalendarView`에서 오고, 날짜를 누르면 아래 오늘 보드가 그 날짜로 바뀝니다. (`getTodayBoard`의 `week`는 이전 주간 띠용 필드로, 화면은 더 쓰지 않지만 MCP/에이전트용으로 남겨 둡니다.)

## AI 제안

- **제안** (`AgentProposals` 행): AI 비서 대화나 Claude 커넥터가 요청한 변경 묶음입니다. 만들 때는 저장하지 않고 승인 대기(`pending`)에 올립니다. AI 화면(비서·MCP)의 쓰기 턴 호출 경로는 `lib/ai-propose.js`입니다(`stageWrite`, `proposeAssistantTurn`, `proposeConnectorWrite`, `apply`, `reject`). 쓰기 미리보기(`previewAgentAction`)는 논리 쓰기당 한 번(`previewWrite` / `stageWrite` 또는 `proposeConnectorWrite`)이고, `propose`·`saveAgentTurn`은 붙은 preview를 다시 검사하지 않습니다. 트랜잭션·호출자 강제는 `lib/proposals.js`(`propose`, `apply`, `reject`)가 맡고, HTTP `/api/agent/apply`·`reject`도 그쪽을 직접 부릅니다.
  - 상태는 `pending`(승인 대기), `applied`(반영), `rejected`(거절), `failed`(실패)입니다. `pending`이 아닌 제안을 **처리된 제안**이라고 합니다.
  - **출처**(`source`): `assistant`(앱의 AI 비서 대화) 또는 `mcp`(Claude 커넥터). 이 값이 없는 예전 행은 `[Claude 커넥터]` 대화 제목으로 구분합니다.
- **반영**: 제안의 변경을 실행하고 다시 읽어 확인합니다. 제안마다 한 트랜잭션이라, 실패하면 그 제안의 변경만 되돌리고 `failed`와 실패 사유를 남깁니다. 여러 건은 오래된 제안부터 따로 반영합니다.
- **이미 처리됨**: 반영된 제안을 다시 반영하거나 거절된 제안을 다시 거절하면 그대로 돌려줍니다. 다른 처리된 제안은 `이미 처리된 제안입니다.`로 거부합니다. 이 규칙은 `src/07_Agent.js`의 한 곳에서만 판단합니다.
- **호출자**: 제안 interface를 부르는 쪽입니다. `APP_SESSION`(앱에 로그인한 강사)과 `MCP_CONNECTOR`(Claude 커넥터) 둘뿐입니다. 둘 다 제안을 만들 수 있고, **반영과 거절은 `APP_SESSION`만** 할 수 있습니다([ADR-0002](docs/adr/0002-approval-only-in-app.md)).

## 쓰기 모드

- **쓰기 모드** (`mcp_write_mode`): Claude 커넥터가 쓰기 도구를 쓸 수 있는지입니다. `read_only`(조회만)와 `proposal`(승인 대기 제안) 둘뿐입니다. 예전 값 `direct`, `claude_approve`는 DB를 고치지 않고 읽을 때 `proposal`로 보고, 그 밖의 값은 `read_only`로 봅니다(`LMS.normalizeMcpWriteMode`). 설정을 저장할 때의 규칙은 `LMS.mcpWriteModeToStore` 한 곳에 있습니다. 어느 모드도 바로 저장하지 않고, 승인은 앱에서만 합니다([ADR-0002](docs/adr/0002-approval-only-in-app.md)).
- **쓰기 정책**: 화면(`assistant` AI 비서, `mcp` Claude 커넥터)과 쓰기 모드를 받아 어떤 도구를 내놓는지, 모델에게 보이는 도구 설명, 승인 대기에 올린 뒤의 상태 문구, 지시문의 쓰기 규칙을 답합니다. 정책 값은 `lib/write-policy.js`(`writePolicy`)가 정하고, AI 비서·MCP는 `lib/ai-propose.js`를 통해 그 답을 씁니다. AI 비서는 모드가 없어 늘 `proposal`입니다.
  - 쓰기 도구 설명 앞의 `[승인 필요]`는 정책이 붙입니다. 쓰기 동작(`src/agent-actions/*`)의 설명에는 넣지 않습니다.

## AI 비서

- **AI 제공자**(provider): AI 비서 한 턴의 모델 대화를 맡는 adapter입니다. 턴(`system`, `history`, `message`)을 받아 `send` → `{ text, toolCalls, model }`와 `addToolResults`를 가진 대화를 돌려줍니다. 도구 실행, 제안 모으기, 시간 예산, 진행 이벤트는 `lib/agent.js`의 도구 루프가 맡고, 제공자는 요청 형식과 오류 문구만 압니다.
  - 실제 adapter는 Anthropic(`lib/agent-anthropic.js`)과 OpenAI 호환(OpenRouter, `lib/agent-openai.js`) 둘입니다. `ANTHROPIC_API_KEY`가 있으면 Anthropic, 없으면 OpenRouter입니다.
  - 도구 루프 테스트는 같은 자리에 가짜 제공자를 꽂고, 각 API의 요청 형식은 adapter 테스트에서만 확인합니다.

## 시험대비 기간

시험대비 기간(`ExamPeriods` 행)의 시험대비 반, 휴강 반, 복귀일은 `src/09_ExamPeriods.js`(`createExamPeriods`)만 답하고, `ExamPeriods` 행도 이 module만 고칩니다. 임시 배정(`StudentClasses` 행)은 반 배정 module(`src/02_Assignments.js`)만 씁니다. 임시 배정이나 그 기간의 정규 배정이 바뀌면 반 배정이 `onPlacementChanged`(복귀일 재계산 알림 port)로 알리고, createService가 두 module을 만든 뒤 그 알림을 `recomputeResume`에 연결합니다. 다니는 반/열린 정규 배정·반 구성원/수업 기록 대상은 합치지 않습니다([ADR-0001](docs/adr/0001-class-membership-two-concepts-two-rosters.md)).

- **편성(1차 경로)**: 반 탭에서 시험대비 반을 만들고, 반 상세에서 임시 편성(`addTempAssignments`)과 쉬는 정규 반(`setPeriodSuspendedClasses`)을 설정합니다. 기간 날짜·마감·반별 휴강 구간은 반 상세 학생 탭과 시험 화면의 기간 카드(`PeriodControls`)에서 바꾸고, 저장 전 영향은 `src/25_PeriodPreview.js`가 같은 명령을 복사본에 실행해 보여 줍니다. 기간 행은 반 생성 시 자동 연결됩니다. `createExamClasses` / `applyExamGroups`와 기간 상세 Planner 체크리스트는 호환·에이전트용으로 남고 화면 1차 경로가 아닙니다.
- **시험대비 반**: 반 종류가 `시험대비`이고 `exam_period_id`가 그 기간인 반입니다. 종료된 반도 포함합니다. (`classes`)
- **기간 자동 연결**: 같은 작업공간에서 날짜가 겹치고 마감·취소가 아닌 기간이 있으면 재사용하고, 없으면 `N월 시험대비` 제목으로 새로 만듭니다. (`findOrCreateForDates`)
- **기간 상태**: `예정`(시작 전), `진행 중`, `끝남`(날짜가 지났지만 마감 안 함), `마감`, `취소`입니다. (`state`)
- **휴강 반**: 기간 동안 쉬는 **정규** 반(`suspended_class_ids`)입니다. 한꺼번에 쉬고, 학생은 각자 돌아옵니다. 특강은 휴강·복귀 대상이 아니며, 기간 중에도 자기 날짜 구간에서 수업합니다.
- **마지막 휴강일**: 휴강 반에서 빠진 학생 중 가장 먼저 끝나는 임시 배정의 마지막 날입니다. 빠진 학생이 없거나 그날이 기간 끝 이후면 기간 마지막 날입니다. 저장값은 `class_resume_dates`입니다. (`lastSuspendedDay`)
- **직접 정한 휴강 구간**: 강사가 반별로 정한 휴강 날짜(`class_windows`, 여러 구간 가능)입니다. 있으면 학생 복귀일 계산보다 우선하고, 지우면 다시 학생 복귀에 맞춥니다. 실제로 쉬는 날은 `LMS.classSuspendedRanges` 한 곳에서만 계산합니다. (`setClassWindows`)
- **마감 / 마감 취소**: 마감하면 시험대비 반을 종료하고 임시 배정을 끝내, `closed_on`부터 정규 반이 수업합니다. 지난 휴강일은 그대로 남습니다. 마감 취소는 마감이 끝낸 반(`closed_class_ids`)과 배정(`reopen_end_date`)만 되돌립니다. `closed_on`이 없는 예전 마감은 종료일까지 휴강이 유지됩니다. (`close`, `reopen`)
  - 빠진 학생은 그 반에서 임시 배정된 학생과, 기간 중 그 반을 정규로 다니는 임시 배정 학생입니다.
- **복귀일**: 휴강 반이 다시 수업하는 날로, 마지막 휴강일 다음 날입니다. 반 목록, 반 개요, 오늘 화면, 기간 상세가 모두 이 값을 씁니다. (`resumeDate`)
- **복귀 학생**: 학생은 임시 배정이 끝난 다음 날 원래 반으로 돌아옵니다. 날짜별로 묶어 보여 줍니다. (`returns`)
- **시험 마지막 날 제안**: 편성 화면이 학생의 임시 배정 마지막 날로 제안하는 날입니다. 기간과 겹치고 학년도·학기·시험 종류가 맞는 그 학교·학년 시험 중 가장 이른 시험의 마지막 날입니다. (`schoolExamLastDay`)

## 학교 시험 일정

학교 시험 일정(`SchoolExams` 행)의 입력 검사, D-day, 다가오는 시험 고르기는 `src/04_SchoolExams.js`(`LMS.schoolExams`)만 합니다. 행 저장·일괄 저장·삭제는 같은 파일의 `createSchoolExamWrites`가 맡습니다.

- **D-day 기준일**: 수학 시험일이 있으면 그날, 없으면 시험 시작일입니다. 복귀일(시험대비 기간)은 이와 달리 시험 마지막 날을 씁니다.
- **시험 중**: 오늘이 시험 시작일부터 마지막 날 사이입니다. D-day 기준일 당일만 `D-day`로, 나머지 날은 `시험 중`으로 표시합니다.
- **다가오는 시험**: 아직 끝나지 않았고, 시험 중이거나 D-day 기준일이 기간(예: 60일) 안에 드는 시험입니다. 순서는 D-day 기준일 → 시작일 → 학교 → ID입니다. 학생의 **다음 시험**은 그 학교·학년의 첫 번째 다가오는 시험입니다. (`upcoming`, `nextByKey`)
- **시험 view**: 화면·조회·AI 도구가 함께 쓰는 시험 모양입니다. 저장된 행에 `label`, `d_day`, `in_progress`, `d_day_label`, `d_day_tone`, `math_label`을 더합니다. (`view`)
- **D-day 색** (`d_day_tone`): 시험 중이면 `danger`, 지난 시험은 `muted`, D-7 이내 `danger`, D-21 이내 `amber`, 그 밖은 없음입니다. 화면은 이 값을 그대로 그리고 다시 계산하지 않습니다.

## Claude 커넥터 인증

- **서명 용도**: 서명한 값(로그인 쿠키, OAuth 클라이언트 ID, 인가 코드, 액세스·갱신 토큰, 기기 쿠키)이 무엇에 쓰이는지입니다. `session`, `client`, `code`, `token`, `device`, `pending`(2단계 인증 대기) 여섯이고, 용도마다 `AUTH_SECRET`에서 HKDF로 만든 다른 키로 서명합니다. 한 용도로 만든 값은 다른 용도로 통과하지 않습니다. 서명·검사는 `lib/signing.js`(`sign`, `unsign`)만 합니다.
  - **암호화 용도**: 서명이 아니라 내용을 숨겨야 하는 값(2단계 인증 시크릿, `totp`)은 `seal`/`unseal`로 AES-256-GCM 암호화합니다. 키는 같은 `AUTH_SECRET`에서 다른 HKDF 솔트로 만들어 서명 키와 겹치지 않습니다.
  - **옛 키**: 용도별 키 전에는 `AUTH_SECRET` 자체로 서명했습니다. 이렇게 서명된 값도 통과시켜서 배포 뒤에 다시 로그인하거나 커넥터를 다시 연결하지 않아도 됩니다. 쿠키·토큰·코드는 원래 만료 시각에 끝나고, 클라이언트 ID는 만료가 없습니다.
- **커넥터 연결** (`OAuthGrants` 행): 동의 화면에서 허용 한 번으로 생기는 연결입니다. 그 인가 코드와, 그 코드에서 이어지는 모든 액세스·갱신 토큰이 같은 연결 ID(`gid`, 인가 코드의 `jti`)를 가집니다. 갱신할 때마다 만료를 새 갱신 토큰의 만료로 미룹니다. 설정 화면에서 연결마다 끊을 수 있습니다.
  - 계정 도입 전에 발급된 토큰과 코드는 `uid`·`wid`나 `gid`가 없어 통과하지 않습니다. 다시 연결해야 합니다.
- **연결 끊기(전체)**: 설정 `mcp_token_version`을 올려 지금까지의 모든 연결, 토큰, 코드를 무효로 합니다. 연결 목록도 비워집니다.
- **재사용 감지**: 이미 쓴 인가 코드나 갱신 토큰이 다시 오면 도난이나 재전송으로 보고 그 연결을 끊습니다. 판단은 `lib/oauth.js`의 한 트랜잭션에서 합니다.

## 계정과 로그인

브라우저 로그인·세션 확인·기기 인식·시도 제한 칸의 호출 경로는 `lib/identity.js`입니다(`authenticateBrowser`, `acceptInviteAndSignIn`, `getSession`, `completeSignIn`, `knownDevice`, `loadSessionUser`, `loadGrantUser`). 쿠키·세션 원시 동작은 `lib/auth.js`, 칸 카운터는 `lib/login-limit.js`, 계정 행·비밀번호는 `lib/accounts.js`, HMAC은 `lib/signing.js`, 커넥터 토큰 발급은 `lib/oauth.js`가 맡습니다(커넥터의 사용자·`token_version` 검사는 같은 `loadGrantUser`).

- **세션 버전** (`lms.users.session_version`): 로그인 쿠키에 담기는 그 사람의 번호입니다. 로그아웃, 비밀번호 변경·재설정, 계정 비활성화 때 올라가고, 번호가 다른 쿠키는 모든 기기에서 통과하지 않습니다.
- **토큰 버전** (`lms.users.token_version`): Claude 커넥터의 코드와 토큰에 담기는 그 사람의 번호입니다(`uv`). 비밀번호 변경·재설정과 계정 비활성화 때만 올라갑니다. 로그아웃으로는 올라가지 않아서 커넥터는 유지됩니다. 작업공간의 `mcp_token_version`(연결 끊기(전체))과는 다른 값입니다.
- **기기 쿠키** (`lms_device`): 이 브라우저가 어떤 이메일로 로그인한 적이 있다는 서명된 표시입니다(1년, 이메일은 해시로만). 로그인과 초대·재설정 링크 수락 때 남기고 로그아웃해도 지우지 않습니다. 남길 때의 토큰 버전이 함께 담겨, 비밀번호 변경·재설정이나 계정 비활성화 뒤에는 예전 쿠키가 기기로 인정되지 않습니다. 그 자체로는 로그인되지 않습니다.
- **기기 id**: 기기 쿠키 값의 해시입니다. 브라우저마다 다릅니다. (`knownDevice`)
- **로그인 시도 제한의 칸**(bucket): 15분 동안 시도를 세는 단위입니다. 처음 보는 브라우저는 IP(5회) → 이메일(10회) → 전체(50회) 순서로, 기기 쿠키가 그 이메일과 지금 토큰 버전에 맞는 브라우저는 기기 id(10회) → 전체로 셉니다. 맞는 비밀번호는 자기가 센 한 번(IP)이나 칸 전체(이메일, 기기)를 지웁니다. 횟수는 `lms.login_attempts`에 있고, 표가 없으면 로그인을 거절합니다. (`authenticateBrowser` → `lib/login-limit.js`)
