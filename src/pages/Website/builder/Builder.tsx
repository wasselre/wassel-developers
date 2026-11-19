/**
 * The website builder (Website → Pages, Project pages, News, Campaigns): a full-screen
 * editor for one page. The page's sections on one side (drag to reorder, hide, copy,
 * delete), the live preview in the middle drawn by the site's own renderer (click a
 * section to edit it; phone, tablet or desktop; Arabic or English), and the chosen
 * section's form on the other side. Changes save themselves as a draft; Publish puts
 * every waiting change on the site at once.
 *
 * Who may edit follows the page: website.content.edit for pages and project pages,
 * website.news.edit for news, website.campaigns.manage for landing pages. app_site_admin
 * checks the same keys on every save.
 */
import { useCallback, useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import {
  closestCenter, DndContext, KeyboardSensor, PointerSensor, useSensor, useSensors, type DragEndEvent,
} from '@dnd-kit/core';
import { arrayMove, SortableContext, sortableKeyboardCoordinates, useSortable, verticalListSortingStrategy } from '@dnd-kit/sortable';
import { CSS } from '@dnd-kit/utilities';
import {
  ArrowLeft, ArrowRight, Copy, Eye, EyeOff, GripVertical, Laptop, Loader2, Monitor, Plus, Redo2, Rocket, Settings2, Smartphone, Tablet, Trash2, Undo2, X,
} from 'lucide-react';
import {
  BG_NAMES, BLOCKS, BLOCK_BGS, BLOCK_SPACES, SPACE_NAMES, cleanBlocks, cleanPageSettings, defaultProjectBlocks, newBlock, newBlockId, pageSlugValid, starterBlocks,
  type Bi, type Block, type BlockSpec, type BlockType, type MediaKind, type PageKind, type PageSettings,
} from '@/lib/site/blocks';
import { slugify, slugValid } from '@/lib/site/settings';
import { Button, inputClass } from '@/pages/Settings/Workspaces/ui';
import type { PreviewData, ProjectPage, WebsiteApi } from '@/lib/website/client';
import { errorText, tFor } from '../parts';
import { Overlay } from '@/components/ui/standard/Overlay';
import { TextField } from '@/components/ui/standard/Field';
import type { WebsiteHandle } from '../useWebsite';
import { Choose, FieldEditor, type FieldContext } from './fields';
import MediaLibrary from './MediaLibrary';
import './builder.css';
import { renderPreview, type PreviewTarget } from './preview';
import { icon as siteIcon } from '../../../../api/_lib/site/icons';

export type BuilderTarget = { kind: 'page'; id?: string; pageKind: PageKind } | { kind: 'project'; projectId: string };

interface PageMeta {
  id?: string;
  kind: PageKind;
  slug: string;
  title: Bi;
  seo: { title_ar: string; title_en: string; description_ar: string; description_en: string };
  settings: PageSettings;
  enabled: boolean;
  version?: number;
}

const DEVICES = { phone: 390, tablet: 820, desktop: 1280 } as const;
type Device = keyof typeof DEVICES;
const FIXED: PageKind[] = ['home', 'about', 'contact', 'privacy', 'terms'];
const emptySeo = { title_ar: '', title_en: '', description_ar: '', description_en: '' };

function SortRow({ block, selected, isAr, onSelect, onToggle, onCopy, onDelete, disabled }: {
  block: Block; selected: boolean; isAr: boolean; onSelect: () => void; onToggle: () => void; onCopy: () => void; onDelete: () => void; disabled: boolean;
}) {
  const { attributes, listeners, setNodeRef, transform, transition, isDragging } = useSortable({ id: block.id, disabled });
  const spec: BlockSpec = BLOCKS[block.type];
  const t = tFor(isAr);
  const title = (() => {
    const v = block.props.title;
    return v && typeof v === 'object' ? (isAr ? (v as Bi).ar : (v as Bi).en) || (v as Bi).ar || (v as Bi).en : '';
  })();
  return (
    <li ref={setNodeRef} style={{ transform: CSS.Transform.toString(transform), transition }}
      className={`group grid grid-cols-[44px_minmax(0,1fr)] sm:grid-cols-[40px_minmax(0,1fr)] min-w-0 max-w-full items-center gap-1.5 rounded-xl border px-2 py-2 text-sm bg-white ${selected ? 'border-copper ring-2 ring-copper/20' : 'border-sand/70'} ${isDragging ? 'shadow-lg z-10 relative' : ''} ${block.hidden ? 'opacity-55' : ''}`}>
      <button type="button" className="p-1 min-h-11 min-w-11 sm:min-h-10 sm:min-w-10 inline-flex items-center justify-center text-(--standard-earth) cursor-grab active:cursor-grabbing touch-none" aria-label={t('اسحب لإعادة الترتيب', 'Drag to reorder')} {...attributes} {...listeners}><GripVertical size={15} /></button>
      <button type="button" onClick={onSelect} className="flex-1 min-w-0 overflow-hidden flex items-center gap-2 text-start text-base">
        <span className="w-7 h-7 rounded-lg bg-copper/10 text-(--standard-earth) grid place-items-center shrink-0" dangerouslySetInnerHTML={{ __html: siteIcon(spec.icon, 16) }} />
        <span className="min-w-0"><span className="website-builder__section-name block font-bold break-words">{isAr ? spec.name.ar : spec.name.en}</span>{title && <span className="block text-sm text-(--standard-earth) truncate">{title}</span>}</span>
      </button>
      {!disabled && <span className="col-start-2 flex justify-end gap-1 shrink-0 opacity-60 group-hover:opacity-100">
        <button type="button" className="p-1 min-h-11 min-w-11 sm:min-h-10 sm:min-w-10 inline-flex items-center justify-center rounded hover:bg-sand/30" aria-label={block.hidden ? t('إظهار', 'Show') : t('إخفاء', 'Hide')} onClick={onToggle}>{block.hidden ? <EyeOff size={14} /> : <Eye size={14} />}</button>
        <button type="button" className="p-1 min-h-11 min-w-11 sm:min-h-10 sm:min-w-10 inline-flex items-center justify-center rounded hover:bg-sand/30" aria-label={t('نسخ', 'Duplicate')} onClick={onCopy}><Copy size={14} /></button>
        <button type="button" className="p-1 min-h-11 min-w-11 sm:min-h-10 sm:min-w-10 inline-flex items-center justify-center rounded hover:bg-brand-cream text-brand-earth" aria-label={t('حذف', 'Delete')} onClick={onDelete}><Trash2 size={14} /></button>
      </span>}
    </li>
  );
}

const GROUPS: Array<{ id: BlockSpec['group']; ar: string; en: string }> = [
  { id: 'project', ar: 'من المشروع', en: 'From the project' }, { id: 'intro', ar: 'واجهات', en: 'Openers' }, { id: 'inventory', ar: 'المخزون الحي', en: 'Live inventory' },
  { id: 'convert', ar: 'طلبات ومبيعات', en: 'Requests and sales' }, { id: 'content', ar: 'محتوى', en: 'Content' }, { id: 'media', ar: 'صور وفيديو', en: 'Photos and video' },
  { id: 'trust', ar: 'ثقة', en: 'Trust' },
];

function AddBlock({ open, isAr, project, onClose, onAdd }: { open: boolean; isAr: boolean; project: boolean; onClose: () => void; onAdd: (type: BlockType) => void }) {
  const t = tFor(isAr);
  const [q, setQ] = useState('');
  const types = (Object.keys(BLOCKS) as BlockType[]).filter((type) => (project ? true : BLOCKS[type].scope === 'any'));
  const match = (type: BlockType) => { const s = BLOCKS[type]; const text = `${s.name.ar} ${s.name.en} ${s.about.ar} ${s.about.en}`.toLowerCase(); return !q || text.includes(q.toLowerCase()); };
  return (
    <Overlay open={open} onClose={onClose} title={t('أضف قسمًا', 'Add a section')} size="wide" phonePresentation="full-screen">
      <div className="grid gap-4">
        <input className={inputClass} aria-label={t('ابحث في الأقسام', 'Search sections')} placeholder={t('ابحث…', 'Search…')} value={q} onChange={(e) => setQ(e.target.value)} />
          {GROUPS.map((g) => {
            const list = types.filter((type) => BLOCKS[type].group === g.id && match(type));
            if (!list.length) return null;
            return <section key={g.id}><h3 className="text-xl font-bold text-(--standard-earth) mb-2">{isAr ? g.ar : g.en}</h3>
              <div className="grid sm:grid-cols-2 lg:grid-cols-3 gap-2">{list.map((type) => {
                const s = BLOCKS[type];
                return <button key={type} type="button" onClick={() => onAdd(type)} className="flex gap-3 items-start text-start p-3 rounded-xl border border-sand/70 hover:border-copper hover:bg-copper/5 transition">
                  <span className="w-9 h-9 rounded-lg bg-copper/10 text-(--standard-earth) grid place-items-center shrink-0" dangerouslySetInnerHTML={{ __html: siteIcon(s.icon, 18) }} />
                  <span><span className="block text-sm font-bold">{isAr ? s.name.ar : s.name.en}</span><span className="block text-sm text-(--standard-earth) leading-snug">{isAr ? s.about.ar : s.about.en}</span></span>
                </button>;
              })}</div></section>;
          })}
      </div>
    </Overlay>
  );
}

export default function Builder({ api, site, target, isAr, onClose }: { api: WebsiteApi; site: WebsiteHandle; target: BuilderTarget; isAr: boolean; onClose: () => void }) {
  const t = tFor(isAr);
  const state = site.state!;
  const isProject = target.kind === 'project';
  const canEdit = isProject ? state.can.content
    : target.pageKind === 'post' ? state.can.news : target.pageKind === 'landing' ? state.can.campaigns : state.can.content;

  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [conflict, setConflict] = useState(false);
  const [meta, setMeta] = useState<PageMeta | null>(null);
  const [projectRow, setProjectRow] = useState<ProjectPage | null>(null);
  const [blocks, setBlocksRaw] = useState<Block[]>([]);
  const [past, setPast] = useState<Block[][]>([]);
  const [future, setFuture] = useState<Block[][]>([]);
  const [selected, setSelected] = useState<string | null>(null);
  const [panel, setPanel] = useState<'blocks' | 'edit' | 'page' | 'preview'>('blocks');
  const [lang, setLang] = useState<'ar' | 'en'>(isAr ? 'ar' : 'en');
  const [device, setDevice] = useState<Device>('desktop');
  const [data, setData] = useState<PreviewData | null>(null);
  const [saveState, setSaveState] = useState<'saved' | 'dirty' | 'saving' | 'error'>('saved');
  const [adding, setAdding] = useState(false);
  const [media, setMedia] = useState<{ accept: MediaKind; resolve: (path: string | null) => void } | null>(null);
  const [toast, setToast] = useState('');
  const frame = useRef<HTMLIFrameElement | null>(null);
  const frameBox = useRef<HTMLDivElement | null>(null);
  const [scale, setScale] = useState(1);
  const dirtyRef = useRef(false);
  const pendingSave = useRef<Promise<boolean> | null>(null);
  const leavingRef = useRef(false);
  const [leaving, setLeaving] = useState(false);
  const draftRef = useRef({ meta, projectRow, blocks, conflict });
  draftRef.current = { meta, projectRow, blocks, conflict };
  // Read once: the workspace reloads after every save, and that must not reload the page being edited.
  const projectsAtOpen = useRef(state.projects);

  // ---------------------------------------------------------------- loading
  useEffect(() => {
    let live = true;
    (async () => {
      setLoading(true); setError('');
      try {
        if (target.kind === 'project') {
          const [{ site: row }, preview] = await Promise.all([api.projectGet(target.projectId), api.previewData({ projectId: target.projectId })]);
          if (!live) return;
          const proj = projectsAtOpen.current.find((p) => p.project_id === target.projectId);
          const name = proj?.project_name ?? '';
          const r: ProjectPage = row ?? {
            project_id: target.projectId, slug: slugify(name) || `project-${target.projectId.slice(0, 6)}`, enabled: false, sort: 100, name_ar: '', name_en: '',
            summary_ar: '', summary_en: '', seo_title_ar: '', seo_title_en: '', seo_description_ar: '', seo_description_en: '', cover_image: null, gallery: [],
            price_display: 'default', blocks: null, version: 0,
          };
          setProjectRow(r);
          setBlocksRaw(r.blocks ? cleanBlocks(r.blocks, 'project') : defaultProjectBlocks());
          setData(preview);
        } else {
          const res = target.id ? await api.pageGet({ id: target.id }) : FIXED.includes(target.pageKind) ? await api.pageGet({ kind: target.pageKind }) : { page: null };
          const p = res.page;
          const m: PageMeta = p
            ? { id: p.id, kind: p.kind, slug: p.slug, title: { ar: p.title_ar, en: p.title_en }, seo: { ...emptySeo, ...(p.seo ?? {}) }, settings: cleanPageSettings(p.settings), enabled: p.enabled, version: p.version }
            : { kind: target.pageKind, slug: FIXED.includes(target.pageKind) ? target.pageKind : '', title: { ar: '', en: '' }, seo: emptySeo,
                settings: target.pageKind === 'post' ? { date: new Date().toISOString().slice(0, 10) } : target.pageKind === 'landing' ? { hide_nav: true } : {}, enabled: true };
          const initial = p && Array.isArray(p.blocks) && p.blocks.length ? cleanBlocks(p.blocks) : starterBlocks(target.pageKind);
          const preview = await api.previewData({ page: { id: m.id ?? 'draft', kind: m.kind, slug: m.slug, blocks: initial } });
          if (!live) return;
          setMeta(m);
          setBlocksRaw(initial);
          setData(preview);
          if (!p && !FIXED.includes(target.pageKind)) setPanel('page');
        }
      } catch (e) {
        console.error('[website] builder load', e);
        if (live) setError(errorText(isAr, e));
      } finally { if (live) setLoading(false); }
    })();
    return () => { live = false; };
  }, [api, target, isAr]);

  // ---------------------------------------------------------------- editing
  const setBlocks = useCallback((next: Block[] | ((b: Block[]) => Block[])) => {
    setBlocksRaw((prev) => {
      const value = typeof next === 'function' ? next(prev) : next;
      setPast((p) => [...p.slice(-60), prev]);
      setFuture([]);
      return value;
    });
    dirtyRef.current = true;
    setSaveState('dirty');
  }, []);
  const undo = useCallback(() => setPast((p) => {
    if (!p.length) return p;
    setBlocksRaw((cur) => { setFuture((f) => [cur, ...f]); return p[p.length - 1]!; });
    dirtyRef.current = true; setSaveState('dirty');
    return p.slice(0, -1);
  }), []);
  const redo = useCallback(() => setFuture((f) => {
    if (!f.length) return f;
    setBlocksRaw((cur) => { setPast((p) => [...p, cur]); return f[0]!; });
    dirtyRef.current = true; setSaveState('dirty');
    return f.slice(1);
  }), []);
  useEffect(() => {
    const key = (e: KeyboardEvent) => {
      if (!(e.ctrlKey || e.metaKey) || (e.target as HTMLElement)?.closest?.('input,textarea,select')) return;
      if (e.key.toLowerCase() === 'z') { e.preventDefault(); if (e.shiftKey) redo(); else undo(); }
      if (e.key.toLowerCase() === 'y') { e.preventDefault(); redo(); }
    };
    window.addEventListener('keydown', key);
    return () => window.removeEventListener('keydown', key);
  }, [undo, redo]);

  const updateMeta = (patch: Partial<PageMeta>) => { setMeta((m) => (m ? { ...m, ...patch } : m)); dirtyRef.current = true; setSaveState('dirty'); };
  const updateProject = (patch: Partial<ProjectPage>) => { setProjectRow((r) => (r ? { ...r, ...patch } : r)); dirtyRef.current = true; setSaveState('dirty'); };
  const patchBlock = (id: string, patch: Partial<Block>) => setBlocks((list) => list.map((b) => (b.id === id ? { ...b, ...patch } : b)));
  const setProp = (id: string, key: string, value: unknown) => setBlocks((list) => list.map((b) => (b.id === id ? { ...b, props: { ...b.props, [key]: value } } : b)));
  const add = (type: BlockType) => {
    const b = newBlock(type);
    setBlocks((list) => {
      const at = selected ? list.findIndex((x) => x.id === selected) + 1 : list.length;
      return [...list.slice(0, at), b, ...list.slice(at)];
    });
    setSelected(b.id); setPanel('edit'); setAdding(false);
  };
  const copy = (b: Block) => setBlocks((list) => { const i = list.findIndex((x) => x.id === b.id); const c = { ...structuredClone(b), id: newBlockId() }; return [...list.slice(0, i + 1), c, ...list.slice(i + 1)]; });
  // The builder keeps an undo history, so a removed section comes back with Undo (P5): no confirmation dialog over the builder.
  const remove = (b: Block) => { setBlocks((list) => list.filter((x) => x.id !== b.id)); if (selected === b.id) setSelected(null); };
  const sensors = useSensors(useSensor(PointerSensor, { activationConstraint: { distance: 4 } }), useSensor(KeyboardSensor, { coordinateGetter: sortableKeyboardCoordinates }));
  const onDragEnd = (e: DragEndEvent) => {
    if (!e.over || e.active.id === e.over.id) return;
    setBlocks((list) => arrayMove(list, list.findIndex((b) => b.id === e.active.id), list.findIndex((b) => b.id === e.over!.id)));
  };

  // ---------------------------------------------------------------- saving
  const slugOk = isProject ? !!projectRow && slugValid(projectRow.slug) : !!meta && (FIXED.includes(meta.kind) || pageSlugValid(meta.slug));
  const save = useCallback(async function saveLatest(): Promise<boolean> {
    // Join in-flight work before considering the draft clean. A newer edit must also be acknowledged.
    while (pendingSave.current) { if (!await pendingSave.current) return false; }
    if (!canEdit || !dirtyRef.current) return true;
    const draft = draftRef.current;
    if (draft.conflict) return false;
    const valid = isProject ? !!draft.projectRow && slugValid(draft.projectRow.slug)
      : !!draft.meta && (FIXED.includes(draft.meta.kind) || pageSlugValid(draft.meta.slug));
    if (!valid) { setSaveState('dirty'); return false; }
    dirtyRef.current = false;
    setSaveState('saving');
    const request = (async () => {
      try {
        if (isProject && draft.projectRow) {
          const { site: saved } = await api.projectSave(draft.projectRow.project_id, draft.projectRow.version || null, { ...draft.projectRow, blocks: draft.blocks });
          const latest = draftRef.current.projectRow;
          if (latest) draftRef.current.projectRow = { ...latest, version: saved.version };
          setProjectRow((row) => row ? { ...row, version: saved.version } : row);
        } else if (draft.meta) {
          const { page } = await api.pageSave({
            id: draft.meta.id, kind: draft.meta.kind, slug: draft.meta.slug, title_ar: draft.meta.title.ar, title_en: draft.meta.title.en, enabled: draft.meta.enabled,
            seo: draft.meta.seo, settings: draft.meta.settings, blocks: draft.blocks,
          }, draft.meta.version);
          const latest = draftRef.current.meta;
          if (latest) draftRef.current.meta = { ...latest, id: page.id, version: page.version };
          setMeta((row) => row ? { ...row, id: page.id, version: page.version } : row);
        }
        setSaveState(dirtyRef.current ? 'dirty' : 'saved');
        void site.reload();
        return true;
      } catch (reason) {
        if (String(reason).includes('version_mismatch')) setConflict(true);
        dirtyRef.current = true;
        setSaveState('error');
        setError(errorText(isAr, reason));
        return false;
      }
    })();
    pendingSave.current = request;
    const accepted = await request;
    if (pendingSave.current === request) pendingSave.current = null;
    return accepted ? saveLatest() : false;
  }, [api, canEdit, isAr, isProject, site]);
  useEffect(() => {
    if (saveState !== 'dirty') return;
    const h = setTimeout(() => void save(), 1200);
    return () => clearTimeout(h);
  }, [saveState, blocks, meta, projectRow, save]);
  useEffect(() => {
    const leave = (e: BeforeUnloadEvent) => { if (dirtyRef.current || pendingSave.current) { e.preventDefault(); e.returnValue = ''; } };
    window.addEventListener('beforeunload', leave);
    return () => window.removeEventListener('beforeunload', leave);
  }, []);

  // ---------------------------------------------------------------- live units for "available units" sections
  const unitsKey = JSON.stringify(blocks.filter((b) => b.type === 'units').map((b) => [b.id, b.props]));
  useEffect(() => {
    if (isProject || !meta || loading) return;
    const h = setTimeout(() => {
      api.previewData({ page: { id: meta.id ?? 'draft', kind: meta.kind, slug: meta.slug, blocks: blocks.filter((b) => b.type === 'units') } })
        .then((d) => setData((cur) => (cur ? { ...cur, page: d.page } : d)))
        .catch((e) => console.error('[website] preview units', e));
    }, 700);
    return () => clearTimeout(h);
    // Only a change to an "available units" section asks the database again.
  }, [unitsKey]); // eslint-disable-line react-hooks/exhaustive-deps

  // ---------------------------------------------------------------- the preview
  const html = useMemo(() => {
    if (!data) return '';
    const previewTarget: PreviewTarget | null = isProject
      ? data.project ? { kind: 'project', project: { ...data.project, slug: projectRow?.slug ?? data.project.slug, name: { ar: projectRow?.name_ar || data.project.name.ar, en: projectRow?.name_en || data.project.name.en } }, blocks } : null
      : meta ? { kind: 'page', pageKind: meta.kind, id: meta.id ?? '', slug: meta.slug, title: meta.title, blocks, settings: meta.settings, units: data.page?.units ?? {} } : null;
    if (!previewTarget) return '';
    try {
      return renderPreview({ site: data.site, draft: state.draft.data, lang, target: previewTarget, mediaBase: api.mediaBase(), storageBase: api.storageBase() });
    } catch (e) {
      console.error('[website] preview render', e);
      return `<p style="font:14px system-ui;padding:24px">${isAr ? 'تعذّر رسم المعاينة.' : 'The preview could not be drawn.'}</p>`;
    }
  }, [data, blocks, meta, projectRow, lang, isProject, state.draft.data, api, isAr]);
  const [shown, setShown] = useState('');
  useEffect(() => { const h = setTimeout(() => setShown(html), 180); return () => clearTimeout(h); }, [html]);
  const scrollRef = useRef(0);
  const onFrameLoad = () => {
    const win = frame.current?.contentWindow;
    if (!win) return;
    win.scrollTo(0, scrollRef.current);
    win.addEventListener('scroll', () => { scrollRef.current = win.scrollY; }, { passive: true });
    if (selected) win.postMessage({ type: 'site-select', id: selected }, '*');
  };
  useEffect(() => {
    const onMessage = (e: MessageEvent) => {
      if (e.source !== frame.current?.contentWindow) return;
      const d = e.data as { type?: string; id?: string };
      if (d?.type === 'site-block' && d.id) { setSelected(d.id); setPanel('edit'); }
    };
    window.addEventListener('message', onMessage);
    return () => window.removeEventListener('message', onMessage);
  }, []);
  useEffect(() => { frame.current?.contentWindow?.postMessage({ type: 'site-select', id: selected, scroll: true }, '*'); }, [selected]);
  useEffect(() => {
    const box = frameBox.current;
    if (!box) return;
    const fit = () => setScale(Math.min(1, (box.clientWidth - 24) / DEVICES[device]));
    fit();
    const ro = new ResizeObserver(fit);
    ro.observe(box);
    return () => ro.disconnect();
  }, [device, loading]);

  // ---------------------------------------------------------------- publish from here
  const [publishing, setPublishing] = useState(false);
  const publishingRef = useRef(false);
  // P3: the optional release note is asked in the standard dialog, not window.prompt; Cancel publishes nothing.
  const [publishAsk, setPublishAsk] = useState(false);
  const [publishNote, setPublishNote] = useState('');
  const [publishError, setPublishError] = useState('');
  // The dialog stays open with its note until the release really exists; nothing is published over an unsaved edit (W5).
  const publish = async () => {
    if (publishingRef.current || leavingRef.current) return;
    publishingRef.current = true;
    const note = publishNote.trim();
    setPublishing(true); setPublishError('');
    try {
      if (!(await save())) { setPublishError(t('آخر التعديلات لم تُحفظ، فلم يُنشر شيء. أصلح الحفظ ثم انشر.', 'The latest edits are not saved, so nothing was published. Fix the save, then publish.')); return; }
      const { release } = await api.publish(note);
      setPublishAsk(false); setPublishNote('');
      setToast(t(`نُشر الإصدار ${release.id}. الموقع يعرضه خلال دقيقة.`, `Release ${release.id} is published. The site shows it within a minute.`));
      void site.reload();
    } catch (e) { setPublishError(errorText(isAr, e)); }
    finally { publishingRef.current = false; setPublishing(false); }
  };
  useEffect(() => { if (!toast) return; const h = setTimeout(() => setToast(''), 4000); return () => clearTimeout(h); }, [toast]);

  const openFull = async () => {
    const tab = window.open('about:blank', '_blank');
    try {
      const path = isProject ? `/${lang}/projects/${projectRow?.slug ?? ''}` : meta ? (meta.kind === 'home' ? `/${lang}` : FIXED.includes(meta.kind) ? `/${lang}/${meta.kind}` : meta.kind === 'post' ? `/${lang}/news/${meta.slug}` : `/${lang}/${meta.slug}`) : `/${lang}`;
      const url = await api.previewLink(lang, path);
      if (tab) tab.location.href = url; else window.location.href = url;
    } catch (e) { tab?.close(); setError(errorText(isAr, e)); }
  };

  // ---------------------------------------------------------------- forms context
  const fieldCtx: FieldContext = {
    isAr, api, disabled: !canEdit,
    projects: state.projects.filter((p) => p.site).map((p) => ({ id: p.project_id, name: (isAr ? p.site?.name_ar : p.site?.name_en) || p.project_name })),
    pages: state.pages.filter((p) => p.kind === 'custom' || p.kind === 'landing' || FIXED.includes(p.kind)).map((p) => ({ id: p.id, name: (isAr ? p.title_ar : p.title_en) || p.title_ar || p.slug })),
    posts: state.pages.filter((p) => p.kind === 'post').map((p) => ({ id: p.id, name: (isAr ? p.title_ar : p.title_en) || p.slug })),
    pickMedia: (accept) => new Promise((resolve) => setMedia({ accept, resolve })),
  };
  const current = blocks.find((b) => b.id === selected) ?? null;
  const title = isProject ? (projectRow?.name_ar || state.projects.find((p) => p.project_id === (target as { projectId: string }).projectId)?.project_name || '')
    : meta ? (isAr ? meta.title.ar : meta.title.en) || meta.title.ar || meta.title.en || t('صفحة جديدة', 'New page') : '';
  const saveLabel = { saved: t('محفوظ كمسودة', 'Saved as a draft'), dirty: slugOk ? t('سيُحفظ…', 'Saving soon…') : t('اختر عنوان الصفحة ليُحفظ', 'Set the page address to save'), saving: t('جارٍ الحفظ…', 'Saving…'), error: t('لم يُحفظ', 'Not saved') }[saveState];

  const blocksPanel = (
    <div className="flex flex-col min-h-0 h-full">
      <div className="flex items-center justify-between gap-2 p-3 border-b border-sand/60">
        <h2 className="text-xl font-bold">{t('أقسام الصفحة', 'Page sections')}</h2>
        {canEdit && <Button onClick={() => setAdding(true)}><Plus size={15} />{t('قسم', 'Section')}</Button>}
      </div>
      <div className="flex-1 overflow-y-auto p-3">
        <DndContext sensors={sensors} collisionDetection={closestCenter} onDragEnd={onDragEnd}>
          <SortableContext items={blocks.map((b) => b.id)} strategy={verticalListSortingStrategy}>
            <ul className="grid gap-1.5">{blocks.map((b) => <SortRow key={b.id} block={b} selected={b.id === selected} isAr={isAr} disabled={!canEdit}
              onSelect={() => { setSelected(b.id); setPanel('edit'); }} onToggle={() => patchBlock(b.id, { hidden: !b.hidden })} onCopy={() => copy(b)} onDelete={() => remove(b)} />)}</ul>
          </SortableContext>
        </DndContext>
        {!blocks.length && <p className="text-sm text-(--standard-earth) text-center py-8">{t('الصفحة فارغة. أضف أول قسم.', 'The page is empty. Add its first section.')}</p>}
      </div>
      <button type="button" onClick={() => setPanel('page')} className="m-3 inline-flex items-center justify-center gap-1.5 px-3 py-2 rounded-xl text-sm font-bold bg-white border border-sand hover:bg-sand/20">
        <Settings2 size={15} />{isProject ? t('بيانات صفحة المشروع', 'Project page details') : t('إعدادات الصفحة', 'Page settings')}</button>
    </div>
  );

  const editPanel = current ? (
    <div className="p-4 grid gap-4 content-start">
      <div className="flex items-center justify-between gap-2"><h2 className="font-bold">{isAr ? BLOCKS[current.type].name.ar : BLOCKS[current.type].name.en}</h2>
        <button type="button" className="p-1.5 min-h-11 min-w-11 sm:min-h-10 sm:min-w-10 inline-flex items-center justify-center rounded-lg hover:bg-sand/30" aria-label={t('إغلاق', 'Close')} onClick={() => { setSelected(null); setPanel('blocks'); }}><X size={16} /></button></div>
      <p className="text-sm text-(--standard-earth) -mt-2">{isAr ? BLOCKS[current.type].about.ar : BLOCKS[current.type].about.en}</p>
      {Object.entries(BLOCKS[current.type].fields).map(([key, field]) => <FieldEditor key={`${current.id}-${key}`} field={field} value={current.props[key]} ctx={fieldCtx} onChange={(v) => setProp(current.id, key, v)} />)}
      <div className="grid gap-2 pt-3 border-t border-sand/60">
        <p className="text-base font-bold text-(--standard-earth)">{t('شكل القسم', 'Section look')}</p>
        <div className="flex flex-wrap gap-1.5">{BLOCK_BGS.map((bg) => <button key={bg} type="button" disabled={!canEdit} onClick={() => patchBlock(current.id, { bg: bg === 'default' ? undefined : bg })}
          className={`px-2.5 py-1.5 rounded-lg text-sm font-bold border ${(current.bg ?? 'default') === bg ? 'bg-copper text-white border-copper' : 'bg-white border-sand'}`}>{isAr ? BG_NAMES[bg].ar : BG_NAMES[bg].en}</button>)}</div>
        <div className="flex flex-wrap gap-1.5">{BLOCK_SPACES.map((sp) => <button key={sp} type="button" disabled={!canEdit} onClick={() => patchBlock(current.id, { space: sp === 'md' ? undefined : sp })}
          className={`px-2.5 py-1.5 rounded-lg text-sm font-bold border ${(current.space ?? 'md') === sp ? 'bg-copper text-white border-copper' : 'bg-white border-sand'}`}>{t('مسافة', 'Spacing')}: {isAr ? SPACE_NAMES[sp].ar : SPACE_NAMES[sp].en}</button>)}</div>
      </div>
    </div>
  ) : <p className="p-6 text-sm text-(--standard-earth)">{t('اختر قسمًا من القائمة أو اضغط عليه في المعاينة لتعديله.', 'Choose a section in the list, or click it in the preview, to edit it.')}</p>;

  const bi = (label: string, value: Bi, onChange: (v: Bi) => void, max: number) => (
    <label className="grid gap-1.5 text-base font-bold text-(--standard-earth)">{label}
      <input className={inputClass} aria-label={`${label}: ${t('بالعربية', 'Arabic')}`} dir="rtl" maxLength={max} value={value.ar} disabled={!canEdit} onChange={(e) => onChange({ ...value, ar: e.target.value })} placeholder="العربية" />
      <input className={inputClass} aria-label={`${label}: ${t('بالإنجليزية', 'English')}`} dir="ltr" maxLength={max} value={value.en} disabled={!canEdit} onChange={(e) => onChange({ ...value, en: e.target.value })} placeholder="English" /></label>
  );
  const pagePanel = isProject && projectRow ? (
    <div className="p-4 grid gap-4 content-start">
      <h2 className="font-bold">{t('بيانات صفحة المشروع', 'Project page details')}</h2>
      <label className="grid gap-1.5 text-base font-bold text-(--standard-earth)">{t('عنوان الصفحة', 'Page address')}
        <div className="flex items-center gap-1" dir="ltr"><span className="text-(--standard-earth) text-sm">/projects/</span><input className={inputClass} value={projectRow.slug} disabled={!canEdit} onChange={(e) => updateProject({ slug: e.target.value.toLowerCase().replace(/[^a-z0-9-]/g, '-') })} /></div>
        {!slugValid(projectRow.slug) && <span className="text-brand-earth">{t('حروف إنجليزية صغيرة وأرقام وشرطات فقط.', 'Lower-case Latin letters, digits and hyphens only.')}</span>}</label>
      {bi(t('اسم المشروع على الموقع', 'Project name on the site'), { ar: projectRow.name_ar, en: projectRow.name_en }, (v) => updateProject({ name_ar: v.ar, name_en: v.en }), 120)}
      <label className="grid gap-1.5 text-base font-bold text-(--standard-earth)">{t('وصف المشروع', 'About the project')}
        <textarea className={inputClass} dir="rtl" rows={4} maxLength={3000} value={projectRow.summary_ar} disabled={!canEdit} onChange={(e) => updateProject({ summary_ar: e.target.value })} />
        <textarea className={inputClass} dir="ltr" rows={4} maxLength={3000} value={projectRow.summary_en} disabled={!canEdit} onChange={(e) => updateProject({ summary_en: e.target.value })} /></label>
      <FieldEditor field={{ k: 'media', accept: 'image', label: { ar: 'صورة الغلاف', en: 'Cover photo' } }} value={projectRow.cover_image ?? ''} ctx={fieldCtx} onChange={(v) => updateProject({ cover_image: (v as string) || null })} />
      <FieldEditor field={{ k: 'medias', accept: 'image', max: 40, label: { ar: 'صور المشروع', en: 'Project photos' } }} value={projectRow.gallery} ctx={fieldCtx} onChange={(v) => updateProject({ gallery: v as string[] })} />
      <Choose label={t('عرض الأسعار', 'Prices')} value={projectRow.price_display} disabled={!canEdit} onChange={(v) => updateProject({ price_display: v as ProjectPage['price_display'] })}
        options={[{ value: 'default', label: t('كما في إعدادات الموقع', 'As the site settings say') }, { value: 'unit', label: t('سعر كل وحدة متاحة والنطاق', 'Each available unit\'s price and the range') }, { value: 'range', label: t('النطاق فقط', 'The range only') }, { value: 'hidden', label: t('السعر عند الطلب', 'Price on request') }]} />
      {bi(t('عنوان البحث (Google)', 'Search title (Google)'), { ar: projectRow.seo_title_ar, en: projectRow.seo_title_en }, (v) => updateProject({ seo_title_ar: v.ar, seo_title_en: v.en }), 70)}
      {bi(t('وصف البحث', 'Search description'), { ar: projectRow.seo_description_ar, en: projectRow.seo_description_en }, (v) => updateProject({ seo_description_ar: v.ar, seo_description_en: v.en }), 300)}
      <label className="flex items-center gap-2 text-base font-bold"><input type="checkbox" className="w-4 h-4 accent-copper" checked={projectRow.enabled} disabled={!canEdit} onChange={(e) => updateProject({ enabled: e.target.checked })} />
        {t('ضمن الموقع في النشر القادم', 'On the site from the next release')}</label>
      <button type="button" className="text-base font-bold text-(--standard-earth) text-start" disabled={!canEdit} onClick={() => setBlocks(defaultProjectBlocks())} title={t('يمكنك التراجع عن ذلك', 'You can undo this')}>{t('الرجوع إلى الترتيب الافتراضي', 'Back to the default arrangement')}</button>
    </div>
  ) : meta ? (
    <div className="p-4 grid gap-4 content-start">
      <h2 className="font-bold">{t('إعدادات الصفحة', 'Page settings')}</h2>
      {bi(t('عنوان الصفحة', 'Page title'), meta.title, (v) => updateMeta({ title: v }), 160)}
      {!FIXED.includes(meta.kind) && <label className="grid gap-1.5 text-base font-bold text-(--standard-earth)">{t('عنوان الصفحة في الرابط', 'Page address')}
        <div className="flex items-center gap-1" dir="ltr"><span className="text-(--standard-earth) text-sm">/{lang}/{meta.kind === 'post' ? 'news/' : ''}</span>
          <input className={inputClass} value={meta.slug} disabled={!canEdit} onChange={(e) => updateMeta({ slug: e.target.value.toLowerCase().replace(/[^a-z0-9-]/g, '-') })} /></div>
        {!meta.slug && (meta.title.en || meta.title.ar) && <button type="button" className="text-start text-(--standard-earth)" onClick={() => updateMeta({ slug: slugify(meta.title.en || meta.title.ar) || `page-${Date.now().toString(36)}` })}>{t('اقترح من العنوان', 'Suggest from the title')}</button>}
        {meta.slug && !pageSlugValid(meta.slug) && <span className="text-brand-earth">{t('حروف إنجليزية صغيرة وأرقام وشرطات، وليس عنوانًا يستخدمه الموقع.', 'Lower-case Latin letters, digits and hyphens, and not an address the site already uses.')}</span>}</label>}
      {meta.kind === 'post' && <>
        <FieldEditor field={{ k: 'date', label: { ar: 'تاريخ الخبر', en: 'Date' } }} value={meta.settings.date ?? ''} ctx={fieldCtx} onChange={(v) => updateMeta({ settings: { ...meta.settings, date: String(v || '') || undefined } })} />
        <FieldEditor field={{ k: 'media', accept: 'image', label: { ar: 'صورة الخبر', en: 'Cover photo' } }} value={meta.settings.cover ?? ''} ctx={fieldCtx} onChange={(v) => updateMeta({ settings: { ...meta.settings, cover: String(v || '') || undefined } })} />
        {bi(t('ملخص يظهر في قائمة الأخبار', 'Summary for the news list'), meta.settings.summary ?? { ar: '', en: '' }, (v) => updateMeta({ settings: { ...meta.settings, summary: v } }), 300)}
      </>}
      {meta.kind === 'landing' && <>
        <label className="flex items-center gap-2 text-base font-bold"><input type="checkbox" className="w-4 h-4 accent-copper" checked={meta.settings.hide_nav === true} disabled={!canEdit} onChange={(e) => updateMeta({ settings: { ...meta.settings, hide_nav: e.target.checked || undefined } })} />
          {t('بدون قائمة (الشعار فقط)، وخارج نتائج البحث', 'No menu (logo only), and out of search results')}</label>
        <label className="grid gap-1.5 text-base font-bold text-(--standard-earth)">{t('اسم الحملة (يُسجَّل مع كل طلب)', 'Campaign name (recorded on every request)')}
          <input className={inputClass} dir="ltr" maxLength={60} value={meta.settings.campaign ?? ''} disabled={!canEdit} onChange={(e) => updateMeta({ settings: { ...meta.settings, campaign: e.target.value.replace(/[^A-Za-z0-9_-]/g, '-') || undefined } })} /></label>
        <FieldEditor field={{ k: 'project', label: { ar: 'المشروع الذي تبيعه الصفحة', en: 'The project this page sells' } }} value={meta.settings.project ?? ''} ctx={fieldCtx} onChange={(v) => updateMeta({ settings: { ...meta.settings, project: String(v || '') || undefined } })} />
      </>}
      {bi(t('عنوان البحث (Google)', 'Search title (Google)'), { ar: meta.seo.title_ar, en: meta.seo.title_en }, (v) => updateMeta({ seo: { ...meta.seo, title_ar: v.ar, title_en: v.en } }), 70)}
      {bi(t('وصف البحث', 'Search description'), { ar: meta.seo.description_ar, en: meta.seo.description_en }, (v) => updateMeta({ seo: { ...meta.seo, description_ar: v.ar, description_en: v.en } }), 300)}
      {meta.kind !== 'home' && <label className="flex items-center gap-2 text-base font-bold"><input type="checkbox" className="w-4 h-4 accent-copper" checked={meta.enabled} disabled={!canEdit} onChange={(e) => updateMeta({ enabled: e.target.checked })} />
        {t('ضمن الموقع في النشر القادم', 'On the site from the next release')}</label>}
    </div>
  ) : null;

  const deviceButton = (d: Device, Icon: typeof Smartphone, label: string) => (
    <button key={d} type="button" aria-label={label} aria-pressed={device === d} onClick={() => setDevice(d)} className={`p-1.5 rounded-lg ${device === d ? 'bg-white shadow text-(--standard-earth)' : 'text-(--standard-earth)'}`}><Icon size={16} /></button>
  );
  const Back = isAr ? ArrowRight : ArrowLeft;
  const side = (children: ReactNode) => <aside className="bg-brand-cream border-sand/60 overflow-y-auto min-w-0 min-h-0 h-full">{children}</aside>;

  return (
    // design-allow no-hand-made-popups: the builder is a whole full-screen editing workspace page, not a pop-up; its own pop-ups (Add section, Publish, Media) are the standard Overlay
    <div className="website-builder fixed inset-0 z-[60] bg-sand-light flex flex-col" role="region" aria-label={t('محرر الصفحة', 'Page editor')} dir={isAr ? 'rtl' : 'ltr'}>
      <header className="flex flex-wrap items-center gap-2 px-3 py-2 bg-white border-b border-sand/60">
        <button type="button" className="inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-lg text-base font-bold hover:bg-sand/30" disabled={leaving || publishing} onClick={async () => {
          if (leavingRef.current || publishingRef.current) return;
          leavingRef.current = true; setLeaving(true);
          try { if (await save()) onClose(); } finally { leavingRef.current = false; setLeaving(false); }
        }}><Back size={16} />{t('رجوع', 'Back')}</button>
        <div className="min-w-0 flex-1"><p className="font-bold text-chocolate truncate">{title}</p><p className={`text-sm ${saveState === 'error' ? 'text-brand-earth' : 'text-(--standard-earth)'}`}>{saveState === 'saving' && <Loader2 size={11} className="inline animate-spin me-1" />}{saveLabel}{!canEdit && ` · ${t('للعرض فقط', 'View only')}`}</p></div>
        <div className="flex items-center gap-1">
          <button type="button" className="p-1.5 min-h-11 min-w-11 sm:min-h-10 sm:min-w-10 inline-flex items-center justify-center rounded-lg hover:bg-sand/30 disabled:opacity-30" disabled={!past.length || !canEdit} aria-label={t('تراجع', 'Undo')} onClick={undo}><Undo2 size={16} /></button>
          <button type="button" className="p-1.5 min-h-11 min-w-11 sm:min-h-10 sm:min-w-10 inline-flex items-center justify-center rounded-lg hover:bg-sand/30 disabled:opacity-30" disabled={!future.length || !canEdit} aria-label={t('إعادة', 'Redo')} onClick={redo}><Redo2 size={16} /></button>
        </div>
        <div className="flex items-center gap-0.5 bg-sand/25 rounded-lg p-0.5">
          {(['ar', 'en'] as const).map((l) => <button key={l} type="button" onClick={() => setLang(l)} className={`px-2 py-1 rounded-md text-sm font-bold ${lang === l ? 'bg-white shadow text-(--standard-earth)' : 'text-(--standard-earth)'}`}>{l === 'ar' ? 'ع' : 'EN'}</button>)}
        </div>
        <div className="hidden sm:flex items-center gap-0.5 bg-sand/25 rounded-lg p-0.5">
          {deviceButton('phone', Smartphone, t('جوال', 'Phone'))}{deviceButton('tablet', Tablet, t('جهاز لوحي', 'Tablet'))}{deviceButton('desktop', Monitor, t('شاشة كبيرة', 'Desktop'))}
        </div>
        <Button tone="secondary" onClick={() => void openFull()}><Laptop size={15} />{t('معاينة كاملة', 'Full preview')}</Button>
        <Overlay open={publishAsk} onClose={() => { setPublishAsk(false); setPublishError(''); }} title={t('نشر التعديلات', 'Publish the changes')} closeBlocked={publishing}
          primary={{ label: t('نشر', 'Publish'), onClick: () => publish(), busy: publishing }}
          secondary={{ label: t('إلغاء', 'Cancel'), onClick: () => { setPublishAsk(false); setPublishError(''); } }}>
          {publishError && <p role="alert" className="text-sm text-brand-earth mb-2">{publishError}</p>}
          <TextField label={t('ملاحظة قصيرة عن هذا النشر (اختياري)', 'A short note about this release (optional)')} value={publishNote} onChange={(v) => setPublishNote(v)} maxLength={300} />
        </Overlay>
        {state.can.publish && <Button onClick={() => setPublishAsk(true)} disabled={publishing || leaving}>{publishing ? <Loader2 size={15} className="animate-spin" /> : <Rocket size={15} />}{t('نشر', 'Publish')}</Button>}
      </header>
      {(error || conflict) && <div role="alert" className="flex flex-wrap items-center gap-3 px-4 py-2 bg-brand-cream text-brand-earth text-sm">{error}
        {conflict && <Button tone="secondary" onClick={() => window.location.reload()}>{t('أعد التحميل', 'Reload')}</Button>}
        <button type="button" className="ms-auto" aria-label={t('إغلاق', 'Close')} onClick={() => setError('')}><X size={15} /></button></div>}
      {toast && <div role="status" className="px-4 py-2 bg-sand-light text-charcoal text-base font-bold">{toast}</div>}
      <nav className="lg:hidden flex border-b border-sand/60 bg-white text-sm font-bold">
        {([['blocks', t('الأقسام', 'Sections')], ['preview', t('المعاينة', 'Preview')], ['edit', t('التعديل', 'Edit')], ['page', t('الإعدادات', 'Settings')]] as const).map(([id, label]) =>
          <button key={id} type="button" onClick={() => setPanel(id)} className={`flex-1 py-2.5 border-b-2 ${panel === id ? 'border-copper text-(--standard-earth)' : 'border-transparent text-(--standard-earth)'}`}>{label}</button>)}
      </nav>
      {loading ? <div className="flex-1 grid place-items-center text-(--standard-earth)"><Loader2 className="animate-spin" /></div> : (
        <div className="flex-1 min-h-0 grid grid-cols-[minmax(0,1fr)] grid-rows-[minmax(0,1fr)] lg:grid-cols-[280px_minmax(0,1fr)_380px]">
          <div className={`${panel === 'blocks' ? 'block' : 'hidden'} lg:block min-w-0 min-h-0 border-e border-sand/60`}>{side(blocksPanel)}</div>
          <div ref={frameBox} className={`${panel === 'preview' ? 'flex' : 'hidden'} lg:flex min-w-0 min-h-0 overflow-auto justify-center items-start p-3`}>
            <div style={{ width: DEVICES[device] * scale, height: `calc((100vh - 120px))` }} className="shrink-0">
              <iframe ref={frame} title={t('معاينة', 'Preview')} srcDoc={shown} onLoad={onFrameLoad}
                style={{ width: DEVICES[device], height: `calc((100vh - 120px) / ${scale})`, transform: `scale(${scale})`, transformOrigin: isAr ? 'top right' : 'top left' }}
                className="bg-white rounded-xl shadow-lg border border-sand/60" />
            </div>
          </div>
          <div className={`${panel === 'edit' || panel === 'page' ? 'block' : 'hidden'} lg:block min-w-0 min-h-0 border-s border-sand/60`}>{side(panel === 'page' ? pagePanel : editPanel)}</div>
        </div>
      )}
      <AddBlock open={adding} isAr={isAr} project={isProject} onClose={() => setAdding(false)} onAdd={add} />
      {media && <MediaLibrary api={api} open accept={media.accept} isAr={isAr} canUpload={state.can.upload}
        onClose={() => { media.resolve(null); setMedia(null); }} onPick={(path) => { media.resolve(path); setMedia(null); }} />}
    </div>
  );
}
