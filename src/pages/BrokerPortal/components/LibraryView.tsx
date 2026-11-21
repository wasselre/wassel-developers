import { useBrokerPortalApi } from '../lib/apiContext';
import { Button } from '@/components/ui/standard/Button';
import { Tabs } from '@/components/ui/standard/Tabs';
import { Tick } from '@/components/ui/standard/Field';
import { FailureBanner } from '@/components/ui/standard/FailureBanner';
import { LoadingShapes } from '@/components/ui/standard/States';
import { useCustomerFence, customerReadFailure } from '../../public/CustomerStandard';
import { CustomerSelect } from '../../public/CustomerStandard';
import { TextField } from '@/components/ui/standard/Field';
/**
 * The developer-wide library (e.g. «مكتبة الرمز»): every linked photo, video,
 * design, floor plan and brochure across all projects, plus the projects' reel
 * links. Filter by type / project, search names, video transcripts AND post captions.
 * Metadata arrives in one call; urls are signed per visible page (action 'sign').
 */

import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { FileText, Film, Images, LayoutGrid, Library, Palette } from 'lucide-react';
import {
  type LibraryFile, type PortalFile, type PortalLibrary, type SignedUrls,
} from '../lib/api';
import { makeT, type TKey } from '../lib/i18n';
import { normalizeForSearch } from '@/lib/recordSearch';
import { DocumentsSection, EmptySection, MediaGrid, VideosSection } from './Media';

type Kind = 'all' | 'photos' | 'videos' | 'designs' | 'plans' | 'documents' | 'reels';
const PAGE = 36;

function kindOf(f: LibraryFile): Exclude<Kind, 'all' | 'reels'> {
  if (f.section === 'plans') return 'plans';
  if (f.kind === 'pdf' || f.section === 'documents') return 'documents';
  if (f.kind === 'video') return 'videos';
  if (f.section === 'library') return 'designs';
  return 'photos';
}

