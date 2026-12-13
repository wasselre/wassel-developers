/**
 * Phase 3 · B5 — the Business Files Library.
 *
 * `/files` stops being a folder tree and becomes a metadata-driven library over
 * the whole canonical store. Folders are still there, one tab away, and nothing
 * about them changed — this page does not read or write a single folder row.
 *
 * ── THE ONE FAILURE MODE THIS PAGE IS DESIGNED AROUND ─────────────────────
 * A slow or failing query that renders as an empty state reads to a user as
 * "there are no files". The Project Finder shipped exactly that — a 504 that
 * looked like "no matches" — and it went unnoticed for weeks. So this page
 * carries THREE distinct terminal states and never conflates them:
 *
 *     loading   → a spinner
 *     error     → a red card naming the failure, with Retry. Never an empty grid.
 *     total = 0 → the empty state, which says "nothing matched" and offers to
 *                 clear the filters, because after B4 a genuinely empty library
 *                 is nearly impossible and a filter is the likely cause.
 *
 * ── WHY THE SEARCH IS DEBOUNCED, AND WHAT ELSE IS NOT ─────────────────────
 * `business_files_search` measures 350–1,100 ms on production (2026-08-19,
 * seven real users). Typing "brochure" un-debounced would put eight of those in
 * flight. Free text is therefore debounced by 400 ms; every OTHER control —
 * a facet, a sort, a page — fires immediately, because those are deliberate
 * single actions and delaying them just feels broken.
 *
 * Responses are sequence-guarded: a slow early request can land after a fast
 * later one, and without the guard the grid would show the older answer. That
 * is the same class of bug as the empty-vs-error trap — a wrong result that
 * looks like a right one.
 */
import { useFrameDrawsTitle } from '@/components/layout/WorkspaceFrame';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { useLocation, useNavigate, useNavigationType } from 'react-router-dom';
import { useTranslation } from 'react-i18next';
import { Upload } from 'lucide-react';
import { useAppStore } from '@/stores/appStore';
import { Button } from '@/components/ui/standard/Button';
import { PageTop } from '@/components/ui/standard/PageTop';
import { ConfirmAction } from '@/components/ui/standard/ConfirmAction';
import { FailureBanner } from '@/components/ui/standard/FailureBanner';
import { EmptyState as StandardEmpty, LoadingShapes } from '@/components/ui/standard/States';
import { useNarrowScreen } from '@/components/ui/standard/responsive';
import './filesStandard.css';
import { Overlay } from '@/components/ui/standard/Overlay';
import type {
  BusinessFileFacets, BusinessFileRow, BusinessFileSort, FileDocumentTypeRow,
  FileVocabRow, LibraryFilters, LibraryGrouping, PageLinkSummary, FileRow,
} from '@/types';
import {
  LIBRARY_PAGE_SIZE, libraryErrorReason, type LibraryErrorReason, fetchPageLinks, listDocumentTypes, listFileVocabularies,
  searchBusinessFiles, fetchFileRights, type FileRights,
} from '@/lib/files/library';
import { systemView } from '@/lib/files/views';
import { decodeLibraryUrl, encodeLibraryUrl } from '@/lib/files/libraryUrl';
import {
  deleteFile, getFile, signDownloadUrl, signThumbUrls,
} from '@/lib/files/client';
import { useMarqueeSelection } from './useMarqueeSelection';
import FilesTabs from './components/FilesTabs';
import FilePreviewModal from './components/FilePreviewModal';
import { MarketingPageHead } from '@/pages/Marketing/MarketingPageHead';
import { ViewSwitch, viewSwitchTabId } from '@/components/ui/standard/ViewSwitch';
import LibraryFilterBar from './library/LibraryFilterBar';
import LibraryChips from './library/LibraryChips';
import LibraryResults from './library/LibraryResults';
import LibraryViewsRail from './library/LibraryViewsRail';
import LibraryDetailPanel from './library/LibraryDetailPanel';
import LibraryBulkBar from './library/LibraryBulkBar';
import BulkEditModal from './library/BulkEditModal';
import BulkLinkModal from './library/BulkLinkModal';
import PostUploadModal from './library/PostUploadModal';
import UploadDropzone from './components/UploadDropzone';
import { MaterialBar } from './library/MaterialBar';
import { MaterialEmpty } from './library/MaterialEmpty';
import { useMaterialUpload } from './library/useMaterialUpload';
import { useHas } from '@/lib/access/useAccess';
import type { Asked } from './library/materialChoices';
import { MATERIAL_GROUPING, materialSearchFilters, readMaterialAddress, writeMaterialAddress } from './library/materialAddress';

const SEARCH_DEBOUNCE_MS = 400;

interface FilesLibraryPageProps {
  /** Where the page writes its URL state. `/files` when it IS the Files page;
   *  `/m/library` when embedded inside the Marketing workspace, so opening the
   *  library there never ejects the user out of the `/m` shell. */
  basePath?: string;
  /** When the page lands with NO query, open this system view instead of the
   *  bare all-files state. The Marketing mount passes `marketing` so its library
   *  starts scoped to marketing intake. */
  defaultView?: string | null;
  /** Mounted as a workspace shelf (docs/library.md): the shelf's own title, no Files tabs and
   *  no saved-views rail; `readOnly` also drops upload and the bulk actions. */
  shelf?: { titleAr: string; titleEn: string; hintAr?: string; hintEn?: string; readOnly?: boolean;
    /** Marketing material (/m/library): only marketing files, narrowed by the workspace's project picker, as picture
     *  cards grouped by document type until the person chooses otherwise. */
    material?: boolean };
}

