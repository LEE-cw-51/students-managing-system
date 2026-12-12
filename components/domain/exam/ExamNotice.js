'use client';

import { useState } from 'react';
import Link from 'next/link';
import { dateRange, shortDate } from '@/lib/format';
import LMS from '../../../src/00_Core.js';
import SuspensionModal from './SuspensionModal';

function noticeText({ kind, period, from, resume_date: resume }) {
  const range = dateRange(period.start_date, period.end_date, shortDate);
  if (kind === 'suspended') return `시험대비 기간(${period.title}, ${range})이라 이 반은 휴강입니다. ${shortDate(resume)}부터 돌아온 학생과 수업합니다.`;
  if (kind === 'upcoming') return `${period.title}(${range})에 ${shortDate(from)}부터 휴강하고, ${shortDate(resume)}부터 다시 수업합니다.`;
  return `시험대비 반입니다 (${range}). 끝나면 학생들은 원래 반으로 돌아갑니다.`;
}

/** How the class stands against an exam-prep period, with the control to change it. */
export default function ExamNotice({ exam, classId, className }) {
  const [editing, setEditing] = useState(false);
  if (!exam || !exam.period) return null;
  return (
    <div className="notice-bar split">
      <span>{noticeText(exam)}</span>
      {exam.kind === 'exam_class'
        ? <Link href="?tab=students" scroll={false}>기간·휴강 관리</Link>
        : <button type="button" className="btn secondary sm" onClick={() => setEditing(true)}>휴강·복귀 바꾸기</button>}
      {editing ? (
        <SuspensionModal period={exam.period} classId={classId} className={className}
          ranges={LMS.classSuspendedRanges(exam.period, classId)} manual={!!LMS.classSuspensionWindows(exam.period, classId)}
          onClose={() => setEditing(false)} />
      ) : null}
    </div>
  );
}
