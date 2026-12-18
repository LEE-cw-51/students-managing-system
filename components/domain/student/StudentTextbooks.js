'use client';

import { useState } from 'react';
import Modal from '@/components/ui/Modal';
import { EmptyState } from '@/components/ui/Feedback';
import { useToast } from '@/components/ui/Toast';
import { useConfirm } from '@/components/ui/ConfirmDialog';
import { api } from '@/lib/client-api';
import { shortDate } from '@/lib/format';

let newKeys = 0;
const newKey = (prefix) => {
  newKeys += 1;
  return `${prefix}-${newKeys}`;
};

/** Saved books and units → form rows. A unit points at its book by the book's row key. */
function formFrom(own) {
  const books = (own.books || []).map((b) => ({
    key: b.book_id, book_id: b.book_id, name: b.name, class_id: b.class_id || '', from: b.from || '', to: b.to || '', ended: !!b.to
  }));
  const units = (own.units || []).map((u) => ({ key: u.unit_id, unit_id: u.unit_id, book: u.book_id, title: u.title, completed: !!u.completed }));
  return { books, units, class_books_too: own.class_books_too === 'Y' };
}

/** First problem as a message, or ''. */
function problemOf(form) {
  const openNames = new Set();
  for (const b of form.books) {
    const name = b.name.trim();
    if (!name) return '교재 이름을 입력해 주세요.';
    if (b.ended && !b.to) return `「${name}」의 끝낸 날을 입력해 주세요.`;
    if (b.ended && b.from && b.to < b.from) return `「${name}」의 끝낸 날은 시작일 이후여야 합니다.`;
    if (!b.ended && openNames.has(name)) return `사용 중인 교재 「${name}」이(가) 두 번 있습니다.`;
    if (!b.ended) openNames.add(name);
  }
  return '';
}

/** What saveStudentTextbooks takes. A new book sends its row key, which its units use too. */
function payloadOf(studentId, form) {
  return {
    student_id: studentId,
    textbooks: form.books.map((b) => ({
      book_id: b.book_id || b.key, class_id: b.class_id, name: b.name.trim(), from: b.from, to: b.ended ? b.to : ''
    })),
    curriculum: form.units.filter((u) => u.title.trim()).map((u) => {
      const book = form.books.find((b) => b.key === u.book);
      return { unit_id: u.unit_id || '', book_id: book ? book.book_id || book.key : '', title: u.title.trim(), completed: u.completed };
    }),
    class_books_too: form.class_books_too ? 'Y' : ''
  };
}

