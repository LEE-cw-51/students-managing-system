/**
 * Textbooks of a class and the units that belong to them. Pure functions.
 * Classes.textbooks = [{ book_id, name, from, to }] is the source (to '' = in use). Classes.textbook
 * (names in use) and textbook_history are derived on save for readers that want one line of text.
 */
var LMS = (typeof LMS !== 'undefined') ? LMS : {};
if (typeof module !== 'undefined' && module.exports && typeof require === 'function') {
  LMS = require('./00_Core.js');
}

LMS.MAX_TEXTBOOKS = 30;

LMS.normalizeTextbookHistory = function (list) {
  return LMS.jsonList(list).map(function (row) {
    if (!row) return null;
    var textbook = LMS.toStr(row.textbook);
    if (!textbook) return null;
    var from = LMS.toStr(row.from);
    var to = LMS.toStr(row.to);
    if (from && !LMS.isIsoDate(from)) return null;
    if (to && !LMS.isIsoDate(to)) return null;
    return { textbook: textbook, from: from, to: to };
  }).filter(Boolean);
};

/**
 * 교재 이력 shaped for the class screens: { textbook, from, to, current, label }.
 * current is an open period; label is e.g. "개념원리 (2026-03-01 ~ 2026-05-31)" or "… ~ 사용 중)".
 */
LMS.textbookTimeline = function (history) {
  return LMS.normalizeTextbookHistory(history).map(function (r) {
    var span = (r.from || '시작일 없음') + ' ~ ' + (r.to || '사용 중');
    return { textbook: r.textbook, from: r.from, to: r.to, current: !r.to, label: r.textbook + ' (' + span + ')' };
  });
};

/** True once the class row carries its own list (v9); rows written directly may only have the old fields. */
LMS.hasTextbookList = function (cls) {
  return !!cls && (Array.isArray(cls.textbooks) || LMS.toStr(cls.textbooks) !== '');
};

/**
 * The old fields as a list without ids. `textbook` is what screens showed, so it wins over the
 * history when they disagree: the open period takes that name, or a new open period is added.
 */
function legacyTextbooks_(cls) {
  var name = LMS.toStr(cls && cls.textbook);
  var rows = LMS.normalizeTextbookHistory(cls && cls.textbook_history).map(function (r) {
    return { book_id: '', name: r.textbook, from: r.from, to: r.to };
  });
  if (!name || rows.some(function (r) { return !r.to && r.name === name; })) return rows;
  var open = rows.filter(function (r) { return !r.to; })[0];
  if (open) return rows.map(function (r) { return r === open ? Object.assign({}, r, { name: name }) : r; });
  return rows.concat([{ book_id: '', name: name, from: '', to: '' }]);
}

/** Every textbook of the class: [{ book_id, name, from, to }]. The one reader for both shapes. */
LMS.classTextbooks = function (cls) {
  if (!LMS.hasTextbookList(cls)) return legacyTextbooks_(cls);
  return LMS.jsonList(cls.textbooks).filter(function (b) { return b && LMS.toStr(b.name); }).map(function (b) {
    return { book_id: LMS.toStr(b.book_id), name: LMS.toStr(b.name), from: LMS.toStr(b.from), to: LMS.toStr(b.to) };
  });
};

LMS.openTextbooks = function (books) {
  return (books || []).filter(function (b) { return !b.to; });
};

/** Books whose period covers the date. */
LMS.textbooksOn = function (books, date) {
  return (books || []).filter(function (b) { return (!b.from || b.from <= date) && (!b.to || b.to >= date); });
};

LMS.textbooksEqual = function (a, b) {
  var key = function (list) {
    return JSON.stringify((list || []).map(function (x) {
      return [LMS.toStr(x && x.book_id), LMS.toStr(x && x.name), LMS.toStr(x && x.from), LMS.toStr(x && x.to)];
    }));
  };
  return key(a) === key(b);
};

