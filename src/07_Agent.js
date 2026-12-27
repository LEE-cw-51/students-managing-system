/**
 * AI assistant chat: conversations, messages and change proposals.
 *
 * The assistant only reads through view functions. Every change it wants is stored as a
 * proposal (AgentProposals) and runs only when the teacher approves it, through the same
 * service functions the screens use. After running, each change is read back and checked.
 * The changes that can be proposed are the write actions of 08_AgentActions.js.
 * Conversation rows are notes for context; the business tables stay the source of truth.
 * Proposal state changes here are the store of lib/proposals.js; everything else goes through it.
 */
var LMS = (typeof LMS !== 'undefined') ? LMS : {};
if (typeof module !== 'undefined' && module.exports && typeof require === 'function') {
  LMS = require('./00_Core.js');
}

LMS.AGENT_PROPOSAL_STATUS = ['pending', 'applied', 'rejected', 'failed'];
LMS.AGENT_HISTORY_LIMIT = 20;
// Conversations untouched this long are removed (with their messages) when a new turn is saved.
LMS.AGENT_CONVERSATION_KEEP_DAYS = 90;
// The rate limit counts chat turns in this sliding window (AgentUsage rows, epoch ms).
LMS.AGENT_RATE_WINDOW_MS = 60 * 60 * 1000;
// AgentUsage.kind of Claude connector tool calls (chat turns leave kind empty).
LMS.AGENT_USAGE_MCP = 'mcp';
// AgentProposals.source: who put the proposal up (Claude connector or the in-app assistant chat).
LMS.AGENT_SOURCE_MCP = 'mcp';
LMS.AGENT_SOURCE_ASSISTANT = 'assistant';
// Connector turns start with this; rows saved before `source` existed are told apart by it.
LMS.MCP_MESSAGE_PREFIX = '[Claude 커넥터]';
// What the AI reads in place of counseling text, of a change line that quotes stored text, and of a
// phone number, unless the workspace allowed real names (Settings real_name_ai).
LMS.COUNSELING_OMITTED = '(상담 원문은 외부 AI에 보내지 않습니다)';
LMS.AI_CHANGE_OMITTED = '(변경 내용은 외부 AI에 보내지 않습니다)';
LMS.PHONE_OMITTED = '(전화번호 생략)';
// Write tools whose change line can quote counseling text or a phone number. Their previews always
// give ai_text, the line the AI may read; a stored call of one of them without it was saved before
// ai_text existed and goes out with no detail.
LMS.AGENT_AI_LINE_TOOLS = ['create_counseling', 'update_counseling', 'delete_counseling', 'update_task_status', 'update_student'];

// Full-width digits, the many dashes and special spaces read as their plain forms. One character for
// one, so a place found in the plain text is the same place in the original.
function plainForPhones_(text) {
  return text
    .replace(/[\uFF10-\uFF19]/g, function (c) { return String.fromCharCode(c.charCodeAt(0) - 0xFEE0); })
    .replace(/[\u2010-\u2015\u2212\uFF0D\u301C\uFF5E~]/g, '-')
    .replace(/[\t\u00A0\u2000-\u200A\u202F\u3000]/g, ' ')
    .replace(/\uFF08/g, '(').replace(/\uFF09/g, ')').replace(/\uFF0B/g, '+').replace(/\uFF0E/g, '.');
}

var PHONE_RES_ = (function () {
  var sep = '[ ().\\-_]{0,3}';
  var rest = sep + '\\d{3,4}' + sep + '\\d{4}(?!\\d)';
  // A prefix may stand in brackets of its own: (010) 1234-5678.
  function prefixed(prefix) { return '(?:\\((?:' + prefix + ')\\)|(?:' + prefix + '))' + rest; }
  // Mobile, internet and safe numbers: long enough prefixes to be taken wherever they stand.
  var mobile = '01[016789]|0(?:50\\d|30\\d|60|70|80)';
  // Seoul 02 and the other area codes: not inside a date, a time or a decimal (2026-02-1234).
  var area = '0(?:2|[3-6][1-5])';
  var abroad = '\\+82' + sep + '0?' + sep + '(?:1[016789]|50\\d|70|80|2|[3-6][1-5])|(?<!\\d)82-?1[016789]';
  return [
    new RegExp('(?<!\\d|0\\.)' + prefixed(abroad), 'g'),
    new RegExp('(?<!\\d|0\\.)' + prefixed(mobile), 'g'),
    new RegExp('(?<!\\d[-.:/]?)' + prefixed(area), 'g'),
    // Nationwide business numbers. 1600 and 1800 are left out: 1800-2000 is a time or an amount.
    /(?<!\d[-.:/]?)1(?:5(?:22|44|66|77|88|99)|6(?:44|61|66|70|88)|8(?:11|33|55|77|99))-\d{4}(?![\d-])/g,
    // The beginning of a number that a cut text ends with: "어머니 010-2222-33…".
    new RegExp('(?<!\\d[-.:/]?|_)\\(?(?:\\+82|0[1-8])(?:' + sep + '\\d)+' + sep + '(?=…)', 'g')
  ];
})();

