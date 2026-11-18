/**
 * Synthetic document for the local Documents design preview. Everything is labelled TEST. answerSupabase stands in
 * for the fake project's REST endpoints, keeping the file row and the document body in sessionStorage, so a save
 * survives a reload and the preview can check that a document reopens with what was saved.
 */
export type DocsFail = '' | 'load' | 'save' | 'restore';
export type DocsRole = 'owner' | 'viewer' | 'none';

export const PREVIEW_USER_ID = 'user-test-0001';
export const DOC_ID = 'doc-test-0001';
const KEY = 'design-documents-preview-store';
const NOW = '2026-11-18T09:00:00.000Z';

/** The format baseline: a bold, centred, labelled paragraph, a heading and a list, as the TEST drafts hold. */
export const BASELINE_JSON = {
  type: 'doc',
  content: [
    { type: 'heading', attrs: { level: 1, textAlign: 'right' }, content: [{ type: 'text', text: 'TEST عنوان المستند' }] },
    { type: 'paragraph', attrs: { textAlign: 'center' }, content: [{ type: 'text', marks: [{ type: 'bold' }], text: 'TEST فقرة عريضة في الوسط' }] },
    { type: 'bulletList', content: [{ type: 'listItem', content: [{ type: 'paragraph', content: [{ type: 'text', text: 'TEST بند أول' }] }] }] },
  ],
};

interface Store {
  file: Record<string, unknown>;
  doc: Record<string, unknown>;
  saves: number;
  /** Versions kept by the sample server: one older version to restore, then any backups made here. */
  versions: Array<Record<string, unknown>>;
  /** With ?fail=restore: the first body save after a backup is refused once. */
  restoreRefusals: number;
}

/** An older version of the document, as Version history lists it. */
export const OLD_VERSION_TEXT = 'TEST النسخة القديمة';

function fresh(): Store {
  return {
    file: {
      id: DOC_ID, original_name: 'Untitled document', title: 'Untitled document', kind: 'wassel_doc',
      mime_type: 'application/vnd.wassel.document+json', size_bytes: 0, folder_id: null,
      uploaded_by_user_id: PREVIEW_USER_ID, owner_user_id: PREVIEW_USER_ID, storage_path: `doc:${DOC_ID}`,
      storage_bucket: 'files', created_at: NOW, updated_at: NOW,
    },
    doc: {
      file_id: DOC_ID, content_json: BASELINE_JSON, content_html: '', version: 1, ydoc_state: null,
      approval_status: 'draft', settings: {}, last_edited_by_user_id: PREVIEW_USER_ID, updated_at: NOW,
    },
    saves: 0,
    versions: [{
      id: 'version-test-1', file_id: DOC_ID, doc_version: 1, kind: 'manual', label: 'TEST older', created_by_user_id: PREVIEW_USER_ID,
      created_at: '2026-11-17T09:00:00.000Z',
      content_json: { type: 'doc', content: [{ type: 'paragraph', content: [{ type: 'text', text: OLD_VERSION_TEXT }] }] },
      content_html: `<p>${OLD_VERSION_TEXT}</p>`,
    }],
    restoreRefusals: 1,
  };
}

export function readStore(): Store {
  try {
    const raw = sessionStorage.getItem(KEY);
    if (raw) return JSON.parse(raw) as Store;
  } catch { /* a fresh store below */ }
  const store = fresh();
  sessionStorage.setItem(KEY, JSON.stringify(store));
  return store;
}
function writeStore(store: Store) { sessionStorage.setItem(KEY, JSON.stringify(store)); }
export function resetStore() { sessionStorage.removeItem(KEY); }

const json = (status: number, payload: unknown) =>
  new Response(payload === null ? null : JSON.stringify(payload), { status, headers: { 'Content-Type': 'application/json' } });

