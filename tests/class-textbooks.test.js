'use strict';

const { describe, it } = require('node:test');
const assert = require('node:assert/strict');
const LMS = require('../src/01_Service.js');
const { createMemoryStore } = require('./memory-store.js');

const TODAY = '2026-12-13';
const book = (book_id, name, from = '', to = '') => ({ book_id, name, from, to });

function twoBooks() {
  const store = createMemoryStore({ today: TODAY });
  const api = LMS.createService(store);
  const cls = api.createClass({
    class_name: 'A반',
    textbooks: [book('new-1', '개념원리', '2026-09-01'), book('new-2', '쎈', '2026-10-01')],
    curriculum: [
      { book_id: 'new-1', title: '다항식', sessions: 2, completed: true },
      { book_id: 'new-2', title: '유형 1', sessions: 1 },
      { book_id: 'new-1', title: '나머지정리', sessions: 1 }
    ]
  });
  return { store, api, cls };
}

describe('several textbooks in a class', () => {
  it('gives new books an id, links the units sent with them and derives the one-line fields', () => {
    const { cls } = twoBooks();
    assert.deepEqual(cls.textbooks, [book('TXB_000001', '개념원리', '2026-09-01'), book('TXB_000002', '쎈', '2026-10-01')]);
    assert.equal(cls.textbook, '개념원리, 쎈');
    assert.deepEqual(cls.curriculum.map((u) => [u.book_id, u.textbook]), [['TXB_000001', '개념원리'], ['TXB_000002', '쎈'], ['TXB_000001', '개념원리']]);
  });

  it('renames without a date, keeping the id, the dates and the units', () => {
    const { api, cls } = twoBooks();
    const next = api.updateClass({ class_id: cls.class_id, class_name: 'A반', textbooks: [book('TXB_000001', '개념원리 중2-2', '2026-09-01'), cls.textbooks[1]] });
    assert.equal(next.textbook, '개념원리 중2-2, 쎈');
    assert.equal(next.textbooks[0].book_id, 'TXB_000001');
    assert.deepEqual(next.curriculum.map((u) => u.textbook), ['개념원리 중2-2', '쎈', '개념원리 중2-2']);
    assert.deepEqual(next.curriculum.map((u) => u.unit_id), cls.curriculum.map((u) => u.unit_id));
    assert.equal(next.curriculum[0].completed, true);
  });

  it('replaces one book on the day it started and leaves the other in use', () => {
    const { api, cls } = twoBooks();
    const next = api.updateClass(Object.assign({}, cls, {
      textbooks: [cls.textbooks[0], book('TXB_000002', '쎈', '2026-10-01', '2026-10-01'), book('new-9', '라이트쎈', '2026-10-01')]
    }));
    assert.equal(next.textbook, '개념원리, 라이트쎈');
    assert.equal(next.textbooks[2].book_id, 'TXB_000003');
    assert.deepEqual(next.textbook_history.map((h) => [h.textbook, h.to]), [['개념원리', ''], ['쎈', '2026-10-01'], ['라이트쎈', '']]);
  });

  it('never reuses the id of a removed book, and keeps its units without a book', () => {
    const { api, cls } = twoBooks();
    const one = api.updateClass(Object.assign({}, cls, { textbooks: [cls.textbooks[0]] }));
    assert.deepEqual(one.curriculum.map((u) => [u.title, u.book_id]), [['다항식', 'TXB_000001'], ['유형 1', ''], ['나머지정리', 'TXB_000001']]);
    const again = api.updateClass(Object.assign({}, one, { textbooks: [one.textbooks[0], book('', '새 책')] }));
    assert.equal(again.textbooks[1].book_id, 'TXB_000003');
  });

  it('removing one of two same-named books leaves its units 교재 미지정 (no name reattach)', () => {
    const api = LMS.createService(createMemoryStore({ today: TODAY }));
    const cls = api.createClass({
      class_name: 'A반',
      textbooks: [
        book('new-1', 'A', '', '2026-03-31'),
        book('new-2', 'B', '2026-04-01', '2026-05-31'),
        book('new-3', 'A', '2026-06-01')
      ],
      curriculum: [
        { book_id: 'new-1', title: '과거 A 단원', sessions: 1 },
        { book_id: 'new-3', title: '현재 A 단원', sessions: 1 }
      ]
    });
    const pastA = cls.textbooks[0].book_id;
    const currentA = cls.textbooks[2].book_id;
    const next = api.updateClass(Object.assign({}, cls, {
      textbooks: cls.textbooks.filter((b) => b.book_id !== pastA)
    }));
    assert.deepEqual(
      next.curriculum.map((u) => [u.title, u.book_id, u.textbook]),
      [['과거 A 단원', '', 'A'], ['현재 A 단원', currentA, 'A']]
    );
    const ids = (c) => c.curriculum.map((u) => u.book_id);
    assert.deepEqual(ids(api.getClass(cls.class_id)), ['', currentA], 'reading does not reattach it');
    assert.deepEqual(ids(api.updateClass(Object.assign({}, api.getClass(cls.class_id), { memo: '메모' }))), ['', currentA], 'nor does a later save');
  });

  it('matches units by name only when they carry no book_id field', () => {
    const { api, cls } = twoBooks();
    const next = api.updateClass(Object.assign({}, cls, { curriculum: [{ title: '옛 화면', textbook: '쎈' }, { title: '미지정', textbook: '쎈', book_id: '' }] }));
    assert.deepEqual(next.curriculum.map((u) => u.book_id), ['TXB_000002', '']);
  });

  it('changes nothing about the books on a memo edit, a progress-only form or a close', () => {
    const { api, cls } = twoBooks();
    api.updateClass(Object.assign({}, cls, { current_progress: '3단원' }));
    const memo = api.updateClass({ class_id: cls.class_id, class_name: 'A반', memo: '메모' });
    assert.equal(memo.current_progress, '3단원', 'a form without the field does not blank it');
    const closed = api.closeClass(cls.class_id);
    assert.equal(closed.status, '종료');
    ['textbooks', 'textbook', 'textbook_history', 'curriculum'].forEach((k) => assert.deepEqual(closed[k], cls[k], k));
  });

  it('rejects bad lists', () => {
    const { api, cls } = twoBooks();
    const save = (textbooks, more) => () => api.updateClass(Object.assign({}, cls, { textbooks }, more));
    assert.throws(save([book('', ' ')]), /이름을 입력/);
    assert.throws(save([book('', '쎈', '2026-10-02', '2026-10-01')]), /시작일 이후/);
    assert.throws(save([book('', '쎈', '10월')]), /시작일 형식/);
    assert.throws(save([book('', '쎈'), book('', '쎈')]), /두 번/);
    assert.throws(save([cls.textbooks[0], cls.textbooks[0]]), /두 번/);
    assert.throws(save([cls.textbooks[0]], { textbook: '다른 책' }), /하나만/);
  });

  it('does not guess which book a lone name means', () => {
    const { api, cls } = twoBooks();
    assert.throws(() => api.updateClass(Object.assign({}, cls, { textbook: '블랙라벨', textbook_started_on: TODAY })), /여러 권 쓰는 반/);
    assert.throws(() => api.previewAgentAction('update_class', { class_id: cls.class_id, textbook: '블랙라벨', textbook_started_on: TODAY }), /여러 권 쓰는 반/);
  });

  it('proposes a list change with what is renamed, added and removed', () => {
    const { api, cls } = twoBooks();
    const preview = api.previewAgentAction('update_class', { class_id: cls.class_id, textbooks: [{ book_id: 'TXB_000001', name: '개념원리 개정판', from: '2026-09-01' }, { name: 'RPM', from: TODAY }] });
    assert.match(preview.text, /「개념원리」 → 「개념원리 개정판」.*교재 추가 「RPM」.*교재 「쎈」 목록에서 삭제.*단원 1개가 교재 미지정/);
    assert.throws(() => api.previewAgentAction('update_class', { class_id: cls.class_id, textbooks: [{ book_id: 'TXB_999999', name: 'x' }] }), /찾을 수 없습니다/);
    assert.throws(() => api.previewAgentAction('update_class', { class_id: cls.class_id, textbooks: cls.textbooks }), /바뀌는 내용이 없습니다/);
  });

  it('swaps a single book by name on the same day', () => {
    const api = LMS.createService(createMemoryStore({ today: TODAY }));
    const cls = api.createClass({ class_name: 'B반', textbook: '쎈', textbook_started_on: TODAY });
    const next = api.updateClass(Object.assign({}, cls, { textbook: '라이트쎈', textbook_started_on: TODAY }));
    assert.deepEqual(next.textbooks, [book('TXB_000001', '쎈', TODAY, TODAY), book('TXB_000002', '라이트쎈', TODAY)]);
  });
});

