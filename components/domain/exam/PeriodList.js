'use client';

import { useState } from 'react';
import { Async } from '@/components/ui/Feedback';
import { api, useApi } from '@/lib/client-api';
import PeriodControls from './PeriodControls';

/** Every 시험대비 기간, so ones without a class or already closed can still be changed. */
export default function PeriodList() {
  const state = useApi(() => api('getExamPeriods'), []);
  const [showClosed, setShowClosed] = useState(false);
  return (
    <Async state={state}>
      {(periods) => {
        const open = periods.filter((p) => p.state !== '마감' && p.state !== '취소');
        const closed = periods.filter((p) => p.state === '마감');
        if (!open.length && !closed.length) return null;
        return (
          <section className="stack period-list">
            <h2>시험대비 기간</h2>
            {open.map((p) => <PeriodControls key={p.exam_period_id} periodId={p.exam_period_id} />)}
            {closed.length ? (
              <div>
                <button type="button" className="link-btn" aria-expanded={showClosed} onClick={() => setShowClosed((v) => !v)}>
                  {showClosed ? '마감한 기간 숨기기' : `마감한 기간 ${closed.length}개 보기`}
                </button>
              </div>
            ) : null}
            {showClosed ? closed.map((p) => <PeriodControls key={p.exam_period_id} periodId={p.exam_period_id} />) : null}
          </section>
        );
      }}
    </Async>
  );
}
