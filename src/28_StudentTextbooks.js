/**
 * A student's own textbooks (개별 교재), for students who go at their own pace. Pure functions.
 * Students.textbooks = [{ book_id, class_id, name, from, to }]: class_id is the class the book is used
 * in, '' = every class of the student. Students.curriculum = [{ unit_id, book_id, title, completed }] are
 * the units of those books. Students.class_books_too 'Y' means the student also follows the class
 * textbooks (함께); otherwise, on a day the own books have progress, they replace the class progress (대신).
 *
 * A student lesson keeps the own books' progress in Lessons.own_book_progress ([{ book_id, name, text }]).
 * 대신: progress_own 'Y', progress and book_progress are the own list. 함께: the class progress is still
 * copied, and progress / book_progress add the own books after it (LMS.withOwnBookProgress).
 */
var LMS = (typeof LMS !== 'undefined') ? LMS : {};
if (typeof module !== 'undefined' && module.exports && typeof require === 'function') {
  LMS = require('./00_Core.js');
  require('./26_Textbooks.js');
}

LMS.MAX_STUDENT_UNITS = 300;

/** The student's own books: [{ book_id, class_id, name, from, to }]. */
LMS.studentTextbooks = function (student) {
  return LMS.jsonList(student && student.textbooks).filter(function (b) {
    return b && LMS.toStr(b.book_id) && LMS.toStr(b.name);
  }).map(function (b) {
    return {
      book_id: LMS.toStr(b.book_id), class_id: LMS.toStr(b.class_id),
      name: LMS.toStr(b.name), from: LMS.toStr(b.from), to: LMS.toStr(b.to)
    };
  });
};

/** Units of the student's own books, in stored order: [{ unit_id, book_id, title, completed }]. */
LMS.studentCurriculum = function (student) {
  var books = LMS.studentTextbooks(student);
  return LMS.jsonList(student && student.curriculum).filter(function (u) {
    return u && LMS.toStr(u.unit_id) && LMS.toStr(u.title) &&
      books.some(function (b) { return b.book_id === LMS.toStr(u.book_id); });
  }).map(function (u) {
    return {
      unit_id: LMS.toStr(u.unit_id), book_id: LMS.toStr(u.book_id), title: LMS.toStr(u.title),
      completed: u.completed === true || u.completed === 'true'
    };
  });
};

/** True when the student follows the class textbooks besides their own (함께). */
LMS.studentBooksWithClass = function (student) {
  return LMS.toStr(student && student.class_books_too) === 'Y';
};

/** Own books used in a class: those of that class and those for every class. */
LMS.studentBooksForClass = function (books, classId) {
  return (books || []).filter(function (b) { return !b.class_id || b.class_id === LMS.toStr(classId); });
};

/** Own books of a student in a class on a date. */
LMS.studentBooksOn = function (student, classId, date) {
  return LMS.textbooksOn(LMS.studentBooksForClass(LMS.studentTextbooks(student), classId), date);
};

/**
 * Validate a student's full book and unit lists. Books follow LMS.normalizeTextbooks (names, dates,
 * ids); class_id must be in classIds or ''. A unit names its book by the saved id or the key sent with a
 * new book; units of a book left out are dropped. Returns { textbooks, curriculum }.
 */
LMS.normalizeStudentTextbooks = function (data, stored, makeBookId, makeUnitId, classIds) {
  data = data || {};
  var sent = LMS.jsonList(data.textbooks);
  var storedBooks = LMS.studentTextbooks(stored);
  var result = LMS.normalizeTextbooks(sent, storedBooks, makeBookId);
  var textbooks = result.textbooks.map(function (b, i) {
    var classId = LMS.toStr(sent[i] && sent[i].class_id);
    if (classId && (classIds || []).indexOf(classId) === -1) {
      throw new Error('교재 「' + b.name + '」의 반을 찾을 수 없습니다.');
    }
    return Object.assign({ book_id: b.book_id, class_id: classId }, { name: b.name, from: b.from, to: b.to });
  });
  var units = LMS.jsonList(data.curriculum);
  if (units.length > LMS.MAX_STUDENT_UNITS) throw new Error('단원은 ' + LMS.MAX_STUDENT_UNITS + '개까지 입력할 수 있습니다.');
  var knownUnits = {};
  LMS.studentCurriculum(stored).forEach(function (u) { knownUnits[u.unit_id] = true; });
  var usedUnits = {};
  var curriculum = units.map(function (u) {
    var title = LMS.clipText(u && u.title, 100);
    if (!title) return null;
    var key = LMS.toStr(u.book_id);
    var bookId = result.ids[key] || key;
    if (!textbooks.some(function (b) { return b.book_id === bookId; })) return null;
    var id = LMS.toStr(u.unit_id);
    if (!knownUnits[id] || usedUnits[id]) id = makeUnitId ? makeUnitId() : id;
    usedUnits[id] = true;
    return { unit_id: id, book_id: bookId, title: title, completed: u.completed === true || u.completed === 'true' };
  }).filter(Boolean);
  return { textbooks: textbooks, curriculum: curriculum };
};