/**
 * Validate a full textbook list. Rows keep a book_id found in `stored`; any other id is a key made by
 * the caller for a new book and gets a fresh id from makeId. Returns { textbooks, ids } where ids maps
 * the sent key to the saved id, so units sent along can follow.
 */
LMS.normalizeTextbooks = function (list, stored, makeId) {
  var rows = LMS.jsonList(list);
  if (rows.length > LMS.MAX_TEXTBOOKS) throw new Error('교재는 ' + LMS.MAX_TEXTBOOKS + '권까지 입력할 수 있습니다.');
  var known = {};
  (stored || []).forEach(function (b) { if (b.book_id) known[b.book_id] = true; });
  var ids = {};
  var used = {};
  var openNames = {};
  var textbooks = rows.map(function (b, i) {
    var name = LMS.clipText(b && b.name, 100);
    if (!name) throw new Error((i + 1) + '번째 교재의 이름을 입력해 주세요.');
    var from = LMS.toStr(b.from);
    var to = LMS.toStr(b.to);
    if (from && !LMS.isIsoDate(from)) throw new Error('교재 「' + name + '」의 시작일 형식이 올바르지 않습니다.');
    if (to && !LMS.isIsoDate(to)) throw new Error('교재 「' + name + '」의 끝낸 날 형식이 올바르지 않습니다.');
    if (from && to && to < from) throw new Error('교재 「' + name + '」의 끝낸 날은 시작일 이후여야 합니다.');
    if (!to && openNames[name]) throw new Error('사용 중인 교재 「' + name + '」이(가) 두 번 있습니다.');
    if (!to) openNames[name] = true;
    var sent = LMS.toStr(b.book_id);
    if (sent && ids[sent] !== undefined) throw new Error('교재 「' + name + '」이(가) 목록에 두 번 있습니다.');
    var id = known[sent] && !used[sent] ? sent : (makeId ? makeId() : sent);
    used[id] = true;
    if (sent) ids[sent] = id;
    return { book_id: id, name: name, from: from, to: to };
  });
  return { textbooks: textbooks, ids: ids };
};

/** Error for a one-name textbook change without a usable date, or '' when the change needs none. */
LMS.textbookChangeDateError = function (nextName, date) {
  if (LMS.isIsoDate(LMS.toStr(date))) return '';
  return nextName ? '교재를 바꿀 때는 시작일을 입력해 주세요.' : '교재를 비울 때는 끝내는 날을 입력해 주세요.';
};

/**
 * Change a class that uses one textbook (or none) by name alone. For a new name, date is its first
 * day and the previous one ends the day before (or that same day when it started then). An empty
 * name ends the previous one on date. With several in use the name cannot say which one to change.
 */
LMS.replaceTextbook = function (books, nextName, date) {
  var next = LMS.clipText(nextName, 100);
  var open = LMS.openTextbooks(books);
  if (open.length > 1) {
    throw new Error('교재를 여러 권 쓰는 반입니다(' + open.map(function (b) { return b.name; }).join(', ') +
      '). 이름 하나로는 어느 교재를 바꿀지 알 수 없으니 교재 목록(textbooks)으로 바꿔 주세요.');
  }
  var problem = LMS.textbookChangeDateError(next, date);
  if (problem) throw new Error(problem);
  var day = LMS.toStr(date);
  var rows = (books || []).map(function (b) {
    if (b.to) return b;
    if (b.from && day < b.from) {
      throw new Error((next ? '새 교재 시작일은' : '교재를 끝내는 날은') + ' 이전 교재 시작일(' + b.from + ')부터 고를 수 있습니다.');
    }
    return Object.assign({}, b, { to: next && b.from !== day ? LMS.addDays(day, -1) : day });
  });
  return next ? rows.concat([{ book_id: '', name: next, from: day, to: '' }]) : rows;
};

/** The derived one-line fields: names in use, and every period in list order (new books go last). */
LMS.textbookFields = function (books) {
  return {
    textbook: LMS.openTextbooks(books).map(function (b) { return b.name; }).join(', '),
    textbook_history: (books || []).map(function (b) {
      return { textbook: b.name, from: b.from, to: b.to };
    })
  };
};