function BookEditor({ book, units, classes, onBook, onUnits, onRemove }) {
  const label = book.name.trim() || '새 교재';
  const mine = units.filter((u) => u.book === book.key);
  const setUnit = (key, change) => onUnits(units.map((u) => (u.key === key ? { ...u, ...change } : u)));
  return (
    <li className="card own-book" style={{ padding: 12 }}>
      <div className="book-row">
        <input aria-label={`${label} 이름`} value={book.name} placeholder="교재 이름" onChange={(e) => onBook({ name: e.target.value })} />
        <select aria-label={`${label} 반`} value={book.class_id} onChange={(e) => onBook({ class_id: e.target.value })}>
          <option value="">모든 반</option>
          {classes.map((c) => <option key={c.class_id} value={c.class_id}>{c.class_name}</option>)}
        </select>
        <label className="book-date">시작
          <input aria-label={`${label} 시작일`} type="date" value={book.from} onChange={(e) => onBook({ from: e.target.value })} />
        </label>
        <label className="check-label" style={{ margin: 0 }}>
          <input type="checkbox" checked={book.ended} onChange={(e) => onBook({ ended: e.target.checked, to: e.target.checked ? book.to : '' })} />
          다 씀
        </label>
        {book.ended ? (
          <label className="book-date">끝
            <input aria-label={`${label} 끝낸 날`} type="date" value={book.to} min={book.from || undefined} onChange={(e) => onBook({ to: e.target.value })} />
          </label>
        ) : null}
        <button type="button" className="btn ghost sm danger-text" aria-label={`${label} 지우기`} onClick={onRemove}>지우기</button>
      </div>
      <div className="stack-sm" style={{ marginTop: 8 }} role="group" aria-label={`${label} 단원`}>
        <span className="tf-label">단원</span>
        {mine.map((u, n) => (
          <div key={u.key} className="cluster" style={{ flexWrap: 'nowrap' }}>
            <span className="muted" style={{ width: 20 }}>{n + 1}</span>
            <input aria-label={`${label} 단원 ${n + 1}`} value={u.title} placeholder="예: 1. 다항식의 연산" onChange={(e) => setUnit(u.key, { title: e.target.value })} />
            <label className="check-label" style={{ margin: 0, whiteSpace: 'nowrap' }}>
              <input type="checkbox" checked={u.completed} onChange={(e) => setUnit(u.key, { completed: e.target.checked })} />
              끝냄
            </label>
            <button type="button" className="btn ghost sm" aria-label={`${label} 단원 ${n + 1} 삭제`} onClick={() => onUnits(units.filter((x) => x.key !== u.key))}>✕</button>
          </div>
        ))}
        <div>
          <button type="button" className="btn secondary sm" aria-label={`${label} 단원 추가`}
            onClick={() => onUnits([...units, { key: newKey('unit'), unit_id: '', book: book.key, title: '', completed: false }])}>+ 단원</button>
        </div>
      </div>
    </li>
  );
}

function EditModal({ student, own, classes, today, onClose, onSaved }) {
  const toast = useToast();
  const confirm = useConfirm();
  const [form, setForm] = useState(() => formFrom(own));
  const [error, setError] = useState('');
  const [saving, setSaving] = useState(false);
  // A book may sit in a class the student has left; keep it in the list so it can be shown and changed.
  const options = [...classes];
  form.books.forEach((b) => {
    if (b.class_id && !options.some((c) => c.class_id === b.class_id)) {
      const saved = (own.books || []).find((x) => x.class_id === b.class_id);
      options.push({ class_id: b.class_id, class_name: (saved && saved.class_name) || '지난 반' });
    }
  });
  const setBook = (key, change) => setForm((f) => ({ ...f, books: f.books.map((b) => (b.key === key ? { ...b, ...change } : b)) }));
  const addBook = () => setForm((f) => ({
    ...f,
    books: [...f.books, { key: newKey('book'), book_id: '', name: '', class_id: classes.length === 1 ? classes[0].class_id : '', from: today, to: '', ended: false }]
  }));
  const removeBook = async (book) => {
    if (book.book_id) {
      const count = form.units.filter((u) => u.book === book.key && u.title.trim()).length;
      const message = `‘${book.name.trim() || '이름 없는 교재'}’을(를) 지울까요?${count ? ` 단원 ${count}개도 함께 지워집니다.` : ''} 지난 수업 기록의 진도는 그대로 남습니다. 다 쓴 교재라면 ‘다 씀’을 쓰세요.`;
      if (!(await confirm({ message, confirmLabel: '지우기', danger: true }))) return;
    }
    setForm((f) => ({ ...f, books: f.books.filter((b) => b.key !== book.key), units: f.units.filter((u) => u.book !== book.key) }));
  };

  const submit = async (e) => {
    e.preventDefault();
    const problem = problemOf(form);
    if (problem) return setError(problem);
    setError('');
    setSaving(true);
    try {
      await api('saveStudentTextbooks', payloadOf(student.student_id, form));
      toast('개별 교재를 저장했습니다.');
      onSaved();
    } catch (err) {
      setError(err.message);
    } finally {
      setSaving(false);
    }
  };

  return (
    <Modal title={`${student.name} · 개별 교재`} onClose={onClose}>
      <form className="stack" onSubmit={submit}>
        <p className="hint" style={{ margin: 0 }}>개별 진도를 나가는 학생의 교재입니다. 수업 기록에서 교재마다 진도를 적고, 개인 숙제에서 고를 수 있어요.</p>
        {form.books.length ? (
          <ul className="book-rows">
            {form.books.map((b) => (
              <BookEditor key={b.key} book={b} units={form.units} classes={options}
                onBook={(change) => setBook(b.key, change)}
                onUnits={(units) => setForm((f) => ({ ...f, units }))}
                onRemove={() => removeBook(b)} />
            ))}
          </ul>
        ) : <span className="hint">개별 교재가 없습니다.</span>}
        <div className="cluster">
          <button type="button" className="btn secondary sm" onClick={addBook}>교재 추가</button>
        </div>
        <label className="check-label" style={{ margin: 0 }}>
          <input type="checkbox" checked={form.class_books_too} onChange={(e) => setForm((f) => ({ ...f, class_books_too: e.target.checked }))} />
          반 교재 진도도 함께 기록 (끄면 개별 교재 진도를 적은 날은 반 진도 대신 기록)
        </label>
        {error ? <div className="error-box prewrap" role="alert">{error}</div> : null}
        <div className="form-actions">
          <button type="button" className="btn secondary" onClick={onClose}>취소</button>
          <button type="submit" className="btn" disabled={saving}>{saving ? '저장 중…' : '저장'}</button>
        </div>
      </form>
    </Modal>
  );
}

