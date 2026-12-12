'use client';

import { useState } from 'react';
import { useConfirm } from '@/components/ui/ConfirmDialog';
import { useToast } from '@/components/ui/Toast';
import { useBoot } from '@/components/shell/AppShell';
import { api, notifyDataChanged } from '@/lib/client-api';
import { shortDate } from '@/lib/format';

const MAX_LISTED_DAYS = 4;

function dayList(dates) {
  const shown = dates.slice(0, MAX_LISTED_DAYS).map(shortDate).join(', ');
  return dates.length > MAX_LISTED_DAYS ? `${shown} 외 ${dates.length - MAX_LISTED_DAYS}일` : shown;
}

/** Plain lines for what a change does to lessons and placements; empty when nothing changes. */
function impactLines({ classes, students }) {
  return [
    ...classes.flatMap((c) => [
      c.added.length ? `· ${c.class_name}: 수업이 생기는 날 ${dayList(c.added)}` : '',
      c.removed.length ? `· ${c.class_name}: 수업이 없어지는 날 ${dayList(c.removed)}` : '',
      c.removed_recorded.length ? `· ${c.class_name}: 이미 기록한 ${dayList(c.removed_recorded)}은 수업 없는 날이 되지만 기록은 남습니다` : '',
      c.added_past.length ? `· ${c.class_name}: 지난 날 ${dayList(c.added_past)}이 ‘기록 없음’으로 보입니다` : ''
    ]),
    students.length ? `· 시험대비 배정 날짜가 바뀌는 학생: ${students.join(', ')}` : ''
  ].filter(Boolean);
}

/**
 * Show what a period change does, ask, then run it. `submit` returns the command's result, or null
 * when the teacher cancels. Errors from the preview or the command are thrown for the caller to show.
 */
export function usePeriodChange(periodId) {
  const boot = useBoot();
  const confirm = useConfirm();
  const toast = useToast();
  const [busy, setBusy] = useState(false);

  const submit = async ({ change, run, title, confirmLabel = '저장', done }) => {
    setBusy(true);
    try {
      const lines = impactLines(await api('previewPeriodChange', periodId, change));
      const message = lines.length ? `이렇게 바뀝니다.\n${lines.join('\n')}` : '수업일과 학생 배정은 그대로입니다.';
      if (!(await confirm({ title, message, confirmLabel }))) return null;
      const result = await run();
      toast(typeof done === 'function' ? done(result) : done);
      notifyDataChanged();
      boot.refresh();
      return result ?? true;
    } finally {
      setBusy(false);
    }
  };
  return { busy, submit };
}
