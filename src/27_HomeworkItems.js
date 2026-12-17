/**
 * Homework lines that belong to a textbook of the class, or to none (교재 외). Pure functions.
 * HomeworkItems.text is what the teacher typed and book_id / book_name the textbook; title is derived
 * from them, so every reader that shows or compares titles tells two books' "80쪽" apart.
 */
var LMS = (typeof LMS !== 'undefined') ? LMS : {};
if (typeof module !== 'undefined' && module.exports && typeof require === 'function') {
  LMS = require('./00_Core.js');
  require('./26_Textbooks.js');
}

/** One homework line: title is split by line later, so a line break inside it becomes a space. */
function oneLine_(value) {
  return LMS.toStr(value).replace(/\s*\n\s*/g, ' ');
}

/**
 * Stored items whose typed text (not title) is `text`, when they all belong to one textbook. Empty when
 * none match, when a 교재 외 line has the same text, or when two textbooks have it, as the book is unclear.
 */
function sameTextInOneBook_(storedItems, text) {
  var hits = (storedItems || []).filter(function (row) { return oneLine_(LMS.homeworkItemBook(row).text) === text; });
  var bookIds = hits.map(function (row) { return LMS.toStr(row.book_id); });
  var one = bookIds.length && bookIds.every(function (id) { return id && id === bookIds[0]; });
  return one ? hits : [];
}

/** The textbook part of a stored item. Rows saved before textbooks have only a title. */
LMS.homeworkItemBook = function (row) {
  return {
    book_id: LMS.toStr(row.book_id),
    book_name: LMS.toStr(row.book_name),
    text: LMS.toStr(row.text) || LMS.toStr(row.title)
  };
};

/**
 * Textbooks homework of a day may use: those of the class, and any its stored items already have (a
 * book deleted from the class keeps the name it was saved with). [{ book_id, name }]
 */
LMS.homeworkBooks = function (books, storedItems) {
  var out = (books || []).filter(function (b) { return b.book_id; }).map(function (b) { return { book_id: b.book_id, name: b.name }; });
  (storedItems || []).forEach(function (row) {
    var book = LMS.homeworkItemBook(row);
    if (!book.book_id || out.some(function (b) { return b.book_id === book.book_id; })) return;
    out.push({ book_id: book.book_id, name: book.book_name });
  });
  return out;
};

/**
 * Settle sent homework lines into [{ item_id, book_id, book_name, text, title }], leaving out blank ones.
 * A line with a book_id field says its own textbook ('' = 교재 외). One without it (a text, or { title }
 * of an older form) keeps the textbook of the stored item with the same title, or with the same text
 * when only one textbook has that text; else it is 교재 외.
 * Running it on its own result changes nothing.
 * books: LMS.homeworkBooks; storedItems: every stored item of the day.
 */
LMS.resolveHomeworkItems = function (list, books, storedItems) {
  return (Array.isArray(list) ? list : []).map(function (sent) {
    var it = sent && typeof sent === 'object' ? sent : { title: sent };
    var itemId = LMS.toStr(it.item_id);
    var saysBook = it.book_id !== undefined && it.book_id !== null;
    var bookId = saysBook ? LMS.toStr(it.book_id) : '';
    var text = oneLine_(saysBook && it.text !== undefined ? it.text : it.title);
    if (!text) return null;
    if (!saysBook) {
      var same = (storedItems || []).filter(function (row) { return oneLine_(row.title) === text; });
      // "80쪽" sent without its textbook name: the stored line with that text, when only one textbook has it.
      if (!same.length) same = sameTextInOneBook_(storedItems, text);
      var stored = same.filter(function (row) { return itemId && LMS.toStr(row.item_id) === itemId; })[0] || same[0];
      var kept = stored ? LMS.homeworkItemBook(stored) : null;
      if (kept && kept.book_id) {
        bookId = kept.book_id;
        text = oneLine_(kept.text);
      }
    }
    var book = bookId ? books.filter(function (b) { return b.book_id === bookId; })[0] : null;
    if (bookId && !book) throw new Error('숙제를 낸 교재(' + bookId + ')가 이 반의 교재 목록에 없습니다.');
    return {
      item_id: itemId,
      book_id: bookId,
      book_name: book ? book.name : '',
      text: text,
      title: LMS.homeworkTitle(book ? book.name : '', text)
    };
  }).filter(Boolean);
};

/** Items of one owner in stored order. */
LMS.sortHomeworkRows = function (rows) {
  return rows.slice().sort(function (a, b) {
    return ((Number(a.sort_order) || 0) - (Number(b.sort_order) || 0)) ||
      LMS.toStr(a.item_id).localeCompare(LMS.toStr(b.item_id));
  });
};

/**
 * Which stored row each settled line takes over, so its checks stay: the same item_id, else the same
 * textbook and same title (or same text via homeworkItemBook), else the next free row of the same
 * textbook (an edited line). Matching is book-scoped — a line never takes a row of another textbook
 * by title alone, so same-named books do not swap grades.
 * rows: one owner's items. Returns { rows: [row or null per line], removed: [rows no line took] }.
 */
LMS.matchHomeworkRows = function (rows, lines) {
  var free = LMS.sortHomeworkRows(rows);
  var taken = lines.map(function () { return null; });
  [
    function (row, line) { return !!line.item_id && LMS.toStr(row.item_id) === line.item_id; },
    function (row, line) {
      if (LMS.toStr(row.book_id) !== line.book_id) return false;
      return LMS.toStr(row.title) === line.title ||
        LMS.homeworkItemBook(row).text === LMS.toStr(line.text);
    },
    function (row, line) { return LMS.toStr(row.book_id) === line.book_id; }
  ].forEach(function (fits) {
    lines.forEach(function (line, i) {
      if (taken[i]) return;
      var hit = free.filter(function (row) { return fits(row, line); })[0];
      if (!hit) return;
      taken[i] = hit;
      free = free.filter(function (row) { return row !== hit; });
    });
  });
  return { rows: taken, removed: free };
};

if (typeof module !== 'undefined' && module.exports) {
  module.exports = LMS;
}
