import { useCompanyProfile } from '@/lib/companyProfile/client';
import { companyWebsiteUrl } from '@/lib/companyProfile/format';
import { useMemo, useState } from 'react';
import { v4 as uuid } from 'uuid';
import { RefreshCw, SkipForward, Check, AlertTriangle, ArrowRight, ArrowLeft } from 'lucide-react';
import { atTheTop } from '@/lib/atTheTop';
import { useAppStore } from '@/stores/appStore';
import { useApplyViewScope } from '@/hooks/usePermission';
import { normalizeForSearch } from '@/lib/recordSearch';
import { resolveProjectFacts, composeProjectMessage, type ProjectMessageFacts } from '@/lib/projectMessageFacts';
import { detectInputLanguage } from '@/lib/translateLabel';
import { transliterateName } from '@/lib/transliterateName';
import { saveConflictText } from '@/lib/parties/errors';
import type { AppRecord } from '@/types';
import { Button } from '@/components/ui/standard/Button';
import { StatusChip } from '@/components/ui/standard/Chips';
import { TextField, Tick } from '@/components/ui/standard/Field';
import { Num } from '@/components/ui/standard/Num';
import { Overlay } from '@/components/ui/standard/Overlay';
import { EmptyState, LoadingShapes } from '@/components/ui/standard/States';
import { icons } from '@/components/ui/standard/icons';
import { standardDirection } from '@/components/ui/standard/language';
import './chats.css';

/**
 * AI Project Message generator for the chat_templates editor. Flow:
 *   1. Select one or more our_projects records (search across the resolved
 *      facts — name / city / district / unit types / price).
 *   2. Compose one bilingual (ar + en) WhatsApp message PER project,
 *      client-side (deterministic — see composeProjectMessage below).
 *   3. Review each result (edit ar/en, regenerate, skip) and save it as a
 *      chat_templates record (language='both', linked to all_projects via
 *      `project_id`). Nothing is saved without the user pressing Save.
 *
 * All facts are resolved client-side (see projectMessageFacts.ts) so the model
 * never invents data — missing fields show a warning + a "not available"
 * placeholder in the message.
 *
 * Drawn with the design standard: the standard pop-up (full screen on a phone), a labelled search box, tick boxes
 * for the projects, the bodies in standard boxes, one main button per step («توليد» then «حفظ الكل»), and a save
 * the database refused said on its card in plain words (wave 2 lesson 3); nothing is reported saved unless it was.
 */

interface GenItem {
  ourProjectId: string;
  templateId: string;
  allProjectId: string | null;
  name: string;
  facts: ProjectMessageFacts;
  status: 'idle' | 'generating' | 'done' | 'error' | 'saved' | 'skipped' | 'saving';
  bodyAr: string;
  bodyEn: string;
  error?: string;
  /** Why the last save did not go through, in the person's words. */
  saveError?: string;
  /** A save kept on this device, waiting for the connection. */
  queuedNote?: string;
}

const MISSING_LABELS: Record<string, { ar: string; en: string }> = {
  name: { ar: 'اسم المشروع', en: 'Name' },
  city: { ar: 'المدينة', en: 'City' },
  district: { ar: 'الحي', en: 'District' },
  unit_types: { ar: 'أنواع الوحدات', en: 'Unit types' },
  bedrooms: { ar: 'غرف النوم', en: 'Bedrooms' },
  area: { ar: 'المساحة', en: 'Area' },
  bathrooms: { ar: 'دورات المياه', en: 'Bathrooms' },
  min_price: { ar: 'السعر', en: 'Price' },
  link: { ar: 'رابط المشروع', en: 'Project link' },
};