/**
 * Point units at their textbook by book_id (through `ids` for keys of books saved just now).
 * book_id '' means 교재 미지정 and stays that way, also when its old name matches another book: deleting
 * one of two same-named books (A→B→A) must not hand its units to the other. Only a unit that has no
 * book_id field at all (older data or an older screen) is matched by name: a book in use first, then
 * the latest.
 */
LMS.linkUnits = function (units, books, ids) {
  var byId = {};
  (books || []).forEach(function (b) { if (b.book_id) byId[b.book_id] = b; });
  return (units || []).map(function (u) {
    var sent = LMS.toStr(u.book_id);
    var name = LMS.toStr(u.textbook);
    if (u.book_id !== undefined && u.book_id !== null) {
      var book = byId[(ids && ids[sent]) || sent];
      return Object.assign({}, u, { book_id: book ? book.book_id : '', textbook: book ? book.name : name });
    }
    var same = (books || []).filter(function (b) { return name && b.name === name; });
    var match = LMS.openTextbooks(same)[0] || same[same.length - 1];
    // Books of a row read before the migration have no id yet: leave the unit open to a later match.
    if (match && !match.book_id) return u;
    return Object.assign({}, u, { book_id: match ? match.book_id : '', textbook: name });
  });
};

/** Units stored on the class: [{ unit_id, book_id, textbook, title, sessions, completed }]. */
LMS.classCurriculum = function (cls) {
  var units = LMS.jsonList(cls && cls.curriculum).filter(function (u) {
    return u && LMS.toStr(u.unit_id) && LMS.toStr(u.title);
  }).map(function (u) {
    return {
      unit_id: LMS.toStr(u.unit_id),
      book_id: u.book_id,
      textbook: LMS.toStr(u.textbook),
      title: LMS.toStr(u.title),
      sessions: Math.max(1, Math.min(LMS.CURRICULUM_MAX_SESSIONS, Math.round(Number(u.sessions)) || 1)),
      completed: u.completed === true || u.completed === 'true'
    };
  });
  return LMS.linkUnits(units, LMS.classTextbooks(cls));
};

/**
 * Settle the per-textbook progress of a validated class session input: every book must belong to the
 * class or to the stored record, names come from the class, and progress is derived from the list. An
 * empty list means one text (progress). Input without book_progress is returned as it is. Running it
 * on its own result changes nothing.
 */
LMS.resolveBookProgress = function (input, cls, stored) {
  if (input.book_progress === undefined) return input;
  if (!input.book_progress.length) return Object.assign({}, input, { progress: LMS.toStr(input.progress) });
  var books = LMS.classTextbooks(cls).filter(function (b) { return b.book_id; });
  var inClass = {};
  books.forEach(function (b) { inClass[b.book_id] = true; });
  // A book deleted from the class keeps the name its record was saved with.
  var known = books.concat(LMS.bookProgressList(stored && stored.book_progress).filter(function (p) { return !inClass[p.book_id]; }));
  var byId = {};
  input.book_progress.forEach(function (p) {
    if (!known.some(function (b) { return b.book_id === p.book_id; })) {
      throw new Error('진도를 적은 교재(' + p.book_id + ')가 이 반의 교재 목록에 없습니다.');
    }
    if (byId[p.book_id]) throw new Error('같은 교재의 진도가 두 번 들어 있습니다.');
    byId[p.book_id] = p;
  });
  var list = known.filter(function (b) { return byId[b.book_id]; }).map(function (b) {
    return { book_id: b.book_id, name: b.name, text: byId[b.book_id].text };
  });
  var text = LMS.bookProgressText(list);
  if (LMS.toStr(input.progress) && LMS.toStr(input.progress) !== text) {
    throw new Error('진도(progress)와 교재별 진도(book_progress)는 한 번에 하나만 넣어 주세요.');
  }
  return Object.assign({}, input, { book_progress: list, progress: text });
};

/**
 * Where the class is now, from its sessions: the latest progress. When that one is per textbook, books
 * in use that it does not mention are filled in from the last session that covered them.
 */