/** The student's own textbooks on the student screen, with an editor. */
export default function StudentTextbooksCard({ data, onChanged }) {
  const s = data.student;
  const own = data.own_textbooks || { books: [], units: [], class_books_too: '' };
  const [editing, setEditing] = useState(false);
  const classes = [...(data.classes || []), ...(data.upcoming_classes || [])]
    .filter((c, i, list) => list.findIndex((x) => x.class_id === c.class_id) === i)
    .map((c) => ({ class_id: c.class_id, class_name: c.class_name }));
  const inUse = own.books.filter((b) => !b.to);
  const past = own.books.filter((b) => b.to);
  const unitsOf = (b) => own.units.filter((u) => u.book_id === b.book_id);
  return (
    <section className="card">
      <div className="card-head">
        <h2>개별 교재</h2>
        <button type="button" className="btn secondary sm" onClick={() => setEditing(true)}>{own.books.length ? '편집' : '교재 추가'}</button>
      </div>
      {inUse.length ? (
        <ul className="sd-lines">
          {inUse.map((b) => {
            const units = unitsOf(b);
            const done = units.filter((u) => u.completed).length;
            return (
              <li key={b.book_id}>
                <span className="sd-line-text">
                  <strong>{b.name}</strong> <span className="muted">· {b.class_id ? b.class_name || '지난 반' : '모든 반'}{units.length ? ` · 단원 ${done}/${units.length}` : ''}</span>
                  {b.last ? <span className="muted"> · 최근 {shortDate(b.last.date)} {b.last.text}</span> : null}
                </span>
              </li>
            );
          })}
        </ul>
      ) : <EmptyState>{own.books.length ? '사용 중인 개별 교재가 없습니다.' : '반 교재와 따로 진도를 나가면 개별 교재를 추가하세요.'}</EmptyState>}
      {inUse.length ? <p className="hint" style={{ margin: '8px 0 0' }}>{own.class_books_too === 'Y' ? '반 교재 진도와 함께 기록합니다.' : '개별 교재 진도를 적은 날은 반 진도 대신 기록합니다.'}</p> : null}
      {past.length ? <p className="hint" style={{ margin: '4px 0 0' }}>다 쓴 교재: {past.map((b) => b.name).join(', ')}</p> : null}
      {editing ? (
        <EditModal student={s} own={own} classes={classes} today={data.today} onClose={() => setEditing(false)}
          onSaved={() => { setEditing(false); onChanged(); }} />
      ) : null}
    </section>
  );
}
