'use client';

import LMS from '../../../src/00_Core.js';
import { shortDate } from '@/lib/format';
import { distinctBookLabel } from './HomeworkFields';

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

function LastHint({ date, text, canCopy, onCopy, label }) {
  return (
    <span className="hint">지난 수업({shortDate(date)}): {text}{' '}
      {canCopy ? <button type="button" className="link-btn" aria-label={label} onClick={onCopy}>그대로 가져오기</button> : null}
    </span>
  );
}

/**
 * 진도 of the class record. onChange takes the changed progress fields of the session form.
 * children: today's plan, shown between the label and the boxes. renderHomework(book): what goes under a
 * textbook's box; with one box for all it is not called, and the caller shows homework below instead.
 */
export default function ClassProgressField({ ses, books, lastProgress, onChange, renderHomework, children }) {
  const setBook = (id, text) => onChange({ book_texts: { ...ses.book_texts, [id]: text } });
  const toOne = () => onChange({ by_book: false, progress: progressText(ses, books) });
  const toBooks = () => {
    const kept = progressText({ ...ses, by_book: true }, books) === ses.progress;
    onChange({ by_book: true, book_texts: kept ? ses.book_texts : { [books[0].book_id]: ses.progress } });
  };

  if (!ses.by_book) {
    return (
      <div className="field span-all">
        <label htmlFor="rec-progress">진도</label>
        {children}
        <textarea id="rec-progress" rows={2} value={ses.progress} onChange={(e) => onChange({ progress: e.target.value })} />
        {lastProgress ? (
          <LastHint date={lastProgress.date} text={lastProgress.progress} canCopy={!ses.progress} onCopy={() => onChange({ progress: lastProgress.progress })} />
        ) : null}
        {books.length > 1 ? <span><button type="button" className="link-btn" onClick={toBooks}>진도를 교재별로 나눠 적기</button></span> : null}
      </div>
    );
  }
  return (
    <div className="field span-all" role="group" aria-labelledby="rec-progress-label">
      <span id="rec-progress-label" className="tf-label">진도</span>
      {children}
      {books.map((b) => (
        <div className="field" key={b.book_id}>
          <label htmlFor={`rec-progress-${b.book_id}`}>{distinctBookLabel(b, books)}</label>
          <textarea id={`rec-progress-${b.book_id}`} rows={1} value={ses.book_texts[b.book_id] || ''} placeholder="오늘 안 나갔으면 비워 두세요"
            onChange={(e) => setBook(b.book_id, e.target.value)} />
          {b.last ? (
            <LastHint date={b.last.date} text={b.last.text} canCopy={!ses.book_texts[b.book_id]} label={`${distinctBookLabel(b, books)} 지난 진도 그대로 가져오기`}
              onCopy={() => setBook(b.book_id, b.last.text)} />
          ) : null}
          {renderHomework(b)}
        </div>
      ))}
      {lastProgress && !lastProgress.by_book ? <LastHint date={lastProgress.date} text={lastProgress.progress} /> : null}
      <span><button type="button" className="link-btn" onClick={toOne}>진도를 한 칸에 적기</button></span>
    </div>
  );
}
