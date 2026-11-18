/**
 * Synthetic Files data for the local design preview. Every name is labelled TEST; nothing here is a real company's
 * file. answerSupabase stands in for the fake project's REST and storage endpoints, so the real Files components run
 * end to end (list folders, move, create a folder, sign and open a PDF) without any request leaving the page.
 */
import type { FileRow, FolderRow } from '@/types';

export type FilesFail = '' | 'move' | 'create' | 'preview' | 'load' | 'grant' | 'meta';

const NOW = '2026-11-18T09:00:00.000Z';
export const PREVIEW_USER_ID = 'user-test-0001';

function file(id: string, name: string, kind: FileRow['kind'], mime: string, size: number, folder: string | null): FileRow {
  return {
    id,
    original_name: name,
    kind,
    mime_type: mime,
    size_bytes: size,
    folder_id: folder,
    uploaded_by_user_id: PREVIEW_USER_ID,
    storage_bucket: 'files',
    storage_path: `test/${id}.${name.split('.').pop()}`,
    created_at: NOW,
    updated_at: NOW,
    ai_description: null,
    duration_seconds: null,
  } as unknown as FileRow;
}

export const FILES: Record<'pdf' | 'other' | 'image', FileRow> = {
  pdf: file('file-test-pdf', 'TEST ملف تجريبي.pdf', 'pdf', 'application/pdf', 182_340, null),
  other: file('file-test-zip', 'TEST أرشيف تجريبي.zip', 'archive' as FileRow['kind'], 'application/zip', 2_400_000, null),
  image: file('file-test-img', 'TEST صورة تجريبية.png', 'image', 'image/png', 48_000, null),
};

/** Document types offered after an upload (labels TEST). */
export const TYPES = [
  { value: 'contract', label_ar: 'TEST عقد', label_en: 'TEST contract', applies_to_kinds: [], default_confidentiality: 'internal', sort: 1, active: true },
  { value: 'brochure', label_ar: 'TEST كتيّب', label_en: 'TEST brochure', applies_to_kinds: [], default_confidentiality: 'internal', sort: 2, active: true },
  { value: 'other', label_ar: 'TEST أخرى', label_en: 'TEST other', applies_to_kinds: [], default_confidentiality: 'internal', sort: 3, active: true },
];
export const OTHER_USER = { id: 'user-test-0002', name_ar: 'TEST زميل', name_en: 'TEST colleague', email: 'colleague@example.test' };
export const SECOND_USER = { id: 'user-test-0003', name_ar: 'TEST زميلة ثانية', name_en: 'TEST second colleague', email: 'second@example.test' };

/** Grants held by the sample server; with ?fail=grant the first change of each kind is refused, then accepted. */
const grants: Array<Record<string, unknown>> = [];
const refusalsLeft = { write: 1, remove: 1 };
let grantsSeeded = false;
/** Details saves the sample server accepted (read by the rendered check through window.__filesSaved). */
export const savedDetails: Array<{ ids: string[]; patch: Record<string, unknown> }> = [];

/** The Library's search answer: the sample files as business rows. */
function libraryRows() {
  return Object.values(FILES).map((f) => ({
    ...f, title: String(f.original_name).replace(/\.[A-Za-z0-9]{1,8}$/, ''), document_type: 'other', origin: 'upload', status: 'active',
    confidentiality: 'internal', tags: [], description: null, owner_user_id: PREVIEW_USER_ID, valid_from: null, valid_until: null,
    archived_at: null, link_count: 0, content_etag: null,
  }));
}

export const FOLDERS: FolderRow[] = [
  { id: 'folder-test-a', name: 'TEST عقود تجريبية', parent_folder_id: null, created_at: NOW, updated_at: NOW },
  { id: 'folder-test-b', name: 'TEST كتيّبات تجريبية', parent_folder_id: null, created_at: NOW, updated_at: NOW },
  { id: 'folder-test-c', name: 'TEST صور المشروع', parent_folder_id: null, created_at: NOW, updated_at: NOW },
] as unknown as FolderRow[];

/** A one-page PDF that pdf.js can open; its only text is Latin so the standard font draws it. */
export function syntheticPdf(): Uint8Array {
  const objects = [
    '<< /Type /Catalog /Pages 2 0 R >>',
    '<< /Type /Pages /Kids [3 0 R] /Count 1 >>',
    '<< /Type /Page /Parent 2 0 R /MediaBox [0 0 420 300] /Contents 4 0 R /Resources << /Font << /F1 5 0 R >> >> >>',
    '',
    '<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>',
  ];
  const stream = 'BT /F1 22 Tf 40 160 Td (TEST synthetic file) Tj ET';
  objects[3] = `<< /Length ${stream.length} >>\nstream\n${stream}\nendstream`;
  let body = '%PDF-1.4\n';
  const offsets: number[] = [];
  objects.forEach((content, index) => {
    offsets.push(body.length);
    body += `${index + 1} 0 obj\n${content}\nendobj\n`;
  });
  const xref = body.length;
  body += `xref\n0 ${objects.length + 1}\n0000000000 65535 f \n`;
  for (const offset of offsets) body += `${String(offset).padStart(10, '0')} 00000 n \n`;
  body += `trailer\n<< /Size ${objects.length + 1} /Root 1 0 R >>\nstartxref\n${xref}\n%%EOF`;
  return new TextEncoder().encode(body);
}

