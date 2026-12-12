'use client';

import { useState } from 'react';
import { useConfirm } from '@/components/ui/ConfirmDialog';

const newUnit = (bookId, title = '', sessions = 1) => ({ unit_id: '', book_id: bookId, textbook: '', title, sessions });

/** "단원 / 횟수" per line → rows of one book. Lines without a count get 1 meeting. */
export function parseCurriculumText(text, bookId) {
  return String(text || '').split(/\n+/).map((line) => line.trim()).filter(Boolean).map((line) => {
    const m = /^(.*?)\s*[/|,\t]\s*(\d+)\s*(회)?$/.exec(line);
    return newUnit(bookId || '', (m ? m[1] : line).trim(), m ? Number(m[2]) : 1);
  }).filter((u) => u.title);
}

/** Units of one book, each with its place (`at`) in the whole list. "지금" is kept per book. */
function UnitGroup({ book, heading, units, books, onUnits, onAdd, onMoveToBook }) {
  const confirm = useConfirm();
  const [paste, setPaste] = useState('');
  const [pasting, setPasting] = useState(false);
  const bookId = book ? book.book_id : '';
  const total = units.reduce((n, r) => n + (Number(r.sessions) || 0), 0);
  const current = units.some((r) => r.completed) ? units.findIndex((r) => !r.completed) : 0;
  const label = heading ? `${heading} ` : '';
  const edit = (i, change) => onUnits(units.map((r, j) => (j === i ? { ...r, ...change } : r)));
  const swap = (i, j) => onUnits(units.map((r, k) => (k === i ? units[j] : k === j ? units[i] : r)));
  const remove = async (i) => {
    if (units[i].unit_id && !(await confirm({ message: `‘${units[i].title}’ 단원을 뺄까요? 이 단원으로 잡힌 계획은 단원 연결만 끊기고 남아 있습니다.`, confirmLabel: '빼기', danger: true }))) return;
    onUnits(units.filter((_, j) => j !== i));
  };

  return (
    <div className="stack-sm unit-group">
      {heading ? <strong>{heading}{book && book.ended ? <span className="muted"> · 사용 종료</span> : null}</strong> : null}
      {onMoveToBook ? (
        <label className="cluster hint">이 단원들을 다른 교재로 옮기기
          <select value="" onChange={(e) => onMoveToBook(e.target.value)}>
            <option value="">선택</option>
            {books.filter((b) => b !== book).map((b) => <option key={b.book_id} value={b.book_id}>{b.name.trim()}</option>)}
          </select>
        </label>
      ) : null}
      {units.length ? (
        <ol className="curriculum-rows">
          {units.map((r, i) => (
            <li key={r.unit_id || `new-${r.at}`}>
              <input aria-label={`${label}${i + 1}번째 단원 이름`} value={r.title} onChange={(e) => edit(i, { title: e.target.value })} placeholder="단원 이름" />
              <input aria-label={`${label}${i + 1}번째 단원 수업 횟수`} data-unit-sessions={r.at} inputMode="numeric" className="curriculum-sessions" value={r.sessions}
                onChange={(e) => edit(i, { sessions: e.target.value.replace(/\D/g, '') })} />
              <span className="muted">회</span>
              <label className="check-label curriculum-done" title="지금 나가는 단원 (앞 단원은 끝난 것으로 봅니다)">
                <input type="radio" name={`curriculum-current-${bookId}`} checked={i === current}
                  onChange={() => onUnits(units.map((u, j) => ({ ...u, completed: j < i })))} /> 지금
              </label>
              <span className="cluster">
                <button type="button" className="btn ghost sm" onClick={() => swap(i, i - 1)} disabled={i === 0} aria-label="위로">▲</button>
                <button type="button" className="btn ghost sm" onClick={() => swap(i, i + 1)} disabled={i === units.length - 1} aria-label="아래로">▼</button>
                <button type="button" className="btn ghost sm danger-text" onClick={() => remove(i)} aria-label={`${r.title || `${i + 1}번째 단원`} 빼기`}>빼기</button>
              </span>
            </li>
          ))}
        </ol>
      ) : null}
      <div className="cluster">
        <button type="button" className="btn secondary sm" onClick={() => onAdd([newUnit(bookId)])}>단원 추가</button>
        <button type="button" className="btn ghost sm" onClick={() => setPasting((v) => !v)}>여러 줄 붙여넣기</button>
        {units.length ? <span className="muted">총 {units.length}단원 · {total}회</span> : null}
      </div>
      {pasting ? (
        <div className="stack-sm">
          <textarea rows={4} value={paste} onChange={(e) => setPaste(e.target.value)} aria-label={`${label}단원 목록 붙여넣기`}
            placeholder={'한 줄에 한 단원, 수업 횟수는 / 뒤에\n1. 다항식의 연산 / 3\n2. 나머지정리 / 2'} />
          <div className="cluster">
            <button type="button" className="btn sm" disabled={!paste.trim()} onClick={() => { onAdd(parseCurriculumText(paste, bookId)); setPaste(''); setPasting(false); }}>목록에 추가</button>
          </div>
        </div>
      ) : null}
    </div>
  );
}

/**
 * Ordered unit list for the class, grouped by textbook. unit_id stays on each row through edits and
 * moves so the plans that already point at a unit stay linked. "지금" marks where the class is in that
 * book: every unit of the book before it is stored as completed, so the next draft starts there.
 * `books` are form rows of TextbookEditor; units point at them by book_id.
 */
export default function CurriculumEditor({ value, onChange, books }) {
  const rows = (value || []).map((r, at) => ({ ...r, at }));
  const named = (books || []).filter((b) => b.name.trim());
  const of = (id) => rows.filter((r) => r.book_id === id);
  const loose = rows.filter((r) => !(books || []).some((b) => b.book_id === r.book_id));
  // A book whose name box is empty for a moment keeps its units on screen.
  const shown = [...named.filter((b) => !b.ended), ...(books || []).filter((b) => (b.ended || !b.name.trim()) && of(b.book_id).length)];
  const groups = [
    ...shown.map((book) => ({ key: book.book_id, book, heading: book.name.trim() || '이름 없는 교재', units: of(book.book_id) })),
    ...(loose.length || !shown.length ? [{ key: 'none', book: null, heading: shown.length ? '교재 미지정' : '', units: loose }] : [])
  ];
  const clean = ({ at, ...unit }) => unit;

  // The group's units go back into the places the group held, so the order across books is kept.
  const replaceGroup = (before, after) => {
    const places = before.map((u) => u.at);
    const next = rows.map((r) => {
      const i = places.indexOf(r.at);
      return i === -1 ? r : after[i];
    });
    onChange(next.filter(Boolean).map(clean));
  };

  return (
    <div className="stack">
      {groups.map((g) => (
        <UnitGroup key={g.key} book={g.book} heading={g.heading} units={g.units} books={named}
          onUnits={(after) => replaceGroup(g.units, after)}
          onAdd={(added) => onChange([...rows.map(clean), ...added])}
          onMoveToBook={(!g.book || g.book.ended) && g.units.length && named.some((b) => b !== g.book)
            ? (id) => replaceGroup(g.units, g.units.map((u) => ({ ...u, book_id: id }))) : null} />
      ))}
      <span className="hint">{rows.length
        ? '‘지금’은 그 교재에서 지금 나가는 단원입니다. 그 앞 단원은 끝난 것으로 보고 다음 초안을 이 단원부터 짭니다.'
        : '단원을 순서대로 넣으면 강의 계획 초안을 실제 수업일에 맞춰 만들 수 있습니다.'}</span>
    </div>
  );
}
