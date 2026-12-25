'use client';

import Link from 'next/link';
import { createContext, Fragment, useCallback, useContext, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { api, ApiError, notifyDataChanged } from '@/lib/client-api';
import { useToast } from '@/components/ui/Toast';

const LAST_KEY = 'lms.agent.conversation';
const DAYS = '일월화수목금토';
const FOCUSABLE = 'a[href], button:not([disabled]), textarea:not([disabled]), input:not([disabled]), select:not([disabled]), [tabindex]:not([tabindex="-1"])';
// About eight lines of the composer; past this it scrolls inside.
const INPUT_MAX = 200;

// Below this width the panel floats over the page with a scrim; at or above it, it pushes the page.
export const AGENT_MODAL_QUERY = '(max-width: 1199px)';
export const AGENT_WIDTH = 440;
const MIN_WIDTH = 360;
const MAX_WIDTH = 720;
const RESIZE_STEP = 16;

/** Widest the panel may be while leaving the sidebar and at least 480px of page. */
function maxAgentWidth(sidebarWidth) {
  return Math.max(MIN_WIDTH, Math.min(MAX_WIDTH, window.innerWidth - sidebarWidth - 480));
}
export function clampAgentWidth(w, sidebarWidth) {
  return Math.round(Math.min(maxAgentWidth(sidebarWidth), Math.max(MIN_WIDTH, Number(w) || AGENT_WIDTH)));
}

function readLast() {
  try { return window.localStorage.getItem(LAST_KEY) || ''; } catch { return ''; }
}
function writeLast(id) {
  try {
    if (id) window.localStorage.setItem(LAST_KEY, id);
    else window.localStorage.removeItem(LAST_KEY);
  } catch { /* storage unavailable */ }
}

/** On sign-out: conversation ids are numbered per workspace, so the next account on this browser must not reopen it. */
export function forgetLastConversation() {
  writeLast('');
}

async function readJson(res) {
  const data = await res.json().catch(() => null);
  if (!data) throw new ApiError('서버 응답을 읽을 수 없습니다.');
  if (!data.ok) throw new ApiError(data.error || '요청을 처리하지 못했습니다.', data.code);
  return data.data;
}

async function post(url, body, signal) {
  let res;
  try {
    res = await fetch(url, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body), signal });
  } catch (e) {
    if (e && e.name === 'AbortError') throw e;
    throw new ApiError('서버에 연결할 수 없습니다. 네트워크를 확인해 주세요.');
  }
  if (res.status === 401) {
    window.location.href = '/login';
    throw new ApiError('로그인이 필요합니다.');
  }
  return res;
}

async function postJson(url, body) {
  return readJson(await post(url, body));
}

/**
 * One agent turn over NDJSON. step/text/text_reset lines go to onEvent; resolves with the `done` data.
 * Failures before the turn starts come back as a plain JSON body instead of a stream.
 */
async function streamAgent(body, signal, onEvent) {
  const res = await post('/api/agent', { ...body, stream: true }, signal);
  if (!(res.headers.get('content-type') || '').includes('application/x-ndjson') || !res.body) return readJson(res);
  const reader = res.body.getReader();
  const decoder = new TextDecoder();
  let buffer = '';
  const handle = (line) => {
    if (!line.trim()) return undefined;
    let ev;
    try { ev = JSON.parse(line); } catch { return undefined; }
    if (ev.type === 'done') return ev.data;
    if (ev.type === 'error') throw new ApiError(ev.error || '요청을 처리하지 못했습니다.', ev.code);
    onEvent(ev);
    return undefined;
  };
  for (;;) {
    const { value, done } = await reader.read();
    buffer += decoder.decode(value || new Uint8Array(), { stream: !done });
    const lines = buffer.split('\n');
    buffer = done ? '' : lines.pop();
    for (const line of lines) {
      const data = handle(line);
      if (data) {
        reader.cancel().catch(() => {});
        return data;
      }
    }
    if (done) break;
  }
  throw new ApiError('응답이 중간에 끊겼습니다. 다시 시도해 주세요.');
}

function newTurnId() {
  return Date.now().toString(36) + '-' + Math.random().toString(36).slice(2, 10);
}

/** After a stop, looks for the turn a few times: the server may have been saving it as the request closed. */
async function findStoppedTurn(turnId) {
  for (const ms of [300, 700, 1500]) {
    await new Promise((r) => setTimeout(r, ms));
    try {
      const hit = await api('findAgentTurn', turnId);
      if (hit) return hit;
    } catch {
      return null;
    }
  }
  return null;
}

/** Suggested prompts for the empty chat, from today's weekday, the hour and the classes in boot. */
function pickSuggestions(today, classes, hour) {
  const [y, m, d] = String(today || '').split('-').map(Number);
  const day = y ? DAYS[new Date(y, m - 1, d).getDay()] : '';
  const todays = day ? (classes || []).filter((c) => c.status !== '종료' && String(c.schedule_label || '').includes(day)) : [];
  if (!todays.length) {
    return { count: 0, list: ['이번 주 숙제 안 한 학생 찾아줘', '주의가 필요한 학생 알려줘', '최근 상담 기록 요약해줘'] };
  }
  const list = hour < 14
    ? ['오늘 수업 현황 보여줘', `${todays[0].name} 학생 명단 보여줘`, '이번 주 숙제 안 한 학생 찾아줘']
    : ['오늘 수업 현황 보여줘', '오늘 결석한 학생 알려줘', '오늘 숙제 안 한 학생 찾아줘'];
  return { count: todays.length, list };
}

// ----- Message text: headings, lists, code, tables, **bold**, [[student:ID|이름]] links -----

// Student id → name from the boot search index, for old [[student:ID]] links without a name.
const StudentNames = createContext(null);

const TOKEN_RE = /(\[\[student:[^\]]+\]\]|`[^`\n]+`|\*\*[^*]+\*\*)/g;
const NAME_BOUNDARY = /(^|[\s([{"'“‘,·:])$/;

function tokenize(text, names) {
  const out = [];
  for (const p of String(text).split(TOKEN_RE)) {
    const link = p.match(/^\[\[student:([^\]|]+)(?:\|([^\]]*))?\]\]$/);
    if (link) {
      const id = link[1].trim();
      const name = (link[2] || '').trim() || (names && names.get(id)) || '';
      // The model writes "김민수 [[student:ID|김민수]]"; show the name once, as the link.
      const prev = out[out.length - 1];
      if (name && prev && prev.type === 'text') {
        const t = prev.text.replace(/\s+$/, '');
        const before = t.slice(0, t.length - name.length);
        if (t.endsWith(name) && NAME_BOUNDARY.test(before)) prev.text = before;
      }
      out.push({ type: 'student', id, name });
      continue;
    }
    const code = p.match(/^`([^`\n]+)`$/);
    if (code) { out.push({ type: 'code', text: code[1] }); continue; }
    const bold = p.match(/^\*\*([^*]+)\*\*$/);
    if (bold) out.push({ type: 'bold', text: bold[1] });
    else if (p) out.push({ type: 'text', text: p });
  }
  return out;
}