LMS.latestClassProgress = function (sessions, books) {
  var rows = (sessions || []).filter(function (r) { return LMS.toStr(r.progress); }).slice().sort(function (a, b) {
    return LMS.toStr(b.lesson_date).localeCompare(LMS.toStr(a.lesson_date));
  });
  if (!rows.length) return '';
  var latest = LMS.bookProgressList(rows[0].book_progress);
  if (!latest.length) return LMS.toStr(rows[0].progress);
  var missing = LMS.openTextbooks(books).map(function (b) {
    if (latest.some(function (p) { return p.book_id === b.book_id; })) return null;
    return LMS.lastBookProgress(rows, b.book_id);
  }).filter(Boolean);
  var found = latest.concat(missing);
  var inOrder = (books || []).map(function (b) {
    var hit = found.filter(function (p) { return p.book_id === b.book_id; })[0];
    return hit && { book_id: b.book_id, name: b.name, text: hit.text };
  }).filter(Boolean);
  var gone = found.filter(function (p) { return !inOrder.some(function (q) { return q.book_id === p.book_id; }); });
  return LMS.bookProgressText(inOrder.concat(gone));
};

/** The newest entry of one book in sessions sorted newest first: { book_id, name, text, date }, or null. */
LMS.lastBookProgress = function (sessions, bookId) {
  for (var i = 0; i < sessions.length; i++) {
    var hit = LMS.bookProgressList(sessions[i].book_progress).filter(function (p) { return p.book_id === bookId; })[0];
    if (hit) return Object.assign({}, hit, { date: LMS.toStr(sessions[i].lesson_date) });
  }
  return null;
};

/**
 * What a daily plan puts in each book's progress box: the plan title when all its units are of one
 * book, else the unit titles of each. {} when a unit has no book, as the title cannot be split then.
 */
LMS.planProgressByBook = function (plan, curriculum) {
  var ids = LMS.jsonList(plan && plan.unit_ids).map(LMS.toStr);
  var units = (curriculum || []).filter(function (u) { return ids.indexOf(u.unit_id) !== -1; });
  if (!units.length || units.some(function (u) { return !u.book_id; })) return {};
  var titles = {};
  units.forEach(function (u) { titles[u.book_id] = (titles[u.book_id] || []).concat(u.title); });
  var bookIds = Object.keys(titles);
  var out = {};
  bookIds.forEach(function (id) {
    out[id] = bookIds.length === 1 && LMS.toStr(plan.title) ? LMS.toStr(plan.title) : titles[id].join(', ');
  });
  return out;
};

/** Books that kept their id but got another name: { book_id: new name }. */
LMS.renamedTextbooks = function (before, after) {
  var names = {};
  after.forEach(function (b) {
    if (b.book_id && before.some(function (p) { return p.book_id === b.book_id && p.name !== b.name; })) names[b.book_id] = b.name;
  });
  return names;
};

/** What changed between two lists, as short Korean lines (AI proposals show these before approval). */
LMS.textbookChanges = function (before, after) {
  var span = function (b) { return (b.from || '시작일 없음') + ' ~ ' + (b.to || '사용 중'); };
  var find = function (list, id) { return id ? list.filter(function (b) { return b.book_id === id; })[0] : null; };
  var lines = [];
  after.forEach(function (b) {
    var prev = find(before, b.book_id);
    if (!prev) { lines.push('교재 추가 「' + b.name + '」 (' + span(b) + ')'); return; }
    if (prev.name !== b.name) lines.push('교재 이름 「' + prev.name + '」 → 「' + b.name + '」');
    if (span(prev) !== span(b)) lines.push('교재 「' + b.name + '」 기간 ' + span(prev) + ' → ' + span(b));
  });
  before.forEach(function (b) {
    if (!find(after, b.book_id)) lines.push('교재 「' + b.name + '」 목록에서 삭제');
  });
  return lines;
};

if (typeof module !== 'undefined' && module.exports) {
  module.exports = LMS;
}