/**
 * Text with the phone numbers it can recognise replaced by LMS.PHONE_OMITTED: mobile, 070, 050x, 080,
 * area codes, +82 and 15xx-xxxx, with any usual separator or none, and one cut off by "…". A number
 * written without its prefix (1234-5678) cannot be told from a range and stays.
 */
LMS.maskPhones = function (value) {
  return PHONE_RES_.reduce(function (text, re) {
    var plain = plainForPhones_(text);
    var out = '';
    var from = 0;
    plain.replace(re, function (hit) {
      var at = arguments[arguments.length - 2];
      out += text.slice(from, at) + LMS.PHONE_OMITTED;
      from = at + hit.length;
      return hit;
    });
    return out + text.slice(from);
  }, LMS.toStr(value));
};

/** True when a value (text, list or object) holds one of the texts the AI reads in place of withheld data. */
LMS.hasOmittedText = function (value) {
  if (typeof value === 'string') {
    // Without the brackets: a model that writes the text back may drop them.
    return [LMS.COUNSELING_OMITTED, LMS.AI_CHANGE_OMITTED, LMS.PHONE_OMITTED].some(function (t) { return value.indexOf(t.slice(1, -1)) >= 0; });
  }
  if (!value || typeof value !== 'object') return false;
  return Object.keys(value).some(function (k) { return LMS.hasOmittedText(value[k]); });
};

/**
 * The line of one proposed change as the AI may read it when real names are off.
 * call: { tool, label, text, ai_text } (a preview with its tool, or a stored proposal call).
 */
LMS.agentChangeForAi = function (call) {
  var c = call || {};
  var line = LMS.toStr(c.ai_text);
  if (!line) {
    line = LMS.AGENT_AI_LINE_TOOLS.indexOf(LMS.toStr(c.tool)) >= 0
      ? (LMS.toStr(c.label) || '변경') + ' ' + LMS.AI_CHANGE_OMITTED
      : LMS.toStr(c.text);
  }
  return LMS.maskPhones(line);
};
// Applying or rejecting a proposal already settled some other way (applied, rejected, failed).
LMS.AGENT_PROPOSAL_SETTLED = 'AGENT_PROPOSAL_SETTLED';
// Approving a proposal whose card no longer says what would happen: the data changed since.
LMS.AGENT_PROPOSAL_STALE = 'AGENT_PROPOSAL_STALE';
LMS.AGENT_PROPOSAL_STALE_MESSAGE = '제안한 뒤에 내용이 바뀌어 반영하지 않았습니다. 카드를 지금 내용으로 고쳤으니 확인하고 다시 승인해 주세요.';
// Approving several at once a proposal that holds a text the teacher has to open to read.
LMS.AGENT_PROPOSAL_REVIEW_MESSAGE = '내용이 길어 한꺼번에 반영하지 않았습니다. 전체 보기로 확인한 뒤 이 제안만 따로 반영해 주세요.';
// Error codes the API passes to the browser (lib/api-error.js maps them to HTTP statuses).
LMS.AGENT_CONVERSATION_NOT_FOUND = 'CONVERSATION_NOT_FOUND';

function conversationNotFound_() {
  var e = new Error('대화를 찾을 수 없습니다.');
  e.code = LMS.AGENT_CONVERSATION_NOT_FOUND;
  return e;
}

