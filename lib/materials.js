// 수업 자료: the private exam-materials GitHub repository, read with a read-only token.
// The app reads only catalog.json (built there by tools/catalog.py) and the PDFs it lists.
// Server only. Call it outside withService: GitHub must not be waited on while a workspace is locked.

const CATALOG_VERSION = 1;
const CATALOG_TTL_MS = 5 * 60 * 1000;
const TIMEOUT_MS = 15 * 1000;
const REPO_RE = /^[A-Za-z0-9_.-]+\/[A-Za-z0-9_.-]+$/;
const SHA_RE = /^[0-9a-f]{40}$/;
const DOC_ID_RE = /^m[0-9a-f]{12}$/;
const FILE_KEY_RE = /^[a-z]+\d*$/;

const UNAVAILABLE = '수업 자료를 불러오지 못했습니다. 잠시 후 다시 시도해 주세요.';

let cache = null; // { repo, sha, catalog, checkedAt }

export function clearMaterialsCache() {
  cache = null;
}

function config(env = process.env) {
  const token = String(env.MATERIALS_GITHUB_TOKEN || '').trim();
  const repo = String(env.MATERIALS_REPO || '').trim();
  const workspaceId = String(env.MATERIALS_WORKSPACE_ID || '').trim();
  return token && workspaceId && REPO_RE.test(repo) ? { token, repo, workspaceId } : null;
}

/** The materials belong to one teacher, so only that workspace sees them. */
export function materialsEnabled(session) {
  const cfg = config();
  return !!(cfg && session && session.wid === cfg.workspaceId);
}

async function github(cfg, path, accept) {
  let res;
  try {
    res = await fetch(`https://api.github.com/repos/${cfg.repo}${path}`, {
      headers: {
        Authorization: `Bearer ${cfg.token}`,
        Accept: accept,
        'X-GitHub-Api-Version': '2022-11-28',
        'User-Agent': 'lms-materials'
      },
      cache: 'no-store',
      signal: AbortSignal.timeout(TIMEOUT_MS)
    });
  } catch (e) {
    console.error('materials: GitHub request failed', e && e.name);
    throw new Error(UNAVAILABLE);
  }
  if (!res.ok) {
    console.error('materials: GitHub replied', res.status, path.split('?')[0]);
    throw new Error(res.status === 401 || res.status === 403
      ? '수업 자료 저장소에 접근할 수 없습니다. 토큰이 만료되었는지 확인해 주세요.'
      : UNAVAILABLE);
  }
  return res;
}

const isText = (v) => typeof v === 'string';
const isSafePdfPath = (p) => isText(p) && p.endsWith('.pdf') && !p.split('/').some((s) => s === '' || s === '.' || s === '..');

function validDocument(d) {
  return !!d && DOC_ID_RE.test(d.id) && [d.school, d.grade, d.kind, d.title].every(isText)
    && Array.isArray(d.files) && d.files.every((f) => f && FILE_KEY_RE.test(f.key) && isText(f.label) && isSafePdfPath(f.path))
    && Array.isArray(d.questions);
}

/** The catalog is outside data: accept it only in the shape the app relies on. */
export function parseCatalog(text) {
  let data = null;
  try {
    data = JSON.parse(text);
  } catch (e) {
    data = null;
  }
  if (!data || data.version !== CATALOG_VERSION) {
    throw new Error('수업 자료 목록의 형식이 앱과 맞지 않습니다.');
  }
  if (!Array.isArray(data.documents) || !data.documents.every(validDocument)) {
    throw new Error('수업 자료 목록이 올바르지 않습니다.');
  }
  return data;
}

/** The newest catalog: { sha, catalog }. refresh asks GitHub again even inside the cache time. */
export async function getCatalog({ refresh = false, now = Date.now() } = {}) {
  const cfg = config();
  if (!cfg) throw new Error('수업 자료 연동이 설정되지 않았습니다.');
  const mine = cache && cache.repo === cfg.repo ? cache : null;
  if (mine && !refresh && now - mine.checkedAt < CATALOG_TTL_MS) return mine;

  const sha = (await (await github(cfg, '/commits/HEAD', 'application/vnd.github.sha')).text()).trim();
  if (!SHA_RE.test(sha)) throw new Error(UNAVAILABLE);
  if (mine && mine.sha === sha) {
    cache = { ...mine, checkedAt: now };
    return cache;
  }
  const res = await github(cfg, `/contents/catalog.json?ref=${sha}`, 'application/vnd.github.raw+json');
  cache = { repo: cfg.repo, sha, catalog: parseCatalog(await res.text()), checkedAt: now };
  return cache;
}

/** What the browser gets: no repository paths, and only how many questions a document has. */
export function publicCatalog({ catalog }) {
  return {
    documents: catalog.documents.map(({ folder, files, questions, ...doc }) => ({
      ...doc,
      question_count: questions.length,
      files: files.map(({ path, ...file }) => file)
    }))
  };
}

/**
 * One PDF named by document id and file key (never by path), or null when the catalog has no such file.
 * Returns { file, response }.
 */
export async function openPdf(docId, fileKey) {
  const { sha, catalog } = await getCatalog();
  const doc = catalog.documents.find((d) => d.id === docId);
  const file = doc && doc.files.find((f) => f.key === fileKey);
  if (!file) return null;
  const path = file.path.split('/').map(encodeURIComponent).join('/');
  const response = await github(config(), `/contents/${path}?ref=${sha}`, 'application/vnd.github.raw+json');
  return { file, response };
}
