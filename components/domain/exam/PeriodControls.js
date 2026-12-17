'use client';

import { useState } from 'react';
import { Async } from '@/components/ui/Feedback';
import Field from '@/components/ui/Field';
import Modal, { ModalCancel } from '@/components/ui/Modal';
import { useDirty } from '@/components/ui/useDirty';
import { useToast } from '@/components/ui/Toast';
import { useBoot } from '@/components/shell/AppShell';
import { api, useApi } from '@/lib/client-api';
import { dateRange, shortDate } from '@/lib/format';
import SuspensionModal from './SuspensionModal';
import { usePeriodChange } from './usePeriodChange';

function DatesModal({ period, onClose }) {
  const [form, setForm] = useState({ title: period.title, start_date: period.start_date, end_date: period.end_date });
  const [error, setError] = useState('');
  const dirty = useDirty(form);
  const { busy, submit } = usePeriodChange(period.exam_period_id);
  const set = (key) => (e) => setForm((f) => ({ ...f, [key]: e.target.value }));
  const save = async (e) => {
    e.preventDefault();
    setError('');
    try {
      const saved = await submit({
        change: { kind: 'dates', ...form },
        run: () => api('updateExamPeriodDates', period.exam_period_id, form),
        title: '시험대비 기간 변경',
        done: '시험대비 기간을 바꿨습니다.'
      });
      if (saved) onClose();
    } catch (err) {
      setError(err.message);
    }
  };
  return (
    <Modal title="시험대비 기간 변경" onClose={onClose} dirty={dirty}>
      <form className="stack" onSubmit={save}>
        <Field label="이름">{(id) => <input id={id} required value={form.title} onChange={set('title')} />}</Field>
        <div className="cols-2">
          <Field label="시작일">{(id) => <input id={id} type="date" required value={form.start_date} onChange={set('start_date')} />}</Field>
          <Field label="종료일">{(id) => <input id={id} type="date" required min={form.start_date} value={form.end_date} onChange={set('end_date')} />}</Field>
        </div>
        <p className="hint">이 기간의 시험대비 반과 학생 배정도 새 날짜에 맞춰집니다.</p>
        {error ? <div className="error-box" role="alert">{error}</div> : null}
        <div className="form-actions">
          <ModalCancel />
          <button type="submit" className="btn" disabled={busy}>{busy ? '확인 중…' : '저장'}</button>
        </div>
      </form>
    </Modal>
  );
}

/** Pick which regular classes the period suspends at all. */
function ClassPicker({ period, suspended, onClose }) {
  const boot = useBoot();
  const regular = (boot.search.classes || []).filter((c) => c.status === '운영' && (c.class_type || '정규') === '정규');
  const [ids, setIds] = useState(() => suspended.map((s) => s.class_id));
  const [error, setError] = useState('');
  const { busy, submit } = usePeriodChange(period.exam_period_id);
  const toggle = (id) => setIds((list) => (list.includes(id) ? list.filter((x) => x !== id) : [...list, id]));
  const save = async () => {
    setError('');
    try {
      const saved = await submit({
        change: { kind: 'suspended', class_ids: ids },
        run: () => api('setPeriodSuspendedClasses', period.exam_period_id, ids),
        title: '쉬는 정규 반',
        done: '쉬는 정규 반을 저장했습니다.'
      });
      if (saved) onClose();
    } catch (err) {
      setError(err.message);
    }
  };
  return (
    <div className="stack-sm">
      <div className="roster-chips">
        {regular.map((c) => (
          <button key={c.id} type="button" className={'tag ' + (ids.includes(c.id) ? 'amber' : 'muted')} style={{ padding: '6px 10px' }}
            aria-pressed={ids.includes(c.id)} onClick={() => toggle(c.id)}>
            {ids.includes(c.id) ? '✓ ' : ''}{c.name}
          </button>
        ))}
        {!regular.length ? <span className="muted">운영 중인 정규 반이 없습니다.</span> : null}
      </div>
      <p className="hint">일찍 복귀시키려면 체크를 풀지 말고 ‘휴강·복귀’에서 마지막 휴강일을 바꾸세요. 체크를 풀면 지난 휴강일도 수업일이 됩니다.</p>
      {error ? <div className="error-box" role="alert">{error}</div> : null}
      <div className="cluster">
        <button type="button" className="btn secondary sm" onClick={onClose}>취소</button>
        <button type="button" className="btn sm" onClick={save} disabled={busy}>{busy ? '확인 중…' : '저장'}</button>
      </div>
    </div>
  );
}

