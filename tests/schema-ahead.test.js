'use strict';

// Data saved by a newer release than the running code (a rollback, or an old instance still serving
// during a deploy): this code may read it but must not save into it.
const { describe, it } = require('node:test');
const assert = require('node:assert/strict');
const LMS = require('../src/01_Service.js');
const { createMemoryStore, seedDemo } = require('./memory-store.js');

const TODAY = '2026-12-23';
const AHEAD = LMS.SCHEMA_VERSION + 1;

function aheadStore() {
  const store = createMemoryStore({ today: TODAY, now: TODAY + 'T09:00:00' });
  const api = LMS.createService(store);
  api.ensureSchema();
  seedDemo(api);
  // What a newer release leaves behind: the same tables with a higher recorded version.
  store.writeTable('_Meta', store.readTable('_Meta').map((row) => (
    row.prefix === LMS.SCHEMA_META_KEY ? { ...row, next_seq: AHEAD } : row
  )));
  return store;
}

describe('stored data newer than the code', () => {
  it('is left at its version and can still be read', () => {
    const store = aheadStore();
    const api = LMS.createService(store);
    assert.equal(api.ensureSchema(), false);
    assert.equal(LMS.schemaVersionOf(store.readTable('_Meta')), AHEAD);
    assert.equal(api.getStudentList({}).length, store.readTable('Students').length);
    assert.equal(api.getTodayBoard(TODAY).date, TODAY);
    assert.ok(api.getShellBootstrap().settings);
  });

  it('refuses every save with a message that names both versions, and changes nothing', () => {
    const store = aheadStore();
    const api = LMS.createService(store);
    const snapshot = () => JSON.stringify(Object.keys(LMS.TABLES).map((n) => store.readTable(n)));
    const before = snapshot();
    const student = store.readTable('Students')[0];
    const refused = new RegExp('데이터 v' + AHEAD + ', 지금 앱 v' + LMS.SCHEMA_VERSION + '.*저장할 수 없습니다');
    assert.throws(() => api.createStudent({ name: '새 학생' }), refused);
    assert.throws(() => api.updateStudent({ student_id: student.student_id, name: '다른 이름' }), refused);
    assert.throws(() => api.saveSettings({ academy_name: '다른 학원' }), refused);
    assert.throws(() => api.saveCounselingNote({ student_id: student.student_id, kind: '학생', counsel_date: TODAY, title: '상담', content: '내용' }), refused);
    assert.equal(snapshot(), before);
  });

  it('saves again once the code is as new as the data', () => {
    const store = aheadStore();
    store.writeTable('_Meta', store.readTable('_Meta').map((row) => (
      row.prefix === LMS.SCHEMA_META_KEY ? { ...row, next_seq: LMS.SCHEMA_VERSION } : row
    )));
    const api = LMS.createService(store);
    assert.equal(api.createStudent({ name: '새 학생' }).name, '새 학생');
  });
});