it('the in-app assistant can read the book ids it must send back', async () => {
  const { assistantTools } = await import('../lib/agent-tools.js');
  const { api, cls } = twoBooks();
  const row = assistantTools().find((t) => t.name === 'list_classes').call(api, {})[0];
  assert.deepEqual(row.textbooks, cls.textbooks);
});

describe('v9: textbook history becomes the textbook list', () => {
  const h = (textbook, from, to) => ({ textbook, from, to });
  const unit = (unit_id, textbook) => ({ unit_id, textbook, title: unit_id, sessions: 1, completed: false });
  const CASES = [
    ['name without history', '쎈', undefined, [['쎈', '', '']]],
    ['open period', '쎈', [h('쎈', '2026-03-01', '')], [['쎈', '2026-03-01', '']]],
    ['all closed, no name', '', [h('쎈', '2026-03-01', '2026-06-30')], [['쎈', '2026-03-01', '2026-06-30']]],
    ['all closed but a name is shown', 'RPM', [h('쎈', '2026-03-01', '2026-06-30')], [['쎈', '2026-03-01', '2026-06-30'], ['RPM', '', '']]],
    ['the shown name wins over the open period', 'RPM', [h('쎈', '2026-03-01', '')], [['RPM', '2026-03-01', '']]],
    ['A → B → A', 'A', [h('A', '', '2026-03-31'), h('B', '2026-04-01', '2026-05-31'), h('A', '2026-06-01', '')],
      [['A', '', '2026-03-31'], ['B', '2026-04-01', '2026-05-31'], ['A', '2026-06-01', '']]],
    ['no textbook', '', [], []]
  ];

  function v8(classes) {
    const store = createMemoryStore({ today: TODAY });
    store.writeTable('Classes', classes);
    store.writeTable('_Meta', store.readTable('_Meta').concat([{ prefix: 'SCHEMA', next_seq: 8 }]));
    return store;
  }

  CASES.forEach(([title, textbook, textbook_history, expected]) => it(title, () => {
    const store = v8([{ class_id: 'CLS_1', class_name: 'A반', textbook, textbook_history }]);
    LMS.createService(store).ensureSchema();
    const row = store.readTable('Classes')[0];
    assert.deepEqual(row.textbooks.map((b) => [b.name, b.from, b.to]), expected);
    assert.ok(row.textbooks.every((b) => /^TXB_/.test(b.book_id)));
    assert.equal(row.textbook, textbook, 'the old fields stay as they were');
    assert.deepEqual(row.textbook_history, textbook_history);
  }));

  it('links units by name, the book in use first, and changes nothing on a second run', () => {
    const store = v8([{
      class_id: 'CLS_1', class_name: 'A반', textbook: 'A',
      textbook_history: [h('A', '', '2026-03-31'), h('B', '2026-04-01', '2026-05-31'), h('A', '2026-06-01', '')],
      curriculum: [unit('U1', 'A'), unit('U2', ''), unit('U3', 'B'), unit('U4', '없는 책')]
    }]);
    assert.equal(LMS.createService(store).ensureSchema(), true);
    const classes = store.readTable('Classes');
    assert.deepEqual(classes[0].curriculum.map((u) => [u.unit_id, u.book_id, u.textbook]),
      [['U1', 'TXB_000003', 'A'], ['U2', '', ''], ['U3', 'TXB_000002', 'B'], ['U4', '', '없는 책']]);
    const seq = () => store.readTable('_Meta').find((m) => m.prefix === 'TXB').next_seq;
    assert.equal(seq(), 4);
    store.writeTable('_Meta', store.readTable('_Meta').map((m) => (m.prefix === 'SCHEMA' ? { prefix: 'SCHEMA', next_seq: 8 } : m)));
    assert.equal(LMS.createService(store).ensureSchema(), true);
    assert.deepEqual(store.readTable('Classes'), classes);
    assert.equal(seq(), 4);
  });
});