LMS.createAgent = function (ctx) {
  var table = ctx.table;
  var saveTable = ctx.saveTable;

  function svc() {
    return { table: table, api: ctx.service(), assignments: ctx.assignments, examPeriods: ctx.examPeriods };
  }

  function requireProposal(proposalId) {
    var row = LMS.findById(table('AgentProposals'), 'proposal_id', proposalId);
    if (!row) throw new Error('제안을 찾을 수 없습니다.');
    return row;
  }

  /**
   * The one "already handled" rule: true when a pending proposal may become `to`, false when
   * it already is `to` (nothing to do). Any other settled proposal throws AGENT_PROPOSAL_SETTLED.
   */
  function mustSettle(row, to) {
    if (row.status === to) return false;
    if (row.status === 'pending') return true;
    var e = new Error('이미 처리된 제안입니다.');
    e.code = LMS.AGENT_PROPOSAL_SETTLED;
    throw e;
  }

  function slimProposal(row) {
    if (!row) return null;
    return {
      proposal_id: row.proposal_id,
      conversation_id: row.conversation_id,
      summary: row.summary,
      calls: Array.isArray(row.calls) ? row.calls : [],
      status: row.status,
      result: row.result || null,
      verification_status: row.verification_status || '',
      created_at: row.created_at,
      executed_at: row.executed_at || '',
      // The card as stored; a client sends it back with an approval (applyAgentProposal `seen`).
      card: cardOf_(row)
    };
  }

  /** A fingerprint of everything the cards of a proposal show. */
  function cardOf_(row) {
    return LMS.textDigest((Array.isArray(row.calls) ? row.calls : []).map(shownOf_).join('\n'));
  }

  function conversationMessages(conversationId) {
    return table('AgentMessages').filter(function (m) {
      return LMS.toStr(m.conversation_id) === LMS.toStr(conversationId);
    }).sort(function (a, b) {
      var d = LMS.toStr(a.created_at).localeCompare(LMS.toStr(b.created_at));
      return d || LMS.toStr(a.message_id).localeCompare(LMS.toStr(b.message_id));
    });
  }

  /** Recent conversations, newest first, with the last message as a preview line. */
  function listAgentConversations() {
    return table('AgentConversations').slice().sort(function (a, b) {
      return LMS.toStr(b.updated_at).localeCompare(LMS.toStr(a.updated_at));
    }).slice(0, 30).map(function (c) {
      var msgs = conversationMessages(c.conversation_id);
      var last = msgs.length ? msgs[msgs.length - 1] : null;
      return {
        conversation_id: c.conversation_id,
        title: c.title,
        updated_at: c.updated_at,
        last_message: last ? LMS.toStr(last.content).slice(0, 80) : ''
      };
    });
  }

  /** One conversation with its messages; assistant messages carry their proposal. */
  function getAgentConversation(conversationId) {
    var conv = LMS.findById(table('AgentConversations'), 'conversation_id', conversationId);
    if (!conv) throw conversationNotFound_();
    var proposals = table('AgentProposals');
    return {
      conversation: conv,
      messages: conversationMessages(conversationId).map(function (m) {
        var p = m.proposal_id ? LMS.findById(proposals, 'proposal_id', m.proposal_id) : null;
        return Object.assign({}, m, { proposal: slimProposal(p) });
      })
    };
  }

  /** Where a turn the browser stopped waiting for was saved, or null if it never was. */
  function findAgentTurn(clientTurnId) {
    var id = LMS.toStr(clientTurnId);
    if (!id) return null;
    var hit = table('AgentMessages').filter(function (m) { return LMS.toStr(m.client_turn_id) === id; })[0];
    return hit ? { conversation_id: hit.conversation_id } : null;
  }

  /**
   * Server-only: the last messages of a conversation as model history ({ role, content }).
   * forAi: real names are off, so a turn the Claude connector put up is given as the lines the AI
   * may read (LMS.agentChangeForAi) and not as the stored message, which quotes the change in full
   * for the teacher. A teacher's own message that happens to start like one is given as typed.
   */
  function getAgentHistory(conversationId, limit, forAi) {
    if (!conversationId) return [];
    var conv = LMS.findById(table('AgentConversations'), 'conversation_id', conversationId);
    if (!conv) throw conversationNotFound_();
    var proposals = table('AgentProposals');
    var all = conversationMessages(conversationId);
    var from = Math.max(0, all.length - (limit || LMS.AGENT_HISTORY_LIMIT));
    return all.slice(from).map(function (m, i) {
      var content = LMS.toStr(m.content);
      if (forAi && m.role !== 'assistant' && content.indexOf(LMS.MCP_MESSAGE_PREFIX) === 0) {
        // The proposal hangs on the reply saved with this message; a connector turn always has one.
        var reply = all[from + i + 1];
        var put = reply && reply.proposal_id ? LMS.findById(proposals, 'proposal_id', reply.proposal_id) : null;
        var typed = reply && (put ? proposalSource_(put, [conv]) !== LMS.AGENT_SOURCE_MCP : !reply.proposal_id);
        if (!typed) {
          var lines = put && Array.isArray(put.calls) ? put.calls.map(LMS.agentChangeForAi) : [LMS.AI_CHANGE_OMITTED];
          content = LMS.MCP_MESSAGE_PREFIX + ' ' + lines.join('\n');
        }
      }
      var p = m.proposal_id ? LMS.findById(proposals, 'proposal_id', m.proposal_id) : null;
      if (p) content += '\n[변경 제안 ' + p.proposal_id + ' 상태: ' + p.status + ']';
      return { role: m.role === 'assistant' ? 'assistant' : 'user', content: content };
    });
  }

  /** Server-only: today and today's classes, so the model can resolve "오늘", "중2A반". */
  function getAgentContext() {
    var today = ctx.today();
    var classes = [];
    try {
      classes = (ctx.service().getTodayBoard(today).classes || []).map(function (c) {
        return { class_id: c.class_id, class_name: c.class_name, start_time: c.start_time || '' };
      });
    } catch (e) {
      classes = [];
    }
    return { today: today, weekday: LMS.weekdayName(today), today_classes: classes };
  }

  /** Server-only: check one proposed change without writing. Throws when it cannot run. */
  function previewAgentAction(tool, args) {
    var p = LMS.agentActions.preview(svc(), tool, args);
    if (!ctx.scratch) p.basis = basisOf_(tool, p.args);
    return p;
  }

  // Tables a change writes on the side (id counters, the assistant's own records): not what it is about.
  var BASIS_SKIP_ = { _Meta: true, AgentConversations: true, AgentMessages: true, AgentProposals: true, AgentUsage: true };

  /**
   * A fingerprint of the stored values this change would overwrite or delete ('' when it only adds).
   * The change is run on a copy of the tables, nothing is saved; what the copy lost is the basis:
   * for a row it changes, the old value of each field it changes; for a row it deletes, the row.
   * Kept with the proposal, so approval can tell that one of those values was changed since
   * (also one the card does not show: a memo of a task to delete, the notes a batch overwrites).
   */
  function basisOf_(tool, args) {
    var copies = {};
    var written = {};
    var scratch = LMS.createService({
      scratch: true,
      readTable: function (name) {
        if (!Object.prototype.hasOwnProperty.call(copies, name)) copies[name] = JSON.parse(JSON.stringify(table(name)));
        return copies[name];
      },
      writeTable: function (name, rows) { copies[name] = rows || []; written[name] = true; },
      now: ctx.now,
      today: ctx.today
    });
    scratch.runAgentActionOnScratch(tool, args);
    var same = function (a, b) { return JSON.stringify(sorted_(plain_(a))) === JSON.stringify(sorted_(plain_(b))); };
    var lost = [];
    Object.keys(written).sort().forEach(function (name) {
      if (BASIS_SKIP_[name]) return;
      var key = LMS.TABLES[name] && LMS.TABLES[name][0];
      var next = {};
      copies[name].forEach(function (r) { if (r && key) next[LMS.toStr(r[key])] = r; });
      table(name).forEach(function (row) {
        var id = key ? LMS.toStr(row[key]) : '';
        var now = key ? next[id] : null;
        var was = {};
        Object.keys(row).forEach(function (k) {
          if (k !== 'updated_at' && (!now || !same(row[k], now[k]))) was[k] = plain_(row[k]);
        });
        if (now) Object.keys(now).forEach(function (k) { if (!(k in row) && k !== 'updated_at' && !same('', now[k])) was[k] = ''; });
        if (Object.keys(was).length) lost.push([name, id, sorted_(was)]);
      });
    });
    return lost.length ? LMS.textDigest(JSON.stringify(lost)) : '';
  }

  function plain_(v) { return v === undefined || v === null ? '' : v; }

  /** Only on the copy basisOf_ makes: runs a change without the checks of an approval. */
  function runAgentActionOnScratch(tool, args) {
    if (!ctx.scratch) throw new Error('runAgentActionOnScratch is for the scratch copy only.');
    LMS.agentActions.get(tool).run(svc(), args);
  }

  /**
   * Server-only: count one chat turn against `limit` turns per AGENT_RATE_WINDOW_MS. The count
   * lives in the database, so every serverless instance shares it. When the limit is used up
   * nothing is counted and { ok: false, retry_after_ms } comes back. On success `used_at`
   * identifies the slot for releaseAgentTurn.
   * kind: separate counter in the same table ('' chat turns, LMS.AGENT_USAGE_MCP connector calls).
   */
  function reserveAgentTurn(nowMs, limit, kind) {
    var k = LMS.toStr(kind);
    var cutoff = nowMs - LMS.AGENT_RATE_WINDOW_MS;
    var recent = table('AgentUsage').filter(function (u) { return Number(u.used_at) > cutoff; });
    var mine = recent.filter(function (u) { return LMS.toStr(u.kind) === k; });
    if (mine.length >= limit) {
      var oldest = Math.min.apply(null, mine.map(function (u) { return Number(u.used_at); }));
      return { ok: false, retry_after_ms: Math.max(0, oldest + LMS.AGENT_RATE_WINDOW_MS - nowMs) };
    }
    recent.push(k ? { used_at: nowMs, kind: k } : { used_at: nowMs });
    saveTable('AgentUsage', recent);
    return { ok: true, retry_after_ms: 0, used_at: nowMs };
  }

  /** Server-only: give back one slot taken by reserveAgentTurn when the turn was not saved. */
  function releaseAgentTurn(usedAt, kind) {
    var k = LMS.toStr(kind);
    var dropped = false;
    // Slots with the same time are interchangeable; drop just one.
    var rows = table('AgentUsage').filter(function (u) {
      if (dropped || Number(u.used_at) !== Number(usedAt) || LMS.toStr(u.kind) !== k) return true;
      dropped = true;
      return false;
    });
    if (dropped) saveTable('AgentUsage', rows);
    return dropped;
  }

  /**
   * Server-only: mark one OAuth code / refresh token id as used until `expMs` (epoch ms).
   * True when newly recorded, false when it was already used. Expired rows are dropped.
   */
  function consumeOAuthJti(jti, expMs, nowMs) {
    var id = LMS.toStr(jti);
    if (!id) return false;
    var rows = table('OAuthJti').filter(function (r) { return Number(r.exp_ms) > nowMs; });
    var used = rows.some(function (r) { return LMS.toStr(r.jti) === id; });
    if (!used) rows.push({ jti: id, exp_ms: Number(expMs) });
    saveTable('OAuthJti', rows);
    return !used;
  }

  function mcpTokenVersion_() {
    var v = ctx.service().getSettings().mcp_token_version;
    return LMS.toStr(v == null || v === '' ? '0' : v);
  }

  // Connections that still count: not past their refresh token's expiry, and made after the last "연결 끊기".
  function liveOAuthGrants_(nowMs) {
    var ver = mcpTokenVersion_();
    return table('OAuthGrants').filter(function (g) {
      return Number(g.exp_ms) > nowMs && LMS.toStr(g.ver) === ver;
    });
  }

  /**
   * Server-only: records one Claude connector connection (OAuthGrants row, one per approval on
   * the consent screen), or after a refresh moves its expiry on to `exp_ms` (epoch ms).
   * Expired rows and rows from before the last "연결 끊기" are dropped.
   */
  function saveOAuthGrant(grant, nowMs) {
    var id = LMS.toStr(grant && grant.grant_id);
    if (!id) throw new Error('커넥터 연결 ID가 필요합니다.');
    var rows = liveOAuthGrants_(nowMs);
    var row = LMS.findById(rows, 'grant_id', id);
    var ts = ctx.now();
    if (!row) {
      row = { grant_id: id, client_name: LMS.toStr(grant.client_name).slice(0, 100) || 'Claude', ver: mcpTokenVersion_(), created_at: ts };
      rows.push(row);
    }
    row.last_used_at = ts;
    row.exp_ms = Number(grant.exp_ms);
    saveTable('OAuthGrants', rows);
    return row;
  }

  /** Server-only: whether the connection a token belongs to is still connected. */
  function hasOAuthGrant(grantId, nowMs) {
    var id = LMS.toStr(grantId);
    return !!id && liveOAuthGrants_(nowMs).some(function (g) { return LMS.toStr(g.grant_id) === id; });
  }

  /** Claude connector connections for the settings screen, newest first. */
  function listMcpConnections() {
    return liveOAuthGrants_(Date.now())
      .map(function (g) {
        return { grant_id: g.grant_id, client_name: g.client_name, created_at: g.created_at, last_used_at: g.last_used_at };
      })
      .sort(function (a, b) { return LMS.toStr(b.created_at).localeCompare(LMS.toStr(a.created_at)); });
  }

  /** Cuts one connection: its access and refresh tokens stop working. False when it was not connected. */
  function revokeMcpConnection(grantId) {
    var id = LMS.toStr(grantId);
    var rows = table('OAuthGrants');
    var next = rows.filter(function (g) { return LMS.toStr(g.grant_id) !== id; });
    if (next.length === rows.length) return false;
    saveTable('OAuthGrants', next);
    return true;
  }

  /**
   * Every request loads every table, so old chat must not pile up. Drops conversations not
   * updated for AGENT_CONVERSATION_KEEP_DAYS and their messages. A conversation that still
   * has a pending proposal is kept; proposals themselves stay as the record of changes.
   */
  function pruneOldConversations_() {
    var cutoff = LMS.addDays(ctx.today(), -LMS.AGENT_CONVERSATION_KEEP_DAYS);
    var pendingConv = {};
    table('AgentProposals').forEach(function (p) {
      if (p.status === 'pending') pendingConv[LMS.toStr(p.conversation_id)] = true;
    });
    var convs = table('AgentConversations');
    var drop = {};
    convs.forEach(function (c) {
      var id = LMS.toStr(c.conversation_id);
      if (!pendingConv[id] && LMS.toStr(c.updated_at).slice(0, 10) < cutoff) drop[id] = true;
    });
    if (!Object.keys(drop).length) return 0;
    saveTable('AgentConversations', convs.filter(function (c) { return !drop[LMS.toStr(c.conversation_id)]; }));
    saveTable('AgentMessages', table('AgentMessages').filter(function (m) { return !drop[LMS.toStr(m.conversation_id)]; }));
    return Object.keys(drop).length;
  }

  /**
   * Server-only: store one chat turn. Creates the conversation on the first turn and a
   * pending proposal when the assistant asked for changes ([{ tool, args, preview? }]).
   * A call that carries its preview (from stageWrite / proposeConnectorWrite / propose) is
   * stored as is — previewAgentAction is not run again. Direct callers without preview still
   * get one check here (tests / legacy). Approval checks every change again at apply time.
   * data.source: LMS.AGENT_SOURCE_MCP for connector turns; anything else is the assistant chat.
   */
  function saveAgentTurn(data) {
    data = data || {};
    var userText = LMS.toStr(data.message);
    if (!userText) throw new Error('메시지를 입력해 주세요.');
    var ts = ctx.now();
    pruneOldConversations_();
    var convs = table('AgentConversations');
    var conv = data.conversation_id ? LMS.findById(convs, 'conversation_id', data.conversation_id) : null;
    if (data.conversation_id && !conv) throw conversationNotFound_();
    if (!conv) {
      conv = { conversation_id: ctx.nextIds('AGC', 1)[0], title: userText.slice(0, 40), created_at: ts, updated_at: ts };
      convs.push(conv);
    }
    conv.updated_at = ts;
    saveTable('AgentConversations', convs);

    var proposal = null;
    var calls = (Array.isArray(data.calls) ? data.calls : []).map(function (c) {
      // Attached preview wins: AI write turns preview once upstream (ai-propose).
      var preview = c.preview ? c.preview : previewAgentAction(c.tool, c.args);
      return storedCall_(c.tool, preview);
    });
    if (calls.length) {
      var proposals = table('AgentProposals');
      proposal = {
        proposal_id: ctx.nextIds('AGP', 1)[0],
        conversation_id: conv.conversation_id,
        summary: LMS.toStr(data.summary) || calls.map(function (c) { return c.text; }).join('\n'),
        calls: calls,
        source: data.source === LMS.AGENT_SOURCE_MCP ? LMS.AGENT_SOURCE_MCP : LMS.AGENT_SOURCE_ASSISTANT,
        status: 'pending',
        result: null,
        verification_status: '',
        created_at: ts,
        executed_at: ''
      };
      proposals.push(proposal);
      saveTable('AgentProposals', proposals);
    }

    var messages = table('AgentMessages');
    var ids = ctx.nextIds('AGM', 2);
    var userMsg = {
      message_id: ids[0], conversation_id: conv.conversation_id, role: 'user', content: userText, proposal_id: '', created_at: ts,
      client_turn_id: LMS.toStr(data.client_turn_id)
    };
    var reply = {
      message_id: ids[1], conversation_id: conv.conversation_id, role: 'assistant',
      content: LMS.toStr(data.reply), proposal_id: proposal ? proposal.proposal_id : '', created_at: ts
    };
    messages.push(userMsg, reply);
    saveTable('AgentMessages', messages);
    return {
      conversation_id: conv.conversation_id,
      user_message: userMsg,
      message: Object.assign({}, reply, { proposal: slimProposal(proposal) })
    };
  }

  /**
   * Server-only (lib/proposals.js records failures): run every change of a pending proposal,
   * then read each one back. Running twice does nothing the second time. Any error throws,
   * so the request's transaction undoes the changes already made.
   * selected: indexes into calls to run (absent: all). The others are recorded as skipped.
   * overrides: { [index]: args } — partial override + locked ids; each is re-previewed before run
   * (LMS.agentActions.apply). A bad override fails the whole apply like any other preview error.
   */
  /** When the teacher edits proposal args, only non-id fields may change; *_id stays on the stored call. */
  function repinStoredIds_(stored, args) {
    if (!stored || typeof stored !== 'object') return args;
    Object.keys(stored).forEach(function (k) {
      if (/_id$/.test(k) && Object.prototype.hasOwnProperty.call(stored, k)) args[k] = stored[k];
    });
    return args;
  }

  function applyAgentProposal(proposalId, selected, overrides, seen) {
    var row = requireProposal(proposalId);
    if (!mustSettle(row, 'applied')) return slimProposal(row);
    // The teacher approves the card on the screen. If that is not the stored card any more (it was
    // brought up to date by another attempt, in another tab), it has to be looked at again.
    if (seen !== undefined && seen !== null && LMS.toStr(seen) !== cardOf_(row)) {
      return Object.assign(slimProposal(row), { stale: true });
    }
    var calls = row.calls || [];
    var chosen = null;
    if (Array.isArray(selected)) {
      chosen = {};
      selected.forEach(function (i) {
        if (Number(i) >= 0 && Number(i) < calls.length && Math.floor(Number(i)) === Number(i)) chosen[Number(i)] = true;
      });
      if (!Object.keys(chosen).length) {
        var none = new Error('반영할 항목을 하나 이상 선택해 주세요.');
        none.code = 'AGENT_NOTHING_SELECTED';
        throw none;
      }
    }
    var over = overrides && typeof overrides === 'object' && !Array.isArray(overrides) ? overrides : null;
    var s = svc();
    // The card must still say what would happen. All chosen calls are checked against the data as it
    // is before any of them runs, the same way they were previewed when the proposal was made.
    var now = calls.map(function (c, i) {
      if (chosen && !chosen[i]) return null;
      try {
        return storedCall_(c.tool, previewAgentAction(c.tool, c.args));
      } catch (e) {
        // The stored arguments cannot run as they are; what the teacher typed on the card may.
        if (over && Object.prototype.hasOwnProperty.call(over, i)) return null;
        throw e;
      }
    });
    if (now.some(function (n, i) { return n && !sameCard_(n, calls[i]); })) {
      var all = table('AgentProposals');
      var kept = LMS.findById(all, 'proposal_id', proposalId);
      kept.calls = calls.map(function (c, i) { return now[i] ? Object.assign({}, now[i], { args: c.args }) : c; });
      kept.summary = kept.calls.map(function (c) { return c.text; }).join('\n');
      saveTable('AgentProposals', all);
      return Object.assign(slimProposal(kept), { stale: true });
    }
    var results = calls.map(function (c, i) {
      if (chosen && !chosen[i]) return { tool: c.tool, text: c.text, skipped: true };
      var args = c.args;
      if (over && Object.prototype.hasOwnProperty.call(over, i)) {
        args = repinStoredIds_(c.args, Object.assign({}, c.args, over[i]));
      }
      var check = LMS.agentActions.apply(s, c.tool, args);
      return { tool: c.tool, text: c.text, ok: check.ok, after: check.after };
    });
    var rows = table('AgentProposals');
    row = LMS.findById(rows, 'proposal_id', proposalId);
    row.status = 'applied';
    row.result = results;
    row.verification_status = results.every(function (r) { return r.skipped || r.ok; }) ? 'verified' : 'mismatch';
    row.executed_at = ctx.now();
    saveTable('AgentProposals', rows);
    return slimProposal(row);
  }

  /** One call of a proposal as stored: its arguments and what the card shows of it. */
  function storedCall_(tool, preview) {
    var call = {
      tool: tool, label: LMS.agentActions.get(tool).label, args: preview.args, target: preview.target,
      before: preview.before, after: preview.after, text: preview.text,
      // What the line does not show whole (src/08_AgentActions.js detailsOf); the teacher only, never the AI.
      details: Array.isArray(preview.details) ? preview.details : [],
      // The stored values the change overwrites or deletes, as a fingerprint (basisOf_).
      basis: LMS.toStr(preview.basis)
    };
    // The line the AI may read, kept only where it differs from the teacher's (LMS.agentChangeForAi).
    if (preview.ai_text && preview.ai_text !== preview.text) call.ai_text = LMS.toStr(preview.ai_text);
    else if (LMS.AGENT_AI_LINE_TOOLS.indexOf(LMS.toStr(tool)) >= 0) call.ai_text = LMS.toStr(preview.text);
    return call;
  }

  /** What the card of a stored call tells the teacher, as one string to compare. */
  function shownOf_(call) {
    return JSON.stringify(sorted_([
      LMS.toStr(call.text), plain_(call.before), plain_(call.after), Array.isArray(call.details) ? call.details : [], LMS.toStr(call.basis)
    ]));
  }

  /**
   * Whether a stored call still says what the change would do now (`fresh`: previewed just now).
   * A call stored before cards kept details and a basis has only its line to compare; it passes
   * when that is unchanged and there is nothing the line leaves out.
   */
  function sameCard_(fresh, stored) {
    if (Array.isArray(stored.details)) return shownOf_(fresh) === shownOf_(stored);
    var line = function (c) { return JSON.stringify(sorted_([LMS.toStr(c.text), plain_(c.before), plain_(c.after)])); };
    return line(fresh) === line(stored) && !fresh.details.length;
  }

  /** The same value with every object's keys in order: a stored row comes back with its keys rearranged (jsonb). */
  function sorted_(v) {
    if (Array.isArray(v)) return v.map(sorted_);
    if (!v || typeof v !== 'object') return v;
    var out = {};
    Object.keys(v).sort().forEach(function (k) { if (v[k] !== undefined) out[k] = sorted_(v[k]); });
    return out;
  }

  /** Server-only: mark a pending proposal failed with the error shown to the teacher. */
  function markAgentProposalFailed(proposalId, message) {
    var rows = table('AgentProposals');
    var row = LMS.findById(rows, 'proposal_id', proposalId);
    if (!row || row.status !== 'pending') return slimProposal(row);
    row.status = 'failed';
    row.result = { error: LMS.toStr(message) };
    row.executed_at = ctx.now();
    saveTable('AgentProposals', rows);
    return slimProposal(row);
  }

  function byCreatedAt(a, b) {
    var d = LMS.toStr(a.created_at).localeCompare(LMS.toStr(b.created_at));
    return d || LMS.toStr(a.proposal_id).localeCompare(LMS.toStr(b.proposal_id));
  }

  /** Where a proposal came from; rows without `source` count as connector-made by their title. */
  function proposalSource_(p, convs) {
    var s = LMS.toStr(p.source);
    if (s) return s;
    var conv = LMS.findById(convs, 'conversation_id', p.conversation_id);
    return conv && LMS.toStr(conv.title).indexOf(LMS.MCP_MESSAGE_PREFIX) === 0 ? LMS.AGENT_SOURCE_MCP : LMS.AGENT_SOURCE_ASSISTANT;
  }

  function needsReview_(p) {
    return (Array.isArray(p.calls) ? p.calls : []).some(LMS.agentCallNeedsReview);
  }

  /**
   * Pending proposals, oldest first, with each call's label, text and details (no raw args).
   * review: a call holds a text the teacher has to open to read, so it is approved on its own.
   * ai_text is the line for the AI (the connector's list_pending_proposals); details never go there.
   * source: only proposals from there (absent: all).
   */
  function listPendingProposals(source) {
    var convs = table('AgentConversations');
    var only = LMS.toStr(source);
    return table('AgentProposals').filter(function (p) {
      return p.status === 'pending' && (!only || proposalSource_(p, convs) === only);
    }).sort(byCreatedAt).map(function (p) {
      var conv = LMS.findById(convs, 'conversation_id', p.conversation_id);
      return {
        proposal_id: p.proposal_id,
        conversation_id: p.conversation_id,
        title: conv ? LMS.toStr(conv.title) : '',
        created_at: p.created_at,
        calls: (Array.isArray(p.calls) ? p.calls : []).map(function (c) {
          return { tool: LMS.toStr(c.tool), label: LMS.toStr(c.label), text: LMS.toStr(c.text), ai_text: LMS.agentChangeForAi(c), details: Array.isArray(c.details) ? c.details : [] };
        }),
        review: needsReview_(p),
        card: cardOf_(p)
      };
    });
  }

  /**
   * Server-only: the given proposal ids that exist, oldest first, with their status
   * ([{ proposal_id, status, created_at, review }]). Missing ids are left out.
   */
  function getAgentProposalOrder(ids) {
    var want = {};
    (Array.isArray(ids) ? ids : []).forEach(function (id) { want[LMS.toStr(id)] = true; });
    return table('AgentProposals').filter(function (p) {
      return want[LMS.toStr(p.proposal_id)];
    }).sort(byCreatedAt).map(function (p) {
      return { proposal_id: p.proposal_id, status: p.status, created_at: p.created_at, review: needsReview_(p) };
    });
  }

  /**
   * Server-only: reject several proposals in one save. Never throws for one item: each comes
   * back as { proposal_id, proposal (slim, null when missing), error } in request order.
   * Already rejected stays as is; applied, failed or missing ids get an error.
   */
  function rejectAgentProposals(ids) {
    var rows = table('AgentProposals');
    var ts = ctx.now();
    var changed = false;
    var results = (Array.isArray(ids) ? ids : []).map(function (id) {
      var row = LMS.findById(rows, 'proposal_id', LMS.toStr(id));
      if (!row) return { proposal_id: LMS.toStr(id), proposal: null, error: '제안을 찾을 수 없습니다.' };
      var error = '';
      try {
        if (mustSettle(row, 'rejected')) {
          row.status = 'rejected';
          row.executed_at = ts;
          changed = true;
        }
      } catch (e) {
        if (e.code !== LMS.AGENT_PROPOSAL_SETTLED) throw e;
        error = e.message;
      }
      return { proposal_id: row.proposal_id, proposal: slimProposal(row), error: error };
    });
    if (changed) saveTable('AgentProposals', rows);
    return results;
  }

  return {
    listAgentConversations: listAgentConversations,
    getAgentConversation: getAgentConversation,
    findAgentTurn: findAgentTurn,
    getAgentHistory: getAgentHistory,
    getAgentContext: getAgentContext,
    previewAgentAction: previewAgentAction,
    runAgentActionOnScratch: runAgentActionOnScratch,
    reserveAgentTurn: reserveAgentTurn,
    releaseAgentTurn: releaseAgentTurn,
    consumeOAuthJti: consumeOAuthJti,
    saveOAuthGrant: saveOAuthGrant,
    hasOAuthGrant: hasOAuthGrant,
    listMcpConnections: listMcpConnections,
    revokeMcpConnection: revokeMcpConnection,
    saveAgentTurn: saveAgentTurn,
    applyAgentProposal: applyAgentProposal,
    markAgentProposalFailed: markAgentProposalFailed,
    listPendingProposals: listPendingProposals,
    getAgentProposalOrder: getAgentProposalOrder,
    rejectAgentProposals: rejectAgentProposals
  };
};

if (typeof module !== 'undefined' && module.exports) {
  module.exports = LMS;
}
