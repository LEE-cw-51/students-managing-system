'use client';

import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { useCallback, useEffect, useRef, useState } from 'react';
import LMS from '../../../src/00_Core.js';
import { Async, EmptyState } from '@/components/ui/Feedback';
import { useToast } from '@/components/ui/Toast';
import { useConfirm } from '@/components/ui/ConfirmDialog';
import Badges from '@/components/domain/Badges';
import ClassProgressField, { initialProgress, progressPayload, progressText } from './ClassProgressField';
import { HomeworkGroup, HomeworkSection, PersonalHomework, homeworkLines, homeworkPayload } from './HomeworkFields';
import DailyReportsModal from './DailyReportsModal';
import CancelDayDialog from '@/components/domain/class/CancelDayDialog';
import { api, useApi } from '@/lib/client-api';
import { formatDate, relativeDay, shortDate, timeSpan } from '@/lib/format';

const CONC = ['A', 'B', 'C', 'D'];
const ASSIGN = LMS.ASSIGNMENT;

function GradeSelect({ value, label, onChange }) {
  return (
    <select className="grade-select" aria-label={label} value={value || ''} onChange={(e) => onChange(e.target.value)}>
      <option value="">-</option>
      {ASSIGN.map((g) => <option key={g} value={g}>{g}</option>)}
    </select>
  );
}
const PLAN_DONE = ['완료', '일부', '못 함'];

function Chips({ value, options, onChange, label, disabled, nav }) {
  return (
    <div className="chips" role="group" aria-label={label} data-nav={nav}>
      {options.map((o) => (
        <button key={o} type="button" className="chip" aria-pressed={value === o} disabled={disabled}
          onClick={() => onChange(value === o ? '' : o)}>{o}</button>
      ))}
    </div>
  );
}

/** Number for a plain decimal like "8" or "8.5"; NaN for blanks and malformed input such as "8.5.5". */
function toNumber(v) {
  const t = String(v).trim();
  return /^\d+(\.\d+)?$/.test(t) ? Number(t) : NaN;
}

/**
 * Progress boxes of a student's own textbooks (개별 교재). Unit titles are offered as suggestions, the
 * first unfinished one as the hint; the last recorded progress can be copied in.
 */
function OwnBookProgress({ student, texts, onChange }) {
  const withClass = student.class_books_too === 'Y';
  return (
    <div className="sr-field sr-progress sr-own-books" role="group" aria-label={`${student.name} 개별 교재 진도`}>
      <span className="sr-label">개별 교재</span>
      <div className="stack-sm" style={{ flex: 1 }}>
        {student.own_books.map((b) => {
          const listId = `own-units-${student.student_id}-${b.book_id}`;
          const next = (b.units || []).find((u) => !u.completed);
          const text = texts[b.book_id] || '';
          return (
            <div key={b.book_id} className="stack-sm">
              <div className="cluster" style={{ flexWrap: 'nowrap' }}>
                <span className="muted" style={{ minWidth: 72 }}>{b.name}</span>
                <input value={text} list={(b.units || []).length ? listId : undefined} aria-label={`${student.name} ${b.name} 진도`}
                  placeholder={next ? `예: ${next.title}` : '오늘 안 나갔으면 비워 두세요'} onChange={(e) => onChange(b.book_id, e.target.value)} />
                {(b.units || []).length ? (
                  <datalist id={listId}>{b.units.map((u) => <option key={u.unit_id} value={u.title} />)}</datalist>
                ) : null}
              </div>
              {b.last ? (
                <span className="hint">지난 수업({shortDate(b.last.date)}): {b.last.text}{' '}
                  {!text ? <button type="button" className="link-btn" aria-label={`${b.name} 지난 진도 그대로 가져오기`} onClick={() => onChange(b.book_id, b.last.text)}>그대로 가져오기</button> : null}
                </span>
              ) : null}
            </div>
          );
        })}
        <span className="hint">{withClass ? '반 진도와 함께 기록합니다.' : '적은 날은 반 진도 대신 이 진도로 기록합니다.'}</span>
      </div>
    </div>
  );
}

function priorItemsForStudent(prior, studentId) {
  if (!prior) return [];
  const personal = (prior.personal_items_by_student && prior.personal_items_by_student[studentId]) || [];
  const classItems = (prior.items || []).filter((it) => it.item_id);
  const replace = !!(prior.replace_by_student && prior.replace_by_student[studentId]);
  const list = replace ? personal : classItems.concat(personal);
  return list.filter((it) => it.item_id);
}

function anyPriorReady(d) {
  const prior = d.prior_homework;
  if (!prior) return false;
  return d.students.some((s) => priorItemsForStudent(prior, s.student_id).length > 0);
}

