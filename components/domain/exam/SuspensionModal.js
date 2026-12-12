'use client';

import { useState } from 'react';
import Modal, { ModalCancel } from '@/components/ui/Modal';
import Field from '@/components/ui/Field';
import { useDirty } from '@/components/ui/useDirty';
import { api } from '@/lib/client-api';
import { addDays, shortDate } from '@/lib/format';
import { usePeriodChange } from './usePeriodChange';

/**
 * Days one regular class is off in a period: follow the students' return dates, or hand-set ranges.
 * `ranges` is what applies now.
 */
export default function SuspensionModal({ period, classId, className, ranges, manual, onClose }) {
  const [auto, setAuto] = useState(!manual);
  // Empty ranges + manual means stored windows fell outside the period: do not seed the whole period.
  const [rows, setRows] = useState(() => (
    ranges.length ? ranges : (manual ? [{ from: '', to: '' }] : [{ from: period.start_date, to: period.end_date }])
  ).map((r) => ({ from: r.from, to: r.to })));
  const [error, setError] = useState('');
  const dirty = useDirty({ auto, rows });
  const { busy, submit } = usePeriodChange(period.exam_period_id);
  const set = (i, key) => (e) => setRows((list) => list.map((r, j) => (j === i ? { ...r, [key]: e.target.value } : r)));
  const addRow = () => setRows((list) => [...list, { from: '', to: '' }]);
  const removeRow = (i) => setRows((list) => list.filter((_, j) => j !== i));

  const save = async (e) => {
    e.preventDefault();
    setError('');
    const windows = auto ? null : rows;
    try {
      const saved = await submit({
        change: { kind: 'windows', class_id: classId, windows },
        run: () => api('setClassSuspension', period.exam_period_id, classId, windows),
        title: `${className} 휴강·복귀`,
        done: `${className} 휴강 날짜를 저장했습니다.`
      });
      if (saved) onClose();
    } catch (err) {
      setError(err.message);
    }
  };

  return (
    <Modal title={`${className} 휴강·복귀`} onClose={onClose} dirty={dirty}>
      <form className="stack" onSubmit={save}>
        <div className="segmented" role="group" aria-label="휴강 정하는 방법">
          <button type="button" aria-pressed={auto} onClick={() => setAuto(true)}>학생 복귀에 맞추기</button>
          <button type="button" aria-pressed={!auto} onClick={() => setAuto(false)}>날짜 직접 정하기</button>
        </div>
        {auto ? (
          <p className="hint">시험대비 반에 간 학생 중 가장 먼저 돌아오는 학생에 맞춰 수업을 다시 시작합니다.</p>
        ) : (
          <>
            <p className="hint">{shortDate(period.start_date)} ~ {shortDate(period.end_date)} 안에서 쉬는 날을 정합니다. 구간을 여러 개 넣으면 중간에 수업을 열 수 있습니다.</p>
            {rows.map((r, i) => (
              <div key={i} className="cluster suspension-row">
                <Field label="휴강 시작일">{(id) => <input id={id} type="date" required min={period.start_date} max={period.end_date} value={r.from} onChange={set(i, 'from')} />}</Field>
                <Field label="마지막 휴강일" hint={r.to ? `${shortDate(addDays(r.to, 1))}부터 수업` : undefined}>
                  {(id) => <input id={id} type="date" required min={r.from || period.start_date} max={period.end_date} value={r.to} onChange={set(i, 'to')} />}
                </Field>
                {rows.length > 1 ? <button type="button" className="btn ghost sm danger-text" onClick={() => removeRow(i)} aria-label={`${i + 1}번째 휴강 구간 빼기`}>빼기</button> : null}
              </div>
            ))}
            <div><button type="button" className="btn secondary sm" onClick={addRow}>구간 추가</button></div>
            <p className="hint">시험대비 반에 남아 있는 학생은 각자 복귀일까지 이 반 명단에 나오지 않습니다.</p>
          </>
        )}
        {error ? <div className="error-box" role="alert">{error}</div> : null}
        <div className="form-actions">
          <ModalCancel />
          <button type="submit" className="btn" disabled={busy}>{busy ? '확인 중…' : '저장'}</button>
        </div>
      </form>
    </Modal>
  );
}
