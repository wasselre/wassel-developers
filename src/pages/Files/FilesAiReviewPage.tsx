/**
 * Library · "AI review" tab.
 *
 * One screen to judge enrichment quality: every file the caller can EDIT that
 * still carries unreviewed AI suggestions, each shown next to EXACTLY what the
 * AI proposed (description, classifications, nature, tags), with Approve / Dismiss
 * per file and an Approve-all. Approve marks the suggestions human_approved
 * (values stay); Dismiss undoes the AI-applied description/nature/subjects and
 * clears the provenance. Both are gated server-side by files.ai_review (AI-21).
 *
 * Same three-terminal-state discipline as the Library (loading / error / empty
 * are distinct screens) — a failed load must never read as "nothing to review".
 * On the design standard (wave 3): standard buttons with one main per state, chips, the focus mode and the editor as
 * standard overlays, results said in place.
 */
import { useCallback, useEffect, useMemo, useState } from 'react';
import { useTranslation } from 'react-i18next';
import {
  Check, ExternalLink, FileText, Film, Image as ImageIcon, Link2, Music, Pencil, Sparkles, Unlink, X,
} from 'lucide-react';
import { useAppStore } from '@/stores/appStore';
import { useHas } from '@/lib/access/useAccess';
import { Button } from '@/components/ui/standard/Button';
import { StatusChip } from '@/components/ui/standard/Chips';
import { FailureBanner } from '@/components/ui/standard/FailureBanner';
import { Num } from '@/components/ui/standard/Num';
import { Overlay } from '@/components/ui/standard/Overlay';
import { EmptyState, LoadingShapes } from '@/components/ui/standard/States';
import type {
  AiReviewRow, AppRecord, BusinessFileRow, FileDocumentTypeRow, FileVocabRow, FileRow, FileLinkedRecord,
} from '@/types';
import {
  approveAiSuggestions, dismissAiSuggestions, errorText, fetchAiReviewCount,
  fetchAiReviewQueue, fetchFileLinkedRecords, getBusinessFile, listDocumentTypes, listFileVocabularies,
} from '@/lib/files/library';
import { getFile, signViewUrls } from '@/lib/files/client';
import { attachFileToRecord } from '@/lib/files/recordFiles';
import { resolveLocalizedName } from '@/lib/geo/localizedName';
import FilesTabs from './components/FilesTabs';
import FilePreviewModal from './components/FilePreviewModal';
import LibraryDetailPanel from './library/LibraryDetailPanel';
import BulkLinkModal from './library/BulkLinkModal';
import { filesFailureText, FilesResultNote, useFilesResult } from './filesParts';

/** The reads and writes this page makes; a preview passes stand-ins (no network). */
export const aiReviewApi = {
  fetchAiReviewQueue, fetchAiReviewCount, listDocumentTypes, listFileVocabularies, signViewUrls, fetchFileLinkedRecords,
  approveAiSuggestions, dismissAiSuggestions, attachFileToRecord, getFile, getBusinessFile,
};
export type AiReviewApi = typeof aiReviewApi;

const PAGE_LIMIT = 200;

/** One AI link suggestion staged in files.ai_suggestions.links (unlinked files
 *  only). The record was matched deterministically from a name the AI read. */
interface LinkSuggestion {
  model_id: string;
  model_name: string;
  record_id: string;
  label: string;
  matched_name: string;
  /** 0..1 — how sure the deterministic matcher is (1 = exact name). */
  confidence?: number;
}

const kindIcon: Record<string, typeof FileText> = {
  image: ImageIcon, video: Film, audio: Music, pdf: FileText, document: FileText,
};