/**
 * Settle the own books' progress sent for one student lesson: [{ book_id, text }] → [{ book_id, name,
 * text }] in book order. A book must be the student's book in that class, or one the stored lesson
 * already has (a deleted book keeps the name it was saved with). Blank texts are left out.
 */
LMS.resolveOwnBookProgress = function (sent, student, classId, storedLesson) {
  var books = LMS.studentBooksForClass(LMS.studentTextbooks(student), classId);
  var inList = {};
  books.forEach(function (b) { inList[b.book_id] = true; });
  var known = books.concat(LMS.bookProgressList(storedLesson && storedLesson.own_book_progress).filter(function (p) {
    return !inList[p.book_id];
  }));
  var byId = {};
  LMS.jsonList(sent).forEach(function (p) {
    var id = LMS.toStr(p && p.book_id);
    if (!known.some(function (b) { return b.book_id === id; })) {
      throw new Error('진도를 적은 개별 교재(' + id + ')가 이 학생의 교재 목록에 없습니다.');
    }
    if (byId[id]) throw new Error('같은 개별 교재의 진도가 두 번 들어 있습니다.');
    byId[id] = LMS.toStr(p.text);
  });
  return LMS.bookProgressList(known.filter(function (b) { return byId[b.book_id] !== undefined; }).map(function (b) {
    return { book_id: b.book_id, name: b.name, text: byId[b.book_id] };
  }));
};

/**
 * What a 함께 student lesson shows: the class progress, then the own books. With a per-textbook class
 * list both lists join; with one class text the own books are added to it and the list stays empty.
 */
LMS.withOwnBookProgress = function (classProgress, classList, own) {
  var classBooks = LMS.bookProgressList(classList);
  var ownBooks = LMS.bookProgressList(own);
  if (!ownBooks.length) return { progress: LMS.toStr(classProgress), book_progress: classBooks };
  if (classBooks.length) {
    var list = classBooks.concat(ownBooks);
    return { progress: LMS.bookProgressText(list), book_progress: list };
  }
  return {
    progress: [LMS.toStr(classProgress), LMS.bookProgressText(ownBooks)].filter(Boolean).join(' · '),
    book_progress: []
  };
};

/** The newest progress of each own book in a student's lessons: { book_id: { date, text } }. */
LMS.lastOwnBookProgress = function (lessons, beforeDate) {
  var out = {};
  (lessons || []).filter(function (l) {
    return !beforeDate || LMS.toStr(l.lesson_date) < beforeDate;
  }).slice().sort(function (a, b) {
    return LMS.toStr(b.lesson_date).localeCompare(LMS.toStr(a.lesson_date));
  }).forEach(function (l) {
    LMS.bookProgressList(l.own_book_progress).forEach(function (p) {
      if (!out[p.book_id]) out[p.book_id] = { date: LMS.toStr(l.lesson_date), text: p.text };
    });
  });
  return out;
};

/** Books moved along when the student changes class: books of fromClassId still in use go to toClassId. */
LMS.carryStudentTextbooks = function (student, fromClassId, toClassId) {
  var books = LMS.studentTextbooks(student);
  var moved = false;
  var next = books.map(function (b) {
    if (b.to || !b.class_id || b.class_id !== LMS.toStr(fromClassId)) return b;
    moved = true;
    return Object.assign({}, b, { class_id: LMS.toStr(toClassId) });
  });
  return moved ? next : null;
};

if (typeof module !== 'undefined' && module.exports) {
  module.exports = LMS;
}