/** Build the editable form state from getTodayClassSession. */
function initialForm(d) {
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

function useUnsavedGuard(dirty, confirm) {
  const router = useRouter();
  useEffect(() => {
    if (!dirty) return undefined;
    const onBeforeUnload = (e) => {
      e.preventDefault();
      e.returnValue = '';
    };
    // Links can't wait for the in-app dialog, so the click is held and replayed once confirmed.
    const onClick = (e) => {
      if (e.button !== 0 || e.metaKey || e.ctrlKey || e.shiftKey || e.altKey) return;
      const a = e.target.closest && e.target.closest('a[href]');
      const href = a ? a.getAttribute('href') || '' : '';
      if (!a || a.target === '_blank' || a.hasAttribute('download') || !href || href.startsWith('#') || href.startsWith('tel:') || href.startsWith('mailto:')) return;
      const url = new URL(a.href, window.location.href);
      if (url.origin !== window.location.origin) return;
      e.preventDefault();
      e.stopPropagation();
      confirm({
        title: '저장하지 않은 수업 기록',
        message: '저장하지 않은 수업 기록이 있습니다. 이 화면을 떠날까요?',
        confirmLabel: '저장하지 않고 떠나기',
        danger: true
      }).then((ok) => {
        if (ok) router.push(url.pathname + url.search + url.hash);
      });
    };
    window.addEventListener('beforeunload', onBeforeUnload);
    document.addEventListener('click', onClick, true);
    return () => {
      window.removeEventListener('beforeunload', onBeforeUnload);
      document.removeEventListener('click', onClick, true);
    };
  }, [dirty, confirm, router]);
}

/** ↑↓ from a field in one student row lands on the same field in the next row. */
function focusRowField(row, nav, label) {
  const zone = nav ? row.querySelector(`[data-nav="${nav}"]`) : null;
  const items = zone ? (zone.matches('input') ? [zone] : [...zone.querySelectorAll('button, input')]) : [];
  const enabled = items.filter((el) => !el.disabled);
  const el = enabled.find((x) => label && x.textContent === label)
    || enabled.find((x) => x.getAttribute('aria-pressed') === 'true')
    || enabled[0]
    || row.querySelector('.sr-name a');
  if (!el) return;
  el.focus({ preventScroll: true });
  el.scrollIntoView({ block: 'nearest' });
}

function onStudentRowsKey(e) {
  if ((e.key !== 'ArrowDown' && e.key !== 'ArrowUp') || e.altKey || e.ctrlKey || e.metaKey || e.shiftKey) return;
  if (e.target.tagName === 'SELECT' || e.target.tagName === 'TEXTAREA') return;
  const row = e.target.closest('.student-row');
  if (!row) return;
  const rows = [...e.currentTarget.querySelectorAll('.student-row')];
  const next = rows[rows.indexOf(row) + (e.key === 'ArrowDown' ? 1 : -1)];
  if (!next) return;
  e.preventDefault();
  const zone = e.target.closest('[data-nav]');
  focusRowField(next, zone && zone.dataset.nav, e.target.tagName === 'BUTTON' ? e.target.textContent : '');
}

function Editor({ data, onSaved, onGoDate, onGuard }) {
  const toast = useToast();
  const confirm = useConfirm();
  const [form, setForm] = useState(() => initialForm(data));
  const [baseline, setBaseline] = useState(() => JSON.stringify(initialForm(data)));
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState('');
  const [savedOnce, setSavedOnce] = useState(false);
  const [reports, setReports] = useState(false);
  const [cancelling, setCancelling] = useState(false);
  const [commonOpen, setCommonOpen] = useState(() => !data.recorded_count);
  const [priorOpen, setPriorOpen] = useState(true);
  const dirty = JSON.stringify(form) !== baseline;
  useUnsavedGuard(dirty, confirm);

  // Anything that reloads `data` rebuilds the form below, so ask before throwing edits away.
  const discardOk = async () => !dirty || confirm({
    title: '저장하지 않은 수업 기록',
    message: '저장하지 않은 수업 기록이 있습니다. 계속하면 입력한 내용이 사라집니다.',
    confirmLabel: '버리고 계속',
    danger: true
  });
  const discardRef = useRef(discardOk);
  discardRef.current = discardOk;
  useEffect(() => {
    if (!onGuard) return undefined;
    onGuard(() => discardRef.current());
    return () => onGuard(null);
  }, [onGuard]);

  useEffect(() => {
    const next = initialForm(data);
    setForm(next);
    setBaseline(JSON.stringify(next));
  }, [data]);

  const cls = data.class;
  const prior = data.prior_homework;
  const priorClassItems = (prior && prior.items ? prior.items : []).filter((it) => it.item_id);
  const hasPriorHomework = anyPriorReady(data);
  const setSession = (key, v) => setForm((f) => ({ ...f, session: { ...f.session, [key]: v } }));
  const progressBooks = data.progress_books || [];
  const classProgress = progressText(form.session, progressBooks).trim();
  const setStudent = (id, key, v) => setForm((f) => ({ ...f, students: { ...f.students, [id]: { ...f.students[id], [key]: v } } }));
  const setOwnProgress = (id, on) => setForm((f) => ({
    ...f,
    students: { ...f.students, [id]: { ...f.students[id], progress_own: on, own_progress: on ? classProgress : '' } }
  }));
  const setOwnTest = (id, on) => setForm((f) => {
    const v = f.students[id];
    // A score typed against the other paper's max would be wrong on this one; the class score is kept aside.
    const score = on ? { test_score: '', class_test_score: v.test_score } : { test_score: v.class_test_score, class_test_score: '' };
    return {
      ...f,
      students: { ...f.students, [id]: { ...v, ...score, test_own: on, own_test_title: '', own_test_max: '', own_test_difficulty: '' } }
    };
  });
  const clearErrorFor = (name) => setError((e) => (e.startsWith(`${name} 학생 `) ? '' : e));
  const clearClassMaxError = () => setError((e) => (e.startsWith('테스트 만점') ? '' : e));
  const setCheck = (sid, itemId, grade) => setForm((f) => ({ ...f, checks: { ...f.checks, [sid]: { ...f.checks[sid], [itemId]: grade } } }));
  const setAllChecks = (sid, grade) => setForm((f) => ({
    ...f,
    checks: Object.fromEntries(Object.entries(f.checks).map(([id, m]) => {
      if (sid !== null && sid !== id) return [id, m];
      // 결석 students are not graded today; their cells are locked.
      if (f.students[id] && f.students[id].attendance === '결석') return [id, m];
      const items = priorItemsForStudent(prior, id);
      return [id, Object.fromEntries(items.map((it) => [it.item_id, grade]))];
    }))
  }));

  const autoGrade = useCallback((sid) => {
    const items = priorItemsForStudent(prior, sid);
    if (!items.length) return '';
    const m = form.checks[sid] || {};
    return LMS.aggregateAssignmentGrades(items.map((it) => m[it.item_id])).grade;
  }, [form.checks, prior]);

  const setPersonalHomework = (sid, list) => setStudent(sid, 'personal_homework', list);
  const setOwnBook = (sid, bookId, text) => setForm((f) => ({
    ...f,
    students: { ...f.students, [sid]: { ...f.students[sid], own_books: { ...f.students[sid].own_books, [bookId]: text } } }
  }));
  /** Books a student's own homework may use: the class's, then their 개별 교재. */
  const personalBooks = (st) => [...(data.homework_books || []), ...(st.own_homework_books || [])];

  const homework = form.homework;
  const setHomework = (list) => setForm((f) => ({ ...f, homework: list }));
  const homeworkBooks = data.homework_books || [];
  const planHomework = data.daily_plan && data.daily_plan.homework ? data.daily_plan.homework : '';
  // The plan has one homework text: it belongs to a textbook only when the plan covers just that one.
  const planBooks = progressBooks.filter((b) => b.plan);
  const planBookId = planBooks.length === 1 ? planBooks[0].book_id : '';

  // 개별 공지 · 개인 숙제 are rarely used: folded per student unless opened or already filled.
  const [extraOpen, setExtraOpen] = useState({});
  const presentCount = data.students.filter((s) => form.students[s.student_id].attendance !== '결석').length;
  const ses = form.session;
  const homeworkCount = homeworkPayload(homework, homeworkBooks).length;
  const commonSummary = [
    classProgress ? `진도: ${classProgress.replace(/\s+/g, ' ')}` : '진도 미입력',
    ses.test_on ? `테스트 봄${String(ses.test_max_score).trim() ? `(만점 ${ses.test_max_score})` : ''}` : '테스트 없음',
    homeworkCount ? `숙제 ${homeworkCount}개` : planHomework ? '숙제 없음(강의 계획에 있음)' : '숙제 없음',
    ses.class_notice.trim() ? '공지 있음' : '',
    ses.memo.trim() ? '메모 있음' : ''
  ].filter(Boolean).join(' · ');

  const restore = async () => {
    if (!(await discardOk())) return;
    try {
      await api('restoreClassDate', { class_id: cls.class_id, date: data.date });
      toast('휴강을 취소했습니다.');
      onSaved();
    } catch (err) {
      toast(err.message, 'error');
    }
  };
  const goDate = async (d) => { if (await discardOk()) onGoDate(d); };

  const focusClassMax = () => {
    setCommonOpen(true);
    setTimeout(() => document.getElementById('rec-tm')?.focus(), 0);
  };

  const save = async () => {
    setError('');
    const s = form.session;
    // Client checks below are UX focus only; save rules live in saveTodaySession (10_ClassDay).
    if (s.test_on && !String(s.test_max_score).trim()) {
      setError('테스트 만점을 입력해 주세요.');
      return focusClassMax();
    }
    if (s.test_on && !(toNumber(s.test_max_score) > 0)) {
      setError('테스트 만점은 0보다 커야 합니다.');
      return focusClassMax();
    }
    const ownTested = (v) => s.test_on && v.test_own && v.attendance !== '결석' && String(v.test_score).trim() !== '';
    // Saving an open other paper without a score would drop an earlier 실시 record on it.
    const noScore = data.students.find((st) => {
      const v = form.students[st.student_id];
      return s.test_on && v.test_own && v.attendance !== '결석' && String(v.test_score).trim() === '';
    });
    if (noScore) {
      setError(`${noScore.name} 학생 다른 시험지 점수를 입력해 주세요.`);
      return document.getElementById(`rec-ts-${noScore.student_id}`)?.focus();
    }
    const noMax = data.students.find((st) => {
      const v = form.students[st.student_id];
      return ownTested(v) && !String(v.own_test_max).trim();
    });
    if (noMax) {
      setError(`${noMax.name} 학생 시험지 만점을 입력해 주세요.`);
      return document.getElementById(`rec-otm-${noMax.student_id}`)?.focus();
    }
    const badMax = data.students.find((st) => {
      const v = form.students[st.student_id];
      return ownTested(v) && !(toNumber(v.own_test_max) > 0);
    });
    if (badMax) {
      setError(`${badMax.name} 학생 시험지 만점은 0보다 커야 합니다.`);
      return document.getElementById(`rec-otm-${badMax.student_id}`)?.focus();
    }
    const badScore = data.students.find((st) => {
      const v = form.students[st.student_id];
      return s.test_on && v.attendance !== '결석' && String(v.test_score).trim() !== '' && Number.isNaN(toNumber(v.test_score));
    });
    if (badScore) {
      setError(`${badScore.name} 학생 점수를 숫자로 입력해 주세요.`);
      return document.getElementById(`rec-ts-${badScore.student_id}`)?.focus();
    }
    const overMax = data.students.find((st) => {
      const v = form.students[st.student_id];
      if (!s.test_on || v.attendance === '결석' || String(v.test_score).trim() === '') return false;
      const max = Number(v.test_own ? v.own_test_max : s.test_max_score);
      return max > 0 && Number(v.test_score) > max;
    });
    if (overMax) {
      setError(`${overMax.name} 학생 점수가 만점보다 클 수 없습니다.`);
      return document.getElementById(`rec-ts-${overMax.student_id}`)?.focus();
    }
    setSaving(true);
    try {
      // Thin adapter: form → saveTodaySession payload (no extra domain branches here).
      await api('saveTodaySession', {
        lesson_date: data.date,
        class_id: cls.class_id,
        session: {
          ...progressPayload(s, progressBooks), content: s.content, class_notice: s.class_notice, memo: s.memo,
          test_title: s.test_on ? s.test_title : '', test_max_score: s.test_on ? s.test_max_score : '', test_difficulty: s.test_on ? s.test_difficulty : '',
          test_scope: s.test_on ? s.test_scope : ''
        },
        prior: hasPriorHomework ? {
          assigned_date: prior.assigned_date,
          checks: data.students.flatMap((st) => priorItemsForStudent(prior, st.student_id).map((it) => ({
            item_id: it.item_id,
            student_id: st.student_id,
            status: (form.checks[st.student_id] || {})[it.item_id] || ''
          })))
        } : null,
        homework_items: homeworkPayload(homework, homeworkBooks),
        ...(data.daily_plan ? { plan_done_status: form.plan_done } : {}),
        students: data.students.map((st) => {
          const v = form.students[st.student_id];
          const tested = s.test_on && v.attendance !== '결석' && String(v.test_score).trim() !== '';
          const own = v.progress_own && v.own_progress.trim() !== '' && v.own_progress.trim() !== classProgress;
          return {
            ...(own ? { progress_own: 'Y', progress: v.own_progress.trim() } : { progress_own: '' }),
            ...(ownTested(v) ? {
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
            personal_homework: homeworkPayload(v.personal_homework, personalBooks(st)),
            ...((st.own_books || []).length ? {
              own_book_progress: st.own_books.map((b) => ({ book_id: b.book_id, text: (v.own_books[b.book_id] || '').trim() }))
            } : {})
          };
        })
      });
      toast('수업 기록을 저장했습니다.');
      setSavedOnce(true);
      setBaseline(JSON.stringify(form));
      onSaved();
    } catch (err) {
      setError(err.message);
      toast(err.message, 'error');
    } finally {
      setSaving(false);
    }
  };

  // Ctrl+S (⌘S) saves; ignored while a dialog is open or nothing can be saved.
  const saveRef = useRef(save);
  saveRef.current = () => { if (!saving && data.students.length && !document.querySelector('.modal')) save(); };
  useEffect(() => {
    const onKey = (e) => {
      if ((e.ctrlKey || e.metaKey) && !e.altKey && e.key.toLowerCase() === 's') {
        e.preventDefault();
        saveRef.current();
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, []);

  return (
    <div className="stack recorder">
      {!data.meets ? (
        <div className="notice-bar">
          {data.cancellation ? (
            <>
              이 날은 휴강으로 지정했습니다{data.cancellation.reason ? `(${data.cancellation.reason})` : ''}.{' '}
              <button type="button" className="link-btn" onClick={restore}>휴강 취소</button>{' · '}
            </>
          ) : data.suspension ? `${data.suspension.title} 기간이라 이 반은 휴강입니다. ` : '이 날은 이 반의 정규 수업일이 아닙니다. 보강이면 그대로 기록하세요. '}
          {data.prev_meeting ? <button type="button" className="link-btn" onClick={() => goDate(data.prev_meeting)}>최근 수업일 {shortDate(data.prev_meeting)}</button> : null}
          {data.prev_meeting && data.next_meeting ? ' · ' : null}
          {data.next_meeting ? <button type="button" className="link-btn" onClick={() => goDate(data.next_meeting)}>다음 수업일 {shortDate(data.next_meeting)}</button> : null}
        </div>
      ) : null}

      <section className="card">
        <div className="card-head fold-head">
          <div className="fold-title">
            <h2>반 공통</h2>
            {!commonOpen ? <span className="fold-summary">{commonSummary}</span> : null}
          </div>
          <span className="cluster">
            {data.meets && !data.recorded_count && !savedOnce ? <button type="button" className="btn ghost sm" onClick={async () => { if (await discardOk()) setCancelling(true); }}>이 날 휴강</button> : null}
            <button type="button" className="btn secondary sm" aria-expanded={commonOpen} aria-controls="rec-common" onClick={() => setCommonOpen((o) => !o)}>{commonOpen ? '접기 ▴' : '펼치기 ▾'}</button>
          </span>
        </div>
        {cancelling ? (
          <CancelDayDialog classId={cls.class_id} className={cls.class_name} date={data.date}
            onClose={() => setCancelling(false)} onDone={() => onSaved()} />
        ) : null}
        {commonOpen ? <div className="form-grid" id="rec-common">
          <ClassProgressField ses={form.session} books={progressBooks} lastProgress={data.last_progress}
            onChange={(patch) => setForm((f) => ({ ...f, session: { ...f.session, ...patch } }))}
            renderHomework={(b) => (homeworkBooks.some((x) => x.book_id === b.book_id)
              ? <HomeworkGroup book={b} label={`${b.name} 숙제`} lines={homework} prior={prior} onChange={setHomework} /> : null)}>
            {data.daily_plan ? (
              <div className="plan-check">
                <span>계획: <strong>{data.daily_plan.title || data.daily_plan.content}</strong></span>
                <Chips value={form.plan_done} options={PLAN_DONE} label="계획 진행 결과" onChange={(v) => setForm((f) => ({ ...f, plan_done: v }))} />
                <span className="hint">고르지 않으면 계획대로 끝낸 것으로 봅니다. 다음 초안을 짤 때 씁니다.</span>
              </div>
            ) : null}
          </ClassProgressField>
          <HomeworkSection books={homeworkBooks} shownIds={ses.by_book ? progressBooks.map((b) => b.book_id) : []} lines={homework} prior={prior}
            planHomework={planHomework} planBookId={planBookId} onChange={setHomework} />
          <div className="field span-all">
            <label htmlFor="rec-content">수업 내용 (선택)</label>
            <textarea id="rec-content" rows={2} value={form.session.content} onChange={(e) => setSession('content', e.target.value)} />
          </div>
          <div className="field span-all">
            <label className="check-label"><input type="checkbox" checked={form.session.test_on} onChange={(e) => setSession('test_on', e.target.checked)} /> 오늘 테스트를 봤어요</label>
            {form.session.test_on ? (
              <div className="form-grid" style={{ marginTop: 8 }}>
                <div className="field"><label htmlFor="rec-tt">테스트 이름</label><input id="rec-tt" value={form.session.test_title} onChange={(e) => setSession('test_title', e.target.value)} placeholder="예: 단원 확인 테스트" /></div>
                <div className="field"><label htmlFor="rec-tm">만점</label><input id="rec-tm" inputMode="numeric" value={form.session.test_max_score} aria-invalid={error.startsWith('테스트 만점')} onChange={(e) => { clearClassMaxError(); setSession('test_max_score', e.target.value.replace(/[^\d.]/g, '')); }} /></div>
                <div className="field"><label>난이도</label><Chips value={form.session.test_difficulty} options={['상', '중', '하']} label="난이도" onChange={(v) => setSession('test_difficulty', v)} /></div>
                <div className="field span-all"><label htmlFor="rec-scope">시험 범위</label><input id="rec-scope" value={form.session.test_scope} onChange={(e) => setSession('test_scope', e.target.value)} placeholder="예: 3단원 함수 ~ 4단원" /></div>
              </div>
            ) : null}
          </div>
          <div className="field span-all">
            <label htmlFor="rec-notice">반 공지 (일일 보고서 공지사항)</label>
            <textarea id="rec-notice" rows={2} value={form.session.class_notice} onChange={(e) => setSession('class_notice', e.target.value)} />
          </div>
          <div className="field span-all">
            <label htmlFor="rec-memo">메모 (보고서에 들어가지 않음)</label>
            <textarea id="rec-memo" rows={2} value={form.session.memo} onChange={(e) => setSession('memo', e.target.value)} />
          </div>
        </div> : null}
      </section>

      <section className="card">
        <div className="card-head">
          <h2>학생별 기록</h2>
          <span className="cluster">
            {data.students.length > 1 ? <span className="hint desktop-only">↑↓ 키로 학생 이동</span> : null}
            <span className="muted">출석 {presentCount}/{data.students.length}명</span>
          </span>
        </div>
        {data.on_leave && data.on_leave.length ? (
          <p className="hint">휴원 학생 {data.on_leave.length}명({data.on_leave.map((s) => s.name).join(', ')})은 명단에서 뺐습니다.</p>
        ) : null}
        {data.students.length ? (
          <div className="student-rows" onKeyDown={onStudentRowsKey}>
            {data.students.map((st) => {
              const v = form.students[st.student_id];
              const absent = v.attendance === '결석';
              const grade = v.assignment_manual || autoGrade(st.student_id);
              const testMax = v.test_own ? v.own_test_max : form.session.test_max_score;
              const extra = extraOpen[st.student_id] || !!v.student_notice || !!v.homework_replace_class || !!(v.personal_homework || []).length;
              return (
                <div key={st.student_id} className={'student-row' + (absent ? ' is-absent' : '')}>
                  <div className="sr-line">
                    <div className="sr-name">
                      <Link href={`/students/${st.student_id}`}>{st.name}</Link>
                      {st.off_roster ? <span className="tag muted">명단 밖</span> : null}
                      {v.progress_own ? <span className="tag">개인 진도</span> : null}
                      {(st.own_books || []).length ? <span className="tag">개별 교재</span> : null}
                      {form.session.test_on && v.test_own ? <span className="tag">다른 시험지</span> : null}
                      <Badges badges={st.badges} quiet />
                    </div>
                    <div className="sr-field">
                      <span className="sr-label">출결</span>
                      <div className="chips" role="group" aria-label={`${st.name} 출결`} data-nav="att">
                        {['출석', '결석'].map((a) => <button key={a} type="button" className={'chip' + (a === '결석' ? ' danger' : '')} aria-pressed={v.attendance === a} onClick={() => setStudent(st.student_id, 'attendance', a)}>{a}</button>)}
                      </div>
                    </div>
                    {absent ? <span className="muted sr-absent">결석 — 점수·집중도·과제 입력 안 함</span> : (
                      <>
                        {form.session.test_on ? (
                          <div className="sr-field">
                            <span className="sr-label">점수</span>
                            <input id={`rec-ts-${st.student_id}`} className="score-input" inputMode="decimal" data-nav="score" value={v.test_score} aria-label={`${st.name} 점수`}
                              aria-invalid={error === `${st.name} 학생 점수가 만점보다 클 수 없습니다.` || error === `${st.name} 학생 다른 시험지 점수를 입력해 주세요.` || error === `${st.name} 학생 점수를 숫자로 입력해 주세요.`}
                              placeholder="미응시" onChange={(e) => { clearErrorFor(st.name); setStudent(st.student_id, 'test_score', e.target.value.replace(/[^\d.]/g, '')); }} />
                            {testMax ? <span className="muted">/ {testMax}</span> : null}
                          </div>
                        ) : null}
                        <div className="sr-field">
                          <span className="sr-label">집중도</span>
                          <Chips value={v.concentration} options={CONC} label={`${st.name} 집중도`} nav="conc" onChange={(x) => setStudent(st.student_id, 'concentration', x)} />
                        </div>
                        <div className="sr-field sr-grade">
                          <span className="sr-label">과제{!v.assignment_manual && grade ? ' (자동)' : ''}</span>
                          <Chips value={grade} options={ASSIGN} label={`${st.name} 과제 이행`} nav="assign" onChange={(x) => setStudent(st.student_id, 'assignment_manual', x)} />
                        </div>
                      </>
                    )}
                  </div>
                  <div className="sr-sub">
                    <input value={v.special_note} data-nav="note" aria-label={`${st.name} 특이사항`} placeholder="특이사항 · 학생 피드백" onChange={(e) => setStudent(st.student_id, 'special_note', e.target.value)} />
                    {!v.progress_own || (form.session.test_on && !v.test_own && !absent) || !extra ? (
                      <span className="sr-links">
                        {!v.progress_own && !(st.own_books || []).length ? <button type="button" className="link-btn" onClick={() => setOwnProgress(st.student_id, true)}>진도 다름</button> : null}
                        {form.session.test_on && !v.test_own && !absent ? <button type="button" className="link-btn" onClick={() => { clearErrorFor(st.name); setOwnTest(st.student_id, true); }}>다른 시험지</button> : null}
                        {!extra ? <button type="button" className="link-btn" onClick={() => setExtraOpen((o) => ({ ...o, [st.student_id]: true }))}>+ 개별 공지 · 개인 숙제</button> : null}
                      </span>
                    ) : null}
                  </div>
                  {form.session.test_on && v.test_own && !absent ? (
                    <div className="sr-field sr-paper">
                      <span className="sr-label">시험지</span>
                      <input value={v.own_test_title} aria-label={`${st.name} 시험지 이름`} placeholder="테스트 이름"
                        onChange={(e) => setStudent(st.student_id, 'own_test_title', e.target.value)} />
                      <input id={`rec-otm-${st.student_id}`} className="score-input" inputMode="numeric" value={v.own_test_max} aria-label={`${st.name} 시험지 만점`} placeholder="만점"
                        aria-invalid={error === `${st.name} 학생 시험지 만점을 입력해 주세요.` || error === `${st.name} 학생 시험지 만점은 0보다 커야 합니다.`}
                        onChange={(e) => { clearErrorFor(st.name); setStudent(st.student_id, 'own_test_max', e.target.value.replace(/[^\d.]/g, '')); }} />
                      <Chips value={v.own_test_difficulty} options={['상', '중', '하']} label={`${st.name} 시험지 난이도`} onChange={(x) => setStudent(st.student_id, 'own_test_difficulty', x)} />
                      <button type="button" className="link-btn" onClick={() => { clearErrorFor(st.name); setOwnTest(st.student_id, false); }}>반 시험지로</button>
                    </div>
                  ) : null}
                  {v.progress_own ? (
                    <div className="sr-field sr-progress">
                      <span className="sr-label">진도</span>
                      <input value={v.own_progress} aria-label={`${st.name} 개인 진도`} placeholder="이 학생의 오늘 진도"
                        onChange={(e) => setStudent(st.student_id, 'own_progress', e.target.value)} />
                      <button type="button" className="link-btn" onClick={() => setOwnProgress(st.student_id, false)}>반 진도로</button>
                    </div>
                  ) : null}
                  {(st.own_books || []).length ? (
                    <OwnBookProgress student={st} texts={v.own_books} onChange={(bookId, text) => setOwnBook(st.student_id, bookId, text)} />
                  ) : null}
                  {extra ? <div className="sr-extra">
                    <input value={v.student_notice} aria-label={`${st.name} 개별 공지`} placeholder="개별 공지 (피드백과 별도)" onChange={(e) => setStudent(st.student_id, 'student_notice', e.target.value)} />
                    <div className="cluster">
                      <span className="sr-label">개인 숙제</span>
                      <label className="check-label" style={{ margin: 0 }}>
                        <input
                          type="checkbox"
                          checked={!!v.homework_replace_class}
                          onChange={(e) => setStudent(st.student_id, 'homework_replace_class', e.target.checked)}
                        />
                        반 숙제 제외
                      </label>
                      <button
                        type="button"
                        className="btn secondary sm"
                        onClick={() => setPersonalHomework(st.student_id, [...(v.personal_homework || []), { item_id: '', book_id: '', text: '' }])}
                      >
                        + 추가
                      </button>
                    </div>
                    {(v.personal_homework || []).length ? (
                      <PersonalHomework name={st.name} books={personalBooks(st)} lines={v.personal_homework} onChange={(list) => setPersonalHomework(st.student_id, list)} />
                    ) : <span className="muted">반 공통 숙제만 냅니다.</span>}
                  </div> : null}
                </div>
              );
            })}
          </div>
        ) : <EmptyState title="이 날 이 반에 배정된 학생이 없습니다">반 화면의 학생 탭에서 배정하세요.</EmptyState>}
      </section>

      <section className="card">
        <div className="card-head fold-head">
          <div className="fold-title">
            <h2>지난 숙제 확인</h2>
            {hasPriorHomework ? <span className="fold-summary">{shortDate(prior.assigned_date)}에 낸 숙제{priorClassItems.length ? ` ${priorClassItems.length}개` : ''}</span> : null}
          </div>
          {hasPriorHomework ? (
            <span className="cluster">
              <button type="button" className="btn secondary sm" onClick={() => setAllChecks(null, 'A')}>전체 A</button>
              <button type="button" className="btn secondary sm" aria-expanded={priorOpen} aria-controls="rec-prior" onClick={() => setPriorOpen((o) => !o)}>{priorOpen ? '접기 ▴' : '펼치기 ▾'}</button>
            </span>
          ) : null}
        </div>
        {hasPriorHomework ? (priorOpen ? (
          <div id="rec-prior">
            {!prior.has_checks ? <p className="hint" style={{ marginTop: 0 }}>아직 확인 전이라 모두 A로 채워 두었습니다. 오늘 결석한 학생은 결석으로 기록하고, 숙제를 낸 날 결석한 학생은 비워 두었습니다. 항목마다 A(잘함)·B(보통)·C(미흡)를 고르면 평균으로 계산한 과제 등급이 학생별 기록의 과제 칸에 표시됩니다.</p> : null}
            <div className="table-wrap">
              <table className="data-table check-table stack-mobile">
                <thead>
                  <tr>
                    <th>학생</th>
                    {priorClassItems.map((it) => <th key={it.item_id} className="center">{it.title}</th>)}
                    <th>개인 숙제</th>
                    <th />
                  </tr>
                </thead>
                <tbody>
                  {data.students.map((st) => {
                    const replace = !!(prior.replace_by_student && prior.replace_by_student[st.student_id]);
                    const personal = ((prior.personal_items_by_student && prior.personal_items_by_student[st.student_id]) || []).filter((it) => it.item_id);
                    const absentToday = form.students[st.student_id].attendance === '결석';
                    const absentThen = !!(prior.absent_on_assigned && prior.absent_on_assigned[st.student_id]);
                    // A day already saved as 결석 may carry grades entered later; a day turned 결석 just now has none.
                    const storedAbsent = !!st.lesson && st.lesson.attendance === '결석';
                    const lateGrade = (it) => (storedAbsent ? ((prior.checks_by_student && prior.checks_by_student[st.student_id]) || {})[it.item_id] || '' : '');
                    const absentCell = (it) => (lateGrade(it) ? `${lateGrade(it)} (나중에 확인)` : '결석');
                    return (
                      <tr key={st.student_id}>
                        <td className="primary">
                          <strong>{st.name}</strong>
                          {replace ? <span className="tag muted" style={{ marginLeft: 6 }}>반 숙제 제외</span> : null}
                          {absentToday ? <span className="tag danger" style={{ marginLeft: 6 }}>오늘 결석</span> : null}
                          {absentThen && !absentToday ? <span className="tag muted" style={{ marginLeft: 6 }}>숙제 낸 날 결석</span> : null}
                        </td>
                        {priorClassItems.map((it) => {
                          if (replace) {
                            return <td key={it.item_id} className="center muted" data-label={it.title}>—</td>;
                          }
                          if (absentToday) {
                            return <td key={it.item_id} className="center muted" data-label={it.title}>{absentCell(it)}</td>;
                          }
                          const grade = (form.checks[st.student_id] || {})[it.item_id] || '';
                          return (
                            <td key={it.item_id} className="center" data-label={it.title}>
                              <GradeSelect value={grade} label={`${st.name} ${it.title}`} onChange={(g) => setCheck(st.student_id, it.item_id, g)} />
                            </td>
                          );
                        })}
                        <td data-label="개인 숙제">
                          {personal.length ? (
                            <div className="stack-sm">
                              {personal.map((it) => {
                                const grade = (form.checks[st.student_id] || {})[it.item_id] || '';
                                return (
                                  <label key={it.item_id} className="check-label" style={{ margin: 0 }}>
                                    {absentToday ? <span className="muted">{absentCell(it)}</span>
                                      : <GradeSelect value={grade} label={`${st.name} ${it.title}`} onChange={(g) => setCheck(st.student_id, it.item_id, g)} />}
                                    <span>{it.title} <span className="tag muted">개인</span></span>
                                  </label>
                                );
                              })}
                            </div>
                          ) : <span className="muted">—</span>}
                        </td>
                        <td className="check-all">{absentToday ? null : <button type="button" className="link-btn" onClick={() => setAllChecks(st.student_id, 'A')}>모두 A</button>}</td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          </div>
        ) : null) : <p className="muted" style={{ margin: 0 }}>{prior && prior.assigned_date ? `${shortDate(prior.assigned_date)} 수업에 낸 숙제가 없습니다.` : '이전 수업이 없습니다.'} 과제 등급은 위 학생별 기록에서 직접 고르세요.</p>}
      </section>

      <div className="save-bar">
        {error ? <div className="error-box save-bar-error" role="alert">{error}</div> : null}
        <span className={'save-state ' + (dirty ? 'dirty' : savedOnce ? 'saved' : '')}>
          <span className="sb-long">{dirty ? '● 저장하지 않은 변경이 있습니다' : savedOnce ? '✓ 저장됨' : data.recorded_count ? `기록 ${data.recorded_count}/${data.total_count}명 저장됨` : '아직 저장하지 않았습니다'}</span>
          <span className="sb-short">{dirty ? '● 저장 안 함' : savedOnce ? '✓ 저장됨' : data.recorded_count ? `기록 ${data.recorded_count}/${data.total_count}` : '저장 전'}</span>
        </span>
        <span className="cluster save-actions">
          {data.recorded_count || savedOnce ? <button type="button" className="btn secondary" onClick={() => setReports(true)} disabled={dirty}>일일 보고서</button> : null}
          <button type="button" className="btn" onClick={save} disabled={saving || !data.students.length} title="저장 (Ctrl+S)">{saving ? '저장 중…' : '저장'}</button>
        </span>
      </div>
      {reports ? <DailyReportsModal classId={cls.class_id} className={cls.class_name} date={data.date} onClose={() => setReports(false)} /> : null}
    </div>
  );
}

/** `onGuard(fn)` registers an async "ok to leave?" check for the page's own date buttons; `onGuard(null)` on unmount. */
export default function LessonRecorder({ classId, date, today, backHref, onGoDate, onGuard }) {
  const state = useApi(() => api('getTodayClassSession', date, classId), [classId, date]);
  // The error box's retry reloads `data`, which rebuilds the editor form, so it goes through the same guard.
  const guardRef = useRef(null);
  const registerGuard = useCallback((fn) => {
    guardRef.current = fn;
    if (onGuard) onGuard(fn);
  }, [onGuard]);
  const retry = async () => {
    if (!guardRef.current || (await guardRef.current())) state.reload();
  };
  const goDate = async (d) => {
    if (!guardRef.current || (await guardRef.current())) onGoDate(d);
  };
  const rel = relativeDay(date, today);
  return (
    <Async state={{ ...state, reload: retry }}>
      {(d) => (
        <>
          <div className="page-header rec-header">
            <div className="page-header-title">
              <Link className="rec-back" href={backHref}>‹ 오늘</Link>
              <h1 className="display"><Link href={`/classes/${d.class.class_id}`}>{d.class.class_name}</Link></h1>
              <div className="sub">
                {formatDate(d.date)}{d.time ? ` ${timeSpan(d.time)}` : ''}{rel && rel !== '오늘' ? ` · ${rel}` : ''}{d.class.schedule_label ? ` · ${d.class.schedule_label}` : ''}
              </div>
            </div>
            <div className="page-actions rec-date-nav">
              <button type="button" className="btn secondary sm" disabled={!d.prev_meeting} aria-label={d.prev_meeting ? `이전 수업 ${shortDate(d.prev_meeting)}` : '이전 수업 없음'} onClick={() => goDate(d.prev_meeting)}>◀<span className="rec-nav-label"> 이전 수업</span></button>
              <input type="date" value={date} aria-label="날짜" onChange={(e) => e.target.value && goDate(e.target.value)} />
              <button type="button" className="btn secondary sm" disabled={!d.next_meeting} aria-label={d.next_meeting ? `다음 수업 ${shortDate(d.next_meeting)}` : '다음 수업 없음'} onClick={() => goDate(d.next_meeting)}><span className="rec-nav-label">다음 수업 </span>▶</button>
            </div>
          </div>
          <Editor key={`${d.class.class_id}:${d.date}`} data={d} onSaved={state.reload} onGoDate={onGoDate} onGuard={registerGuard} />
        </>
      )}
    </Async>
  );
}