export default function FilesAiReviewPage({ api = aiReviewApi }: { api?: AiReviewApi } = {}) {
  const { t } = useTranslation();
  const isAr = useAppStore((s) => s.language === 'ar');
  const result = useFilesResult();
  const L = (ar: string, en: string) => (isAr ? ar : en);
  // The page opens with files.ai_review (PAGE_GRANTS); approving and dismissing need it too.
  const canReview = useHas('technical', 'files.ai_review');
  const models = useAppStore((s) => s.models);
  const records = useAppStore((s) => s.records);

  // Resolve a linked UNIT to its parent project so the reviewer sees "which unit
  // in what project", not just "2 units". A unit references its project via
  // data.project_id → an all_projects record. Built once from the warm store.
  const projectNameById = useMemo(() => {
    const map = new Map<string, string>();
    const apModel = models.find((m) => m.name === 'all_projects');
    if (apModel) {
      for (const r of records[apModel.id] ?? []) {
        const pn = (r.data as Record<string, unknown>)?.project_name;
        if (typeof pn === 'string' && pn) map.set(r.id, pn);
      }
    }
    return map;
  }, [models, records]);
  const unitById = useMemo(() => {
    const map = new Map<string, AppRecord>();
    const um = models.find((m) => m.name === 'units');
    if (um) for (const r of records[um.id] ?? []) map.set(r.id, r);
    return map;
  }, [models, records]);
  /** The best display label for a linked record — a unit's own code, else the
   *  resolved title. */
  const linkLabel = useCallback((l: FileLinkedRecord): string => {
    if (l.model_name === 'units') {
      const u = unitById.get(l.record_id);
      const code = (u?.data as Record<string, unknown>)?.unit_code
        ?? (u?.data as Record<string, unknown>)?.unit_number;
      if (typeof code === 'string' && code) return code;
    }
    return l.label;
  }, [unitById]);
  /** The parent project's name for a unit (null for a project link — it IS the project). */
  const linkProject = useCallback((l: FileLinkedRecord): string | null => {
    if (l.model_name !== 'units') return null;
    const u = unitById.get(l.record_id);
    const pid = (u?.data as Record<string, unknown>)?.project_id;
    return typeof pid === 'string' ? (projectNameById.get(pid) ?? null) : null;
  }, [unitById, projectNameById]);

  const [rows, setRows] = useState<AiReviewRow[]>([]);
  const [total, setTotal] = useState(0);
  const [loadingMore, setLoadingMore] = useState(false);
  /** Focus mode: full-screen, one decision at a time. The card is always rows[0]
   *  — deciding REMOVES it, so the next row slides into view automatically. */
  const [focus, setFocus] = useState(false);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [attempt, setAttempt] = useState(0);
  const [reloadKey, setReloadKey] = useState(0);
  const [busyIds, setBusyIds] = useState<Set<string>>(() => new Set());
  const [bulkBusy, setBulkBusy] = useState(false);
  /** file_id:record_id currently being attached. */
  const [attaching, setAttaching] = useState<Set<string>>(() => new Set());
  /** File whose manual "link to a record" dialog is open. */
  const [linkFileId, setLinkFileId] = useState<string | null>(null);

  const refreshRowLinks = useCallback(async (fileId: string) => {
    try {
      const map = await api.fetchFileLinkedRecords([fileId], isAr);
      const list = map.get(fileId) ?? [];
      setLinks((prev) => { const next = new Map(prev); next.set(fileId, list); return next; });
      // Now that it's linked, drop the AI link suggestions from the card.
      if (list.length > 0) setRows((prev) => prev.map((r) => (r.id === fileId ? { ...r, ai_suggestions: null } : r)));
    } catch { /* fetchFileLinkedRecords toasted */ }
  }, [isAr]);

  const [types, setTypes] = useState<FileDocumentTypeRow[]>([]);
  const [vocab, setVocab] = useState<FileVocabRow[]>([]);
  const [thumbs, setThumbs] = useState<Record<string, string>>({});
  const [links, setLinks] = useState<Map<string, FileLinkedRecord[]>>(new Map());
  const [linksLoading, setLinksLoading] = useState(false);
  const [previewRow, setPreviewRow] = useState<FileRow | null>(null);
  /** File open in the full metadata editor (edit every field + see AI badges). */
  const [editFile, setEditFile] = useState<BusinessFileRow | null>(null);
  const [editLoadingId, setEditLoadingId] = useState<string | null>(null);
  const [resume, setResume] = useState<{ focus: boolean; edit: BusinessFileRow | null } | null>(null);

  // ── Load the queue ────────────────────────────────────────────────────────
  useEffect(() => {
    let cancelled = false;
    setLoading(true);
    setError(null);
    void (async () => {
      try {
        // The QUEUE is the page — its failure is the only fatal one. The count is
        // a best-effort header number: fetched separately so a slow/failed count
        // (it once timed out under a 7k-file backlog) can never blank the queue.
        const queue = await api.fetchAiReviewQueue(PAGE_LIMIT);
        if (cancelled) return;
        setRows(queue);
        setTotal(queue.length);
        api.fetchAiReviewCount()
          .then((c) => { if (!cancelled) setTotal(c); })
          .catch(() => { /* keep the queue-length fallback; count is non-fatal */ });
      } catch (e) {
        console.error('[FilesAiReviewPage] queue load failed', errorText(e));
        if (!cancelled) { setError(filesFailureText(e, isAr)); setAttempt((n) => n + 1); }
      } finally {
        if (!cancelled) setLoading(false);
      }
    })();
    return () => { cancelled = true; };
  }, [reloadKey, isAr]);

  // Vocabularies for readable labels (subjects + asset_nature).
  useEffect(() => {
    let cancelled = false;
    void (async () => {
      try {
        const [ts, vs] = await Promise.all([api.listDocumentTypes(), api.listFileVocabularies()]);
        if (cancelled) return;
        setTypes(ts);
        setVocab(vs);
      } catch { /* both toast; labels fall back to the raw slug */ }
    })();
    return () => { cancelled = true; };
  }, []);

  // Thumbnails for image rows — one batch sign.
  useEffect(() => {
    const imageIds = rows.filter((r) => r.kind === 'image').map((r) => r.id);
    if (imageIds.length === 0) { setThumbs({}); return; }
    let cancelled = false;
    void (async () => {
      try {
        const map = await api.signViewUrls(imageIds);
        if (!cancelled) setThumbs(map);
      } catch { if (!cancelled) setThumbs({}); }
    })();
    return () => { cancelled = true; };
  }, [rows]);

  // Link status for each row — the reviewer needs to see whether a file is
  // already attached to a record before judging it (and AI link suggestions,
  // when they exist, only make sense for an UNLINKED file).
  useEffect(() => {
    if (rows.length === 0) { setLinks(new Map()); return; }
    let cancelled = false;
    setLinksLoading(true);
    void (async () => {
      try {
        const map = await api.fetchFileLinkedRecords(rows.map((r) => r.id), isAr);
        if (!cancelled) setLinks(map);
      } catch {
        if (!cancelled) setLinks(new Map()); // fetchFileLinkedRecords toasted
      } finally {
        if (!cancelled) setLinksLoading(false);
      }
    })();
    return () => { cancelled = true; };
  }, [rows, isAr]);

  const typeLabel = useCallback((slug: string) => {
    const row = types.find((x) => x.value === slug);
    return row ? (isAr ? row.label_ar : row.label_en) : slug;
  }, [types, isAr]);
  const natureLabel = useCallback((slug: string) => {
    const row = vocab.find((x) => x.dimension === 'asset_nature' && x.value === slug);
    return row ? (isAr ? row.label_ar : row.label_en) : slug;
  }, [vocab, isAr]);

  const removeRow = useCallback((id: string) => {
    setRows((prev) => prev.filter((r) => r.id !== id));
    setTotal((n) => Math.max(0, n - 1));
  }, []);

  /** BW-CT-4: a refused write is said on the file's own card (and in focus mode), in plain words; the row stays. */
  const [rowFailures, setRowFailures] = useState<Record<string, string>>({});
  const failRow = useCallback((id: string, text: string | null) => setRowFailures((prev) => {
    const next = { ...prev };
    if (text) next[id] = text; else delete next[id];
    return next;
  }), []);
  const decide = useCallback(async (row: AiReviewRow, accept: boolean) => {
    if (!canReview) return;
    setBusyIds((cur) => new Set(cur).add(row.id));
    failRow(row.id, null);
    try {
      if (accept) await api.approveAiSuggestions(row.id);
      else await api.dismissAiSuggestions(row.id);
      removeRow(row.id);
    } catch (e) {
      // Keep the row so it can be tried again; say why on it.
      failRow(row.id, `${accept ? L('لم يُقبل الملف.', 'The file was not approved.') : L('لم يُتجاهل اقتراح الملف.', 'The suggestions were not dismissed.')} ${filesFailureText(e, isAr, 'save')}`);
    } finally {
      setBusyIds((cur) => { const n = new Set(cur); n.delete(row.id); return n; });
    }
  }, [canReview, removeRow, failRow, isAr]);

  const attachLink = useCallback(async (row: AiReviewRow, s: LinkSuggestion) => {
    const key = `${row.id}:${s.record_id}`;
    setAttaching((cur) => new Set(cur).add(key));
    try {
      await api.attachFileToRecord(row.id, s.model_id, s.record_id, null);
      // Reflect it immediately: the file now counts as linked (so the suggestion
      // block hides and the green "linked" chip shows), and we drop the staged
      // suggestions so a second click can't double-attach.
      const m = models.find((mm) => mm.id === s.model_id);
      setLinks((prev) => {
        const next = new Map(prev);
        const existing = next.get(row.id) ?? [];
        next.set(row.id, [...existing, {
          file_id: row.id, model_id: s.model_id, model_name: s.model_name,
          model_label_ar: m?.label_ar ?? null, model_label_en: m?.label_en ?? null,
          record_id: s.record_id, label: s.label,
        }]);
        return next;
      });
      setRows((prev) => prev.map((r) => (r.id === row.id ? { ...r, ai_suggestions: null } : r)));
      result.say(t('files.ai_review.linked_toast', { label: s.label }));
    } catch (e) {
      // Leave the suggestion so it can be tried again; say why on the card.
      failRow(row.id, `${L(`لم يُربط الملف بـ«${s.label}».`, `The file was not linked to «${s.label}».`)} ${filesFailureText(e, isAr, 'save')}`);
    } finally {
      setAttaching((cur) => { const n = new Set(cur); n.delete(key); return n; });
    }
  }, [models, result, t, failRow, isAr]);

  const approveAll = useCallback(async () => {
    if (!canReview) return;
    setBulkBusy(true);
    try {
      // Sequential: the RPC is one row-locked UPDATE; a burst would just contend.
      let failed = 0;
      for (const row of [...rows]) {
        try { await api.approveAiSuggestions(row.id); removeRow(row.id); }
        catch { failed += 1; /* toasted; leave it for individual retry */ }
      }
      if (failed) result.say(L(`لم يُقبل ${failed} ملف؛ بقيت في القائمة لإعادة المحاولة.`, `${failed} files were not approved; they stay in the list to try again.`), 'failed');
      else result.say(t('files.ai_review.approved_all'));
    } finally { setBulkBusy(false); }
  }, [canReview, rows, removeRow, result, t, L]);

  const openPreview = useCallback(async (fileId: string) => {
    try {
      const row = await api.getFile(fileId);
      if (!row) return;
      // BW-CT-3: the legacy preview cannot sit above a standard overlay, so the focus mode and the editor step aside
      // while the file is open and come back when it closes.
      setResume({ focus, edit: editFile });
      setFocus(false);
      setEditFile(null);
      setPreviewRow(row);
    } catch { /* getFile toasted */ }
  }, [focus, editFile]);
  const closePreview = () => {
    setPreviewRow(null);
    if (resume) { setFocus(resume.focus); setEditFile(resume.edit); setResume(null); }
  };

  // Open the full metadata editor for a file — every field editable, with the
  // AI's suggestions badged. Reuses the Library's detail panel.
  const openEdit = useCallback(async (fileId: string) => {
    setEditLoadingId(fileId);
    try {
      const row = await api.getBusinessFile(fileId);
      if (row) setEditFile(row);
    } catch { /* getBusinessFile toasted */ } finally { setEditLoadingId(null); }
  }, []);

  // Page through the rest of the queue (it can be thousands). Offset by the
  // number already loaded; dedup on append so a shift from concurrent approvals
  // can't double-show a row.
  const loadMore = useCallback(async () => {
    setLoadingMore(true);
    try {
      const next = await api.fetchAiReviewQueue(PAGE_LIMIT, rows.length);
      setRows((prev) => {
        const seen = new Set(prev.map((r) => r.id));
        return [...prev, ...next.filter((r) => !seen.has(r.id))];
      });
    } catch (e) {
      result.say(`${L('لم تُحمَّل بقية الملفات.', 'The rest of the files did not load.')} ${filesFailureText(e, isAr)}`, 'failed');
    } finally { setLoadingMore(false); }
  }, [rows.length]);

  const hasMore = total > rows.length;

  // ── Focus mode helpers ─────────────────────────────────────────────────────
  /** The top link suggestion for a row — the project match if any, else the first. */
  const topSuggestion = useCallback((row: AiReviewRow): LinkSuggestion | null => {
    const links = (row.ai_suggestions && typeof row.ai_suggestions === 'object'
      ? (row.ai_suggestions as { links?: LinkSuggestion[] }).links : null) ?? [];
    if (links.length === 0) return null;
    return links.find((l) => l.model_name === 'all_projects') ?? links[0]!;
  }, []);
  /** developer id → name, so a project's developer shows as a name not a uuid. */
  const developerName = useCallback((id: string): string | null => {
    const dm = models.find((mm) => mm.name === 'developers');
    if (!dm) return null;
    const dev = (records[dm.id] ?? []).find((r) => r.id === id);
    const nm = (dev?.data as Record<string, unknown>)?.name;
    return typeof nm === 'string' ? nm : null;
  }, [models, records]);
  /** Enough about the record we'd link to for the reviewer to judge the match —
   *  modeled on the competitor-watch Confirm-links card (developer/city/price/units). */
  const recordFacts = useCallback((modelName: string, recordId: string): Array<{ k: string; v: string }> => {
    const m = models.find((mm) => mm.name === modelName);
    if (!m) return [];
    const rec = (records[m.id] ?? []).find((r) => r.id === recordId);
    const d = (rec?.data ?? {}) as Record<string, unknown>;
    const loc = (d.location ?? {}) as Record<string, unknown>;
    const out: Array<{ k: string; v: string }> = [];
    const add = (k: string, v: unknown) => { if (typeof v === 'string' && v.trim()) out.push({ k, v }); };
    const compact = (n: number) => (n >= 1_000_000 ? `${(n / 1_000_000).toFixed(n >= 10_000_000 ? 0 : 1)}M` : n >= 1000 ? `${Math.round(n / 1000)}K` : String(Math.round(n)));
    const fmtRange = (r: unknown): string | null => {
      const o = r as { min?: number; max?: number } | null;
      if (!o || (o.min == null && o.max == null)) return null;
      const unit = isAr ? 'ريال' : 'SAR';
      if (o.min != null && o.max != null && o.max !== o.min) return `${compact(o.min)}–${compact(o.max)} ${unit}`;
      const one = o.min ?? o.max;
      return one != null ? `${compact(one)} ${unit}` : null;
    };
    const UNIT_AR: Record<string, string> = { floor: 'دور', villa: 'فيلا', townhouse: 'تاون هاوس', penthouse: 'بنتهاوس', apartment: 'شقة', duplex: 'دوبلكس' };
    // city/district are geo REFERENCE ids (cities/districts records), never names.
    const oneId = (v: unknown): string | null =>
      Array.isArray(v) ? (typeof v[0] === 'string' ? v[0] : null) : (typeof v === 'string' && v ? v : null);
    const geoName = (mn: 'cities' | 'districts', id: string | null): string | null => {
      if (!id) return null;
      const gm = models.find((mm) => mm.name === mn);
      const grec = gm ? (records[gm.id] ?? []).find((r) => r.id === id) : undefined;
      const lz = resolveLocalizedName(id, grec?.data as Record<string, unknown> | undefined);
      return lz ? (isAr ? lz.ar : lz.enDisplay) : null;
    };
    if (modelName === 'all_projects') {
      const dev = typeof d.developer === 'string' ? developerName(d.developer) : null;
      add(t('files.ai_review.fact_developer'), dev);
      add(t('files.ai_review.fact_city'), geoName('cities', oneId(loc.city ?? d.city)));
      add(t('files.ai_review.fact_district'), geoName('districts', oneId(loc.district ?? d.district)));
      const price = fmtRange(d.available_price_range ?? d.price_range);
      if (price) out.push({ k: t('files.ai_review.fact_price'), v: price });
      if (Array.isArray(d.unit_types) && d.unit_types.length) {
        const ut = (d.unit_types as string[]).map((u) => (isAr ? (UNIT_AR[u] ?? u) : u)).join(isAr ? '، ' : ', ');
        out.push({ k: t('files.ai_review.fact_units'), v: ut });
      }
    } else if (modelName === 'units') {
      const proj = typeof d.project_id === 'string' ? projectNameById.get(d.project_id) : null;
      if (proj) out.push({ k: t('files.ai_review.fact_project'), v: proj });
      add(t('files.ai_review.fact_unit_type'), d.unit_type);
      if (d.unit_area != null && d.unit_area !== '') out.push({ k: t('files.ai_review.fact_area'), v: `${Number(d.unit_area)} ${isAr ? 'م²' : 'm²'}` });
      if (d.bedrooms != null && d.bedrooms !== '') out.push({ k: t('files.ai_review.fact_bedrooms'), v: String(d.bedrooms) });
      if (d.bathrooms != null && d.bathrooms !== '') out.push({ k: t('files.ai_review.fact_bathrooms'), v: String(d.bathrooms) });
      add(t('files.ai_review.fact_floor'), d.floor);
      const uprice = typeof d.total_price === 'number' && d.total_price > 0
        ? `${compact(d.total_price)} ${isAr ? 'ريال' : 'SAR'}` : fmtRange(d.price_range);
      if (uprice) out.push({ k: t('files.ai_review.fact_price'), v: uprice });
    }
    return out;
  }, [models, records, t, isAr, developerName, projectNameById]);
  /** Accept = approve the AI read + attach the suggested project; Reject = dismiss.
   *  Both remove the row via decide(), so rows[0] advances to the next card. */
  const focusAct = useCallback(async (row: AiReviewRow, accept: boolean) => {
    // RV-CT-O2: no write at all without the key, not even the link.
    if (!canReview) return;
    if (accept) {
      const sugg = topSuggestion(row);
      const alreadyLinked = (links.get(row.id)?.length ?? 0) > 0;
      if (sugg && !alreadyLinked) {
        try { await api.attachFileToRecord(row.id, sugg.model_id, sugg.record_id, null); }
        catch { /* attach toasted; still approve the metadata below */ }
      }
    }
    await decide(row, accept);
    // Keep the queue flowing near the end.
    if (rows.length <= 3 && hasMore && !loadingMore) void loadMore();
  }, [canReview, topSuggestion, links, decide, rows.length, hasMore, loadingMore, loadMore]);

  // Keyboard: Y / → / Enter = accept, N / ← / Backspace = reject, Esc = exit.
  useEffect(() => {
    if (!focus) return;
    const onKey = (e: KeyboardEvent) => {
      const cur = rows[0];
      // Esc is the overlay's own close; handling it here too would also catch the Esc that closes the file preview.
      if (!cur || busyIds.has(cur.id)) return;
      // Never take keys from a box the person is typing in, or Enter from a focused button.
      const target = e.target as HTMLElement | null;
      if (target?.closest('input, textarea, [contenteditable="true"]')) return;
      if (e.key === 'Enter' && target?.closest('button, a')) return;
      if (e.key === 'y' || e.key === 'Y' || e.key === 'ArrowRight' || e.key === 'Enter') { e.preventDefault(); void focusAct(cur, true); }
      else if (e.key === 'n' || e.key === 'N' || e.key === 'ArrowLeft' || e.key === 'Backspace') { e.preventDefault(); void focusAct(cur, false); }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [focus, rows, busyIds, focusAct]);

  const noReview = canReview ? undefined : L('تحتاج صلاحية «مراجعة اقتراحات الذكاء الاصطناعي للملفات». يمنحها مسؤول مساحة العمل التقنية من الأدوار.', 'You need «Review file AI suggestions». A Technical workspace manager grants it in roles.');
  const confidenceTone = (c: number) => (c >= 0.85 ? 'success' : c >= 0.6 ? 'sand' : 'danger') as 'success' | 'sand' | 'danger';
  const modelLabel = (modelId: string, fallback: string) => {
    const m = models.find((mm) => mm.id === modelId);
    return m ? (isAr ? m.label_ar : m.label_en) : fallback;
  };
  const linkAnchor = (l: FileLinkedRecord, withModel = true) => {
    const project = linkProject(l);
    return (
      // Opens the record in a NEW TAB, so the reviewer keeps the queue open.
      <a key={l.record_id} href={`/model/${l.model_name}/${l.record_id}`} target="_blank" rel="noopener noreferrer"
        title={t('files.ai_review.open_record_new_tab')} className="files-std__link" dir="auto">
        <span>{linkLabel(l)}</span>
        {project && <span>· {project}</span>}
        {withModel && <span>· {(isAr ? l.model_label_ar : l.model_label_en) || l.model_name}</span>}
        <ExternalLink aria-hidden="true" />
      </a>
    );
  };
  const factList = (facts: Array<{ k: string; v: string }>) => (facts.length > 0 ? (
    <dl className="files-std__facts">
      {facts.map((f) => <div key={f.k}><dt>{f.k}</dt><dd dir="auto"><Num>{f.v}</Num></dd></div>)}
    </dl>
  ) : null);
  const proposal = (row: AiReviewRow, limitTags?: number) => {
    const subjects = row.ai_subjects ?? [];
    const tags = (row.tags ?? []).slice(0, limitTags ?? undefined);
    return (
      <div className="files-std__chips">
        {subjects.map((s) => <StatusChip key={`s-${s}`} tone="sand">{typeLabel(s)}</StatusChip>)}
        {row.asset_nature && <StatusChip tone="sand">{natureLabel(row.asset_nature)}</StatusChip>}
        {tags.map((tag) => <StatusChip key={`t-${tag}`} tone="quiet"><bdi>#{tag}</bdi></StatusChip>)}
        {subjects.length === 0 && !row.asset_nature && tags.length === 0 && !row.ai_description && (
          <span className="files-std__meta">{t('files.ai_review.nothing_proposed')}</span>
        )}
      </div>
    );
  };

  const cur = rows[0];
  const curBusy = cur ? busyIds.has(cur.id) : false;
  const focusBody = (() => {
    if (!cur) {
      return hasMore
        ? <LoadingShapes variant="cards" rows={1} label={t('files.ai_review.loading_more_focus')} />
        : <div className="files-std__center"><p className="files-std__name">{t('files.ai_review.focus_done')}</p></div>;
    }
    const curThumb = thumbs[cur.id];
    const CurIcon = kindIcon[cur.kind] ?? FileText;
    const curLinks = links.get(cur.id) ?? [];
    const sugg = topSuggestion(cur);
    const facts = sugg ? recordFacts(sugg.model_name, sugg.record_id) : [];
    return (
      <div className="files-std__focus" data-focus-file={cur.id}>
        <div className="files-std__body">
          <button type="button" className="files-std__thumb files-std__thumb--large" onClick={() => void openPreview(cur.id)} aria-label={t('files.ai_review.open_file')}>
            {curThumb ? <img src={curThumb} alt="" /> : <CurIcon aria-hidden="true" />}
          </button>
          <h3 className="files-std__name" dir="auto">{cur.original_name}</h3>
          {cur.ai_description && <p className="files-std__text" dir="auto">{cur.ai_description}</p>}
          {proposal(cur, 8)}
          {rowFailures[cur.id] && <FailureBanner message={rowFailures[cur.id]!} attempt={1} onClose={() => failRow(cur.id, null)} />}
          <div>
            <Button tone="quiet" icon={<Pencil />} busy={editLoadingId === cur.id} onClick={() => void openEdit(cur.id)}>{t('files.ai_review.edit_fields')}</Button>
          </div>
        </div>
        <div className="files-std__body">
          <h3 className="files-std__section-title">{t('files.ai_review.link_target')}</h3>
          {curLinks.length > 0 ? (
            <>
              <div><StatusChip tone="success">{t('files.ai_review.linked')}</StatusChip></div>
              <div className="files-std__chips">{curLinks.map((l) => linkAnchor(l, false))}</div>
              {curLinks[0] && factList(recordFacts(curLinks[0].model_name, curLinks[0].record_id))}
            </>
          ) : sugg ? (
            <>
              <p className="files-std__text"><strong>{t('files.ai_review.link_question')}</strong></p>
              <div className="files-std__chips">
                <StatusChip tone="sand">{t('files.ai_review.suggested_link')}</StatusChip>
                <span className="files-std__meta">{modelLabel(sugg.model_id, sugg.model_name)}</span>
                {typeof sugg.confidence === 'number' && (
                  <StatusChip tone={confidenceTone(sugg.confidence)}>{t('files.ai_review.confidence')} <Num>{`${Math.round(sugg.confidence * 100)}%`}</Num></StatusChip>
                )}
              </div>
              <a href={`/model/${sugg.model_name}/${sugg.record_id}`} target="_blank" rel="noopener noreferrer" className="files-std__link" dir="auto">
                <span>{sugg.label}</span>
                <ExternalLink aria-hidden="true" />
                <span className="files-std__meta">{t('files.ai_review.open_record_new_tab')}</span>
              </a>
              {factList(facts)}
              {sugg.matched_name && (
                <p className="files-std__meta" dir="auto">{t('files.ai_review.ai_read_name')} <strong>{sugg.matched_name}</strong></p>
              )}
            </>
          ) : (
            <p className="files-std__note">{t('files.ai_review.no_suggested_link')}</p>
          )}
          <p className="files-std__meta">{t('files.ai_review.focus_hint')}</p>
        </div>
      </div>
    );
  })();

  return (
    <div className="files-std" data-files-screen="ai-review" dir={isAr ? 'rtl' : 'ltr'}>
      {/* Focus mode: one decision at a time, full screen on a phone. «نعم» is the sheet's one main button. */}
      <Overlay
        open={focus}
        onClose={() => setFocus(false)}
        title={`${t('files.ai_review.focus_mode')} · ${t('files.ai_review.remaining', { count: total })}`}
        phonePresentation="full-screen"
        primary={cur ? { label: t('files.ai_review.yes'), onClick: () => focusAct(cur, true), busy: curBusy, disabledReason: noReview } : undefined}
        secondary={cur ? { label: t('files.ai_review.no'), onClick: () => focusAct(cur, false), disabledReason: noReview ?? (curBusy ? L('جارٍ حفظ القرار السابق.', 'Saving the last decision.') : undefined) } : { label: t('files.ai_review.exit_focus'), onClick: () => setFocus(false) }}
      >
        {focusBody}
      </Overlay>

      {/* Full metadata editor — every field editable, AI suggestions badged. */}
      <Overlay open={!!editFile} onClose={() => setEditFile(null)} title={t('files.ai_review.edit_fields')} phonePresentation="full-screen">
        {editFile && (
          <div data-foreign-part>
            <LibraryDetailPanel
              file={editFile}
              types={types}
              onClose={() => setEditFile(null)}
              onSaved={(row) => setEditFile(row)}
              onOpenPreview={(id) => void openPreview(id)}
              thumbUrl={thumbs[editFile.id]}
            />
          </div>
        )}
      </Overlay>

      <div className="files-std__top">
        <div>
          <h1 className="files-std__title">{t('files.title')}</h1>
          <div data-foreign-part><FilesTabs /></div>
        </div>
        {rows.length > 0 && (
          <div className="files-std__actions">
            <Button tone="secondary" icon={<Sparkles />} onClick={() => setFocus(true)}>{t('files.ai_review.focus_mode')}</Button>
            <Button icon={<Check />} busy={bulkBusy} disabledReason={noReview} disabled={!!noReview} onClick={() => void approveAll()}>
              {t('files.ai_review.approve_all', { count: rows.length, n: rows.length })}
            </Button>
          </div>
        )}
      </div>

      <p className="files-std__text files-std__inline-icon">
        <Sparkles aria-hidden="true" />
        <span>{t('files.ai_review.intro')}{!loading && !error && <> · <Num>{t('files.ai_review.pending', { count: total })}</Num></>}</span>
      </p>
      <FilesResultNote line={result.line} onClose={result.clear} closeLabel={L('إخفاء', 'Hide')} />

      {error ? (
        <FailureBanner
          message={`${t('files.ai_review.load_failed')} ${error}`}
          attempt={attempt}
          onRetry={() => setReloadKey((k) => k + 1)}
          placement="in-place"
        />
      ) : loading ? (
        <LoadingShapes variant="cards" rows={3} label={L('جارٍ تحميل الملفات بانتظار المراجعة…', 'Loading the files waiting for review…')} />
      ) : rows.length === 0 ? (
        <EmptyState icon={undefined} message={`${t('files.ai_review.empty_title')} ${t('files.ai_review.empty_hint')}`} />
      ) : (
        <ul className="files-std__list">
          {rows.map((row) => {
            const Icon = kindIcon[row.kind] ?? FileText;
            const thumb = thumbs[row.id];
            const busy = busyIds.has(row.id);
            const rowLinks = links.get(row.id) ?? [];
            const linkTotal = rowLinks.length;
            const suggestions: LinkSuggestion[] = linkTotal === 0 && row.ai_suggestions && typeof row.ai_suggestions === 'object'
              ? ((row.ai_suggestions as { links?: LinkSuggestion[] }).links ?? [])
              : [];
            return (
              <li key={row.id} className="files-std__card files-std__card--row" data-review-file={row.id}>
                <button type="button" onClick={() => void openPreview(row.id)} className="files-std__thumb" aria-label={`${t('files.ai_review.open_file')}: ${row.original_name}`}>
                  {thumb ? <img src={thumb} alt="" /> : <Icon aria-hidden="true" />}
                </button>

                {/* AI proposal */}
                <div className="files-std__body">
                  <h2 className="files-std__name" dir="auto">{row.original_name}</h2>
                  {row.ai_description && <p className="files-std__text" dir="auto">{row.ai_description}</p>}
                  {proposal(row)}

                  {/* Link status — always shown, independent of what the AI proposed. */}
                  <div className="files-std__links">
                    {linkTotal > 0 ? (
                      <>
                        <StatusChip tone="success">{t('files.ai_review.linked')}</StatusChip>
                        {rowLinks.map((l) => linkAnchor(l))}
                      </>
                    ) : linksLoading ? (
                      <span className="files-std__meta" role="status">{t('files.ai_review.checking_links')}</span>
                    ) : (
                      <>
                        {suggestions.length > 0 ? (
                          <>
                            <span className="files-std__meta files-std__inline-icon"><Sparkles aria-hidden="true" />{t('files.ai_review.suggest_link')}</span>
                            {suggestions.map((s) => {
                              const key = `${row.id}:${s.record_id}`;
                              return (
                                <Button key={key} tone="secondary" icon={<Link2 />} busy={attaching.has(key)} onClick={() => void attachLink(row, s)}>
                                  <bdi>{s.label}</bdi> · {modelLabel(s.model_id, s.model_name)}
                                </Button>
                              );
                            })}
                          </>
                        ) : (
                          <span className="files-std__meta files-std__inline-icon"><Unlink aria-hidden="true" />{t('files.ai_review.not_linked')}</span>
                        )}
                        {/* Manual link — always available for an unlinked file. */}
                        <Button tone="quiet" icon={<Link2 />} onClick={() => setLinkFileId(row.id)}>{t('files.ai_review.link_manual')}</Button>
                      </>
                    )}
                  </div>
                </div>

                {rowFailures[row.id] && (
                  <div className="files-std__row-failure">
                    <FailureBanner message={rowFailures[row.id]!} attempt={1} onClose={() => failRow(row.id, null)} />
                  </div>
                )}
                {/* Verdict: the page's one main button is «قبول المعروض»; each row's are secondary (P1.2). */}
                <div className="files-std__verdict">
                  <Button tone="secondary" icon={<Check />} busy={busy} disabled={!!noReview} disabledReason={noReview} onClick={() => void decide(row, true)}>
                    {t('files.ai_review.approve')}
                  </Button>
                  <Button tone="quiet" icon={<X />} disabled={busy || !!noReview} onClick={() => void decide(row, false)}>
                    {t('files.ai_review.dismiss')}
                  </Button>
                  <Button tone="quiet" icon={<Pencil />} busy={editLoadingId === row.id} onClick={() => void openEdit(row.id)}>
                    {t('files.ai_review.edit_fields')}
                  </Button>
                </div>
              </li>
            );
          })}
        </ul>
      )}

      {!loading && !error && hasMore && (
        <div className="files-std__center">
          <p className="files-std__meta">{t('files.ai_review.showing_first', { shown: rows.length, total })}</p>
          <Button tone="secondary" busy={loadingMore} onClick={() => void loadMore()}>{t('files.ai_review.load_more')}</Button>
        </div>
      )}

      <FilePreviewModal
        file={previewRow}
        open={Boolean(previewRow)}
        canEdit={false}
        canDelete={false}
        onClose={closePreview}
        onShare={() => {}}
        onPermissions={() => {}}
        onDelete={() => {}}
      />

      {/* Manual "link to a record" — the library's file→record picker for the single file. */}
      <BulkLinkModal
        open={Boolean(linkFileId)}
        fileIds={linkFileId ? [linkFileId] : []}
        types={types}
        onClose={() => setLinkFileId(null)}
        onApplied={() => { if (linkFileId) void refreshRowLinks(linkFileId); }}
      />
    </div>
  );
}