function Inline({ text }) {
  const names = useContext(StudentNames);
  return tokenize(text, names).map((t, i) => {
    if (t.type === 'student') {
      return (
        <Link key={i} className="agent-student-link" href={`/students/${encodeURIComponent(t.id)}`} aria-label={t.name ? undefined : '학생 정보 보기'}>
          {t.name || '보기'}
        </Link>
      );
    }
    if (t.type === 'bold') return <strong key={i}>{t.text}</strong>;
    if (t.type === 'code') return <code key={i} className="agent-inline">{t.text}</code>;
    return <Fragment key={i}>{t.text}</Fragment>;
  });
}

const cells = (line) => line.trim().replace(/^\|/, '').replace(/\|$/, '').split('|').map((c) => c.trim());
const isDivider = (line) => /^\s*\|?\s*:?-{2,}/.test(line) && /^[\s|:-]+$/.test(line);

const stripInlineMd = (line, names) => tokenize(line, names).map((t) => (t.type === 'student' ? t.name : t.text)).join('');

/** Message text without markup, for copying and for the screen reader announcement. */
function plainText(text, names) {
  const lines = String(text || '').split('\n');
  const out = [];
  for (let i = 0; i < lines.length;) {
    const trimmed = lines[i].trim();
    if (trimmed.startsWith('```')) {
      i++;
      const code = [];
      while (i < lines.length && !lines[i].trim().startsWith('```')) code.push(lines[i++]);
      if (i < lines.length) i++;
      if (code.length) out.push(code.join('\n'));
      continue;
    }
    if (isDivider(trimmed)) { i++; continue; }
    if (trimmed.startsWith('|')) {
      while (i < lines.length && lines[i].trim().startsWith('|')) {
        if (!isDivider(lines[i])) out.push(cells(lines[i]).map((c) => stripInlineMd(c, names)).join('\t'));
        i++;
      }
      continue;
    }
    const hm = trimmed.match(/^(#{1,3})\s+(.+)$/);
    if (hm) { out.push(stripInlineMd(hm[2], names)); i++; continue; }
    if (/^[-*]\s+/.test(trimmed)) {
      while (i < lines.length && /^[-*]\s+/.test(lines[i].trim())) {
        out.push(stripInlineMd(lines[i].trim().replace(/^[-*]\s+/, ''), names));
        i++;
      }
      continue;
    }
    if (/^\d+\.\s+/.test(trimmed)) {
      while (i < lines.length && /^\d+\.\s+/.test(lines[i].trim())) {
        out.push(stripInlineMd(lines[i].trim().replace(/^\d+\.\s+/, ''), names));
        i++;
      }
      continue;
    }
    if (!trimmed) { i++; continue; }
    const para = [];
    while (i < lines.length && lines[i].trim()) {
      const t = lines[i].trim();
      if (t.startsWith('```') || t.startsWith('|') || /^(#{1,3})\s+/.test(t) || /^[-*]\s+/.test(t) || /^\d+\.\s+/.test(t)) break;
      para.push(stripInlineMd(lines[i], names));
      i++;
    }
    if (para.length) out.push(para.join('\n'));
  }
  return out.join('\n').trim();
}

const HEADING_TAG = ['', 'h2', 'h2', 'h3'];

export function RichText({ text }) {
  const lines = String(text || '').split('\n');
  const blocks = [];
  for (let i = 0; i < lines.length;) {
  // Skip blank lines between blocks.
    while (i < lines.length && !lines[i].trim()) i++;
    if (i >= lines.length) break;
    const trimmed = lines[i].trim();

    if (trimmed.startsWith('```')) {
      i++;
      const code = [];
      while (i < lines.length && !lines[i].trim().startsWith('```')) code.push(lines[i++]);
      if (i < lines.length) i++;
      blocks.push(<pre key={blocks.length} className="agent-code"><code>{code.join('\n')}</code></pre>);
      continue;
    }

    if (trimmed.startsWith('|')) {
      const rows = [];
      while (i < lines.length && lines[i].trim().startsWith('|')) rows.push(lines[i++]);
      const dataRows = rows.filter((r) => !isDivider(r)).map(cells);
      if (!dataRows.length) continue;
      const singleRow = dataRows.length === 1 && !rows.some(isDivider);
      blocks.push(
        <div className="agent-table" key={blocks.length}>
          <table>
            {singleRow ? (
              <tbody>
                <tr>{dataRows[0].map((c, j) => <td key={j}><Inline text={c} /></td>)}</tr>
              </tbody>
            ) : (
              <>
                <thead><tr>{dataRows[0].map((c, j) => <th key={j}><Inline text={c} /></th>)}</tr></thead>
                <tbody>{dataRows.slice(1).map((r, k) => <tr key={k}>{r.map((c, j) => <td key={j}><Inline text={c} /></td>)}</tr>)}</tbody>
              </>
            )}
          </table>
        </div>
      );
      continue;
    }

    const hm = trimmed.match(/^(#{1,3})\s+(.+)$/);
    if (hm) {
      const level = hm[1].length;
      const Tag = HEADING_TAG[level] || 'h3';
      blocks.push(<Tag key={blocks.length} className={'agent-h' + level}><Inline text={hm[2]} /></Tag>);
      i++;
      continue;
    }

    if (/^[-*]\s+/.test(trimmed)) {
      const items = [];
      while (i < lines.length && /^[-*]\s+/.test(lines[i].trim())) {
        items.push(lines[i].trim().replace(/^[-*]\s+/, ''));
        i++;
      }
      blocks.push(
        <ul key={blocks.length} className="agent-list">
          {items.map((item, j) => <li key={j}><Inline text={item} /></li>)}
        </ul>
      );
      continue;
    }

    if (/^\d+\.\s+/.test(trimmed)) {
      const items = [];
      while (i < lines.length && /^\d+\.\s+/.test(lines[i].trim())) {
        items.push(lines[i].trim().replace(/^\d+\.\s+/, ''));
        i++;
      }
      blocks.push(
        <ol key={blocks.length} className="agent-list">
          {items.map((item, j) => <li key={j}><Inline text={item} /></li>)}
        </ol>
      );
      continue;
    }

    const para = [];
    while (i < lines.length && lines[i].trim()) {
      const t = lines[i].trim();
      if (t.startsWith('```') || t.startsWith('|') || /^(#{1,3})\s+/.test(t) || /^[-*]\s+/.test(t) || /^\d+\.\s+/.test(t)) break;
      para.push(lines[i++]);
    }
    const textBlock = para.join('\n').trim();
    if (textBlock) blocks.push(<p key={blocks.length}><Inline text={textBlock} /></p>);
  }
  return <div className="agent-rich">{blocks}</div>;
}

function CopyButton({ text }) {
  const toast = useToast();
  const names = useContext(StudentNames);
  const [copied, setCopied] = useState(false);
  useEffect(() => {
    if (!copied) return undefined;
    const t = setTimeout(() => setCopied(false), 1500);
    return () => clearTimeout(t);
  }, [copied]);
  const copy = async () => {
    try {
      await navigator.clipboard.writeText(plainText(text, names));
      setCopied(true);
    } catch {
      toast('복사하지 못했습니다. 브라우저의 클립보드 권한을 확인해 주세요.', 'error');
    }
  };
  return <button type="button" className="agent-copy" onClick={copy}>{copied ? '복사됨' : '복사'}</button>;
}

// ----- In-progress turn: tool steps and the streamed answer -----

/** "출결 확인 중" while running, "출결 확인" once finished. */
function stepLabel(s) {
  const label = s.label || s.tool || '';
  return s.state === 'running' ? label : label.replace(/\s*중$/, '');
}

function StepList({ steps }) {
  if (!steps.length) return null;
  return (
    <ol className="agent-steps">
      {steps.map((s) => {
        const state = s.state === 'running' ? 'running' : s.ok === false ? 'fail' : 'done';
        return (
          <li key={s.id} data-state={state}>
            <span className="agent-step-icon" aria-hidden="true">
              {state === 'running' ? <span className="agent-spinner" /> : state === 'fail' ? '!' : '✓'}
            </span>
            <span>{stepLabel(s)}</span>
            {state === 'fail' ? <span className="agent-step-fail">실패</span> : <span className="agent-sr">{state === 'running' ? '진행 중' : '완료'}</span>}
          </li>
        );
      })}
    </ol>
  );
}

function LiveBubble({ live, elapsed }) {
  // Hide a half-received [[student:… token until its closing brackets arrive.
  const text = live.text.replace(/\[\[[^\]]*\]?$/, '');
  return (
    <div className="agent-msg assistant agent-live" aria-busy="true">
      <StepList steps={live.steps} />
      {text ? <RichText text={text} /> : (
        <p className="agent-typing">
          확인하는 중…{elapsed >= 3 ? <span className="agent-elapsed"> {elapsed}초</span> : null}
        </p>
      )}
    </div>
  );
}

// ----- Proposal card -----

const STATUS_LABEL = { pending: '승인 대기', applied: '반영됨', rejected: '거절함', failed: '실패' };
const STATUS_TONE = { pending: 'amber', applied: 'ok', rejected: 'muted', failed: 'danger' };

/** Fields the teacher can tweak before approve (ids stay locked in the stored args). */
const EDITABLE_ARG_KEYS = [
  'attendance', 'test_status', 'test_score', 'test_max_score', 'test_difficulty',
  'assignment_completion', 'concentration', 'special_note', 'student_notice',
  'progress', 'homework', 'content', 'test_title', 'test_scope', 'class_notice', 'memo',
  'status', 'kind', 'title', 'due_date', 'text'
];
const ARG_LABELS = {
  attendance: '출결', test_status: '테스트', test_score: '점수', test_max_score: '만점',
  test_difficulty: '난이도', assignment_completion: '과제', concentration: '집중도',
  special_note: '특이사항', student_notice: '전달사항', progress: '진도', homework: '숙제',
  content: '내용', test_title: '테스트 제목', test_scope: '시험 범위', class_notice: '반 공지',
  memo: '메모', status: '상태', kind: '종류', title: '제목', due_date: '기한', text: '텍스트'
};
const NUMBER_ARGS = new Set(['test_score', 'test_max_score']);

function editableDraft(args) {
  const out = {};
  if (!args || typeof args !== 'object') return out;
  EDITABLE_ARG_KEYS.forEach((k) => {
    if (args[k] !== undefined && args[k] !== null) out[k] = args[k];
  });
  return out;
}

function coerceArg(key, raw) {
  if (!NUMBER_ARGS.has(key)) return raw;
  const s = String(raw ?? '').trim();
  if (s === '') return '';
  const n = Number(s);
  return Number.isFinite(n) ? n : raw;
}

function sameArg(a, b) {
  if (a === b) return true;
  const na = Number(a);
  const nb = Number(b);
  if (Number.isFinite(na) && Number.isFinite(nb) && String(a).trim() !== '' && String(b).trim() !== '') return na === nb;
  return String(a ?? '') === String(b ?? '');
}

/** Merged args for calls the teacher edited; undefined when nothing changed. */
function buildOverrides(calls, drafts, selected) {
  const overrides = {};
  calls.forEach((c, i) => {
    if (!selected.includes(i)) return;
    const draft = drafts[i] || {};
    const base = c.args || {};
    let changed = false;
    const merged = { ...base };
    Object.keys(draft).forEach((k) => {
      const next = coerceArg(k, draft[k]);
      if (!sameArg(base[k], next)) changed = true;
      merged[k] = next;
    });
    if (changed) overrides[i] = merged;
  });
  return Object.keys(overrides).length ? overrides : undefined;
}

function ResultTag({ result }) {
  if (!result) return null;
  if (result.skipped) return <span className="tag muted">건너뜀</span>;
  return <span className={'tag ' + (result.ok ? 'ok' : 'danger')}>{result.ok ? '확인됨' : '불일치'}</span>;
}

/**
 * What the line of one proposed change leaves out (call.details from the server): a short text as it
 * is, a long one behind 전체 보기 with both sides whole. onSeen: the teacher opened the long ones.
 */
function CallDetails({ details, defaultOpen, onSeen }) {
  const list = Array.isArray(details) ? details : [];
  if (!list.length) return null;
  const short = list.filter((d) => !d.long);
  const long = list.filter((d) => d.long);
  return (
    <div className="agent-proposal-details">
      {short.map((d, i) => (
        <p key={i} className="agent-proposal-detail">
          <span>{d.label}</span>{d.before ? `${d.before} → ${d.after || '(비움)'}` : d.after}
        </p>
      ))}
      {long.length ? (
        <details open={defaultOpen} onToggle={(e) => { if (e.currentTarget.open && onSeen) onSeen(); }}>
          <summary>전체 보기 <small>긴 글 {long.length}곳</small></summary>
          {long.map((d, i) => (
            <div key={i} className="agent-proposal-full">
              <strong>{d.label}</strong>
              {d.before ? <><small>{d.after ? '바뀌기 전' : '지워지는 내용'}</small><pre>{d.before}</pre></> : null}
              {d.after ? <><small>{d.before ? '바뀐 뒤' : '저장할 내용'}</small><pre>{d.after}</pre></> : null}
            </div>
          ))}
        </details>
      ) : null}
    </div>
  );
}

const hasLongDetail = (call) => Array.isArray(call && call.details) && call.details.some((d) => d.long);
/** Changes when what a call's card shows changes, so "opened and read" is asked again. */
const detailKey = (id, i, call) => {
  const shown = [call.text].concat((call.details || []).map((d) => `${d.label}\u0001${d.before}\u0001${d.after}`)).join('\u0002');
  let hash = 5381;
  for (let k = 0; k < shown.length; k++) hash = ((hash << 5) + hash + shown.charCodeAt(k)) | 0;
  return `${id}|${i}|${shown.length}|${hash}`;
};

function ProposalCard({ proposal, onChange }) {
  const toast = useToast();
  const [busy, setBusy] = useState('');
  const [selected, setSelected] = useState(() => proposal.calls.map((_, i) => i));
  const [drafts, setDrafts] = useState(() => proposal.calls.map((c) => editableDraft(c.args)));
  const p = proposal;
  const pending = p.status === 'pending';
  const toggle = (i) => setSelected((list) => (list.includes(i) ? list.filter((x) => x !== i) : [...list, i].sort((a, b) => a - b)));
  const setDraft = (i, key, value) => {
    setDrafts((rows) => rows.map((row, j) => (j === i ? { ...row, [key]: value } : row)));
  };
  const act = async (kind) => {
    setBusy(kind);
    try {
      const body = kind === 'apply'
        ? { proposal_id: p.proposal_id, selected, overrides: buildOverrides(p.calls, drafts, selected), seen: p.card }
        : { proposal_id: p.proposal_id };
      const next = await postJson(`/api/agent/${kind}`, body);
      onChange(next);
      if (kind === 'apply') {
        const count = Array.isArray(next.result) ? next.result.filter((r) => r && !r.skipped).length : selected.length;
        toast(next.verification_status === 'verified' ? `${count}건 반영하고 확인했습니다.` : '반영했지만 확인 결과가 다릅니다. 내용을 확인해 주세요.', next.verification_status === 'verified' ? 'ok' : 'error');
        notifyDataChanged();
      }
    } catch (e) {
      toast(e.message, 'error');
      // The request can fail after the server applied the proposal, or before it recorded the
      // failure; show what the server has now.
      if (kind === 'apply') {
        const stored = await api('getAgentConversation', p.conversation_id)
          .then((c) => c.messages.map((m) => m.proposal).find((x) => x && x.proposal_id === p.proposal_id))
          .catch(() => null);
        if (stored) {
          onChange(stored);
          if (stored.status === 'applied') notifyDataChanged();
        }
      }
    } finally {
      setBusy('');
    }
  };
  const results = Array.isArray(p.result) ? p.result : [];
  return (
    <div className="agent-proposal" data-status={p.status}>
      <div className="agent-proposal-head">
        <strong>변경 제안 {p.calls.length}건</strong>
        <span className={'tag ' + STATUS_TONE[p.status]}>{STATUS_LABEL[p.status] || p.status}</span>
      </div>
      <ul>
        {p.calls.map((c, i) => {
          const fields = Object.keys(drafts[i] || {});
          return (
            <li key={i}>
              {pending ? (
                <label className="agent-proposal-item">
                  <input type="checkbox" checked={selected.includes(i)} onChange={() => toggle(i)} disabled={Boolean(busy)} />
                  <span className="agent-proposal-label">{c.label}</span>
                  <span>{c.text}</span>
                </label>
              ) : (
                <>
                  <span className="agent-proposal-label">{c.label}</span>
                  <span>{c.text}</span>
                </>
              )}
              <ResultTag result={results[i]} />
              <CallDetails details={c.details} defaultOpen={pending} />
              {pending && fields.length ? (
                <div className="agent-proposal-edits" onClick={(e) => e.stopPropagation()}>
                  {fields.map((key) => (
                    <label key={key} className="agent-proposal-edit">
                      <span>{ARG_LABELS[key] || key}</span>
                      <input
                        type={NUMBER_ARGS.has(key) ? 'number' : 'text'}
                        value={drafts[i][key] ?? ''}
                        disabled={Boolean(busy) || !selected.includes(i)}
                        onChange={(e) => setDraft(i, key, e.target.value)}
                        aria-label={`${c.label} ${ARG_LABELS[key] || key}`}
                      />
                    </label>
                  ))}
                </div>
              ) : null}
            </li>
          );
        })}
      </ul>
      {p.status === 'failed' && p.result && p.result.error ? (
        <p className="agent-proposal-error" role="alert">반영하지 못했습니다(변경 없음): {p.result.error}</p>
      ) : null}
      {pending ? (
        <div className="agent-proposal-actions">
          <button type="button" className="btn ok sm" disabled={Boolean(busy) || !selected.length} onClick={() => act('apply')}>
            {busy === 'apply' ? '반영 중…' : `선택한 ${selected.length}건 반영`}
          </button>
          <button type="button" className="btn secondary sm" disabled={Boolean(busy)} onClick={() => act('reject')}>거절</button>
        </div>
      ) : null}
    </div>
  );
}

// ----- Pending proposals inbox -----

const POLL_MS = 8000;
const shortTime = (v) => String(v || '').replace('T', ' ').slice(0, 16);

/**
 * Pending proposals from every conversation (chat and Claude connector), approved or rejected in bulk.
 * A proposal with a long text (review) is left out of 전체 선택 and of approving in bulk: the teacher
 * opens 전체 보기 on its card and approves it there. It can still be ticked to reject.
 */
function Inbox({ items, selected, busy, onToggle, onToggleAll, onRun, onRunOne, onOpen, onDismiss }) {
  const [seen, setSeen] = useState({});
  const list = items || [];
  const review = new Set(list.filter((it) => it.pending && it.review).map((it) => it.proposal_id));
  const selectable = list.filter((it) => it.pending && !it.review).map((it) => it.proposal_id);
  const count = selected.length;
  const applyCount = selected.filter((id) => !review.has(id)).length;
  const all = selectable.length > 0 && selectable.every((id) => selected.includes(id));
  const readAll = (it) => (it.calls || []).every((c, i) => !hasLongDetail(c) || seen[detailKey(it.proposal_id, i, c)]);
  return (
    <div className="agent-inbox">
      <div className="agent-inbox-bar">
        <label className="agent-proposal-item">
          <input
            type="checkbox"
            checked={all}
            ref={(el) => { if (el) el.indeterminate = count > 0 && !all; }}
            onChange={() => onToggleAll(all ? selected.filter((id) => review.has(id)) : [...new Set([...selected, ...selectable])])}
            disabled={Boolean(busy) || !selectable.length}
          />
          <span>전체 선택</span>
        </label>
        <div className="agent-proposal-actions">
          <button type="button" className="btn ok sm" disabled={Boolean(busy) || !applyCount} onClick={() => onRun('apply')}>
            {busy === 'apply' ? '반영 중…' : `선택한 ${applyCount}건 반영`}
          </button>
          <button type="button" className="btn secondary sm" disabled={Boolean(busy) || !count} onClick={() => onRun('reject')}>
            {busy === 'reject' ? '거절 중…' : `선택한 ${count}건 거절`}
          </button>
        </div>
      </div>
      <div className="agent-inbox-list">
        {items === null ? <p className="agent-muted">불러오는 중…</p> : null}
        {items && !items.length ? <p className="agent-muted">승인 대기 중인 변경이 없습니다.</p> : null}
        {(items || []).map((it) => (
          <div key={it.proposal_id} className="agent-proposal" data-status={it.pending ? 'pending' : 'failed'}>
            <div className="agent-proposal-head">
              <label className="agent-proposal-item">
                <input
                  type="checkbox"
                  checked={selected.includes(it.proposal_id)}
                  onChange={() => onToggle(it.proposal_id)}
                  disabled={Boolean(busy) || !it.pending}
                />
                <strong className="agent-inbox-title">{it.title || '변경 제안'}</strong>
              </label>
              <small className="agent-inbox-time">{shortTime(it.created_at)}</small>
            </div>
            <ul>
              {(it.calls || []).map((c, i) => (
                <li key={i}>
                  <span className="agent-proposal-label">{c.label}</span>
                  <span>{c.text}</span>
                  <CallDetails
                    key={detailKey(it.proposal_id, i, c)}
                    details={c.details}
                    onSeen={() => setSeen((map) => ({ ...map, [detailKey(it.proposal_id, i, c)]: true }))}
                  />
                </li>
              ))}
            </ul>
            {it.pending && it.review ? (
              <div className="agent-inbox-review">
                <span>{readAll(it) ? '내용을 확인했으면 이 제안만 반영할 수 있습니다.' : '긴 글이 있어 한꺼번에 반영에서 빠집니다. 전체 보기를 펼쳐 확인해 주세요.'}</span>
                <button type="button" className="btn ok sm" disabled={Boolean(busy) || !readAll(it)} onClick={() => onRunOne(it.proposal_id)}>
                  이 제안 반영
                </button>
              </div>
            ) : null}
            {it.error ? (
              <p className="agent-proposal-error" role="alert">
                {it.kind === 'reject' ? '거절하지 못했습니다' : '반영하지 못했습니다(변경 없음)'}: {it.error}
              </p>
            ) : null}
            <div className="agent-inbox-tools">
              {it.conversation_id ? (
                <button type="button" className="agent-copy" onClick={() => onOpen(it.conversation_id)} disabled={Boolean(busy)}>대화 보기</button>
              ) : null}
              {!it.pending ? (
                <button type="button" className="agent-copy" onClick={() => onDismiss(it.proposal_id)}>목록에서 지우기</button>
              ) : null}
            </div>
          </div>
        ))}
      </div>
    </div>
  );
}

// ----- Panel -----

/** Drag handle on the panel's left edge (push mode only); onResize(width, 'move' | 'end'). */
function Resizer({ width, sidebarWidth, onResize }) {
  const dragging = useRef(false);
  const at = (e) => document.documentElement.clientWidth - e.clientX;
  const onPointerDown = (e) => {
    if (e.button !== 0) return;
    e.preventDefault();
    e.currentTarget.setPointerCapture(e.pointerId);
    dragging.current = true;
  };
  const onPointerMove = (e) => {
    if (dragging.current) onResize(at(e), 'move');
  };
  const onPointerUp = (e) => {
    if (!dragging.current) return;
    dragging.current = false;
    onResize(e.type === 'pointercancel' ? width : at(e), 'end');
  };
  const onKeyDown = (e) => {
    const step = e.key === 'ArrowLeft' ? RESIZE_STEP : e.key === 'ArrowRight' ? -RESIZE_STEP : 0;
    if (!step) return;
    e.preventDefault();
    onResize(width + step, 'end');
  };
  return (
    <div
      className="agent-resizer"
      role="separator"
      aria-orientation="vertical"
      aria-label="AI 비서 폭 조절"
      aria-valuenow={width}
      aria-valuemin={MIN_WIDTH}
      aria-valuemax={maxAgentWidth(sidebarWidth)}
      tabIndex={0}
      title="끌어서 폭 조절 · 더블클릭하면 기본 폭"
      onPointerDown={onPointerDown}
      onPointerMove={onPointerMove}
      onPointerUp={onPointerUp}
      onPointerCancel={onPointerUp}
      onDoubleClick={() => onResize(AGENT_WIDTH, 'end')}
      onKeyDown={onKeyDown}
    />
  );
}

export default function AgentPanel({ open, onClose, aiEnabled, today, classes, students, width, sidebarWidth, onResize }) {
  const toast = useToast();
  const [view, setView] = useState('chat');
  const [conversationId, setConversationId] = useState('');
  const [messages, setMessages] = useState([]);
  const [conversations, setConversations] = useState(null);
  const [input, setInput] = useState('');
  const [busy, setBusy] = useState(false);
  const [saving, setSaving] = useState(false);
  const [live, setLive] = useState(null);
  const [elapsed, setElapsed] = useState(0);
  const [error, setError] = useState('');
  const [retryText, setRetryText] = useState('');
  const [stepNote, setStepNote] = useState('');
  const [doneNote, setDoneNote] = useState('');
  // The scrim (and so modal behaviour) only shows on narrow screens; see .agent-scrim in app.css.
  const [modal, setModal] = useState(false);
  const panelRef = useRef(null);
  const listRef = useRef(null);
  const inputRef = useRef(null);
  const abortRef = useRef(null);
  const stickRef = useRef(true);
  const restored = useRef(false);
  const [pending, setPending] = useState(null);
  const [failed, setFailed] = useState({});
  const [inboxSel, setInboxSel] = useState([]);
  const [inboxBusy, setInboxBusy] = useState('');
  const batchRef = useRef(false);

  const names = useMemo(() => new Map((students || []).map((s) => [String(s.id), s.name])), [students]);

  const refreshPending = useCallback(async () => {
    if (batchRef.current) return;
    try {
      const list = await api('listPendingProposals');
      if (batchRef.current) return;
      const ids = new Set(list.map((p) => p.proposal_id));
      setPending(list);
      setInboxSel((sel) => sel.filter((id) => ids.has(id)));
    } catch { /* keep the last list; the next poll tries again */ }
  }, []);

  useEffect(() => {
    if (!open || !aiEnabled) return undefined;
    refreshPending();
    const t = setInterval(() => { if (!document.hidden) refreshPending(); }, POLL_MS);
    return () => clearInterval(t);
  }, [open, aiEnabled, refreshPending]);

  const inboxItems = useMemo(() => {
    if (pending === null) return null;
    const live = new Set(pending.map((p) => p.proposal_id));
    // A proposal still waiting keeps the server's card (it may have been brought up to date) and
    // only takes the reason of the last attempt.
    const rows = pending.map((p) => {
      const f = failed[p.proposal_id];
      return f ? { ...p, error: f.error, kind: f.kind, pending: true } : { ...p, pending: true };
    });
    const gone = Object.values(failed).filter((f) => !live.has(f.proposal_id)).map((f) => ({ ...f, pending: false }));
    return [...rows, ...gone].sort((a, b) => String(a.created_at).localeCompare(String(b.created_at)));
  }, [pending, failed]);

  const loadConversation = useCallback(async (id) => {
    setError('');
    setRetryText('');
    try {
      const data = await api('getAgentConversation', id);
      setConversationId(id);
      setMessages(data.messages);
      writeLast(id);
      setView('chat');
      stickRef.current = true;
    } catch (e) {
      writeLast('');
      setConversationId('');
      setMessages([]);
      if (e.code !== 'CONVERSATION_NOT_FOUND') setError(e.message);
    }
  }, []);

  // Give focus back to whatever opened the panel when it closes.
  useEffect(() => {
    if (!open) return undefined;
    const opener = document.activeElement;
    return () => {
      const now = document.activeElement;
      if (opener && opener.isConnected && (!now || now === document.body)) opener.focus();
    };
  }, [open]);

  // Reopen the last conversation the first time the panel opens.
  useEffect(() => {
    if (!open) return;
    if (!restored.current) {
      restored.current = true;
      const last = readLast();
      if (last) loadConversation(last);
    }
    const t = setTimeout(() => inputRef.current && inputRef.current.focus(), 50);
    return () => clearTimeout(t);
  }, [open, loadConversation]);

  useEffect(() => {
    if (!open) return undefined;
    const onKey = (e) => { if (e.key === 'Escape') onClose(); };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [open, onClose]);

  useEffect(() => {
    const mq = window.matchMedia(AGENT_MODAL_QUERY);
    const sync = () => setModal(mq.matches);
    sync();
    mq.addEventListener('change', sync);
    return () => mq.removeEventListener('change', sync);
  }, []);

  // While the scrim covers the page, focus that leaves the panel is pulled back in.
  useEffect(() => {
    if (!open || !modal) return undefined;
    const onFocus = (e) => {
      const panel = panelRef.current;
      if (panel && !panel.contains(e.target)) (inputRef.current || panel.querySelector(FOCUSABLE) || panel).focus();
    };
    document.addEventListener('focusin', onFocus);
    return () => document.removeEventListener('focusin', onFocus);
  }, [open, modal]);

  useEffect(() => {
    if (!busy) return undefined;
    const start = Date.now();
    const t = setInterval(() => setElapsed(Math.floor((Date.now() - start) / 1000)), 1000);
    return () => clearInterval(t);
  }, [busy]);

  // Follow new content unless the user has scrolled up to read.
  useEffect(() => {
    const el = listRef.current;
    if (el && stickRef.current) el.scrollTop = el.scrollHeight;
  }, [messages, live]);

  // Grow the input with its text (also when it is cleared or refilled), then scroll inside it.
  useLayoutEffect(() => {
    const el = inputRef.current;
    if (!el) return;
    el.style.height = 'auto';
    el.style.height = Math.min(el.scrollHeight, INPUT_MAX) + 'px';
    el.style.overflowY = el.scrollHeight > INPUT_MAX ? 'auto' : 'hidden';
  }, [input, open, view, width]);

  const onScroll = () => {
    const el = listRef.current;
    if (el) stickRef.current = el.scrollHeight - el.scrollTop - el.clientHeight < 48;
  };

  const trapTab = (e) => {
    if (!modal || e.key !== 'Tab') return;
    const items = Array.from(panelRef.current.querySelectorAll(FOCUSABLE)).filter((el) => el.offsetParent !== null);
    if (!items.length) return;
    const first = items[0];
    const last = items[items.length - 1];
    if (e.shiftKey && document.activeElement === first) {
      e.preventDefault();
      last.focus();
    } else if (!e.shiftKey && document.activeElement === last) {
      e.preventDefault();
      first.focus();
    }
  };

  const showList = async () => {
    setView('list');
    try { setConversations(await api('listAgentConversations')); } catch (e) { setError(e.message); }
  };

  const newConversation = () => {
    setConversationId('');
    setMessages([]);
    setError('');
    setRetryText('');
    writeLast('');
    setView('chat');
    setTimeout(() => inputRef.current && inputRef.current.focus(), 0);
  };

  const onEvent = (ev) => {
    if (ev.type === 'text') {
      setLive((l) => (l ? { ...l, text: l.text + (ev.delta || '') } : l));
    } else if (ev.type === 'text_reset') {
      setLive((l) => (l ? { ...l, text: '' } : l));
    } else if (ev.type === 'saving') {
      setSaving(true);
    } else if (ev.type === 'step') {
      setLive((l) => {
        if (!l) return l;
        const found = l.steps.some((s) => s.id === ev.id);
        const steps = found ? l.steps.map((s) => (s.id === ev.id ? { ...s, ...ev } : s)) : [...l.steps, ev];
        return { ...l, steps };
      });
      const label = stepLabel(ev);
      if (ev.state === 'running') setStepNote(label);
      else if (ev.ok === false) setStepNote(`${label} 실패`);
    }
  };

  const send = async (raw) => {
    const text = String(raw ?? input).trim();
    if (!text || busy) return;
    setError('');
    setRetryText('');
    setStepNote('');
    setDoneNote('');
    setBusy(true);
    setElapsed(0);
    setInput('');
    setLive({ steps: [], text: '' });
    stickRef.current = true;
    const temp = { message_id: 'tmp', role: 'user', content: text, pending: true };
    setMessages((list) => [...list, temp]);
    const controller = new AbortController();
    abortRef.current = controller;
    const turnId = newTurnId();
    const ask = (id) => streamAgent({ conversation_id: id, message: text, client_turn_id: turnId }, controller.signal, onEvent);
    try {
      let data;
      try {
        data = await ask(conversationId);
      } catch (e) {
        if (e.code !== 'CONVERSATION_NOT_FOUND' || !conversationId) throw e;
        // The conversation is gone (e.g. removed after 90 days unused): start a new one.
        setConversationId('');
        writeLast('');
        setMessages([temp]);
        setLive({ steps: [], text: '' });
        data = await ask('');
      }
      setConversationId(data.conversation_id);
      writeLast(data.conversation_id);
      setMessages((list) => [...list.filter((m) => m !== temp), data.user_message, data.message]);
      setStepNote('');
      setDoneNote(plainText(data.message && data.message.content, names).replace(/\t/g, ' '));
    } catch (e) {
      const stopped = controller.signal.aborted;
      const kept = stopped ? await findStoppedTurn(turnId) : null;
      setStepNote('');
      if (kept) {
        // Stopped too late: the server had already saved the turn, so show it instead of undoing it.
        await loadConversation(kept.conversation_id);
        return;
      }
      setMessages((list) => list.filter((m) => m !== temp));
      setInput(text);
      if (stopped) {
        // Stopped by the user: the text is back in the input, nothing else to say.
      } else if (e.code === 'AGENT_RATE_LIMITED') {
        toast(e.message, 'error');
      } else {
        setError(e.message);
        setRetryText(text);
      }
    } finally {
      abortRef.current = null;
      setBusy(false);
      setSaving(false);
      setLive(null);
      setTimeout(() => inputRef.current && inputRef.current.focus(), 0);
      refreshPending();
    }
  };

  const stop = () => {
    if (abortRef.current) abortRef.current.abort();
  };

  const updateProposal = (next) => {
    setMessages((list) => list.map((m) => (m.proposal && m.proposal.proposal_id === next.proposal_id ? { ...m, proposal: next } : m)));
  };

  const onCardChange = (next) => {
    updateProposal(next);
    // Settled on its card: an earlier failed attempt in the inbox says nothing about it any more.
    if (next && next.status !== 'pending') dismissFailed(next.proposal_id);
    refreshPending();
  };

  const showInbox = () => {
    setView('inbox');
    refreshPending();
  };

  const toggleInbox = (id) => setInboxSel((sel) => (sel.includes(id) ? sel.filter((x) => x !== id) : [...sel, id]));

  const dismissFailed = (id) => setFailed((map) => {
    const rest = { ...map };
    delete rest[id];
    return rest;
  });

  /** Approve one proposal from its own card in the inbox (one with a long text is only approved so). */
  const runOne = async (id) => {
    if (inboxBusy) return;
    const item = (pending || []).find((p) => p.proposal_id === id);
    batchRef.current = true;
    setInboxBusy('apply');
    try {
      const next = await postJson('/api/agent/apply', { proposal_id: id, seen: item ? item.card : undefined });
      setPending((list) => (list || []).filter((p) => p.proposal_id !== id));
      setInboxSel((sel) => sel.filter((x) => x !== id));
      dismissFailed(id);
      setMessages((list) => list.map((m) => (m.proposal && m.proposal.proposal_id === id ? { ...m, proposal: next } : m)));
      const verified = next.verification_status === 'verified';
      toast(verified ? '반영하고 확인했습니다.' : '반영했지만 확인 결과가 다릅니다. 내용을 확인해 주세요.', verified ? 'ok' : 'error');
      notifyDataChanged();
    } catch (e) {
      toast(e.message, 'error');
      setFailed((map) => ({ ...map, [id]: { ...(item || { proposal_id: id }), error: e.message, kind: 'apply' } }));
      // The card in an open conversation may have been brought up to date or marked failed.
      if (!busy && conversationId) api('getAgentConversation', conversationId).then((data) => setMessages(data.messages)).catch(() => {});
    } finally {
      batchRef.current = false;
      setInboxBusy('');
      refreshPending();
    }
  };

  const runBatch = async (kind) => {
    const live = new Set((pending || []).filter((p) => kind !== 'apply' || !p.review).map((p) => p.proposal_id));
    const ids = inboxSel.filter((id) => live.has(id));
    if (!ids.length || inboxBusy) return;
    batchRef.current = true;
    setInboxBusy(kind);
    try {
      const byId = new Map((pending || []).map((p) => [p.proposal_id, p]));
      // seen: the card of each proposal as this list shows it; one that changed meanwhile is held back.
      const seen = Object.fromEntries(ids.map((id) => [id, byId.get(id).card]).filter(([, card]) => card));
      const { results } = await postJson(`/api/agent/${kind}`, kind === 'apply' ? { proposal_ids: ids, seen } : { proposal_ids: ids });
      const ok = results.filter((r) => !r.error);
      const bad = results.filter((r) => r.error);
      const okIds = new Set(ok.map((r) => r.proposal_id));
      setPending((list) => (list || []).filter((p) => !okIds.has(p.proposal_id)));
      const sent = new Set(ids);
      setInboxSel((sel) => sel.filter((id) => !sent.has(id)));
      setFailed((map) => {
        const next = { ...map };
        for (const id of okIds) delete next[id];
        for (const r of bad) next[r.proposal_id] = { ...(byId.get(r.proposal_id) || { proposal_id: r.proposal_id }), error: r.error, kind };
        return next;
      });

      const shown = new Set(messages.map((m) => m.proposal && m.proposal.proposal_id).filter(Boolean));
      const touched = results.filter((r) => shown.has(r.proposal_id) && r.status);
      if (touched.length) {
        const status = new Map(touched.map((r) => [r.proposal_id, r]));
        setMessages((list) => list.map((m) => {
          const r = m.proposal && status.get(m.proposal.proposal_id);
          if (!r) return m;
          const result = r.status === 'failed' && r.error ? { error: r.error } : m.proposal.result;
          return { ...m, proposal: { ...m.proposal, status: r.status, verification_status: r.verification_status ?? m.proposal.verification_status, result } };
        }));
        if (!busy && conversationId) {
          api('getAgentConversation', conversationId).then((data) => setMessages(data.messages)).catch(() => {});
        }
      }

      const applied = ok.filter((r) => r.status === 'applied');
      if (kind === 'apply' && applied.length) notifyDataChanged();
      const mismatch = applied.some((r) => r.verification_status && r.verification_status !== 'verified');
      const done = kind === 'apply' ? `${ok.length}건 반영했습니다.` : `${ok.length}건 거절했습니다.`;
      const fail = bad.length ? ` ${bad.length}건은 ${kind === 'apply' ? '반영' : '거절'}하지 못했습니다.` : '';
      const check = mismatch ? ' 확인 결과가 다른 항목이 있습니다.' : '';
      const summary = ((ok.length ? done : '') + fail + check).trim();
      if (summary) toast(summary, bad.length || mismatch ? 'error' : 'ok');
    } catch (e) {
      toast(e.message, 'error');
    } finally {
      batchRef.current = false;
      setInboxBusy('');
      refreshPending();
    }
  };

  const onKeyDown = (e) => {
    if (e.key === 'Enter' && !e.shiftKey && !e.nativeEvent.isComposing) {
      e.preventDefault();
      send();
    }
  };

  if (!open) return null;

  const suggestions = !messages.length ? pickSuggestions(today, classes, new Date().getHours()) : null;

  return (
    <StudentNames.Provider value={names}>
      <div className="agent-scrim" onClick={onClose} aria-hidden="true" />
      <aside ref={panelRef} className="agent-panel" role="dialog" aria-modal={modal ? 'true' : 'false'} aria-label="AI 비서" onKeyDown={trapTab}>
        {modal ? null : <Resizer width={width} sidebarWidth={sidebarWidth} onResize={onResize} />}
        <header className="agent-head">
          <div>
            <strong className="display">AI 비서</strong>
            <span>조회는 바로, 변경은 승인 후 반영</span>
          </div>
          <div className="agent-head-actions">
            {aiEnabled ? (
              <button
                type="button"
                className="btn ghost sm agent-inbox-toggle"
                aria-pressed={view === 'inbox'}
                aria-label={pending && pending.length ? `승인 대기 ${pending.length}건` : '승인 대기'}
                onClick={view === 'inbox' ? () => setView('chat') : showInbox}
              >
                승인 대기
                {pending && pending.length ? <span className="agent-badge" aria-hidden="true">{pending.length > 99 ? '99+' : pending.length}</span> : null}
              </button>
            ) : null}
            <button type="button" className="btn ghost sm" onClick={view === 'list' ? () => setView('chat') : showList}>
              {view === 'list' ? '대화로' : '지난 대화'}
            </button>
            <button type="button" className="btn ghost sm" onClick={newConversation} disabled={busy}>새 대화</button>
            <button type="button" className="agent-close" onClick={onClose} aria-label="AI 비서 닫기">✕</button>
          </div>
        </header>

        {!aiEnabled ? (
          <div className="agent-empty">
            <p><strong>AI 비서가 아직 설정되지 않았습니다.</strong></p>
            <p>관리자에게 문의해 주세요.</p>
          </div>
        ) : view === 'inbox' ? (
          <Inbox
            items={inboxItems}
            selected={inboxSel}
            busy={inboxBusy}
            onToggle={toggleInbox}
            onToggleAll={setInboxSel}
            onRun={runBatch}
            onRunOne={runOne}
            onOpen={loadConversation}
            onDismiss={dismissFailed}
          />
        ) : view === 'list' ? (
          <div className="agent-convs">
            {conversations === null ? <p className="agent-muted">불러오는 중…</p> : null}
            {conversations && !conversations.length ? <p className="agent-muted">아직 대화가 없습니다.</p> : null}
            {(conversations || []).map((c) => (
              <button type="button" key={c.conversation_id} className="agent-conv" aria-current={c.conversation_id === conversationId ? 'true' : undefined} onClick={() => loadConversation(c.conversation_id)} disabled={busy}>
                <strong>{c.title}</strong>
                <span>{c.last_message}</span>
                <small>{String(c.updated_at || '').replace('T', ' ').slice(0, 16)}</small>
              </button>
            ))}
          </div>
        ) : (
          <>
            <div className="agent-messages" ref={listRef} onScroll={onScroll}>
              {suggestions ? (
                <div className="agent-empty">
                  <p>학생 관리 업무를 말로 지시해 보세요.</p>
                  <p className="agent-shortcuts">Ctrl+K 검색 · Ctrl+J AI 비서</p>
                  {suggestions.count ? <p className="agent-context">오늘 수업 {suggestions.count}개가 있습니다.</p> : null}
                  <div className="agent-suggestions">
                    {suggestions.list.map((s) => (
                      <button type="button" key={s} className="agent-chip" onClick={() => send(s)} disabled={busy}>{s}</button>
                    ))}
                  </div>
                </div>
              ) : null}
              {messages.map((m) => (
                <div key={m.message_id} className={'agent-msg ' + (m.role === 'user' ? 'user' : 'assistant')}>
                  {m.role === 'user' ? <p>{m.content}</p> : <RichText text={m.content} />}
                  {m.proposal ? <ProposalCard proposal={m.proposal} onChange={onCardChange} /> : null}
                  {m.role !== 'user' && m.content ? <div className="agent-msg-tools"><CopyButton text={m.content} /></div> : null}
                </div>
              ))}
              {live ? <LiveBubble live={live} elapsed={elapsed} /> : null}
            </div>
            <p className="agent-sr" role="status">{stepNote}</p>
            <p className="agent-sr" aria-live="polite">{doneNote}</p>
            {error ? (
              <div className="agent-error" role="alert">
                <span>{error}</span>
                {retryText && !busy ? <button type="button" className="agent-retry" onClick={() => send(retryText)}>다시 시도</button> : null}
              </div>
            ) : null}
            <form className="agent-input" onSubmit={(e) => { e.preventDefault(); send(); }}>
              <div className="agent-composer">
                <textarea
                  ref={inputRef}
                  rows={1}
                  name="agent-message"
                  autoComplete="off"
                  value={input}
                  maxLength={2000}
                  placeholder="예: 김민수 최근 성적 보여줘…"
                  aria-label="AI 비서에게 보낼 메시지"
                  aria-describedby="agent-input-hint"
                  onChange={(e) => setInput(e.target.value)}
                  onKeyDown={onKeyDown}
                  readOnly={busy}
                />
                {busy ? (
                  <button type="button" className="btn secondary sm" onClick={stop} disabled={saving} title={saving ? '답변을 저장하는 중이라 중지할 수 없습니다.' : undefined}>중지</button>
                ) : (
                  <button type="submit" className="btn sm" disabled={!input.trim()}>보내기</button>
                )}
              </div>
              <p className="agent-hint" id="agent-input-hint">Enter 보내기 · Shift+Enter 줄바꿈</p>
            </form>
          </>
        )}
      </aside>
    </StudentNames.Provider>
  );
}