export default function ProjectMessageGeneratorModal({ onClose }: { onClose: () => void }) {
  const isAr = useAppStore((s) => s.language === 'ar');
  const models = useAppStore((s) => s.models);
  const records = useAppStore((s) => s.records);
  const saveRecord = useAppStore((s) => s.saveRecord);

  const ourProjectsModel = useMemo(() => models.find((m) => m.name === 'our_projects'), [models]);
  const chatTemplatesModel = useMemo(() => models.find((m) => m.name === 'chat_templates'), [models]);

  const allOurProjects = ourProjectsModel ? (records[ourProjectsModel.id] ?? []) : [];
  const scopedProjects = useApplyViewScope(ourProjectsModel, allOurProjects);

  const companyWebsite = companyWebsiteUrl(useCompanyProfile());
  // Resolve facts once for every our_projects record on mount. Reused for both
  // the picker's search index AND generation, so we never re-resolve. our_projects
  // is a small curated set, so resolving all up front is cheap.
  const factsByRecord = useMemo(() => {
    const map = new Map<string, ProjectMessageFacts>();
    for (const r of scopedProjects) map.set(r.id, resolveProjectFacts(r, models, records, companyWebsite));
    return map;
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [scopedProjects, models, records, companyWebsite]);

  // Search string per project, built from the resolved facts so it matches the
  // spec's "name / city / district / unit type / price" scope.
  const searchIndex = useMemo(() => {
    const idx = new Map<string, string>();
    for (const r of scopedProjects) {
      const f = factsByRecord.get(r.id);
      const parts = [
        f?.name ?? '',
        f?.city ? `${f.city.ar} ${f.city.en}` : '',
        f?.district ? `${f.district.ar} ${f.district.en}` : '',
        ...(f?.unitTypes ?? []).map((u) => `${u.ar} ${u.en}`),
        f?.minPrice ? `${f.minPrice.ar} ${f.minPrice.en}` : '',
        typeof r.data?.location === 'string' ? r.data.location : '',
      ];
      idx.set(r.id, normalizeForSearch(parts.join(' ')));
    }
    return idx;
  }, [scopedProjects, factsByRecord]);

  const [step, setStep] = useState<'select' | 'review'>('select');
  const [query, setQuery] = useState('');
  const [selectedIds, setSelectedIds] = useState<string[]>([]);
  const [items, setItems] = useState<GenItem[]>([]);

  const results = useMemo(() => {
    const q = normalizeForSearch(query.trim());
    if (!q) return scopedProjects;
    return scopedProjects.filter((r) => (searchIndex.get(r.id) ?? '').includes(q));
  }, [query, scopedProjects, searchIndex]);

  const toggle = (id: string) =>
    setSelectedIds((prev) => (prev.includes(id) ? prev.filter((x) => x !== id) : [...prev, id]));

  const nameOf = (r: AppRecord): string => {
    const f = factsByRecord.get(r.id);
    return f?.name || (typeof r.data?.project_name === 'string' ? r.data.project_name : null) || (isAr ? '(بدون اسم)' : '(no name)');
  };

  // ── Composition ──────────────────────────────────────────────────────
  // The message body is deterministic (no AI prose). The ONE async step is
  // translating the Arabic project name to English for the English body
  // (cached + dedup'd by translateLabel; non-Arabic names like "178" pass
  // through; falls back to the Arabic name if the translate API is down).
  const resolveNameEn = async (name: string | null): Promise<string | null> => {
    if (!name || detectInputLanguage(name) !== 'ar') return name;
    try {
      return await transliterateName(name); // phonetic, not a meaning translation
    } catch {
      return name; // graceful — keep the Arabic name in the EN body
    }
  };

  // Re-compose one project (also used by Regenerate); discards manual edits.
  const generateOne = async (ourProjectId: string) => {
    const facts = factsByRecord.get(ourProjectId);
    if (!facts) return;
    setItems((prev) => prev.map((i) => (i.ourProjectId === ourProjectId ? { ...i, status: 'generating', error: undefined } : i)));
    const nameEn = await resolveNameEn(facts.name);
    const { body_ar, body_en } = composeProjectMessage(facts, { nameEn });
    setItems((prev) => prev.map((i) => (i.ourProjectId === ourProjectId ? { ...i, status: 'done', bodyAr: body_ar, bodyEn: body_en } : i)));
  };

  const startReview = () => {
    const its: GenItem[] = selectedIds.map((id) => {
      const facts = factsByRecord.get(id)!;
      return {
        ourProjectId: id,
        allProjectId: facts.allProjectId,
        name: facts.name || (isAr ? '(بدون اسم)' : '(no name)'),
        facts,
        status: 'generating' as const,
        bodyAr: '',
        bodyEn: '',
        // One id per project for this review, so a retried save never makes a second template.
        templateId: uuid(),
      };
    });
    setItems(its);
    setStep('review');
    void Promise.allSettled(its.map((it) => generateOne(it.ourProjectId)));
  };

  const saveItem = async (ourProjectId: string) => {
    const it = items.find((i) => i.ourProjectId === ourProjectId);
    if (!it) return;
    const setSaveError = (saveError: string | undefined, status: GenItem['status'] = 'done') =>
      setItems((prev) => prev.map((i) => (i.ourProjectId === ourProjectId ? { ...i, status, saveError } : i)));
    if (!chatTemplatesModel) {
      setSaveError(isAr ? 'نموذج القوالب غير متوفر' : 'Templates model unavailable');
      return;
    }
    if (!it.bodyAr.trim() && !it.bodyEn.trim()) {
      setSaveError(isAr ? 'الرسالة فارغة' : 'Message is empty');
      return;
    }
    const now = new Date().toISOString();
    const record: AppRecord = {
      id: it.templateId,
      model_id: chatTemplatesModel.id,
      data: {
        name: it.name,
        category: 'project',
        language: 'both',
        tags: ['project'],
        body_ar: it.bodyAr,
        body_en: it.bodyEn,
        media_kind: '',
        media_file_id: null,
        media_mime: null,
        media_size: null,
        media_filename: null,
        // Link the template to the master all_projects record (per spec).
        project_id: it.allProjectId,
        // Every image saved on the project — sent as its own WhatsApp image
        // message after the text when this template is used.
        project_image_file_ids: it.facts.imageFileIds,
      },
      created_at: now,
      updated_at: now,
    };
    setSaveError(undefined, 'saving');
    try {
      const result = await saveRecord(record);
      // Only a saved template is reported saved: a refusal says why, a queued one says it waits.
      if (result.status === 'conflict') {
        setSaveError(saveConflictText(result, isAr));
        return;
      }
      // Kept on this device and sent when the connection is back: the card says so instead of «محفوظ».
      const queued = result.status === 'queued'
        ? (isAr ? 'حُفظ على هذا الجهاز ويُرسل عند عودة الاتصال' : 'Saved on this device; it is sent when the connection is back')
        : undefined;
      // The card's «محفوظ» chip is the result (P5.5); no message over the screen.
      setItems((prev) => prev.map((i) => (i.ourProjectId === ourProjectId ? { ...i, status: 'saved', saveError: undefined, queuedNote: queued } : i)));
    } catch (err) {
      setSaveError(saveConflictText({ message: err instanceof Error ? err.message : String(err) }, isAr));
    }
  };

  const saveAll = async () => {
    const savable = items.filter((i) => i.status === 'done');
    for (const it of savable) {
      // eslint-disable-next-line no-await-in-loop
      await saveItem(it.ourProjectId);
    }
  };

  const skipItem = (ourProjectId: string) =>
    setItems((prev) => prev.map((i) => (i.ourProjectId === ourProjectId ? { ...i, status: 'skipped' } : i)));

  const editBody = (ourProjectId: string, lang: 'ar' | 'en', value: string) =>
    setItems((prev) =>
      prev.map((i) =>
        i.ourProjectId === ourProjectId ? { ...i, ...(lang === 'ar' ? { bodyAr: value } : { bodyEn: value }) } : i,
      ),
    );

  const BackIcon = isAr ? ArrowRight : ArrowLeft;
  const savedCount = items.filter((i) => i.status === 'saved').length;
  const pendingSavable = items.filter((i) => i.status === 'done').length;
  const language = isAr ? 'ar' : 'en';

  const selectStep = (
    <div key="select" ref={atTheTop} className="chats-form" dir={standardDirection(language)}>
      <p className="chats-form__note">{isAr ? 'اختر مشروعًا أو أكثر من «مشاريعنا»' : 'Pick one or more projects from Our Projects'}</p>
      <TextField
        label={isAr ? 'بحث في المشاريع' : 'Search projects'}
        type="search"
        value={query}
        onChange={setQuery}
        hint={isAr ? 'بالاسم أو المدينة أو الحي أو السعر' : 'By name, city, district or price'}
        autoComplete="off"
        dir="auto"
      />
      {!ourProjectsModel ? (
        <EmptyState icon={icons.projects} message={isAr ? 'نموذج «مشاريعنا» غير متوفر' : 'Our Projects model unavailable'} />
      ) : results.length === 0 ? (
        <EmptyState
          icon={icons.projects}
          message={scopedProjects.length === 0 ? (isAr ? 'لا توجد مشاريع' : 'No projects') : (isAr ? 'لا توجد نتائج' : 'No matches')}
          action={query ? { label: isAr ? 'مسح البحث' : 'Clear search', onClick: () => setQuery('') } : undefined}
        />
      ) : (
        <ul className="chats-picklist">
          {results.map((r) => {
            const f = factsByRecord.get(r.id);
            const sub = [f?.city ? (isAr ? f.city.ar : f.city.en) : null, f?.district ? (isAr ? f.district.ar : f.district.en) : null, f?.minPrice ? (isAr ? f.minPrice.ar : f.minPrice.en) : null]
              .filter(Boolean)
              .join(' · ');
            const missing = f?.missing.length ?? 0;
            return (
              <li key={r.id} className="chats-picklist__row">
                <Tick
                  label={nameOf(r)}
                  description={[sub, missing > 0 ? (isAr ? `${missing} حقول غير متوفرة` : `${missing} fields missing`) : ''].filter(Boolean).join(' · ') || undefined}
                  checked={selectedIds.includes(r.id)}
                  onChange={() => toggle(r.id)}
                />
              </li>
            );
          })}
        </ul>
      )}
      <p className="chats-form__note" role="status"><Num>{isAr ? `${selectedIds.length} محدد` : `${selectedIds.length} selected`}</Num></p>
    </div>
  );

  const reviewStep = (
    <div key="review" ref={atTheTop} className="chats-form" dir={standardDirection(language)}>
      <div className="chats-form__bar">
        <Button tone="quiet" icon={<BackIcon />} onClick={() => setStep('select')}>{isAr ? 'تعديل الاختيار' : 'Change selection'}</Button>
        {savedCount > 0 && <StatusChip tone="success"><Num>{isAr ? `${savedCount} محفوظ` : `${savedCount} saved`}</Num></StatusChip>}
      </div>
      <p className="chats-form__note">{isAr ? 'راجع كل رسالة قبل الحفظ' : 'Review each message before saving'}</p>
      {items.map((it) => (
        <ReviewCard
          key={it.ourProjectId}
          item={it}
          isAr={isAr}
          onRegenerate={() => generateOne(it.ourProjectId)}
          onSave={() => saveItem(it.ourProjectId)}
          onSkip={() => skipItem(it.ourProjectId)}
          onEdit={(lang, v) => editBody(it.ourProjectId, lang, v)}
        />
      ))}
    </div>
  );

  return (
    <Overlay
      open
      onClose={onClose}
      title={isAr ? 'توليد رسائل المشاريع' : 'Generate project messages'}
      phonePresentation="full-screen"
      primary={step === 'select'
        ? {
          label: isAr ? `توليد (${selectedIds.length})` : `Generate (${selectedIds.length})`,
          disabledReason: selectedIds.length === 0 ? (isAr ? 'اختر مشروعًا واحدًا على الأقل' : 'Pick at least one project') : undefined,
          onClick: startReview,
        }
        : pendingSavable > 0
          ? { label: isAr ? `حفظ الكل (${pendingSavable})` : `Save all (${pendingSavable})`, onClick: saveAll }
          : { label: isAr ? 'تم' : 'Done', onClick: onClose }}
      secondary={step === 'select'
        ? { label: isAr ? 'إلغاء' : 'Cancel', onClick: onClose }
        : pendingSavable > 0 ? { label: isAr ? 'تم' : 'Done', onClick: onClose } : undefined}
    >
      {step === 'select' ? selectStep : reviewStep}
    </Overlay>
  );
}

// ── Per-project review card ───────────────────────────────────────────

function ReviewCard({
  item,
  isAr,
  onRegenerate,
  onSave,
  onSkip,
  onEdit,
}: {
  item: GenItem;
  isAr: boolean;
  onRegenerate: () => void;
  onSave: () => void | Promise<void>;
  onSkip: () => void;
  onEdit: (lang: 'ar' | 'en', value: string) => void;
}) {
  const saved = item.status === 'saved';
  const skipped = item.status === 'skipped';
  const generating = item.status === 'generating';
  const saving = item.status === 'saving';

  return (
    <section className={`chats-card${skipped ? ' chats-card--muted' : ''}`} aria-label={item.name}>
      <div className="chats-card__head">
        <h3 className="chats-card__title" dir="auto">{item.name}</h3>
        {saved && <StatusChip tone="success"><Check aria-hidden="true" className="chats-chip-icon" />{isAr ? 'محفوظ' : 'Saved'}</StatusChip>}
        {skipped && <StatusChip tone="quiet">{isAr ? 'تم التخطي' : 'Skipped'}</StatusChip>}
      </div>

      {/* Missing-field warning */}
      {item.facts.missing.length > 0 && (
        <p className="chats-note chats-note--sand">
          <AlertTriangle aria-hidden="true" className="chats-note__icon" />
          <span>
            {isAr ? 'حقول غير متوفرة (ستظهر «غير متوفر»): ' : 'Missing (shown as “Not available”): '}
            {item.facts.missing.map((k) => (isAr ? MISSING_LABELS[k]?.ar : MISSING_LABELS[k]?.en) ?? k).join(isAr ? '، ' : ', ')}
          </span>
        </p>
      )}

      {generating ? (
        <LoadingShapes variant="form" label={isAr ? 'جارٍ التوليد…' : 'Generating…'} rows={2} />
      ) : item.status === 'error' ? (
        <p className="chats-note chats-note--danger" role="alert">{item.error ?? (isAr ? 'فشل التوليد' : 'Generation failed')}</p>
      ) : (
        <div className="chats-card__bodies">
          <TextField label={isAr ? 'النص العربي' : 'Arabic'} value={item.bodyAr} onChange={(v) => onEdit('ar', v)} textarea rows={8} dir="rtl" disabled={saved || skipped} />
          <TextField label={isAr ? 'النص الإنجليزي' : 'English'} value={item.bodyEn} onChange={(v) => onEdit('en', v)} textarea rows={8} dir="ltr" disabled={saved || skipped} />
        </div>
      )}

      {item.saveError && <p className="chats-note chats-note--danger" role="alert">{item.saveError}</p>}
      {item.queuedNote && <p className="chats-note chats-note--quiet" role="status">{item.queuedNote}</p>}

      {/* Per-card actions */}
      {!saved && !skipped && (
        <div className="chats-card__actions">
          <Button tone="quiet" icon={<RefreshCw />} onClick={onRegenerate} disabled={generating || saving}>{isAr ? 'إعادة التوليد' : 'Regenerate'}</Button>
          <Button tone="quiet" icon={<SkipForward />} onClick={onSkip} disabled={generating || saving}>{isAr ? 'تخطٍ' : 'Skip'}</Button>
          <Button
            tone="secondary"
            busy={saving}
            onClick={onSave}
            disabledReason={!generating && item.status !== 'error' && !item.bodyAr.trim() && !item.bodyEn.trim() ? (isAr ? 'الرسالة فارغة' : 'Message is empty') : undefined}
            disabled={generating || item.status === 'error'}
          >
            {isAr ? 'حفظ' : 'Save'}
          </Button>
        </div>
      )}
    </section>
  );
}
