import LMS from '../src/00_Core.js';

/**
 * The lesson record form (수업 기록): getTodayClassSession → form state → saveTodaySession payload.
 * No React here, so tests/lesson-form.test.js runs the round trip against the real service.
 */

export const NO_BOOK = { book_id: '', name: '교재 외' };

/** Stored homework items as form lines. */
export function homeworkLines(items) {
  return (items || []).map((it) => ({ item_id: it.item_id || '', book_id: it.book_id || '', text: it.text || it.title || '' }));
}

/** Lines to save, without blank ones, in textbook order with 교재 외 last. */
export function homeworkPayload(lines, books) {
  return [...books, NO_BOOK].flatMap((b) => lines.filter((h) => h.book_id === b.book_id && h.text.trim())
    .map((h) => ({ item_id: h.item_id, book_id: h.book_id, text: h.text.trim() })));
}

/** The boxes as the list the server stores, in the order shown. Blank ones are left out. */
function bookEntries(ses, books) {
  return LMS.bookProgressList(books.map((b) => ({ book_id: b.book_id, name: b.name, text: ses.book_texts[b.book_id] })));
}

/**
 * Progress part of the form. One box per textbook when the class uses several that day; a record
 * already written as one text stays one text, so opening and saving it changes nothing.
 * @param {object} d getTodayClassSession result
 */
export function initialProgress(d) {
  const ses = d.session || {};
  const books = d.progress_books || [];
  const stored = ses.book_progress || [];
  // No record yet → start from today's plan so the usual case is just a confirm.
  const usePlan = !ses.progress && !d.recorded_count && !!d.daily_plan;
  const planTitle = usePlan ? d.daily_plan.title || '' : '';
  const planByBook = usePlan && books.some((b) => b.plan);
  const byBook = stored.length > 0 || (books.length > 1 && !ses.progress && (planByBook || !planTitle));
  const storedText = (id) => (stored.find((p) => p.book_id === id) || {}).text || '';
  return {
    by_book: byBook,
    progress: byBook ? '' : ses.progress || planTitle,
    book_texts: byBook ? Object.fromEntries(books.map((b) => [b.book_id, storedText(b.book_id) || (planByBook ? b.plan : '')])) : {}
  };
}

/** The class progress as one line, the same text the server derives. */
export function progressText(ses, books) {
  return ses.by_book ? LMS.bookProgressText(bookEntries(ses, books)) : ses.progress;
}

/** What saveTodaySession takes: the per-textbook list, or one text. */
export function progressPayload(ses, books) {
  if (!ses.by_book) return { progress: ses.progress, book_progress: [] };
  return { book_progress: bookEntries(ses, books).map((p) => ({ book_id: p.book_id, text: p.text })) };
}

/** Items of the last lesson one student is graded on: the class's plus their own, or only their own. */
export function priorItemsForStudent(prior, studentId) {
  if (!prior) return [];
  const personal = (prior.personal_items_by_student && prior.personal_items_by_student[studentId]) || [];
  const classItems = (prior.items || []).filter((it) => it.item_id);
  const replace = !!(prior.replace_by_student && prior.replace_by_student[studentId]);
  const list = replace ? personal : classItems.concat(personal);
  return list.filter((it) => it.item_id);
}

export function anyPriorReady(d) {
  const prior = d.prior_homework;
  if (!prior) return false;
  return d.students.some((s) => priorItemsForStudent(prior, s.student_id).length > 0);
}

