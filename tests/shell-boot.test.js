'use strict';

// The owner's settings screen locked itself after one save: the refresh dropped `owner`, which only
// the server layout sets. mergeBoot keeps the layout's fields, and the list is checked against the layout.
const { describe, it } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { SERVER_BOOT_KEYS, mergeBoot } = require('../lib/shell-boot.js');

const ROOT = path.join(__dirname, '..');
const read = (rel) => fs.readFileSync(path.join(ROOT, rel), 'utf8');

describe('shell boot data across a refresh', () => {
  const fromLayout = {
    settings: { academy_name: '예전 이름' },
    today: '2026-12-24',
    ai_enabled: true,
    agent_enabled: false,
    user: { email: 'owner@test.local', name: '소유자', role: 'admin' },
    owner: true
  };
  const fresh = { settings: { academy_name: '새 이름' }, grades: ['중1'], today: '2026-12-25', search: { students: [], classes: [] } };

  it('takes the fresh answer and keeps what only the layout knows', () => {
    const merged = mergeBoot(fromLayout, fresh);
    assert.equal(merged.settings.academy_name, '새 이름');
    assert.equal(merged.today, '2026-12-25');
    assert.equal(merged.owner, true);
    assert.equal(merged.ai_enabled, true);
    assert.equal(merged.agent_enabled, false);
    assert.deepEqual(merged.user, fromLayout.user);
    // Twice in a row: the second refresh starts from the first one's result.
    assert.equal(mergeBoot(merged, fresh).owner, true);
  });

  it('does not make a member an owner, whatever the fresh answer says', () => {
    assert.equal(mergeBoot({ ...fromLayout, owner: false }, { ...fresh, owner: true }).owner, false);
  });

  it('drops an old load error once a refresh worked', () => {
    assert.equal('error' in mergeBoot({ ...fromLayout, error: '데이터를 불러오지 못했습니다' }, fresh), false);
  });

  it('lists exactly the fields the layout adds', () => {
    const layout = read('app/(lms)/layout.js');
    const block = layout.match(/boot = \{\s*\.\.\.boot,([\s\S]*?)\n  \};/);
    assert.ok(block, 'the layout adds its fields in one `boot = { ...boot, … }` block');
    const keys = [...block[1].matchAll(/^\s{4}(\w+):/gm)].map((m) => m[1]);
    assert.deepEqual(keys.sort(), SERVER_BOOT_KEYS.slice().sort());
  });

  it('is what the shell uses to refresh', () => {
    const shell = read('components/shell/AppShell.js');
    assert.match(shell, /api\('getShellBootstrap'\)\.then\(\(next\) => setBoot\(\(prev\) => mergeBoot\(prev, next\)\)\)/);
  });
});
