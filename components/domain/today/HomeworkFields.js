'use client';

import LMS from '../../../src/00_Core.js';
import { shortDate } from '@/lib/format';

const NO_BOOK = { book_id: '', name: '교재 외' };

/** Name, plus period or ended state when another book in the list shares it. */
export function distinctBookLabel(book, books) {
  const name = (book && book.name) || '';
  if (!name) return name;
  const same = (books || []).filter((b) => b.name === name);
  if (same.length < 2) return name;
  const labelOf = (b) => {
    const endedKinds = new Set(same.map((x) => !!x.to));
    if (endedKinds.size > 1) return name + (b.to ? ' (끝냄)' : ' (사용 중)');
    if (b.from || b.to) return `${name} (${b.from || '시작일 없음'} ~ ${b.to || '사용 중'})`;
    return name;
  };
  const mine = labelOf(book);
  return same.filter((b) => labelOf(b) === mine).length < 2 ? mine : `${name} (${book.book_id})`;
}

/** Check-column / grade label: stored title, with a distinct book label when names collide. */
export function homeworkCheckLabel(item, books) {
  if (!item || !item.book_id) return (item && (item.title || item.text)) || '';
  const list = books || [];
  const book = list.find((b) => b.book_id === item.book_id) || { book_id: item.book_id, name: item.book_name || '', from: '', to: '' };
  const shown = distinctBookLabel(book, list.some((b) => b.book_id === book.book_id) ? list : list.concat([book]));
  if (shown === (item.book_name || book.name)) return item.title || LMS.homeworkTitle(shown, item.text);
  return LMS.homeworkTitle(shown, item.text || '');
}

/** Stored homework items as form lines. */
export function homeworkLines(items) {
  return (items || []).map((it) => ({ item_id: it.item_id || '', book_id: it.book_id || '', text: it.text || it.title || '' }));
}

/** Lines to save, without blank ones, in textbook order with 교재 외 last. */
export function homeworkPayload(lines, books) {
  return [...books, NO_BOOK].flatMap((b) => lines.filter((h) => h.book_id === b.book_id && h.text.trim())
    .map((h) => ({ item_id: h.item_id, book_id: h.book_id, text: h.text.trim() })));
}

/** "80~83쪽 (잘함 5/7명)" for a class item of the last lesson; counts only students already checked. */
function lastLine(item, prior) {
  const grades = Object.values(prior.checks_by_student || {}).map((m) => m[item.item_id]).filter(Boolean);
  const done = grades.filter(LMS.isHomeworkDone).length;
  return (item.text || item.title) + (grades.length ? ` (잘함 ${done}/${grades.length}명)` : '');
}

/**
 * Class homework of one textbook (book_id '' = 교재 외): its lines, an add button and what was given last time.
 * @param {{ book: { book_id: string, name: string }, label: string, lines: object[], prior: object|null, onChange: (lines: object[]) => void }} props
 */
export function HomeworkGroup({ book, label, lines, prior, onChange }) {
  const own = lines.map((h, index) => ({ ...h, index })).filter((h) => h.book_id === book.book_id);
  const last = ((prior && prior.items) || []).filter((it) => (it.book_id || '') === book.book_id);
  return (
    <div className="stack-sm" role="group" aria-label={label}>
      <div className="cluster">
        <span className="tf-label">{label}</span>
        <button type="button" className="btn secondary sm" aria-label={`${label} 추가`} onClick={() => onChange([...lines, { item_id: '', book_id: book.book_id, text: '' }])}>+ 숙제</button>
      </div>
      {own.map((h, n) => (
        <div key={h.index} className="cluster" style={{ flexWrap: 'nowrap' }}>
          <span className="muted" style={{ width: 20 }}>{n + 1}</span>
          <input value={h.text} aria-label={`${label} ${n + 1}`} placeholder={book.book_id ? '예: 80~83쪽' : '예: 오답노트 정리'}
            onChange={(e) => onChange(lines.map((x, j) => (j === h.index ? { ...x, text: e.target.value } : x)))} />
          <button type="button" className="btn ghost sm" aria-label={`${label} ${n + 1} 삭제`} onClick={() => onChange(lines.filter((_, j) => j !== h.index))}>✕</button>
        </div>
      ))}
      {last.length ? <span className="hint">지난 숙제({shortDate(prior.assigned_date)}): {last.map((it) => lastLine(it, prior)).join(' · ')}</span> : null}
    </div>
  );
}

/**
 * Homework groups that are not shown under a progress box, 교재 외 last, and the daily plan's homework.
 * shownIds: textbooks whose group is already under their progress box.
 */
export function HomeworkSection({ books, shownIds, lines, prior, planHomework, planBookId, onChange }) {
  const rest = books.filter((b) => !shownIds.includes(b.book_id));
  const loadPlan = () => onChange(LMS.splitHomeworkLines(planHomework).map((text) => ({ item_id: '', book_id: planBookId, text })));
  return (
    <div className="field span-all">
      {rest.length ? <span className="tf-label">오늘 낼 숙제</span> : null}
      {planHomework && !lines.length ? <div><button type="button" className="link-btn" onClick={loadPlan}>강의 계획 숙제 불러오기</button></div> : null}
      {rest.map((b) => <HomeworkGroup key={b.book_id} book={b} label={`${distinctBookLabel(b, books)} 숙제`} lines={lines} prior={prior} onChange={onChange} />)}
      <HomeworkGroup book={NO_BOOK} label={books.length ? '교재 외 숙제' : '오늘 낼 숙제'} lines={lines} prior={prior} onChange={onChange} />
    </div>
  );
}

/** One student's own homework lines, each with its textbook when the class has any. */
export function PersonalHomework({ name, books, lines, onChange }) {
  const set = (i, patch) => onChange(lines.map((x, j) => (j === i ? { ...x, ...patch } : x)));
  return (
    <div className="stack-sm">
      {lines.map((h, i) => (
        <div key={i} className="cluster" style={{ flexWrap: 'nowrap' }}>
          {books.length ? (
            <select style={{ width: 'auto', maxWidth: '40%' }} value={h.book_id} aria-label={`${name} 개인 숙제 ${i + 1} 교재`} onChange={(e) => set(i, { book_id: e.target.value })}>
              {books.map((b) => <option key={b.book_id} value={b.book_id}>{distinctBookLabel(b, books)}</option>)}
              <option value="">{NO_BOOK.name}</option>
            </select>
          ) : null}
          <input value={h.text} aria-label={`${name} 개인 숙제 ${i + 1}`} placeholder="예: 보충 워크북 3쪽" onChange={(e) => set(i, { text: e.target.value })} />
          <button type="button" className="btn ghost sm" aria-label={`${name} 개인 숙제 ${i + 1} 삭제`} onClick={() => onChange(lines.filter((_, j) => j !== i))}>✕</button>
        </div>
      ))}
    </div>
  );
}