/** Build the editable form state from getTodayClassSession. */
export function initialForm(d) {
  const ses = d.session || {};
  const anyTest = d.students.some((s) => s.lesson && s.lesson.test_status === '실시');
  const prior = d.prior_homework;
  const priorReady = anyPriorReady(d);
  const todayPersonal = (d.today_homework && d.today_homework.personal_items_by_student) || {};
  const todayReplace = (d.today_homework && d.today_homework.replace_by_student) || {};
  return {
    session: {
      ...initialProgress(d),
      content: ses.content || '',
      test_on: !!(ses.test_title || ses.test_max_score || ses.test_scope || anyTest),
      test_title: ses.test_title || '',
      test_max_score: ses.test_max_score === null || ses.test_max_score === undefined ? '' : String(ses.test_max_score),
      test_difficulty: ses.test_difficulty || '',
      test_scope: ses.test_scope || '',
      class_notice: ses.class_notice || d.class_notice || '',
      memo: ses.memo || ''
    },
    // Nothing graded for this student yet → start every item at A. Other students' grades stay put.
    // A student who was 결석 the day it was given starts ungraded: they may not have the homework.
    checks: priorReady ? Object.fromEntries(d.students.map((s) => {
      const items = priorItemsForStudent(prior, s.student_id);
      const stored = (prior.checks_by_student && prior.checks_by_student[s.student_id]) || {};
      const any = items.some((it) => stored[it.item_id]);
      const start = prior.absent_on_assigned && prior.absent_on_assigned[s.student_id] ? '' : 'A';
      return [s.student_id, Object.fromEntries(items.map((it) => [it.item_id, any ? (stored[it.item_id] || '') : start]))];
    })) : {},
    homework: homeworkLines(d.today_homework && d.today_homework.items),
    plan_done: d.daily_plan ? d.daily_plan.done_status || '' : '',
    students: Object.fromEntries(d.students.map((s) => {
      const l = s.lesson || {};
      return [s.student_id, {
        attendance: l.attendance || '출석',
        test_score: l.test_status === '실시' && l.test_score !== '' && l.test_score !== null ? String(l.test_score) : '',
        concentration: l.concentration && l.concentration !== 'ABSENT' ? l.concentration : '',
        // With prior homework the grade follows the checks unless the teacher picks one.
        assignment_manual: priorReady || LMS.isAbsentMark(l.assignment_completion) ? '' : (l.assignment_completion || ''),
        special_note: l.special_note || '',
        student_notice: l.student_notice || '',
        homework_replace_class: !!(todayReplace[s.student_id] || l.homework_replace_class === 'Y'),
        personal_homework: homeworkLines(todayPersonal[s.student_id]),
        // One-text own progress; a student with 개별 교재 writes per book instead (own_books).
        progress_own: l.progress_own === 'Y' && !LMS.bookProgressList(l.own_book_progress).length,
        own_progress: l.progress_own === 'Y' && !LMS.bookProgressList(l.own_book_progress).length ? l.progress || '' : '',
        own_books: Object.fromEntries((s.own_books || []).map((b) => [b.book_id,
          (LMS.bookProgressList(l.own_book_progress).find((p) => p.book_id === b.book_id) || {}).text || ''])),
        test_own: l.test_own === 'Y',
        class_test_score: '',
        own_test_title: l.test_own === 'Y' ? l.test_title || '' : '',
        own_test_max: l.test_own === 'Y' && l.test_max_score !== null && l.test_max_score !== undefined ? String(l.test_max_score) : '',
        own_test_difficulty: l.test_own === 'Y' ? l.test_difficulty || '' : ''
      }];
    }))
  };
}

/** Books a student's own homework may use: the class's, then their 개별 교재. */
export function personalBooks(d, st) {
  return [...(d.homework_books || []), ...(st.own_homework_books || [])];
}

/** This student sat a different paper today and has a score on it. */
export function ownTested(ses, v) {
  return ses.test_on && v.test_own && v.attendance !== '결석' && String(v.test_score).trim() !== '';
}

/**
 * What saveTodaySession takes. Only the students the form has are sent: one added to the class
 * after the form was built waits for the next load.
 */
export function savePayload(d, form) {
  const s = form.session;
  const progressBooks = d.progress_books || [];
  const classProgress = progressText(s, progressBooks).trim();
  const prior = d.prior_homework;
  const students = d.students.filter((st) => form.students[st.student_id]);
  return {
    lesson_date: d.date,
    class_id: d.class.class_id,
    session: {
      ...progressPayload(s, progressBooks), content: s.content, class_notice: s.class_notice, memo: s.memo,
      test_title: s.test_on ? s.test_title : '', test_max_score: s.test_on ? s.test_max_score : '', test_difficulty: s.test_on ? s.test_difficulty : '',
      test_scope: s.test_on ? s.test_scope : ''
    },
    prior: anyPriorReady(d) ? {
      assigned_date: prior.assigned_date,
      checks: students.flatMap((st) => priorItemsForStudent(prior, st.student_id).map((it) => ({
        item_id: it.item_id,
        student_id: st.student_id,
        status: (form.checks[st.student_id] || {})[it.item_id] || ''
      })))
    } : null,
    homework_items: homeworkPayload(form.homework, d.homework_books || []),
    ...(d.daily_plan ? { plan_done_status: form.plan_done } : {}),
    students: students.map((st) => {
      const v = form.students[st.student_id];
      const tested = s.test_on && v.attendance !== '결석' && String(v.test_score).trim() !== '';
      const own = v.progress_own && v.own_progress.trim() !== '' && v.own_progress.trim() !== classProgress;
      return {
        ...(own ? { progress_own: 'Y', progress: v.own_progress.trim() } : { progress_own: '' }),
        ...(ownTested(s, v) ? {
          test_own: 'Y',
          test_title: v.own_test_title.trim(),
          test_max_score: v.own_test_max,
          test_difficulty: v.own_test_difficulty
        } : { test_own: '' }),
        student_id: st.student_id,
        attendance: v.attendance,
        test_status: tested ? '실시' : '미실시',
        test_score: tested ? v.test_score : '',
        concentration: v.concentration,
        assignment_completion: v.assignment_manual,
        special_note: v.special_note,
        student_notice: v.student_notice,
        homework_replace_class: v.homework_replace_class ? 'Y' : '',
        personal_homework: homeworkPayload(v.personal_homework, personalBooks(d, st)),
        ...((st.own_books || []).length ? {
          own_book_progress: st.own_books.map((b) => ({ book_id: b.book_id, text: (v.own_books[b.book_id] || '').trim() }))
        } : {})
      };
    })
  };
}
