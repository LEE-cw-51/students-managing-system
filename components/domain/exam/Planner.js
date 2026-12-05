'use client';

import { useEffect, useRef, useState } from 'react';
import { useRouter } from 'next/navigation';
import { Async, EmptyState } from '@/components/ui/Feedback';
import WeekdaySchedule from '@/components/ui/WeekdaySchedule';
import { useToast } from '@/components/ui/Toast';
import { useConfirm } from '@/components/ui/ConfirmDialog';
import { useDirty } from '@/components/ui/useDirty';
import { SelectAllCheckbox, useSelection } from '@/components/ui/useSelection';
import { api, useApi } from '@/lib/client-api';
import { OUT, classNameKey, studentEndDate } from '@/lib/exam-planner';
import { shortDate } from '@/lib/format';

const SELECT_STYLE = { width: 'auto', minHeight: 32, padding: '4px 8px' };

function nextName(cards) {
  const taken = new Set(cards.map((c) => classNameKey(c.class_name)));
  let n = cards.length + 1;
  while (taken.has(`시험대비 반 ${n}`)) n += 1;
  return `시험대비 반 ${n}`;
}

function useUnsavedGuard(dirty) {
  const router = useRouter();
  const confirm = useConfirm();
  useEffect(() => {
    if (!dirty) return undefined;
    const onBeforeUnload = (e) => {
      e.preventDefault();
      e.returnValue = '';
    };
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
        title: '저장하지 않은 편성',
        message: '저장하지 않은 변경이 있습니다. 이 화면을 떠날까요?',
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

function groupPool(students) {
  const groups = new Map();
  students.forEach((s) => {
    const key = `${s.school || ''}|${s.grade || ''}`;
    if (!groups.has(key)) groups.set(key, { key, school: s.school || '', grade: s.grade || '', students: [] });
    groups.get(key).students.push(s);
  });
  return [...groups.values()].sort((a, b) => {
    if (!a.school !== !b.school) return a.school ? -1 : 1;
    return a.school.localeCompare(b.school, 'ko') || a.grade.localeCompare(b.grade, 'ko');
  });
}

/** Checklist overview: 반 만들기 → 학생 넣기 → 휴강 반. */
function ChecklistBody({ data, detail, suspendConfirmed, onOpenStep, onGoOps }) {
  const classCount = (data.existing_classes || []).length || (detail.classes || []).length;
  const studentCount = (detail.classes || []).reduce((n, c) => n + (c.students || []).length, 0);
  const poolCount = (data.students || []).length;
  const suspendCount = (data.suspended_class_ids || []).length;
  const suspendDone = suspendConfirmed || suspendCount > 0;
  const steps = [
    { n: 1, title: '시험대비 반 만들기', done: classCount > 0, detail: classCount ? `반 ${classCount}개` : '반 0개', locked: false },
    { n: 2, title: '학생 넣기', done: studentCount > 0, detail: studentCount ? `학생 ${studentCount}명 · 남은 ${poolCount}명` : `학생 0명 · 남은 ${poolCount}명`, locked: classCount === 0 },
    { n: 3, title: '휴강 반 확인', done: suspendDone, detail: suspendDone ? `휴강 ${suspendCount}개 반` : '미설정', locked: classCount === 0 }
  ];
  return (
    <div className="planner pl-setup">
      <EmptyState title={classCount ? '편성 이어가기' : '시험대비 편성을 시작하세요'}>
        {classCount
          ? '반을 만든 뒤 학생을 넣고, 휴강할 원래 반을 확인하면 운영 화면으로 넘어갑니다.'
          : '한 번에 몰아넣지 않고 순서대로 진행합니다. 먼저 시험대비 반만 만드세요.'}
      </EmptyState>
      <ol className="pl-checklist">
        {steps.map((s) => (
          <li key={s.n} className={'pl-check-item' + (s.done ? ' is-done' : '') + (s.locked ? ' is-locked' : '')}>
            <span className="pl-check-mark" aria-hidden="true">{s.done ? '✓' : s.n}</span>
            <div className="pl-check-body">
              <strong>{s.title}</strong>
              <span className="muted">{s.detail}</span>
            </div>
            <button type="button" className="btn secondary sm" disabled={s.locked} onClick={() => onOpenStep(s.n)}>
              {s.done ? '다시 하기' : '시작'}
            </button>
          </li>
        ))}
      </ol>
      {classCount ? (
        <div className="save-bar pl-save">
          <span className="save-state">반 {classCount}개 · 학생 {studentCount}명 · 휴강 {suspendCount}개</span>
          <button type="button" className="btn" onClick={onGoOps}>운영 화면으로</button>
        </div>
      ) : null}
    </div>
  );
}

export function SetupChecklist({ periodId, detail, suspendConfirmed, onOpenStep, onGoOps }) {
  const state = useApi(() => api('proposeExamGroups', periodId), [periodId, detail.classes.length, detail.suspended.length]);
  return (
    <Async state={state}>
      {(d) => (
        <ChecklistBody
          data={d}
          detail={detail}
          suspendConfirmed={suspendConfirmed}
          onOpenStep={onOpenStep}
          onGoOps={onGoOps}
        />
      )}
    </Async>
  );
}

/** Step 1 — create empty exam classes (name · schedule · optional dates). */
function CreateClassesStep({ data, periodId, onDone, onBack, onDirty }) {
  const toast = useToast();
  const p = data.period;
  const seq = useRef(0);
  const blankCard = (list) => ({
    key: `n${(seq.current += 1)}`, class_name: nextName(list),
    schedule: [], teacher: ''
  });
  const [cards, setCards] = useState(() => [blankCard([])]);
  const [error, setError] = useState('');
  const [saving, setSaving] = useState(false);
  const [saved, setSaved] = useState(false);

  const dirty = useDirty({ cards });
  useUnsavedGuard(dirty && !saving && !saved);
  useEffect(() => { if (onDirty) onDirty(dirty); }, [dirty, onDirty]);

  const setCard = (key, patch) => setCards((list) => list.map((c) => (c.key === key ? { ...c, ...patch } : c)));
  const addCard = () => setCards((list) => [...list, blankCard(list)]);
  const removeCard = (key) => {
    if (cards.length <= 1) return;
    setCards((list) => list.filter((c) => c.key !== key));
  };
  const nameTaken = (c) => cards.some((o) => o !== c && classNameKey(o.class_name) === classNameKey(c.class_name));
  const existingKeys = new Set((data.existing_classes || []).map((c) => classNameKey(c.class_name)));

  const apply = async () => {
    setError('');
    const label = (c) => classNameKey(c.class_name) || '이름 없는 반';
    const unnamed = cards.find((c) => !classNameKey(c.class_name));
    if (unnamed) return setError('반 이름을 입력해 주세요.');
    const dup = cards.find((c) => nameTaken(c) || existingKeys.has(classNameKey(c.class_name)));
    if (dup) return setError(`‘${label(dup)}’ 이름의 반이 이미 있습니다. 반 이름을 다르게 해 주세요.`);
    const bad = cards.find((c) => !c.schedule.length || c.schedule.some((s) => !s.start || !s.end || s.end <= s.start));
    if (bad) return setError(`${label(bad)}: 수업 요일과 시간을 확인해 주세요.`);
    setSaving(true);
    try {
      await api('createExamClasses', periodId, cards.map((c) => ({
        class_name: c.class_name, schedule: c.schedule, teacher: c.teacher
      })));
      toast(`시험대비 반 ${cards.length}개를 만들었습니다.`);
      setSaved(true);
      onDone();
    } catch (err) {
      setError(err.message);
    } finally {
      setSaving(false);
    }
  };

  return (
    <div className="planner">
      <div className="pl-section-head">
        <h2>① 시험대비 반 만들기</h2>
        <span className="cluster">
          <button type="button" className="btn ghost sm" onClick={onBack}>목록</button>
          <button type="button" className="btn secondary sm" onClick={addCard}>+ 반 추가</button>
        </span>
      </div>
      <p className="hint" style={{ margin: 0 }}>이름·요일·시간만 정합니다. 기간은 {p.start_date} ~ {p.end_date}입니다. 학생은 다음 단계에서 넣습니다.</p>
      <div className="pl-class-grid">
        {cards.map((c) => (
          <section key={c.key} className="card plan-group is-open">
            <div className="pl-card-head">
              <strong className="pl-card-title">{classNameKey(c.class_name) || '이름 없는 반'}</strong>
              {cards.length > 1 ? <button type="button" className="btn ghost sm danger-text" onClick={() => removeCard(c.key)}>삭제</button> : null}
            </div>
            <div className="pl-card-body">
              <div className="stack-sm">
                <div className="field"><label htmlFor={`gn-${c.key}`}>반 이름</label><input id={`gn-${c.key}`} value={c.class_name} onChange={(e) => setCard(c.key, { class_name: e.target.value })} /></div>
                <div className="field"><label>수업 요일 · 시간</label><WeekdaySchedule value={c.schedule} onChange={(v) => setCard(c.key, { schedule: v })} /></div>
                <div className="field"><label htmlFor={`gt-${c.key}`}>담당 강사</label><input id={`gt-${c.key}`} value={c.teacher} onChange={(e) => setCard(c.key, { teacher: e.target.value })} /></div>
              </div>
            </div>
          </section>
        ))}
      </div>
      <div className="save-bar pl-save">
        {error ? <div className="error-box save-bar-error" role="alert">{error}</div> : null}
        <span className="save-state">새 반 {cards.length}개</span>
        <button type="button" className="btn" onClick={apply} disabled={saving || saved}>{saving ? '만드는 중…' : saved ? '완료' : '반 만들기'}</button>
      </div>
    </div>
  );
}

/** Step 2 — place remaining students into existing exam classes. */
function PlaceStudentsStep({ data, periodId, onDone, onBack, onDirty }) {
  const toast = useToast();
  const p = data.period;
  const [cards, setCards] = useState(() => (data.existing_classes || []).map((c) => ({
    key: `c-${c.class_id}`, class_id: c.class_id, class_name: c.class_name,
    schedule: c.schedule || [], schedule_label: c.schedule_label, status: c.status,
    start_date: p.start_date, end_date: p.end_date, students: []
  })));
  const [openKeys, setOpenKeys] = useState(() => new Set());
  const [filter, setFilter] = useState('');
  const [target, setTarget] = useState('');
  const [error, setError] = useState('');
  const [saving, setSaving] = useState(false);
  const [saved, setSaved] = useState(false);

  const dirty = useDirty({ cards });
  useUnsavedGuard(dirty && !saving && !saved);
  useEffect(() => { if (onDirty) onDirty(dirty); }, [dirty, onDirty]);

  const byId = new Map(data.students.map((s) => [s.student_id, s]));
  const placed = new Set(cards.flatMap((c) => c.students));
  const pool = data.students.filter((s) => !placed.has(s.student_id));
  const q = filter.trim();
  const visible = pool.filter((s) => !q || s.name.includes(q) || (s.school || '').includes(q));
  const sel = useSelection(visible.map((s) => s.student_id));
  const picked = pool.filter((s) => sel.selected.has(s.student_id));
  const targetKey = cards.some((c) => c.key === target) ? target : (cards[0] ? cards[0].key : '');
  const groups = groupPool(visible);
  const studentCount = cards.reduce((n, c) => n + c.students.length, 0);

  const setCard = (key, patch) => setCards((list) => list.map((c) => (c.key === key ? { ...c, ...patch } : c)));
  const toggleOpen = (key, on) => setOpenKeys((set) => {
    const next = new Set(set);
    if (on === undefined ? !next.has(key) : on) next.add(key); else next.delete(key);
    return next;
  });
  const placePicked = () => {
    if (!picked.length || !targetKey) return;
    const ids = picked.map((s) => s.student_id);
    setCards((list) => list.map((c) => (c.key === targetKey ? { ...c, students: [...c.students, ...ids] } : c)));
    sel.setAll(ids, false);
  };
  const moveStudent = (from, sid, to) => setCards((list) => list.map((c) => {
    if (c.key === from) return { ...c, students: c.students.filter((id) => id !== sid) };
    if (c.key === to) return { ...c, students: [...c.students, sid] };
    return c;
  }));

  const apply = async () => {
    setError('');
    const active = cards.filter((c) => c.students.length);
    if (!active.length) return setError('넣을 학생을 골라 주세요.');
    setSaving(true);
    try {
      await api('applyExamGroups', periodId, {
        groups: active.map((c) => ({
          class_id: c.class_id,
          class_name: c.class_name,
          students: c.students.map((id) => {
            const s = byId.get(id);
            return { student_id: id, source_class_id: s.source_class_id, start_date: c.start_date, end_date: studentEndDate(s, c) };
          })
        }))
      });
      toast(`학생 ${studentCount}명을 편성했습니다.`);
      setSaved(true);
      onDone();
    } catch (err) {
      setError(err.message);
    } finally {
      setSaving(false);
    }
  };

  const studentMeta = (s) => `${s.grade} · ${s.school || '학교 미입력'}${s.source_class_name ? ` · ${s.source_class_name}` : ''}`;

  if (!cards.length) {
    return (
      <div className="planner">
        <div className="pl-section-head">
          <h2>② 학생 넣기</h2>
          <button type="button" className="btn ghost sm" onClick={onBack}>목록</button>
        </div>
        <EmptyState title="시험대비 반이 없습니다">먼저 ① 단계에서 반을 만드세요.</EmptyState>
      </div>
    );
  }

  return (
    <div className="planner">
      <div className="pl-section-head">
        <h2>② 학생 넣기</h2>
        <button type="button" className="btn ghost sm" onClick={onBack}>목록</button>
      </div>
      <details className="ex-help">
        <summary>학생은 언제 돌아오나요?</summary>
        <p>학생은 학교 시험 종료일까지 시험대비 반에 있다가 다음 날 원래 반으로 돌아갑니다.</p>
      </details>

      <section className="pl-section">
        <div className="pl-section-head">
          <h3 style={{ margin: 0, fontSize: 15 }}>시험대비 반</h3>
          <span className="muted">남은 재원생 {pool.length}명</span>
        </div>
        <div className="pl-class-grid">
          {cards.map((c) => {
            const open = openKeys.has(c.key);
            return (
              <section key={c.key} className={'card plan-group' + (open ? ' is-open' : '')}>
                <div className="pl-card-head">
                  <button type="button" className="pl-card-toggle" aria-expanded={open} onClick={() => toggleOpen(c.key)}>
                    <span className="pl-caret" aria-hidden="true">{open ? '▾' : '▸'}</span>
                    <span className="pl-card-title">{c.class_name} · 추가 {c.students.length}명</span>
                    {c.status && c.status !== '운영' ? <span className="tag muted">{c.status}</span> : null}
                  </button>
                </div>
                {open ? (
                  <div className="pl-card-body">
                    <span className="muted">{c.schedule_label || '시간 미정'}</span>
                    <div className="pl-dates">
                      <div className="field"><label htmlFor={`gs-${c.key}`}>시작일</label><input id={`gs-${c.key}`} type="date" min={p.start_date} max={p.end_date} value={c.start_date} onChange={(e) => setCard(c.key, { start_date: e.target.value })} /></div>
                      <div className="field"><label htmlFor={`ge-${c.key}`}>종료일</label><input id={`ge-${c.key}`} type="date" min={p.start_date} max={p.end_date} value={c.end_date} onChange={(e) => setCard(c.key, { end_date: e.target.value })} /></div>
                    </div>
                    {c.students.length ? (
                      <ul className="plan-students">
                        {c.students.map((id) => {
                          const s = byId.get(id);
                          const end = studentEndDate(s, c);
                          return (
                            <li key={id}>
                              <span><strong>{s.name}</strong> <span className="muted">{studentMeta(s)}</span>{!s.source_class_id ? <span className="tag warn" style={{ marginLeft: 6 }}>반 미배정</span> : null}</span>
                              <span className="cluster">
                                <span className={'tag ' + (end && end === s.exam_date ? 'ok' : 'muted')}>~{shortDate(end)}{s.source_class_id ? ' 복귀' : ''}</span>
                                <select value={c.key} aria-label={`${s.name} 옮기기`} onChange={(e) => moveStudent(c.key, id, e.target.value === OUT ? '' : e.target.value)} style={SELECT_STYLE}>
                                  {cards.map((oc) => <option key={oc.key} value={oc.key}>{oc.key === c.key ? '이 반' : `→ ${oc.class_name}`}</option>)}
                                  <option value={OUT}>빼기</option>
                                </select>
                              </span>
                            </li>
                          );
                        })}
                      </ul>
                    ) : <p className="hint" style={{ margin: 0 }}>아래 목록에서 학생을 골라 넣으세요.</p>}
                  </div>
                ) : null}
              </section>
            );
          })}
        </div>
      </section>

      <section className="pl-section">
        {data.students.length ? (
          <>
            <div className={'pl-pick-bar' + (picked.length ? ' is-sticky' : '')}>
              <input className="pl-filter" value={filter} onChange={(e) => setFilter(e.target.value)} placeholder="이름 또는 학교로 찾기" aria-label="학생 찾기" />
              <label className="check-label"><SelectAllCheckbox sel={sel} label="검색 결과 전체 선택" /> 검색 결과 전체</label>
              <span className="pl-pick-target">
                <strong aria-live="polite">선택 {picked.length}명 →</strong>
                <select value={targetKey} aria-label="넣을 반" onChange={(e) => setTarget(e.target.value)}>
                  {cards.map((c) => <option key={c.key} value={c.key}>{c.class_name}</option>)}
                </select>
                <button type="button" className="btn sm" onClick={placePicked} disabled={!picked.length || !targetKey}>넣기</button>
              </span>
            </div>
            {groups.length ? (
              <div className="table-wrap pl-pool">
                <table className="data-table">
                  <thead><tr><th className="check-col" /><th>이름</th><th>원래 반</th><th>학교 · 학년</th><th>학교 시험 종료일</th></tr></thead>
                  {groups.map((g) => {
                    const ids = g.students.map((s) => s.student_id);
                    const on = ids.filter((sid) => sel.selected.has(sid)).length;
                    const gsel = { allOn: on === ids.length, someOn: on > 0 && on < ids.length, visibleIds: ids, setAll: sel.setAll };
                    const label = g.school ? `${g.school} ${g.grade}` : `학교 미입력 ${g.grade}`.trim();
                    const examDate = (g.students.find((s) => s.exam_date) || {}).exam_date;
                    return (
                      <tbody key={g.key}>
                        <tr className="pl-group-head">
                          <td colSpan={5}>
                            <label className="check-label"><SelectAllCheckbox sel={gsel} label={`${label} 전체 선택`} /> {label}<span className="muted">{examDate ? ` · 시험 ~${shortDate(examDate)}` : ''} · {ids.length}명</span></label>
                          </td>
                        </tr>
                        {g.students.map((s) => (
                          <tr key={s.student_id} className="clickable" onClick={() => sel.toggle(s.student_id)} aria-selected={sel.selected.has(s.student_id)}>
                            <td className="check-col"><input type="checkbox" checked={sel.selected.has(s.student_id)} onChange={() => sel.toggle(s.student_id)} onClick={(e) => e.stopPropagation()} aria-label={`${s.name} 선택`} /></td>
                            <td className="pl-name">{s.name}</td>
                            <td className="pl-source">{s.source_class_name || <span className="tag warn">반 미배정</span>}</td>
                            <td className="pl-school">{s.school || <span className="muted">학교 미입력</span>} {s.grade}</td>
                            <td className="pl-exam">{s.exam_date ? shortDate(s.exam_date) : <span className="muted">미등록</span>}</td>
                          </tr>
                        ))}
                      </tbody>
                    );
                  })}
                </table>
              </div>
            ) : <p className="muted" style={{ margin: 0 }}>{pool.length ? '검색 결과가 없습니다.' : '모든 학생을 반에 넣었습니다.'}</p>}
          </>
        ) : <div className="card"><EmptyState title="아직 편성하지 않은 학생이 없습니다">재원생이 모두 편성되었습니다.</EmptyState></div>}
      </section>

      <div className="save-bar pl-save">
        {error ? <div className="error-box save-bar-error" role="alert">{error}</div> : null}
        <span className="save-state">추가 {studentCount}명 · 남은 {pool.length}명</span>
        <button type="button" className="btn" onClick={apply} disabled={saving || saved || !studentCount}>{saving ? '편성 중…' : saved ? '완료' : '학생 편성'}</button>
      </div>
    </div>
  );
}

/** Step 3 — confirm suspended regular classes. */
function SuspendStep({ data, periodId, onDone, onBack, onDirty }) {
  const toast = useToast();
  const [suspended, setSuspended] = useState(() => new Set(
    data.suspended_class_ids.length
      ? data.suspended_class_ids
      : data.regular_classes.filter((c) => c.suggested).map((c) => c.class_id)
  ));
  const [error, setError] = useState('');
  const [saving, setSaving] = useState(false);
  const [saved, setSaved] = useState(false);

  const dirty = useDirty({ suspended: Array.from(suspended).sort() });
  useUnsavedGuard(dirty && !saving && !saved);
  useEffect(() => { if (onDirty) onDirty(dirty); }, [dirty, onDirty]);

  const toggle = (id) => setSuspended((set) => {
    const next = new Set(set);
    if (next.has(id)) next.delete(id); else next.add(id);
    return next;
  });

  const apply = async () => {
    setError('');
    setSaving(true);
    try {
      await api('setPeriodSuspendedClasses', periodId, Array.from(suspended));
      toast(`휴강 반 ${suspended.size}개를 저장했습니다.`);
      setSaved(true);
      onDone({ finish: true });
    } catch (err) {
      setError(err.message);
    } finally {
      setSaving(false);
    }
  };

  return (
    <div className="planner">
      <div className="pl-section-head">
        <h2>③ 휴강 반 확인</h2>
        <button type="button" className="btn ghost sm" onClick={onBack}>목록</button>
      </div>
      <details className="ex-help">
        <summary>휴강하면 어떻게 되나요?</summary>
        <p>체크한 반은 시작일에 학생 전원이 시험대비 반으로 옮겨 휴강합니다. 학생은 각자 학교 시험이 끝나면 바로 원래 반으로 돌아오고, 원래 반은 돌아온 학생부터 다시 수업합니다.</p>
      </details>
      <div className="roster-chips pl-suspend-chips">
        {data.regular_classes.map((c) => (
          <button key={c.class_id} type="button" className={'tag ' + (suspended.has(c.class_id) ? 'amber' : 'muted')}
            aria-pressed={suspended.has(c.class_id)} onClick={() => toggle(c.class_id)}>
            {suspended.has(c.class_id) ? '✓ 휴강 · ' : ''}{c.class_name}
          </button>
        ))}
      </div>
      {!data.regular_classes.length ? <p className="muted">운영 중인 정규 반이 없습니다.</p> : null}
      <div className="save-bar pl-save">
        {error ? <div className="error-box save-bar-error" role="alert">{error}</div> : null}
        <span className="save-state">휴강 {suspended.size}개 반</span>
        <button type="button" className="btn" onClick={apply} disabled={saving || saved}>{saving ? '저장 중…' : saved ? '완료' : '확인 · 운영으로'}</button>
      </div>
    </div>
  );
}

function WizardBody({ data, periodId, step, onBack, onStepDone, onDirty }) {
  if (step === 1) return <CreateClassesStep data={data} periodId={periodId} onDone={() => onStepDone(1)} onBack={onBack} onDirty={onDirty} />;
  if (step === 2) return <PlaceStudentsStep data={data} periodId={periodId} onDone={() => onStepDone(2)} onBack={onBack} onDirty={onDirty} />;
  if (step === 3) return <SuspendStep data={data} periodId={periodId} onDone={(opts) => onStepDone(3, opts)} onBack={onBack} onDirty={onDirty} />;
  return null;
}

/** Active wizard step (1–3). Loads proposeExamGroups material. */
export default function Planner({ periodId, step, onBack, onStepDone, onDirty }) {
  const state = useApi(() => api('proposeExamGroups', periodId), [periodId, step]);
  return (
    <Async state={state}>
      {(d) => <WizardBody data={d} periodId={periodId} step={step} onBack={onBack} onStepDone={onStepDone} onDirty={onDirty} />}
    </Async>
  );
}