export default function FilesLibraryPage({ basePath = '/files', defaultView = null, shelf }: FilesLibraryPageProps = {}) {
  const { t } = useTranslation();
  // From 1601 px the details sit beside the grid; narrower they would squeeze it (UI-S7-9a).
  const sideBySide = useMinWidth(1601);
  const navigate = useNavigate();
  const location = useLocation();
  const isAr = useAppStore((s) => s.language === 'ar');
  const currentUserId = useAppStore((s) => s.currentUserId);
  const addToast = useAppStore((s) => s.addToast);

  // ── Query state, sourced from the URL ───────────────────────────────────
  // The URL is the single source of truth for the query, which is what makes
  // any filtered state a shareable link (spec §6) AND makes Back work.
  const material = shelf?.material === true;
  const projectModelId = useAppStore((s) => (material ? s.models.find((m) => m.name === 'all_projects')?.id ?? null : null));
  const project = material ? new URLSearchParams(location.search).get('project')?.trim() ?? '' : '';
  // The picker changes only ?project=, so the page number it leaves in the address belongs to the previous project:
  // it reads as page 1 until the address is put right below. Back and Forward return to a page as it was.
  const navigationType = useNavigationType();
  const [paged, setPaged] = useState<{ project: string; staleSearch: string | null }>({ project, staleSearch: null });
  if (paged.project !== project) {
    setPaged({ project, staleSearch: navigationType !== 'POP' && /[?&]page=/.test(location.search) ? location.search : null });
  } else if (paged.staleSearch !== null && paged.staleSearch !== location.search) {
    setPaged({ project, staleSearch: null });
  }
  const stalePage = material && paged.staleSearch === location.search;
  const address = material ? readMaterialAddress(location.search, currentUserId) : null;
  if (address && stalePage) address.page = 1;
  // Two addresses that read the same are one question, so putting the address right asks nothing again.
  const addressKey = address ? JSON.stringify(address) : location.search;
  const urlState = useMemo(
    () => address ?? { ...decodeLibraryUrl(location.search, currentUserId), project: '' },
    // eslint-disable-next-line react-hooks/exhaustive-deps -- addressKey is `address`, or the address bar itself
    [addressKey, currentUserId],
  );
  const { view, q, filters, grouping, sort, layout, page } = urlState;
  /** What is asked of the server: on Marketing material the marketing and project filters are always in it. */
  const searchFilters = useMemo(
    () => (material ? materialSearchFilters({ filters, project }, projectModelId) : filters),
    [material, filters, project, projectModelId],
  );

  /** The live text in the box. Diverges from `q` for one debounce interval. */
  const [searchInput, setSearchInput] = useState(q);
  // Keep the box in step when the query changes from anywhere else — opening a
  // view, following a shared link, pressing Back.
  // The URL stores the query TRIMMED, so when our own debounced push lands,
  // `q` is the box's text minus any trailing space. Overwriting the box then
  // ate the space the user had just typed. Only sync when the text really
  // differs, not just by surrounding whitespace.
  useEffect(() => {
    setSearchInput((prev) => (prev.trim() === q.trim() ? prev : q));
  }, [q]);

  // «Clear all» asks for two changes in a row. On Marketing material the second builds on the first, not on the
  // state this render began with, which would bring the filters back.
  const latestState = useRef(urlState);
  latestState.current = urlState;
  const pushState = useCallback(
    (next: Partial<typeof urlState>, replace = false) => {
      const merged = { ...(material ? latestState.current : urlState), ...next };
      // Any change to WHAT is being asked resets to page 1. Landing on page 4
      // of a two-page result is the classic offset-pagination papercut.
      if (next.page === undefined) merged.page = 1;
      latestState.current = merged;
      navigate({ pathname: basePath, search: material ? writeMaterialAddress(merged) : encodeLibraryUrl(merged) }, { replace });
    },
    [navigate, urlState, material],
  );

  useEffect(() => {
    if (!stalePage) return;
    navigate({ pathname: basePath, search: writeMaterialAddress({ ...latestState.current, project }) }, { replace: true });
  }, [stalePage, project, basePath, navigate]);

  // When mounted with a default view (the Marketing embed) and NO query at all,
  // open that system view once. After this the URL carries the view + its
  // filters, so the guard (empty search) is false and it never loops.
  // Marketing material needs no such step: its bare address already is the view.
  useEffect(() => {
    if (!defaultView || material) return;
    if (location.search && location.search !== '?') return;
    const v = systemView(defaultView);
    if (!v) return;
    navigate(
      { pathname: basePath, search: encodeLibraryUrl({ ...v.build(currentUserId), page: 1, view: defaultView }) },
      { replace: true },
    );
  }, [defaultView, material, location.search, basePath, navigate, currentUserId]);

  // Debounce ONLY the free text.
  useEffect(() => {
    if (searchInput.trim() === q.trim()) return;
    const id = window.setTimeout(() => {
      // `replace` so a burst of typing leaves one history entry, not eight.
      pushState({ q: searchInput, view: null }, true);
    }, SEARCH_DEBOUNCE_MS);
    return () => window.clearTimeout(id);
  }, [searchInput, q, pushState]);

  // ── Results ─────────────────────────────────────────────────────────────
  const [rows, setRows] = useState<BusinessFileRow[]>([]);
  const [facets, setFacets] = useState<BusinessFileFacets | null>(null);
  /** The question `facets` answers, for the filters that go on offering what they leave out. */
  const [counted, setCounted] = useState<Asked | null>(null);
  const [total, setTotal] = useState(0);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<LibraryErrorReason | null>(null);
  /** Failed searches so far, so a repeated failure is announced again (D7). */
  const [errorAttempt, setErrorAttempt] = useState(0);
  const narrow = useNarrowScreen();
  const frameDrawsTitle = useFrameDrawsTitle();
  /** Monotonic request id — a stale response is dropped, never rendered. */
  const seqRef = useRef(0);
  const [reloadKey, setReloadKey] = useState(0);

  const runSearch = useCallback(async () => {
    const seq = ++seqRef.current;
    setLoading(true);
    setError(null);
    try {
      const res = await searchBusinessFiles({ q, filters: searchFilters, sort, page, pageSize: LIBRARY_PAGE_SIZE });
      if (seq !== seqRef.current) return;      // a newer query already answered
      setRows(res.rows ?? []);
      setFacets(res.facets ?? null);
      setCounted({ q, filters });
      setTotal(res.total ?? 0);
    } catch (e) {
      if (seq !== seqRef.current) return;
      // THE point of this branch: the grid is NOT emptied. Whatever was on
      // screen stays, above a red card explaining what broke — an empty grid
      // would read as "no files", which is the failure this page exists to
      // avoid repeating.
      console.error('[library] search failed:', e);
      setError(libraryErrorReason(e));
      setErrorAttempt((n) => n + 1);
    } finally {
      if (seq === seqRef.current) setLoading(false);
    }
  }, [q, filters, searchFilters, sort, page]);

  useEffect(() => { void runSearch(); }, [runSearch, reloadKey]);

  // ── The document-type vocabulary (16 rows, effectively static) ───────────
  const [types, setTypes] = useState<FileDocumentTypeRow[]>([]);
  useEffect(() => {
    let cancelled = false;
    void (async () => {
      try {
        const list = await listDocumentTypes();
        if (!cancelled) setTypes(list);
      } catch {
        // listDocumentTypes toasted. Labels fall back to the raw slug, which
        // is ugly but true — far better than a Library that refuses to render
        // because a lookup table did not load.
      }
    })();
    return () => { cancelled = true; };
  }, []);

  // ── Metadata-axis vocabularies (asset_nature, …) for the filter bar ──────
  const [vocab, setVocab] = useState<FileVocabRow[]>([]);
  useEffect(() => {
    let cancelled = false;
    void (async () => {
      try {
        const list = await listFileVocabularies();
        if (!cancelled) setVocab(list);
      } catch {
        // listFileVocabularies toasted; axis facets fall back to raw values.
      }
    })();
    return () => { cancelled = true; };
  }, []);

  // ── Thumbnails: ONE batch sign for the whole visible slice ──────────────
  // Tiles get a SMALL server-transformed thumbnail (320px) — signing the
  // originals meant every tile downloaded a 2–14 MB PNG. `fullUrls` is the
  // original, used by the detail panel and as the tile's on-error fallback.
  const [thumbs, setThumbs] = useState<Record<string, string>>({});
  const [fullUrls, setFullUrls] = useState<Record<string, string>>({});
  /** The rows whose pictures have been answered, so a card says it has none only once that is known. */
  const [picturedRows, setPicturedRows] = useState<BusinessFileRow[] | null>(null);
  useEffect(() => {
    // Images get a transformed thumbnail; videos and PDFs their stored poster
    // (files.thumb_path). One without a poster yet is absent from the map and
    // its tile keeps the kind icon.
    const imageIds = rows.filter((r) => r.kind === 'image' || r.kind === 'video' || r.kind === 'pdf').map((r) => r.id);
    if (imageIds.length === 0) { setThumbs({}); setFullUrls({}); setPicturedRows(rows); return; }
    let cancelled = false;
    void (async () => {
      try {
        const { thumb, full } = await signThumbUrls(imageIds);
        if (!cancelled) { setThumbs(thumb); setFullUrls(full); }
      } catch {
        // Thumbnails are decoration. Tiles fall back to the kind icon, and
        // signThumbUrls has already surfaced the failure.
        if (!cancelled) { setThumbs({}); setFullUrls({}); }
      } finally {
        if (!cancelled) setPicturedRows(rows);
      }
    })();
    return () => { cancelled = true; };
  }, [rows]);

  // ── Linked records for the slice: one query, lazily, never blocking ─────
  const [links, setLinks] = useState<Map<string, PageLinkSummary[]>>(new Map());
  const [linksLoading, setLinksLoading] = useState(false);
  const needLinks = layout === 'list' || grouping === 'linked_model';
  useEffect(() => {
    if (!needLinks || rows.length === 0) { setLinks(new Map()); return; }
    let cancelled = false;
    setLinksLoading(true);
    void (async () => {
      try {
        const map = await fetchPageLinks(rows.map((r) => r.id));
        if (!cancelled) setLinks(map);
      } catch {
        // fetchPageLinks toasted. Rows fall back to the link COUNT they already
        // carry, which is true, so nothing on screen becomes wrong.
        if (!cancelled) setLinks(new Map());
      } finally {
        if (!cancelled) setLinksLoading(false);
      }
    })();
    return () => { cancelled = true; };
  }, [rows, needLinks]);

  const openSystemView = useCallback((key: string) => {
    if (!key) {
      navigate({ pathname: basePath, search: '' });
      return;
    }
    const v = systemView(key);
    if (!v) return;
    const state = v.build(currentUserId);
    navigate({
      pathname: basePath,
      search: encodeLibraryUrl({ ...state, page: 1, view: key }),
    });
  }, [navigate, currentUserId]);

  // ── Multi-select ────────────────────────────────────────────────────────
  // Page-scoped by design: `rows` is one page of a server-side query, so
  // "select all" can only ever mean "all 60 on screen". A cross-page selection
  // would be a set of ids the user cannot see and cannot verify before acting
  // on — that is a different feature (select-the-whole-query) and it needs its
  // own confirmation, not a silent extension of this one.
  const [selectedIds, setSelectedIds] = useState<Set<string>>(() => new Set());
  const gridRef = useRef<HTMLDivElement | null>(null);
  const [bulkEditOpen, setBulkEditOpen] = useState(false);
  const [bulkLinkOpen, setBulkLinkOpen] = useState(false);
  /** Files from the most recent upload, driving the post-upload strip. */
  const [justUploaded, setJustUploaded] = useState<FileRow[]>([]);
  // On Marketing material an upload is put on the page by its own step, which has its own permission.
  const mayAddMaterial = useHas('marketing', 'assets.add');
  const mayUpload = !shelf?.readOnly && (!material || mayAddMaterial);
  const materialUpload = useMaterialUpload(useCallback((files: FileRow[]) => {
    if (files.length) setJustUploaded(files);
    setReloadKey((k) => k + 1);
  }, []));
  const [bulkBusy, setBulkBusy] = useState(false);

  // A page change or a new query invalidates the selection: keeping ids from a
  // slice that is no longer on screen means a bulk action hits files the user
  // can no longer see.
  useEffect(() => { setSelectedIds(new Set()); }, [rows]);

  const toggleSelected = useCallback((f: BusinessFileRow, additive: boolean) => {
    setSelectedIds((cur) => {
      if (!additive) return new Set([f.id]);
      const next = new Set(cur);
      if (next.has(f.id)) next.delete(f.id); else next.add(f.id);
      return next;
    });
  }, []);

  const { marquee, onGridMouseDown } = useMarqueeSelection<Set<string>>({
    gridRef,
    captureBase: () => new Set(selectedIds),
    applyHits: (hits, mode, base) => {
      const ids = hits.map((h) => h.id);
      if (mode === 'replace') { setSelectedIds(new Set(ids)); return; }
      const next = new Set(base);
      if (mode === 'add') ids.forEach((id) => next.add(id));
      else ids.forEach((id) => next.has(id) ? next.delete(id) : next.add(id));
      setSelectedIds(next);
    },
    onBackgroundClick: () => setSelectedIds(new Set()),
    clearSelection: () => setSelectedIds(new Set()),
    disabled: bulkBusy,
  });

  // Esc clears, Ctrl/Cmd+A selects the page. Both skip while typing, or the
  // filter box loses its own select-all.
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      const el = e.target as HTMLElement | null;
      if (el && (el.tagName === 'INPUT' || el.tagName === 'TEXTAREA' || el.isContentEditable)) return;
      if (e.key === 'Escape') { setSelectedIds(new Set()); return; }
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'a' && rows.length > 0) {
        e.preventDefault();
        setSelectedIds(new Set(rows.map((r) => r.id)));
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [rows]);

  const onBulkDownload = useCallback(async () => {
    setBulkBusy(true);
    try {
      // Sequential, and each download is its own signed request: the browser
      // drops concurrent navigations to blob URLs, and a burst of parallel
      // sign calls is exactly the pattern the compress poller was rewritten to
      // avoid.
      for (const id of selectedIds) {
        try {
          const { url } = await signDownloadUrl(id);
          window.open(url, '_blank', 'noopener');
        } catch { /* signDownloadUrl toasted; keep going for the rest */ }
      }
    } finally { setBulkBusy(false); }
  }, [selectedIds]);

  // ── Detail panel + full preview ─────────────────────────────────────────
  const [selected, setSelected] = useState<BusinessFileRow | null>(null);
  const [previewRow, setPreviewRow] = useState<FileRow | null>(null);

  // A saved edit patches the row in place instead of refetching the page: a
  // refetch would re-run a 400 ms query and could REORDER the grid under the
  // user (title_asc after a rename), which is disorienting right after a save.
  const onRowSaved = useCallback((saved: BusinessFileRow) => {
    setRows((prev) => prev.map((r) => (r.id === saved.id ? { ...r, ...saved } : r)));
    setSelected((cur) => (cur && cur.id === saved.id ? { ...cur, ...saved } : cur));
  }, []);

  const openPreview = useCallback(async (fileId: string) => {
    try {
      // FilePreviewModal wants the full storage row (preview cache, mime,
      // record attachment). The search payload deliberately omits those, so
      // one row is fetched on demand rather than widening every search result.
      const row = await getFile(fileId);
      if (row) setPreviewRow(row);
    } catch {
      // getFile toasted.
    }
  }, []);

  // ── Delete ──────────────────────────────────────────────────────────────
  // Rights come from one batch role lookup for the visible slice, the same RPC
  // the folder page uses. Until it answers (or if it fails) the uploader keeps
  // their own button. This only decides which buttons show: /api/files/delete
  // re-checks wassell_can_access_file(id,'delete') before touching anything.
  const [fileRights, setFileRights] = useState<Record<string, FileRights>>({});
  useEffect(() => {
    // A read-only shelf has no Delete action, so do not spend a startup request
    // resolving rights it cannot use.
    if (shelf?.readOnly || rows.length === 0) { setFileRights({}); return; }
    let cancelled = false;
    void (async () => {
      try {
        const map = await fetchFileRights(rows.map((r) => r.id));
        if (!cancelled) setFileRights(map);
      } catch (e) {
        // fetchFileRights toasted; with no answer nobody gets a Delete button.
        console.error('[library] file rights unresolved:', e);
        if (!cancelled) setFileRights({});
      }
    })();
    return () => { cancelled = true; };
  }, [rows, shelf?.readOnly]);

  // The delete endpoint's own answer (a system owner, or the uploader for their own file); the
  // server re-checks before removing anything.
  const canDeleteFile = useCallback((id: string, _uploadedBy: string | null) => fileRights[id]?.delete === true, [fileRights]);

  /** Files waiting on the confirm. `skipped` counts selected files the user may
   *  not delete, so the confirm can say they will be kept. */
  const [pendingDelete, setPendingDelete] = useState<{
    targets: Array<{ id: string; name: string; linkCount: number }>;
    skipped: number;
  } | null>(null);

  const askDeleteRow = useCallback((r: BusinessFileRow) => {
    setPendingDelete({ targets: [{ id: r.id, name: r.title || r.original_name, linkCount: r.link_count }], skipped: 0 });
  }, []);

  const onBulkDelete = useCallback(() => {
    const chosen = rows.filter((r) => selectedIds.has(r.id));
    const allowed = chosen.filter((r) => canDeleteFile(r.id, r.uploaded_by_user_id));
    if (allowed.length === 0) {
      addToast(t('files.bulk.no_deletable'), 'error');
      return;
    }
    setPendingDelete({
      targets: allowed.map((r) => ({ id: r.id, name: r.title || r.original_name, linkCount: r.link_count })),
      skipped: chosen.length - allowed.length,
    });
  }, [rows, selectedIds, canDeleteFile, addToast, t]);

  const doDelete = useCallback(async () => {
    const pending = pendingDelete;
    if (!pending) return;
    const removed: string[] = [];
    {
      // Sequential: each delete is its own permission-checked request, and a
      // failure on one must not stop the rest.
      for (const f of pending.targets) {
        try {
          await deleteFile(f.id);
          removed.push(f.id);
        } catch { /* deleteFile toasted; keep going */ }
      }
    }
    // Nothing deleted: the confirmation stays open with its failure and a retry.
    if (removed.length === 0) throw new Error(isAr ? 'لم يُحذف شيء. لم يتغير شيء. أعد المحاولة.' : 'Nothing was deleted. Nothing changed. Try again.');
    const total = pending.targets.length;
    if (total === 1) {
      if (removed.length === 1) addToast(t('toast.deleted'), 'success');
    } else {
      addToast(t('files.bulk.delete_summary', { ok: removed.length, total }), removed.length === total ? 'success' : 'error');
    }
    if (removed.length === 0) return;
    // Drop the rows now so nothing deleted stays clickable, then refetch for
    // the true counts and facets.
    const gone = new Set(removed);
    setRows((prev) => prev.filter((r) => !gone.has(r.id)));
    setTotal((n) => Math.max(0, n - removed.length));
    setSelected((cur) => (cur && gone.has(cur.id) ? null : cur));
    setPreviewRow((cur) => (cur && gone.has(cur.id) ? null : cur));
    setReloadKey((k) => k + 1);
  }, [pendingDelete, addToast, t, isAr]);

  const deleteMessage = (() => {
    if (!pendingDelete) return '';
    const { targets, skipped } = pendingDelete;
    const lines: string[] = [];
    const [only] = targets;
    if (targets.length === 1 && only) {
      lines.push(t('files.delete.file_message', { name: only.name }));
      if (only.linkCount > 0) lines.push(t('files.delete.linked', { count: only.linkCount }));
    } else {
      lines.push(t('files.bulk.delete_files_message', { count: targets.length }));
      const linked = targets.filter((f) => f.linkCount > 0).length;
      if (linked > 0) lines.push(t('files.bulk.delete_linked', { count: linked }));
    }
    if (skipped > 0) lines.push(t('files.bulk.delete_skipped', { count: skipped }));
    return lines.join(' ');
  })();

  const onDrillDown = useCallback((g: LibraryGrouping, key: string) => {
    const next: LibraryFilters = { ...filters };
    if (g === 'document_type') next.document_type = [key];
    else if (g === 'owner') next.owner_user_id = [key];
    else if (g === 'linked_model') next.linked_model = key;
    else return;                                  // month has no server filter
    pushState({ filters: next, grouping: 'none', view: null });
  }, [filters, pushState]);

  const sysView = view && !view.startsWith('saved:') ? systemView(view) : undefined;
  const fixedFilters = (sysView?.build(currentUserId).filters ?? {}) as Record<string, unknown>;
  const changedFilters = Object.entries(filters).filter(([key, value]) =>
    JSON.stringify(value) !== JSON.stringify(fixedFilters[key])).length;
  const activeCount = changedFilters + (q.trim() ? 1 : 0);
  const emptyKey = sysView?.key ?? 'all';

  // Marketing material: with a filter on, its own row says that nothing was found and offers to clear it.
  const rowSaysEmpty = material && (changedFilters > 0 || q.trim() !== '' || grouping !== MATERIAL_GROUPING);
  const openUpload = () => { window.dispatchEvent(new Event('files:open-picker')); };

  /* The Library shipped with no upload affordance at all: with the flag on, the only way to add a file was to
     switch to the Legacy folders tab. Uploads here are FOLDERLESS by design (folderId null) — the Library organises
     by metadata, and dropping a file into a hidden "current folder" would be the folder model creeping back in. */
  const uploadAction = !mayUpload ? undefined : (
    <Button icon={<Upload aria-hidden />} onClick={() => window.dispatchEvent(new Event('files:open-picker'))}>
      {t('files.upload.button')}
    </Button>
  );

  // Only one dialog is ever active: below 1601px these open inside Details (replacing it), otherwise on their own.
  const deleteConfirm = (
      <ConfirmAction
          open={Boolean(pendingDelete)}
          title={pendingDelete && pendingDelete.targets.length > 1 ? t('files.bulk.delete_title') : t('files.delete.file_title')}
          consequence={deleteMessage}
          actionLabel={t('common.delete')}
          onConfirm={doDelete}
          onClose={() => setPendingDelete(null)}
        />
  );
  const previewDialog = (
      <FilePreviewModal
          file={previewRow}
          open={Boolean(previewRow)}
          canEdit={false}
          canDelete={previewRow ? canDeleteFile(previewRow.id, previewRow.uploaded_by_user_id) : false}
          onClose={() => {
            setPreviewRow(null);
            // Back in Details, focus returns to the Preview button that opened it (the layer gives no focus back).
            window.requestAnimationFrame(() => document.querySelector<HTMLElement>('[data-library-open-preview]')?.focus());
          }}
          onShare={() => {}}
          onPermissions={() => {}}
          onDelete={(f) => {
            const row = rows.find((r) => r.id === f.id);
            setPendingDelete({
              targets: [{ id: f.id, name: row?.title || f.original_name, linkCount: row?.link_count ?? 0 }],
              skipped: 0,
            });
          }}
        />
  );

  return (
    <div className={`app-library ${material ? 'app-library--material' : 'p-6'} max-w-(--breakpoint-2xl) mx-auto`}>
      {/* Inside a workspace frame that already draws the shelf's title, it is not repeated (S1 audit B4). */}
      {material && shelf ? (
        <MarketingPageHead
          title={isAr ? shelf.titleAr : shelf.titleEn}
          help={(
            <>
              <p>{isAr ? shelf.hintAr : shelf.hintEn}</p>
              {facets && <p>{t('files.library.type_count', { count: Object.keys(facets.document_type).length })}{isAr ? '، ' : ', '}{t('files.library.model_count', { count: Object.keys(facets.linked_model).length })}</p>}
            </>
          )}
          views={(
            <ViewSwitch id="material-view" panelId="material-results" label={isAr ? 'طريقة العرض' : 'View'} value={layout} onChange={(next) => pushState({ layout: next === 'list' ? 'list' : 'grid' })}
              items={[{ key: 'grid', label: t('files.library.layout.grid') }, { key: 'list', label: t('files.library.layout.list') }]} />
          )}
          // On a phone the bulk bar takes the bottom while files are selected.
          primary={!mayUpload || (narrow && selectedIds.size > 0) ? undefined : { label: t('files.upload.button'), onClick: openUpload }}
        />
      ) : !frameDrawsTitle ? (
        <PageTop
          phone={narrow}
          title={shelf ? (isAr ? shelf.titleAr : shelf.titleEn) : t('files.title')}
          subtitle={shelf && (shelf.hintAr || shelf.hintEn) ? (isAr ? shelf.hintAr : shelf.hintEn) : undefined}
          action={uploadAction}
        />
      ) : (
        <div className="flex items-start justify-between flex-wrap gap-4 mb-4">
          {shelf && (shelf.hintAr || shelf.hintEn) ? <p className="text-sm text-(--standard-earth)">{isAr ? shelf.hintAr : shelf.hintEn}</p> : <span />}
          {uploadAction}
        </div>
      )}
      {!shelf && <div className="mb-5"><FilesTabs /></div>}

      <div className="flex flex-col lg:flex-row gap-6 items-start">
        {/* Views rail (a shelf opens on its own view and has none) */}
        {!shelf && <div className="w-full lg:w-56 shrink-0">
          <LibraryViewsRail
            activeView={view}
            onOpenSystem={openSystemView}
          />
        </div>}

        {/* Main column */}
        <div className={`flex-1 min-w-0 space-y-4${material ? ' w-full' : ''}`}>
          {/* Header band — orientation, not chrome. Mirrors Marketing's
              «N مادة · N مشروعًا». Total BYTES is deliberately absent: the RPC
              returns per-page sizes only, and summing the page would print a
              number that changes as you paginate. */}
          {!material && <div className="flex flex-wrap items-baseline gap-x-3 gap-y-1">
            <span className="text-sm font-bold text-charcoal">
              {t('files.library.result_count', { count: total })}
            </span>
            {facets && (
              <>
                <span className="text-charcoal/25">·</span>
                <span className="text-xs text-charcoal/50">
                  {t('files.library.type_count', { count: Object.keys(facets.document_type).length })}
                </span>
                <span className="text-charcoal/25">·</span>
                <span className="text-xs text-charcoal/50">
                  {t('files.library.model_count', { count: Object.keys(facets.linked_model).length })}
                </span>
              </>
            )}
            {/* A load time in milliseconds means nothing to a sales team (S1 audit B3, SPEC W5), so none is shown;
                a refresh in progress dims the grid below instead. */}
          </div>}

          {/* A shelf that explains itself in its header does not repeat the view's hint. */}
          {sysView && !(shelf?.hintAr || shelf?.hintEn) && (
            <p className="text-xs text-charcoal/45" dir="auto">
              {isAr ? sysView.hint_ar : sysView.hint_en}
            </p>
          )}

          {justUploaded.length > 0 && (
            <PostUploadModal
              files={justUploaded}
              types={types}
              onDismiss={() => setJustUploaded([])}
              onApplied={() => { setJustUploaded([]); setReloadKey((k) => k + 1); }}
            />
          )}

          {material ? (
            <MaterialBar
              searchInput={searchInput}
              onSearchInput={setSearchInput}
              q={q}
              filters={filters}
              onFilters={(next) => pushState({ filters: next })}
              facets={facets}
              counted={counted}
              types={types}
              vocab={vocab}
              sort={sort}
              onSort={(s) => pushState({ sort: s })}
              grouping={grouping}
              onGrouping={(g) => pushState({ grouping: g })}
              total={total}
              unanswered={total === 0 && (loading || error !== null)}
              onClear={() => { setSearchInput(''); pushState({ q: '', filters: {}, grouping: MATERIAL_GROUPING }); }}
            />
          ) : (<>
          <LibraryFilterBar
            searchInput={searchInput}
            onSearchInput={setSearchInput}
            filters={filters}
            onFilters={(next) => pushState({ filters: next, view: null })}
            facets={facets}
            types={types}
            vocab={vocab}
            sort={sort}
            onSort={(s: BusinessFileSort) => pushState({ sort: s })}
            grouping={grouping}
            onGrouping={(g) => pushState({ grouping: g })}
            layout={layout}
            onLayout={(l) => pushState({ layout: l })}
          />

          <LibraryChips
            filters={filters}
            onFilters={(next) => pushState({ filters: next, view: null })}
            types={types}
            q={q}
            onClearQuery={() => { setSearchInput(''); pushState({ q: '', view: null }); }}
          />
          </>)}

          {/* Error card. Rendered ABOVE whatever is already on screen, never
              instead of it — see the header comment. */}
          {materialUpload.failed && (
            <FailureBanner message={t('files.material.not_shown')} attempt={materialUpload.attempt} onRetry={materialUpload.retry}
              retryFailedMessage={t('files.material.retry_failed')} onClose={materialUpload.close} />
          )}
          {materialUpload.notAdded && (
            <FailureBanner message={t(`files.material.${materialUpload.notAdded}`)} attempt={materialUpload.attempt} onClose={materialUpload.closeNote} />
          )}
          {error && (
            <FailureBanner
              message={`${t('files.library.search_failed')} ${t(`files.library.search_failed_${error}`)} ${t('files.library.search_failed_hint')}`}
              attempt={errorAttempt}
              onRetry={() => setReloadKey((k) => k + 1)}
              onClose={() => setError(null)}
            />
          )}

          <div className="flex gap-6 items-start">
            <div className="flex-1 min-w-0" {...(material ? { id: 'material-results', role: 'tabpanel', 'aria-labelledby': viewSwitchTabId('material-view', layout) } : {})}>
              {loading && rows.length === 0 ? (
                <LoadingShapes variant="cards" label={isAr ? 'جارٍ تحميل الملفات' : 'Loading files'} />
              ) : !error && total === 0 && rowSaysEmpty ? null : !error && total === 0 && material ? (
                // One project picked and nothing in it, or nothing at all. Upload stays in the page head (the bottom bar on a phone).
                <MaterialEmpty
                  title={t(project ? 'files.library.empty_title' : 'files.library.empty.marketing.title')}
                  body={t(project ? 'files.library.empty_filtered' : mayUpload ? 'files.library.empty.marketing.body' : 'files.library.empty.marketing.body_view')}
                  action={project ? { label: t('files.library.clear_all'), onClick: () => navigate({ pathname: basePath, search: '' }) } : undefined}
                />
              ) : !error && total === 0 ? (
                <StandardEmpty
                  message={activeCount > 0
                    ? `${t('files.library.empty_title')} ${t('files.library.empty_filtered')}`
                    : `${t(`files.library.empty.${emptyKey}.title`)} ${t(`files.library.empty.${emptyKey}.body`)}`}
                  action={activeCount > 0
                    ? { label: t('files.library.clear_all'), onClick: () => { setSearchInput(''); navigate({ pathname: basePath, search: '' }); } }
                    : shelf?.readOnly ? undefined
                    : { label: t('files.upload.button'), icon: <Upload aria-hidden />, onClick: () => { window.dispatchEvent(new Event('files:open-picker')); } }}
                />
              ) : (
                <div className={loading ? 'opacity-60 transition-opacity' : undefined}>
                  <LibraryResults
                    rows={rows}
                    types={types}
                    facets={facets}
                    links={links}
                    linksLoading={linksLoading}
                    thumbs={thumbs}
                    fullUrls={fullUrls}
                    grouping={grouping}
                    layout={layout}
                    selectedId={selected?.id ?? null}
                    selectedIds={selectedIds}
                    onOpen={setSelected}
                    onToggle={toggleSelected}
                    gridRef={gridRef}
                    onGridMouseDown={onGridMouseDown}
                    marquee={marquee}
                    onDrillDown={onDrillDown}
                    page={page}
                    pageSize={LIBRARY_PAGE_SIZE}
                    total={total}
                    onPage={(p) => pushState({ page: p })}
                    material={material}
                    picturesReady={picturedRows === rows}
                  />
                </div>
              )}
            </div>

            {selected && sideBySide && (
              <LibraryDetailPanel
                file={selected}
                types={types}
                thumbUrl={fullUrls[selected.id] ?? thumbs[selected.id] ?? null}
                onClose={() => setSelected(null)}
                onSaved={onRowSaved}
                onOpenPreview={(id) => void openPreview(id)}
                onDelete={() => askDeleteRow(selected)}
              />
            )}
            {/* Narrower than 1601 the grid needs its width: the details open in the standard Overlay (a sheet on a phone,
                a centred card on a computer) with its title, close, dimmed page, Escape and focus trap (UI-S7-9a). */}
            {!sideBySide && (
              <Overlay open={!!selected} onClose={() => setSelected(null)} title={t('files.library.details')} phonePresentation="sheet"
                // The replacement preview shares this surface, so leave room for its PDF and links rail.
                size={previewRow ? 'wide' : undefined}>
                {selected && (
                  <LibraryDetailPanel
                    inOverlay
                file={selected}
                types={types}
                thumbUrl={fullUrls[selected.id] ?? thumbs[selected.id] ?? null}
                onClose={() => setSelected(null)}
                onSaved={onRowSaved}
                onOpenPreview={(id) => void openPreview(id)}
                onDelete={() => askDeleteRow(selected)}
              />
                )}
              {/* From Details, the preview and the delete confirmation take its place and return to it on close. */}
                {previewDialog}
                {deleteConfirm}
              </Overlay>
            )}
          </div>
        </div>
      </div>

      <UploadDropzone
        folderId={null}
        enabled={mayUpload}
        onUploaded={(rows) => {
          if (rows.length === 0) return;
          // The dropzone keeps the handler an upload started with, so a project picked meanwhile doesn't take its files.
          if (material) { void materialUpload.add(rows, project); return; }
          setJustUploaded(rows);
          setReloadKey((k) => k + 1);
        }}
      />

      {/* Room under the last row for the fixed bulk bar (taller on a phone, where its actions wrap). */}
      {selectedIds.size > 0 && <div aria-hidden="true" data-library-bulk-spacer className="h-40 md:h-24" />}
      <LibraryBulkBar
        count={shelf?.readOnly ? 0 : selectedIds.size}
        busy={bulkBusy}
        onEdit={() => setBulkEditOpen(true)}
        onLink={() => setBulkLinkOpen(true)}
        onDownload={() => void onBulkDownload()}
        onDelete={onBulkDelete}
        onClear={() => setSelectedIds(new Set())}
      />

      <BulkLinkModal
        open={bulkLinkOpen}
        fileIds={[...selectedIds]}
        types={types}
        onClose={() => setBulkLinkOpen(false)}
        onApplied={() => { setReloadKey((k) => k + 1); }}
      />

      <BulkEditModal
        open={bulkEditOpen}
        fileIds={[...selectedIds]}
        types={types}
        onClose={() => setBulkEditOpen(false)}
        onApplied={() => { setReloadKey((k) => k + 1); setSelectedIds(new Set()); }}
      />

      {/* On a phone the page top shows only the title (F2), so Upload moves to the bottom action bar. */}
      {/* While files are selected the bulk bar takes the bottom instead. */}
      {narrow && uploadAction && !material && selectedIds.size === 0 && (
        <>
          <div aria-hidden="true" className="files-phone-spacer" />
          <div className="standard-frame__bottom">
            <div className="standard-frame__phone-action files-phone-actions" data-files-phone-actions>{uploadAction}</div>
          </div>
        </>
      )}
      {(sideBySide || !selected) && deleteConfirm}

      {/* The full-screen viewer is the EXISTING component, unchanged. The
          Library is a different way to FIND a file, not a different file
          system, so opening one lands in the same viewer as everywhere else. */}
      {(sideBySide || !selected) && previewDialog}
    </div>
  );
}

/** Whether the window is at least this wide, following resizes. */
function useMinWidth(px: number): boolean {
  const query = `(min-width: ${px}px)`;
  const [wide, setWide] = useState(() => typeof window !== 'undefined' && typeof window.matchMedia === 'function' && window.matchMedia(query).matches);
  useEffect(() => {
    if (typeof window === 'undefined' || typeof window.matchMedia !== 'function') return;
    const list = window.matchMedia(query);
    const update = () => setWide(list.matches);
    update();
    list.addEventListener('change', update);
    return () => list.removeEventListener('change', update);
  }, [query]);
  return wide;
}