/** One answer of the fake project, or null for a request that is not to Supabase. */
export async function answerSupabase(url: URL, method: string, body: string | null, fail: DocsFail, role: DocsRole, wantsObject: boolean): Promise<Response | null> {
  if (!/^\/(rest|storage|auth|realtime)\/v1\//.test(url.pathname)) return null;
  const path = url.pathname;
  const store = readStore();
  const one = (row: unknown) => json(200, wantsObject ? row : [row]);
  if (path === '/rest/v1/rpc/wassell_effective_file_roles') {
    return json(200, role === 'none' ? [] : [{ file_id: DOC_ID, role }]);
  }
  if (path.startsWith('/rest/v1/rpc/')) return json(200, []);
  if (path === '/rest/v1/files' && method === 'GET') {
    if (fail === 'load') return json(500, { message: 'TEST: the sample server is down', code: 'XX000' });
    // Without access, row security hides the file: the database answers as if it were not there.
    if (role === 'none') return wantsObject ? json(406, { code: 'PGRST116', message: 'TEST: no rows' }) : json(200, []);
    return one(store.file);
  }
  if (path === '/rest/v1/wassel_documents' && method === 'GET') {
    if (role === 'none') return wantsObject ? json(406, { code: 'PGRST116', message: 'TEST: no rows' }) : json(200, []);
    return one(store.doc);
  }
  if (path === '/rest/v1/wassel_documents' && method === 'PATCH') {
    const patch = JSON.parse(body || '{}') as Record<string, unknown>;
    const isSeed = Object.keys(patch).length === 1 && 'ydoc_state' in patch;
    if (!isSeed && (fail === 'save' || role !== 'owner')) return json(403, { message: 'TEST: saving is refused here', code: '42501' });
    // ?fail=restore: once a backup exists, the next body save is refused once (a plain Supabase error object).
    if (!isSeed && fail === 'restore' && store.restoreRefusals > 0 && store.versions.some((v) => v.kind === 'restore')) {
      store.restoreRefusals -= 1;
      writeStore(store);
      return json(403, { message: 'TEST: saving is refused here', code: '42501' });
    }
    store.doc = { ...store.doc, ...patch, updated_at: new Date().toISOString() };
    if (!isSeed) store.saves += 1;
    writeStore(store);
    return wantsObject ? json(200, store.doc) : json(200, [store.doc]);
  }
  if (path === '/rest/v1/files' && method === 'PATCH') {
    const patch = JSON.parse(body || '{}') as Record<string, unknown>;
    if (role !== 'owner') return json(403, { message: 'TEST: renaming is refused here', code: '42501' });
    store.file = { ...store.file, ...patch };
    writeStore(store);
    return wantsObject ? json(200, store.file) : json(200, [store.file]);
  }
  if (path === '/rest/v1/document_versions' && method === 'GET') {
    const id = (url.searchParams.get('id') ?? '').replace(/^eq\./, '');
    if (id) return json(200, wantsObject ? store.versions.find((v) => v.id === id) ?? null : store.versions.filter((v) => v.id === id));
    return json(200, store.versions);
  }
  if (path === '/rest/v1/document_versions' && method === 'POST') {
    const row = { id: `version-test-${store.versions.length + 1}`, created_at: new Date().toISOString(), ...(JSON.parse(body || '{}') as object) };
    store.versions.unshift(row);
    writeStore(store);
    return json(201, wantsObject ? row : [row]);
  }
  if (method === 'GET' && path.startsWith('/rest/v1/')) return json(200, wantsObject ? null : []);
  if (method === 'POST' && path.startsWith('/rest/v1/')) {
    // Version snapshots and comments: accepted and echoed, kept nowhere.
    if (fail === 'save' || role !== 'owner') return json(403, { message: 'TEST: refused here', code: '42501' });
    const row = { id: `test-${Date.now()}`, created_at: new Date().toISOString(), ...(JSON.parse(body || '{}') as object) };
    return json(201, wantsObject ? row : [row]);
  }
  if (path.startsWith('/auth/v1/')) return json(401, { message: 'TEST: no sign-in in the design preview' });
  return json(404, { message: 'TEST: the design preview has no such endpoint' });
}
