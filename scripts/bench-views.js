// How the busiest screens scale with stored data. Run by hand: `node scripts/bench-views.js`.
// Builds made-up workspaces of growing size in memory (two lessons a week per class, two homework
// items a lesson) and times the service calls behind 오늘, the lesson recorder and the class pages.
// Server-side work only: reading the tables from Postgres and writing them back is not included.
const path = require('node:path');
const LMS = require(path.join(__dirname, '..', 'src', '01_Service.js'));
const { createMemoryStore } = require(path.join(__dirname, '..', 'tests', 'memory-store.js'));

const TODAY = '2026-12-23';
const SIZES = [
  { years: 0.25, classes: 4, perClass: 10 },
  { years: 1, classes: 6, perClass: 12 },
  { years: 2, classes: 8, perClass: 15 },
  { years: 4, classes: 10, perClass: 15 }
];

function build({ years, classes: classCount, perClass }) {
  const seed = createMemoryStore({ today: TODAY, now: TODAY + 'T18:00:00' });
  const api = LMS.createService(seed);
  api.ensureSchema();
  const classes = [];
  for (let c = 0; c < classCount; c++) {
    const cls = api.createClass({ class_name: '반' + c, grade: '중2', weekday: '월/수', start_time: '18:00', end_time: '20:00' });
    const students = [];
    for (let s = 0; s < perClass; s++) {
      students.push(api.createStudent({ name: '학생' + c + '_' + s, class_id: cls.class_id, enrollment_date: '2024-01-01' }));
    }
    classes.push({ cls, students });
  }
  // Rows are written directly (as saveTodaySession stores them) so that years of data build in seconds.
  const lessons = [];
  const sessions = [];
  const items = [];
  const checks = [];
  const end = Date.UTC(2026, 11, 21);
  for (let t = end - years * 365 * 86400000; t <= end; t += 86400000) {
    const day = new Date(t);
    if (day.getUTCDay() !== 1 && day.getUTCDay() !== 3) continue;
    const date = day.toISOString().slice(0, 10);
    classes.forEach(({ cls, students }) => {
      sessions.push({ session_id: 'SES_' + (sessions.length + 1), lesson_date: date, class_id: cls.class_id, progress: '3단원 일차함수 그래프 45~52쪽', content: '개념 설명 후 유형 문제 풀이', test_title: '확인 테스트', test_max_score: 20, test_difficulty: '중', test_scope: '2단원', class_notice: '', memo: '', created_at: date, updated_at: date });
      const given = ['쎈 80~83쪽', '오답 정리'].map((title, k) => ({ item_id: 'HWI_' + (items.length + k + 1), lesson_date: date, class_id: cls.class_id, title, text: title, sort_order: k, student_id: '', book_id: '', book_name: '', created_at: date, updated_at: date }));
      items.push(...given);
      students.forEach((s) => {
        lessons.push({ lesson_id: 'LES_' + (lessons.length + 1), lesson_date: date, student_id: s.student_id, class_id: cls.class_id, attendance: '출석', test_status: '실시', test_score: 16, test_max_score: 20, test_difficulty: '중', test_scope: '2단원', assignment_completion: 'A', concentration: 'B', progress: '3단원 일차함수 그래프 45~52쪽', homework: '쎈 80~83쪽\n오답 정리', special_note: '계산 실수가 줄었습니다.', student_notice: '', homework_replace_class: '', created_at: date + 'T20:00:00', updated_at: date + 'T20:00:00' });
        given.forEach((it) => checks.push({ check_id: 'HWC_' + (checks.length + 1), item_id: it.item_id, student_id: s.student_id, status: 'A', created_at: date, updated_at: date }));
      });
    });
  }
  const next = { LES: lessons.length + 1, SES: sessions.length + 1, HWI: items.length + 1, HWC: checks.length + 1 };
  // Like the Postgres store (lib/store.js createPgStore): tables are handed over without copying.
  const tables = {};
  Object.keys(LMS.TABLES).forEach((name) => { tables[name] = seed.readTable(name); });
  Object.assign(tables, { Lessons: lessons, ClassSessions: sessions, HomeworkItems: items, HomeworkChecks: checks });
  tables._Meta = tables._Meta.map((m) => (next[m.prefix] ? { ...m, next_seq: next[m.prefix] } : m));
  const store = {
    readTable: (name) => tables[name] || [],
    writeTable: (name, rows) => { tables[name] = rows || []; },
    now: () => TODAY + 'T18:00:00',
    today: () => TODAY,
    transaction: (fn) => fn()
  };
  return { store, tables, classes };
}

function ms(fn, runs = 3) {
  let best = Infinity;
  for (let i = 0; i < runs; i++) {
    const start = process.hrtime.bigint();
    fn();
    best = Math.min(best, Number(process.hrtime.bigint() - start) / 1e6);
  }
  return Math.round(best) + 'ms';
}

SIZES.forEach((size) => {
  const { store, tables, classes } = build(size);
  const service = () => LMS.createService(store);
  const cls = classes[0].cls;
  const student = classes[0].students[0];
  const bytes = Object.keys(tables).reduce((sum, name) => sum + Buffer.byteLength(JSON.stringify(tables[name])), 0);
  const day = service().getTodayClassSession(TODAY, cls.class_id);
  const payload = {
    lesson_date: TODAY,
    class_id: cls.class_id,
    session: { progress: '진도' },
    prior: day.prior_homework ? {
      assigned_date: day.prior_homework.assigned_date,
      checks: day.students.flatMap((s) => day.prior_homework.items.map((it) => ({ item_id: it.item_id, student_id: s.student_id, status: 'A' })))
    } : null,
    homework_items: [{ title: '숙제' }],
    students: day.students.map((s) => ({ student_id: s.student_id, attendance: '출석', concentration: 'A' }))
  };
  const times = {
    getTodayBoard: ms(() => service().getTodayBoard(TODAY)),
    getTodayClassSession: ms(() => service().getTodayClassSession(TODAY, cls.class_id)),
    saveTodaySession: ms(() => service().saveTodaySession(payload), 1),
    getClassOverview: ms(() => service().getClassOverview(cls.class_id)),
    getClassHomeworkLog: ms(() => service().getClassHomeworkLog(cls.class_id, {})),
    getStudentOverview: ms(() => service().getStudentOverview(student.student_id)),
    getStudentList: ms(() => service().getStudentList({}))
  };
  console.log(`\n${size.years}년 · 반 ${size.classes}개 · 학생 ${size.classes * size.perClass}명 · 전체 ${(bytes / 1e6).toFixed(1)}MB (수업 기록 ${tables.Lessons.length}행, 숙제 확인 ${tables.HomeworkChecks.length}행)`);
  Object.keys(times).forEach((name) => console.log('  ' + name.padEnd(22) + times[name]));
});
