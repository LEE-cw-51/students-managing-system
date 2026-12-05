/** Marker for students left out of exam-class placement. */
export const OUT = '__out__';

/** Exam class names are compared by this key (the browser twin of LMS.examClassNameKey). */
export function classNameKey(name) {
  return String(name || '').trim().replace(/\s+/g, ' ');
}

/**
 * Display-only clamp (Views exam_dates already use ExamPeriods.schoolExamLastDay).
 * Writes omit end_date and let Assignments.defaultTempEnd own the rule.
 */
export function studentEndDate(student, cls) {
  const end = (cls && cls.end_date) || '';
  const exam = (student && student.exam_date) || '';
  if (!exam) return end;
  if (cls && cls.start_date && exam < cls.start_date) return end;
  if (end && exam > end) return end;
  return exam;
}