const json = (status: number, payload: unknown) =>
  new Response(payload === null ? null : JSON.stringify(payload), {
    status,
    headers: { 'Content-Type': 'application/json' },
  });

/** Answers one request to the fake Supabase project, or null when it is not a Supabase request. */
export function answerSupabase(url: URL, method: string, fail: FilesFail, body: string | null = null): Response | null {
  // The fake project and its optional read address both use these paths; nothing is forwarded anywhere.
  if (!/^\/(rest|storage|auth)\/v1\//.test(url.pathname)) return null;
  const path = url.pathname;
  const id = (url.searchParams.get('id') ?? '').replace(/^eq\./, '');
  const known = Object.values(FILES).find((row) => row.id === id);

  if (path === '/rest/v1/rpc/business_files_search') {
    if (fail === 'load') return json(500, { message: 'TEST: the sample server is down', code: 'XX000' });
    const rows = libraryRows();
    return json(200, { rows, total: rows.length, facets: { document_type: { other: rows.length }, linked_model: {} } });
  }
  if (path.startsWith('/rest/v1/rpc/')) return json(200, []);
  if (path === '/rest/v1/file_document_types' && method === 'GET') return json(200, TYPES);
  if (!grantsSeeded) {
    grantsSeeded = true;
    grants.push({ id: 'perm-test-1', file_id: FILES.pdf.id, user_id: OTHER_USER.id, role: 'viewer', granted_by_user_id: PREVIEW_USER_ID, created_at: NOW });
  }
  if (path === '/rest/v1/file_permissions' && method === 'GET') return json(200, grants);
  if (path === '/rest/v1/file_permissions' && method !== 'GET') {
    const kind = method === 'DELETE' ? 'remove' : 'write';
    if (fail === 'grant' && refusalsLeft[kind] > 0) {
      refusalsLeft[kind] -= 1;
      return json(403, { message: 'TEST: changing access is refused here', code: '42501' });
    }
    const user = (url.searchParams.get('user_id') ?? '').replace(/^eq\./, '');
    if (kind === 'remove') {
      for (let i = grants.length - 1; i >= 0; i -= 1) if (grants[i]!.user_id === user) grants.splice(i, 1);
      return json(204, null);
    }
    const sent = JSON.parse(body || '{}') as Record<string, unknown> | Array<Record<string, unknown>>;
    for (const row of Array.isArray(sent) ? sent : [sent]) grants.unshift({ id: `perm-test-${grants.length + 2}`, created_at: NOW, ...row });
    return json(201, grants.slice(0, 1));
  }
  if (path === '/rest/v1/folders' && method === 'GET') {
    if (fail === 'load') return json(500, { message: 'TEST: the sample server is down', code: 'XX000' });
    // Only top-level folders exist in the sample: children of any folder are empty.
    return json(200, url.searchParams.get('parent_folder_id') === 'is.null' ? FOLDERS : []);
  }
  if (path === '/rest/v1/folders' && method === 'POST') {
    if (fail === 'create') return json(403, { message: 'TEST: creating folders is refused here', code: '42501' });
    return json(201, { ...FOLDERS[0], id: 'folder-test-new', name: 'TEST مجلد جديد' });
  }
  if (path === '/rest/v1/file_subjects') {
    if (method === 'GET') return json(200, []);
    savedDetails.push({ ids: [], patch: { subjects: JSON.parse(body || '[]') } });
    return json(201, []);
  }
  if (path === '/rest/v1/files' && method === 'PATCH') {
    if (fail === 'move') return json(403, { message: 'TEST: moving is refused here', code: '42501' });
    // With ?fail=meta the first details save is refused, then accepted; what was saved is kept for a check.
    if (fail === 'meta' && refusalsLeft.write > 0) {
      refusalsLeft.write -= 1;
      return json(403, { message: 'TEST: saving details is refused here', code: '42501' });
    }
    const ids = (url.searchParams.get('id') ?? '').replace(/^(eq|in)\./, '').replace(/[()]/g, '').split(',').filter(Boolean);
    savedDetails.push({ ids, patch: JSON.parse(body || '{}') });
    return json(200, ids.map((value) => ({ id: value })));
  }
  if (path === '/rest/v1/files' && method === 'GET' && !id) {
    // The page's list of files at the top level.
    if (fail === 'load') return json(500, { message: 'TEST: the sample server is down', code: 'XX000' });
    return json(200, Object.values(FILES));
  }
  if (path === '/rest/v1/files' && method === 'GET') {
    if (!known || fail === 'preview') return json(406, { message: 'TEST: file not found', code: 'PGRST116' });
    return json(200, known);
  }
  if (path.startsWith('/storage/v1/object/sign/') && method === 'POST') {
    return json(200, { signedURL: `${path.replace('/storage/v1', '')}?token=test` });
  }
  if (path.startsWith('/storage/v1/object/sign/') && method === 'GET') {
    return new Response(syntheticPdf(), { status: 200, headers: { 'Content-Type': 'application/pdf' } });
  }
  if (path.startsWith('/auth/v1/')) return json(401, { message: 'TEST: no sign-in in the design preview' });
  return json(404, { message: 'TEST: the design preview has no such endpoint' });
}
