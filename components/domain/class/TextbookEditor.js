'use client';

import { useState } from 'react';
import { useConfirm } from '@/components/ui/ConfirmDialog';
import { addDays } from '@/lib/format';

let newKeys = 0;

/** A row for a book not saved yet. Its key stands in for the book_id, so units can point at it. */
export function newBook(from) {
  newKeys += 1;
  return { book_id: `new-${newKeys}`, name: '', from: from || '', to: '', ended: false };
}

/**
 * Saved books → form rows. `ended` is kept apart from `to`: a date box is briefly empty while it is
 * being typed in, and that must not put the book back in use.
 */
export function bookRows(books) {
  return (books || []).map((b, i) => ({
    book_id: b.book_id || `saved-${i}`, name: b.name || '', from: b.from || '', to: b.to || '', ended: !!b.to
  }));
}

const isBlankNew = (b) => b.book_id.startsWith('new-') && !b.name.trim() && !b.ended;

/** Form rows → what the server takes. Rows added but never named are left out. */
export function bookPayload(rows) {
  return rows.filter((b) => !isBlankNew(b)).map((b) => ({
    book_id: b.book_id, name: b.name.trim(), from: b.from, to: b.ended ? b.to : ''
  }));
}

/** First problem in the rows as { key, message, target }, or null. Units of an unnamed book need its name. */
export function bookProblem(rows, units) {
  const at = (b, field, message) => ({ key: 'textbooks', section: 'textbook', message, target: `[name="book-${field}-${b.book_id}"]` });
  const openNames = new Set();
  for (const b of rows) {
    const name = b.name.trim();
    if (!name && isBlankNew(b) && !units.some((u) => u.book_id === b.book_id && u.title.trim())) continue;
    if (!name) return at(b, 'name', '교재 이름을 입력해 주세요.');
    if (b.ended && !b.to) return at(b, 'to', `「${name}」의 끝낸 날을 입력해 주세요.`);
    if (b.ended && b.from && b.to < b.from) return at(b, 'to', `「${name}」의 끝낸 날은 시작일 이후여야 합니다.`);
    if (!b.ended && openNames.has(name)) return at(b, 'name', `사용 중인 교재 「${name}」이(가) 두 번 있습니다.`);
    if (!b.ended) openNames.add(name);
  }
  return null;
}

function BookRow({ book, onChange, children }) {
  const id = book.book_id;
  const label = book.name.trim() || '새 교재';
  return (
    <li className="book-row">
      <input name={`book-name-${id}`} aria-label={`${label} 이름`} value={book.name} placeholder="교재 이름" onChange={(e) => onChange({ name: e.target.value })} />
      <label className="book-date">시작
        <input name={`book-from-${id}`} aria-label={`${label} 시작일`} type="date" value={book.from} onChange={(e) => onChange({ from: e.target.value })} />
      </label>
      {book.ended ? (
        <label className="book-date">끝
          <input name={`book-to-${id}`} aria-label={`${label} 끝낸 날`} type="date" value={book.to} min={book.from || undefined} onChange={(e) => onChange({ to: e.target.value })} />
        </label>
      ) : null}
      <span className="cluster">{children}</span>
    </li>
  );
}

/**
 * The class's textbooks: rename freely, use several at once, replace, end, bring back or remove.
 * onChange(books, removedId) — removedId is set when a book was taken off the list.
 */
export default function TextbookEditor({ value, units, today, onChange }) {
  const confirm = useConfirm();
  const [showPast, setShowPast] = useState(false);
  const open = value.filter((b) => !b.ended);
  const past = value.filter((b) => b.ended);
  const patch = (id, change) => onChange(value.map((b) => (b.book_id === id ? { ...b, ...change } : b)));
  const end = (book) => {
    patch(book.book_id, { ended: true, to: book.from > today ? book.from : today });
    setShowPast(true);
  };
  const replace = (book) => {
    // Started today (or later): both books share that day, since a period cannot end before it starts.
    const yesterday = addDays(today, -1);
    const to = book.from > yesterday ? book.from : yesterday;
    const next = newBook(book.from > today ? book.from : today);
    onChange([...value.map((b) => (b.book_id === book.book_id ? { ...b, ended: true, to } : b)), next]);
    setShowPast(true);
  };
  const remove = async (book) => {
    const count = units.filter((u) => u.book_id === book.book_id && u.title.trim()).length;
    if (!book.book_id.startsWith('new-') || count) {
      const message = `‘${book.name.trim() || '이름 없는 교재'}’을(를) 교재 기록에서 지울까요?${count ? ` 단원 ${count}개는 ‘교재 미지정’으로 남습니다.` : ''} 다 쓴 교재라면 ‘사용 종료’를 쓰세요.`;
      if (!(await confirm({ message, confirmLabel: '지우기', danger: true }))) return;
    }
    onChange(value.filter((b) => b.book_id !== book.book_id), book.book_id);
  };

  return (
    <div className="stack-sm">
      {open.length ? (
        <ul className="book-rows">
          {open.map((b) => (
            <BookRow key={b.book_id} book={b} onChange={(change) => patch(b.book_id, change)}>
              {b.name.trim() ? (
                <>
                  <button type="button" className="btn ghost sm" onClick={() => replace(b)}>교체</button>
                  <button type="button" className="btn ghost sm" onClick={() => end(b)}>사용 종료</button>
                </>
              ) : null}
              <button type="button" className="btn ghost sm danger-text" aria-label={`${b.name.trim() || '새 교재'} 지우기`} onClick={() => remove(b)}>지우기</button>
            </BookRow>
          ))}
        </ul>
      ) : <span className="hint">사용 중인 교재가 없습니다.</span>}
      <div className="cluster">
        <button type="button" className="btn secondary sm" onClick={() => onChange([...value, newBook(today)])}>교재 추가</button>
      </div>
      {past.length ? (
        <details className="cf-history" open={showPast} onToggle={(e) => setShowPast(e.currentTarget.open)}>
          <summary>지난 교재 {past.length}권</summary>
          <ul className="book-rows">
            {past.map((b) => (
              <BookRow key={b.book_id} book={b} onChange={(change) => patch(b.book_id, change)}>
                <button type="button" className="btn ghost sm" onClick={() => patch(b.book_id, { ended: false, to: '' })}>다시 사용</button>
                <button type="button" className="btn ghost sm danger-text" aria-label={`${b.name.trim() || '교재'} 지우기`} onClick={() => remove(b)}>지우기</button>
              </BookRow>
            ))}
          </ul>
        </details>
      ) : null}
    </div>
  );
}