export default function LibraryView({ token, isAr, title }: { token: string; isAr: boolean; title: string }) {
  const { fetchPortalLibrary, signPortalFiles } = useBrokerPortalApi();
  const t = makeT(isAr), current = useCustomerFence(token);
  const readTicket = useRef(0);
  const [reading, setReading] = useState(false), [attempt, setAttempt] = useState(0), [signError, setSignError] = useState(false), [signAttempt, setSignAttempt] = useState(0), [signDismissed, setSignDismissed] = useState(false);
  const [lib, setLib] = useState<PortalLibrary | null>(null);
  const [err, setErr] = useState<string | null>(null);
  const [kind, setKind] = useState<Kind>('all');
  const [project, setProject] = useState('');
  const [query, setQuery] = useState('');
  const [onlyTranscribed, setOnlyTranscribed] = useState(false);
  const [limit, setLimit] = useState(PAGE);
  const [urls, setUrls] = useState<Record<string, SignedUrls>>({});
  const pending = useRef(new Set<string>());
  // Ids the server would not sign (unlinked / archived since) — never retried.
  const [unavailable, setUnavailable] = useState<Set<string>>(new Set());

  const load = useCallback(async () => {
    const ticket = ++readTicket.current;
    setReading(true);
    try {
      const data = await fetchPortalLibrary(token);
      if (!current() || readTicket.current !== ticket) return;
      setLib(data); setErr(null);
    } catch (reason) {
      if (!current() || readTicket.current !== ticket) return;
      if ([401, 403, 404].includes(Number((reason as { status?: number })?.status))) { setLib(null); setUrls({}); }
      setErr(customerReadFailure(isAr)); setAttempt((value) => value + 1);
      throw new Error(customerReadFailure(isAr));
    } finally { if (current() && readTicket.current === ticket) setReading(false); }
  }, [token, current, isAr, fetchPortalLibrary]);
  useEffect(() => { void load().catch(() => {}); return () => { readTicket.current++; }; }, [load]);

  const projectName = useMemo(() => new Map((lib?.projects ?? []).map((p) => [p.id, p.name])), [lib]);

  const filtered = useMemo(() => {
    if (!lib) return [];
    const q = normalizeForSearch(query.trim());
    return lib.files.filter((f) => {
      if (kind !== 'all' && kind !== 'reels' && kindOf(f) !== kind) return false;
      if (kind === 'reels') return false;
      if (project && !f.project_ids.includes(project)) return false;
      if (onlyTranscribed && !f.transcript && !f.caption) return false;
      if (q) {
        const hay = normalizeForSearch([f.name, f.transcript ?? '', f.caption ?? '', ...f.project_ids.map((id) => projectName.get(id) ?? '')].join(' '));
        if (!hay.includes(q)) return false;
      }
      return true;
    });
  }, [lib, kind, project, query, onlyTranscribed, projectName]);

  const reels = useMemo(() => {
    if (!lib || (kind !== 'all' && kind !== 'reels') || onlyTranscribed || query.trim()) return [];
    return lib.hosted_videos.filter((v) => !project || v.project_id === project);
  }, [lib, kind, project, onlyTranscribed, query]);

  useEffect(() => { setLimit(PAGE); }, [kind, project, query, onlyTranscribed]);

  const visible = useMemo(() => filtered.slice(0, limit), [filtered, limit]);

  // Sign whatever is visible and not yet signed (≤ 60 per request).
  const signMissing = useCallback(async (ids: string[], retry = false) => {
    if (!current() || (signError && !retry)) return;
    const need = ids.filter((id) => !urls[id] && !pending.current.has(id) && !unavailable.has(id));
    for (let i = 0; i < need.length; i += 60) {
      const chunk = need.slice(i, i + 60);
      chunk.forEach((id) => pending.current.add(id));
      try {
        const r = await signPortalFiles(token, chunk);
        if (!current()) return;
        setSignError(false); setSignDismissed(false);
        setUrls((prev) => ({ ...prev, ...r.urls }));
        const missing = chunk.filter((id) => !r.urls[id]?.url);
        if (missing.length) setUnavailable((prev) => new Set([...prev, ...missing]));
      } catch (e) {
        if (!current()) return;
        if ([401, 403, 404].includes(Number((e as { status?: number })?.status))) { setLib(null); setUrls({}); setErr(customerReadFailure(isAr)); setAttempt((value) => value + 1); }
        setSignError(true); setSignDismissed(false); setSignAttempt((value) => value + 1);
        throw new Error(customerReadFailure(isAr));
      } finally {
        chunk.forEach((id) => pending.current.delete(id));
      }
    }
  }, [token, urls, unavailable, current, signError, isAr, signPortalFiles]);

  useEffect(() => { void signMissing(visible.map((f) => f.id)).catch(() => {}); }, [visible, signMissing]);

  const asPortalFile = (f: LibraryFile): PortalFile | null => {
    const u = urls[f.id];
    if (!u?.url) return null;
    return {
      id: f.id, section: f.section, kind: f.kind, mime_type: f.mime_type, name: f.name,
      size_bytes: f.size_bytes, width: f.width, height: f.height, duration_seconds: f.duration_seconds,
      url: u.url, thumb: u.thumb, download: u.download, unit_ids: [], created_at: f.created_at, transcript: f.transcript, caption: f.caption, audio: f.audio,
    };
  };
  const ready = visible.map(asPortalFile).filter((f): f is PortalFile => !!f);
  const waiting = visible.filter((f) => !urls[f.id] && !unavailable.has(f.id)).length;
  const media = ready.filter((f) => f.kind !== 'pdf' && f.section !== 'documents' && f.kind !== 'video');
  const videos = ready.filter((f) => f.kind === 'video');
  const docs = ready.filter((f) => f.kind === 'pdf' || f.section === 'documents');

  const counts = useMemo(() => {
    const c: Record<Kind, number> = { all: 0, photos: 0, videos: 0, designs: 0, plans: 0, documents: 0, reels: lib?.hosted_videos.length ?? 0 };
    for (const f of lib?.files ?? []) { c.all++; c[kindOf(f)]++; }
    return c;
  }, [lib]);

  if (!lib) return err ? <FailureBanner placement="in-place" message={err} attempt={attempt} onRetry={load} /> : <LoadingShapes variant="cards" />;

  const chips: Array<{ k: Kind; label: TKey; icon: typeof Images }> = [
    { k: 'all', label: 'all', icon: Library },
    { k: 'photos', label: 'photos', icon: Images },
    { k: 'designs', label: 'designs', icon: Palette },
    { k: 'videos', label: 'videos', icon: Film },
    { k: 'reels', label: 'reels', icon: Film },
    { k: 'plans', label: 'plans', icon: LayoutGrid },
    { k: 'documents', label: 'documents', icon: FileText },
  ];
  const transcribed = lib.files.filter((f) => f.kind === 'video' && (f.transcript || f.caption)).length;

  return (
    <div className="space-y-5" aria-busy={reading}>
      {err && <FailureBanner message={err} attempt={attempt} onRetry={load} onClose={() => setErr(null)} />}
      {signError && !signDismissed && <FailureBanner message={customerReadFailure(isAr)} attempt={signAttempt} onRetry={() => signMissing(visible.map((file) => file.id), true)} onClose={() => setSignDismissed(true)} />}
      {signError && signDismissed && <Button tone="secondary" onClick={() => { void signMissing(visible.map((file) => file.id), true).catch(() => {}); }}>{isAr ? 'إعادة تحميل الملفات' : 'Reload files'}</Button>}
      <section className="rounded-3xl bg-white border border-sand/50 p-5 sm:p-6">
        <h2 className="text-2xl font-bold text-chocolate">{title}</h2>
        <p className="mt-1 text-sm text-charcoal/60 leading-7">{t('libraryIntro')}</p>
        <div className="mt-4 flex flex-col md:flex-row gap-2">
          <TextField label={t('searchLibrary')} type="search" value={query} onChange={setQuery} />
          <CustomerSelect
            value={project}
            onChange={(e) => setProject(e.target.value)}
            className="h-11 rounded-xl border border-sand bg-white px-3 text-sm text-charcoal focus:outline-hidden focus:border-copper md:w-64"
            aria-label={t('projects')}
          >
            <option value="">{t('allProjects')}</option>
            {lib.projects.map((p) => <option key={p.id} value={p.id}>{p.name}</option>)}
          </CustomerSelect>
        </div>
        <Tabs label={t('library')} selectedKey={kind} onChange={(key) => setKind(key as Kind)} items={chips.filter((chip) => chip.k === 'all' || counts[chip.k] > 0).map((chip) => ({ key: chip.k, label: t(chip.label), count: counts[chip.k], content: null }))} />
        {transcribed > 0 && <Tick label={`${t('withText')} (${transcribed})`} checked={onlyTranscribed} onChange={setOnlyTranscribed} />}

      </section>

      <div className="text-sm text-charcoal/60">{filtered.length + reels.length} {t('files')}</div>

      {filtered.length === 0 && reels.length === 0 && <EmptySection isAr={isAr} />}
      {media.length > 0 && <MediaGrid files={media} isAr={isAr} />}
      {(videos.length > 0 || reels.length > 0) && <VideosSection files={videos} hosted={reels} isAr={isAr} />}
      {docs.length > 0 && <DocumentsSection files={docs} externalLinks={[]} isAr={isAr} />}
      {visible.some((file) => unavailable.has(file.id)) && <p role="status">{isAr ? 'بعض الملفات لم تعد متاحة في هذه الصفحة.' : 'Some files are no longer available on this page.'}</p>}
      {waiting > 0 && !signError && <LoadingShapes variant="cards" />}

      {filtered.length > limit && (
        <div className="flex justify-center">
          <Button tone="secondary" onClick={() => setLimit((l) => l + PAGE)}>
            {t('loadMore')} ({filtered.length - limit})
          </Button>
        </div>
      )}
    </div>
  );
}