function SuspendedRow({ item, locked, onEdit }) {
  return (
    <li className="split">
      <span>
        <strong>{item.class_name}</strong>{' '}
        {item.ranges.length
          ? <>휴강 {item.ranges.map((r) => dateRange(r.from, r.to, shortDate)).join(', ')} · {shortDate(item.resume_date)}부터 수업</>
          : '쉬는 날 없음'}{' '}
        {item.manual ? <span className="tag">직접 정함</span> : null}
      </span>
      {locked ? null : <button type="button" className="btn secondary sm" onClick={onEdit}>휴강·복귀</button>}
    </li>
  );
}

function PeriodCard({ detail }) {
  const { period, suspended, today } = detail;
  const toast = useToast();
  const [modal, setModal] = useState(null);
  const [picking, setPicking] = useState(false);
  const { busy, submit } = usePeriodChange(period.exam_period_id);
  const closed = period.status === '종료';
  const stillSuspending = closed && !period.closed_on && suspended.length > 0 && period.end_date >= today;
  const act = (options) => submit(options).catch((err) => toast(err.message, 'error'));
  const close = () => act({
    change: { kind: 'close' },
    run: () => api('closeExamPeriod', period.exam_period_id),
    title: '시험대비 마감',
    confirmLabel: '마감',
    done: '마감했습니다. 정규 반 수업과 명단이 돌아왔습니다.'
  });
  const reopen = () => act({
    change: { kind: 'reopen' },
    run: () => api('reopenExamPeriod', period.exam_period_id),
    title: '마감 취소',
    confirmLabel: '마감 취소',
    done: ({ skipped }) => (skipped.length
      ? `마감을 취소했습니다. ${skipped.join(', ')} 학생은 배정을 되돌리지 못했으니 직접 확인해 주세요.`
      : '마감을 취소했습니다.')
  });
  return (
    <section className="card stack-sm">
      <div className="card-head">
        <h3>{period.title} <span className={'tag ' + (period.state === '진행 중' ? 'amber' : 'muted')}>{period.state}</span></h3>
        <span className="cluster">
          {closed ? (
            <button type="button" className="btn secondary sm" onClick={reopen} disabled={busy}>마감 취소</button>
          ) : (
            <>
              <button type="button" className="btn secondary sm" onClick={() => setModal('dates')}>기간 변경</button>
              <button type="button" className="btn secondary sm" onClick={close} disabled={busy}>마감</button>
            </>
          )}
        </span>
      </div>
      <p className="muted">{dateRange(period.start_date, period.end_date, shortDate)} · 시험대비 반 {detail.classes.length}개{period.closed_on ? ` · ${shortDate(period.closed_on)}부터 정규 수업` : ''}</p>
      {stillSuspending ? <div className="notice-bar">마감했지만 정규 반은 종료일까지 휴강으로 남아 있습니다. 마감을 취소한 뒤 다시 마감하면 바로 돌아옵니다.</div> : null}
      <div className="split">
        <strong>쉬는 정규 반</strong>
        {closed || picking ? null : <button type="button" className="btn ghost sm" onClick={() => setPicking(true)}>반 고르기</button>}
      </div>
      {picking && !closed ? (
        <ClassPicker period={period} suspended={suspended} onClose={() => setPicking(false)} />
      ) : suspended.length ? (
        <ul className="suspended-list">
          {suspended.map((s) => <SuspendedRow key={s.class_id} item={s} locked={closed} onEdit={() => setModal(s)} />)}
        </ul>
      ) : <span className="muted">아직 고른 휴강 반이 없습니다.</span>}
      {modal === 'dates' ? <DatesModal period={period} onClose={() => setModal(null)} /> : null}
      {modal && modal !== 'dates' ? (
        <SuspensionModal period={period} classId={modal.class_id} className={modal.class_name} ranges={modal.ranges} manual={modal.manual}
          onClose={() => setModal(null)} />
      ) : null}
    </section>
  );
}

/** Everything the teacher can decide about one 시험대비 기간: dates, closing, and which days regular classes are off. */
export default function PeriodControls({ periodId }) {
  const state = useApi(() => api('getExamPeriodDetail', periodId), [periodId]);
  return <Async state={state}>{(detail) => <PeriodCard detail={detail} />}</Async>;
}
