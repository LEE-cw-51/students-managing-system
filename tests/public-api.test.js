'use strict';

const { describe, it } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const LMS = require('../src/01_Service.js');
const { createMemoryStore } = require('./memory-store.js');
const { isPublicApi } = require('../lib/store.js');
const { PUBLIC_API } = require('../lib/public-api.js');
const domains = require('../src/service-domains.js');

const ROOT = path.join(__dirname, '..');

function sourceFiles(dir) {
  return fs.readdirSync(dir, { withFileTypes: true }).flatMap((d) => {
    const full = path.join(dir, d.name);
    if (d.isDirectory()) return sourceFiles(full);
    return /\.(js|jsx|ts|tsx)$/.test(d.name) ? [full] : [];
  });
}

function clientApiNames() {
  const names = new Set();
  ['app', 'components', 'lib'].forEach((dir) => {
    sourceFiles(path.join(ROOT, dir)).forEach((file) => {
      const src = fs.readFileSync(file, 'utf8');
      for (const m of src.matchAll(/\bapi\(\s*'(\w+)'/g)) names.add(m[1]);
      for (const m of src.matchAll(/\bapi\([^,)]*\?\s*'(\w+)'\s*:\s*'(\w+)'/g)) { names.add(m[1]); names.add(m[2]); }
      for (const m of src.matchAll(/apiBatch\(\s*\[([\s\S]*?)\]\s*\)/g)) {
        for (const c of m[1].matchAll(/\[\s*'(\w+)'/g)) names.add(c[1]);
      }
    });
  });
  names.delete('apiBatch');
  return names;
}

describe('browser API allowlist', () => {
  const api = LMS.createService(createMemoryStore());

  it('lists exactly the service functions the client calls', () => {
    const used = clientApiNames();
    ['updateStudent', 'createStudent', 'updateClass', 'createClass', 'getSchoolExams', 'getSchoolOptions', 'getShellBootstrap'].forEach((n) => {
      assert.ok(used.has(n), n);
    });
    assert.deepEqual([...used].sort(), [...PUBLIC_API].sort());
    assert.equal(PUBLIC_API.size, 94);
    assert.ok(PUBLIC_API.has('getClass'), 'classes/[id] header loads getClass');
    assert.ok(PUBLIC_API.has('getCalendarView'), 'home calendar loads getCalendarView');
    assert.deepEqual([...PUBLIC_API].sort(), domains.publicApiNames().sort());
  });

  it('only lists real service functions', () => {
    PUBLIC_API.forEach((n) => {
      assert.equal(typeof api[n], 'function', n);
      assert.equal(isPublicApi(api, n), true, n);
    });
  });

  it('exposes domain bag seams from shared maps', () => {
    Object.keys(domains.ASSIGNMENTS_BAG).forEach((n) => {
      assert.equal(typeof api[n], 'function', n);
    });
    Object.keys(domains.EXAM_PERIODS_BAG).forEach((n) => {
      assert.equal(typeof api[n], 'function', n);
    });
    domains.CLASS_DAY_PUBLIC.forEach((n) => {
      assert.equal(typeof api[n], 'function', n);
    });
  });

  it('keeps internal and unlisted functions off the browser API', () => {
    ['saveAiPlanDraft', 'getClassPlanContext', 'createSplitDraft', 'setDailyPlanDone', 'ensureSchema',
      'saveLesson', 'closeClass', 'saveAgentTurn', 'applyAgentProposal', 'markAgentProposalFailed',
      'getAgentProposalOrder', 'rejectAgentProposals', 'rejectAgentProposal',
      'previewAgentAction', 'runAgentActionOnScratch', 'reserveAgentTurn', 'releaseAgentTurn', 'consumeOAuthJti', 'saveOAuthGrant', 'hasOAuthGrant', 'getAgentHistory', 'getAgentContext', 'toString', 'constructor', 'hasOwnProperty', '__proto__', 'nope'].forEach((n) => {
      assert.equal(isPublicApi(api, n), false, n);
    });
  });
});

// /api/[name] serves these without the workspace lock (withService options.read). One that wrote
// would still be saved correctly, but every call would load the workspace twice.
describe('read-only public names', () => {
  const { READ_API } = require('../lib/public-api.js');
  const { seedRich } = require('../scripts/dev-data.js');
  const TODAY = '2026-12-23';

  it('are public, follow the naming rule, and leave every save out', () => {
    READ_API.forEach((n) => assert.ok(PUBLIC_API.has(n), n));
    assert.deepEqual([...READ_API].sort(), [...PUBLIC_API].filter((n) => /^(get|list|find|preview)[A-Z]/.test(n)).sort());
    ['saveTodaySession', 'createStudent', 'updateStudent', 'deleteClass', 'purgeStudent', 'saveSettings', 'generateMonthlyReport',
      'revokeMcpConnection', 'disconnectAllMcpConnections', 'apiBatch'].forEach((n) => assert.equal(READ_API.has(n), false, n));
    ['getTodayBoard', 'getStudentList', 'getShellBootstrap', 'getTodayClassSession', 'listPendingProposals', 'previewGradePromotion'].forEach((n) => {
      assert.equal(READ_API.has(n), true, n);
    });
  });

  it('write nothing on a workspace with data, and every one of them was really run', () => {
    const base = createMemoryStore({ today: TODAY, now: TODAY + 'T18:00:00' });
    const seedApi = LMS.createService(base);
    seedApi.ensureSchema();
    seedRich(seedApi, TODAY);
    const student = base.readTable('Students')[0].student_id;
    const cls = base.readTable('Classes')[0].class_id;
    // The demo data has no make-up, exam period or assistant conversation: the reads of those need one.
    const period = seedApi.saveExamPeriod({ title: '기말 대비', start_date: '2026-12-28', end_date: '2027-01-08' });
    const makeup = seedApi.saveMakeupSession({ makeup_date: '2026-12-26', kind: '학생', student_id: student, title: '보강' });
    const conversation = seedApi.saveAgentTurn({ message: '질문', reply: '답' }).conversation_id;
    const rel = base.readTable('StudentClasses')[0];
    assert.ok(period.exam_period_id && makeup.makeup_id && conversation && rel.id);

    const wrote = [];
    const store = Object.assign({}, base, { writeTable(name, rows) { wrote.push(name); return base.writeTable(name, rows); } });
    // Each name is tried with every argument shape; a call whose arguments do not fit just throws.
    const shapes = [[], [TODAY], [student], [cls], [TODAY, cls], [cls, TODAY], [student, '2026-12'], [cls, '2026-12'], ['2026-12'],
      [student, 2026, 12], [cls, {}], [{}], [TODAY, TODAY], [student, {}], [2026, 12], [cls, 2026, 12], [{ student_id: student }], [{ class_id: cls }],
      [makeup.makeup_id], [period.exam_period_id], [conversation],
      [period.exam_period_id, { kind: 'dates', title: '기말 대비', start_date: '2026-12-29', end_date: '2027-01-08' }],
      [{ id: rel.id, start_date: '2026-04-01' }]];
    const ran = [];
    READ_API.forEach((name) => {
      let ok = 0;
      shapes.forEach((args) => {
        wrote.length = 0;
        try {
          LMS.createService(store)[name](...args);
          ok += 1;
        } catch (e) {
          // wrong arguments for this name
        }
        assert.deepEqual(wrote, [], `${name}(${JSON.stringify(args)}) wrote`);
      });
      if (ok) ran.push(name);
    });
    // A name that never ran proves nothing: a new read needs an argument shape here that fits it.
    assert.deepEqual([...READ_API].filter((n) => !ran.includes(n)), []);
  });
});
