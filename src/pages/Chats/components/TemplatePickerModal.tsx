import { useMemo, useState } from 'react';
import {
  ArrowLeft, ArrowRight, Image as ImageIcon, Video, Mic, FileText, MessageSquare, Plus, Building2, UserRound, X,
} from 'lucide-react';
import { v4 as uuid } from 'uuid';
import { atTheTop } from '@/lib/atTheTop';
import { useAppStore } from '@/stores/appStore';
import { uploadFile } from '@/lib/haberchat/client';
import { resolveTemplateCategory, templateCategoryLabel, type TemplateCategory } from '@/lib/chatTemplates';
import { saveConflictText } from '@/lib/parties/errors';
import type { AppRecord } from '@/types';
import { Button, IconButton } from '@/components/ui/standard/Button';
import { ChoiceButtons } from '@/components/ui/standard/ChoiceButtons';
import { FilterChip, StatusChip } from '@/components/ui/standard/Chips';
import { FailureBanner } from '@/components/ui/standard/FailureBanner';
import { ChoiceCards, StandardForm, TextField, useStandardForm } from '@/components/ui/standard/Field';
import { FileAdder } from '@/components/ui/standard/FileAdder';
import { Num } from '@/components/ui/standard/Num';
import { Overlay } from '@/components/ui/standard/Overlay';
import { EmptyState } from '@/components/ui/standard/States';
import { icons } from '@/components/ui/standard/icons';
import { standardDirection } from '@/components/ui/standard/language';
import { fileSize } from './chatFormat';
import FileName, { fileKindWords } from './FileName';
import './chats.css';

/**
 * Every image a template sends as its own WhatsApp image message after the
 * text. Two sources, merged:
 *   • `project_image_file_ids` — CRM `files` ids of the linked project's
 *     gallery (project templates).
 *   • `images[].public_url` — the AI-cleaned listing photos (listing
 *     templates; written on Approve, so drafts contribute nothing).
 * `sendProjectImageMessages` accepts both shapes (file id or raw URL).
 */
function templateImageSends(d: Record<string, unknown>): string[] {
  const projectIds = Array.isArray(d.project_image_file_ids)
    ? (d.project_image_file_ids as unknown[]).filter(
        (x): x is string => typeof x === 'string' && x.length > 0,
      )
    : [];
  const listingUrls = Array.isArray(d.images)
    ? (d.images as Array<{ public_url?: unknown } | null>)
        .map((im) => im?.public_url)
        .filter((u): u is string => typeof u === 'string' && u.length > 0)
    : [];
  // Curated sendable videos (data.videos — seeded on listing Approve, editable
  // like images). The fan-out classifies by mime, so these send as videos.
  const videoUrls = Array.isArray(d.videos)
    ? (d.videos as Array<{ public_url?: unknown } | null>)
        .map((v) => v?.public_url)
        .filter((u): u is string => typeof u === 'string' && u.length > 0)
    : [];
  return [...projectIds, ...listingUrls, ...videoUrls];
}

const MAX_TEMPLATE_FILE = 10 * 1024 * 1024;
const ACCEPT = 'image/*,video/*,audio/*,.pdf,.docx,.xlsx,.pptx,.zip,.txt';

const TEXT = {
  ar: {
    pick: 'اختر قالبًا',
    create: 'قالب جديد',
    add: 'إضافة قالب جديد',
    category: 'نوع القالب',
    all: 'الكل',
    search: 'ابحث في القوالب',
    languages: 'لغة القالب',
    allLanguages: 'كل اللغات',
    arabic: 'العربية',
    english: 'الإنجليزية',
    both: 'الاثنان',
    tags: 'الوسوم',
    allTags: 'كل الوسوم',
    none: 'لا توجد قوالب بعد.',
    noMatches: 'لا توجد نتائج',
    unnamed: '(بدون اسم)',
    twoLanguages: 'لغتان',
    images: (n: number) => `${n} صور`,
    chooseLanguage: 'اختر اللغة المراد إدراجها:',
    back: 'رجوع',
    name: 'اسم القالب',
    nameHint: 'مثال: ترحيب بعميل جديد',
    nameError: 'الاسم مطلوب',
    language: 'اللغة',
    bodyAr: 'النص العربي',
    bodyEn: 'النص الإنجليزي',
    bodyRequired: 'يجب إدخال نص أو مرفق على الأقل',
    attachment: 'المرفق (اختياري)',
    attachmentHint: 'صورة أو فيديو أو صوت أو مستند · حتى 10 ميغابايت',
    uploading: 'جارٍ الرفع…',
    tooBig: 'حجم الملف أكبر من 10 ميغابايت',
    uploadFailed: 'لم يُرفع الملف. تحقّق من الاتصال ثم أعد المحاولة.',
    remove: 'إزالة المرفق',
    attachmentFallback: 'مرفق',
    save: 'حفظ القالب',
    queued: 'لم يُحفظ القالب بعد؛ سيُحفظ عند عودة الاتصال. أعد المحاولة لاحقاً.',
    projectHint: 'مشاريع، أسعار، مواقع، بروشورات',
    contactHint: 'ترحيب، متابعة، تذكير بالمواعيد',
  },
  en: {
    pick: 'Pick a template',
    create: 'New template',
    add: 'Create new template',
    category: 'Template type',
    all: 'All',
    search: 'Search templates',
    languages: 'Template language',
    allLanguages: 'All',
    arabic: 'Arabic',
    english: 'English',
    both: 'Both',
    tags: 'Tags',
    allTags: 'All tags',
    none: 'No templates yet.',
    noMatches: 'No matches',
    unnamed: '(unnamed)',
    twoLanguages: 'AR · EN',
    images: (n: number) => `${n} images`,
    chooseLanguage: 'Choose the language to insert:',
    back: 'Back',
    name: 'Template name',
    nameHint: 'e.g. New client welcome',
    nameError: 'Name is required',
    language: 'Language',
    bodyAr: 'Arabic body',
    bodyEn: 'English body',
    bodyRequired: 'Add at least a body or an attachment',
    attachment: 'Attachment (optional)',
    attachmentHint: 'Image, video, audio or document · up to 10 MB',
    uploading: 'Uploading…',
    tooBig: 'File is larger than 10 MB',
    uploadFailed: 'The file was not uploaded. Check the connection and try again.',
    remove: 'Remove attachment',
    attachmentFallback: 'Attachment',
    save: 'Save template',
    queued: 'The template is not saved yet; it saves when the connection is back. Try again later.',
    projectHint: 'Projects, prices, locations, brochures',
    contactHint: 'Greetings, follow-ups, reminders',
  },
} as const;

/** A template's attachment kind in words (W5: never the stored key). */
function mediaKindLabel(kind: string, isAr: boolean) {
  const words: Record<string, [string, string]> = {
    image: ['صورة', 'Image'], video: ['فيديو', 'Video'], audio: ['صوت', 'Audio'], document: ['مستند', 'Document'],
  };
  const entry = words[kind] ?? ['مرفق', 'Attachment'];
  return isAr ? entry[0] : entry[1];
}

function mediaIcon(kind: string | null | undefined) {
  return kind === 'image' ? ImageIcon : kind === 'video' ? Video : kind === 'audio' ? Mic : FileText;
}

/**
 * Template picker shown from the Composer. Lists every chat template
 * the user has created, filters by classification (project / contact
 * messages) / language / tag / search, and on click calls `onPick` with
 * the chosen body + media info so the Composer can populate itself
 * (user can then edit before sending).
 *
 * Also hosts an inline "new template" form so a template can be created
 * without leaving the chat — the saved record lands in the store and is
 * immediately pickable from the same list.
 *
 * No "send directly" option — always stages into the composer so the
 * user sees exactly what's about to go out.
 *
 * Drawn with the design standard: the standard pop-up (full screen on a phone), filter chips (P8.2), a labelled
 * search box, choice cards and buttons instead of a dropdown (P7.3, P4.1), the standard file adder (P9.2), and a
 * refusal in a banner inside the pop-up (P5.3).
 */
export default function TemplatePickerModal({
  onPick,
  onClose,
  currentLanguage,
}: {
  onPick: (input: {
    body: string;
    mediaFileId: string | null;
    mediaMime: string | null;
    mediaSize: number | null;
    mediaFilename: string | null;
    mediaKind: string | null;
    /** Images sent as their own image messages after the text. Mixed list:
     *  CRM file ids (project templates' gallery) and/or public URLs (listing
     *  templates' cleaned photos) — `sendProjectImageMessages` handles both. */
    imageFileIds: string[];
    /** all_projects (master) id when this is a PROJECT template — carried so the
     *  sent bubble gets finder-style action buttons. Null for non-project templates. */
    projectId: string | null;
  }) => void;
  onClose: () => void;
  /** Current UI language — used to pick which body (ar/en) to insert. */
  currentLanguage: 'ar' | 'en';
}) {
  const isAr = currentLanguage === 'ar';
  const t = TEXT[currentLanguage];
  const models = useAppStore((s) => s.models);
  const records = useAppStore((s) => s.records);
  const saveRecord = useAppStore((s) => s.saveRecord);
  const form = useStandardForm();

  const templatesModel = useMemo(() => models.find((m) => m.name === 'chat_templates'), [models]);
  const templates = useMemo(() => (templatesModel ? (records[templatesModel.id] ?? []) : []), [templatesModel, records]);

  const [view, setView] = useState<'list' | 'create'>('list');
  const [search, setSearch] = useState('');
  const [categoryFilter, setCategoryFilter] = useState<'all' | TemplateCategory>('all');
  const [tagFilter, setTagFilter] = useState<string | null>(null);
  const [langFilter, setLangFilter] = useState<'all' | 'ar' | 'en' | 'both'>('all');
  // When a template has BOTH ar + en bodies, picking it first asks which
  // language to insert (this row id expands to a language chooser).
  const [langChoiceId, setLangChoiceId] = useState<string | null>(null);

  // ── Inline create form state ────────────────────────────────────────────
  const [newName, setNewName] = useState('');
  const [newCategory, setNewCategory] = useState<TemplateCategory>('contact');
  const [newLanguage, setNewLanguage] = useState('ar');
  const [newBodyAr, setNewBodyAr] = useState('');
  const [newBodyEn, setNewBodyEn] = useState('');
  const [newMedia, setNewMedia] = useState<{
    fileId: string; mime: string | null; size: number | null; filename: string | null; kind: string;
  } | null>(null);
  const [uploading, setUploading] = useState(false);
  const [saving, setSaving] = useState(false);
  const [bodyError, setBodyError] = useState<string>();
  const [fileError, setFileError] = useState<string>();
  const [failure, setFailure] = useState<{ message: string; attempt: number } | null>(null);
  const fail = (message: string) => setFailure((current) => ({ message, attempt: (current?.attempt ?? 0) + 1 }));

  const openCreate = () => {
    // Default the new template's classification to the active tab so
    // "filter to project → create" pre-selects Project messages.
    setNewCategory(categoryFilter === 'project' ? 'project' : 'contact');
    setFailure(null);
    setView('create');
  };

  // Derive the tag universe so we can render a filter row.
  const allTags = useMemo(() => {
    const set = new Set<string>();
    for (const tpl of templates) {
      const tags = (tpl.data as Record<string, unknown>).tags;
      if (Array.isArray(tags)) for (const tag of tags as string[]) if (tag) set.add(tag);
    }
    return [...set].sort();
  }, [templates]);

  const visible = useMemo(() => {
    const q = search.trim().toLowerCase();
    return templates.filter((tpl) => {
      const d = tpl.data as Record<string, unknown>;
      const name = (d.name as string | null) ?? '';
      const lang = (d.language as string | null) ?? '';
      const bodyAr = (d.body_ar as string | null) ?? '';
      const bodyEn = (d.body_en as string | null) ?? '';
      const tags = Array.isArray(d.tags) ? (d.tags as string[]) : [];

      if (categoryFilter !== 'all' && resolveTemplateCategory(d) !== categoryFilter) return false;
      if (langFilter !== 'all' && lang !== langFilter && lang !== 'both') return false;
      if (tagFilter && !tags.includes(tagFilter)) return false;
      if (!q) return true;
      return (
        name.toLowerCase().includes(q) ||
        bodyAr.toLowerCase().includes(q) ||
        bodyEn.toLowerCase().includes(q) ||
        tags.some((tag) => tag.toLowerCase().includes(q))
      );
    });
  }, [templates, search, categoryFilter, tagFilter, langFilter]);

  // Emit the pick with a specific body (media carried along).
  const pickWithBody = (tpl: AppRecord, body: string) => {
    const d = tpl.data as Record<string, unknown>;
    onPick({
      body,
      mediaFileId: (d.media_file_id as string | null) || null,
      mediaMime: (d.media_mime as string | null) || null,
      mediaSize: typeof d.media_size === 'number' ? (d.media_size as number) : null,
      mediaFilename: (d.media_filename as string | null) || null,
      mediaKind: (d.media_kind as string | null) || null,
      imageFileIds: templateImageSends(d),
      projectId: (d.project_id as string | null) || null,
    });
  };

  const handlePick = (tpl: AppRecord) => {
    const d = tpl.data as Record<string, unknown>;
    const ar = ((d.body_ar as string | null) ?? '').trim();
    const en = ((d.body_en as string | null) ?? '').trim();
    // Both languages present → ask which one to insert (the row expands to a
    // language chooser). Single-language templates insert directly.
    if (ar && en) {
      setLangChoiceId(tpl.id);
      return;
    }
    pickWithBody(tpl, ar || en);
  };

  // ── Inline create handlers ──────────────────────────────────────────────
  const handleFilePicked = async (files: File[]) => {
    const f = files[0];
    if (!f) return;
    if (f.size > MAX_TEMPLATE_FILE) {
      setFileError(t.tooBig);
      return;
    }
    setFileError(undefined);
    setUploading(true);
    try {
      // Same posture as ChatTemplateFormPage: upload to Haberchat once at
      // template-save time; the file id is reused on every future send.
      const uploaded = await uploadFile(f);
      setNewMedia({
        fileId: uploaded.fileId,
        mime: uploaded.mime ?? f.type,
        size: uploaded.size ?? f.size,
        filename: uploaded.filename ?? f.name,
        kind:
          f.type.startsWith('image/') ? 'image'
          : f.type.startsWith('video/') ? 'video'
          : f.type.startsWith('audio/') ? 'audio'
          : 'document',
      });
      setBodyError(undefined);
    } catch (err) {
      console.error('[template picker] upload failed:', err);
      setFileError(t.uploadFailed);
    } finally {
      setUploading(false);
    }
  };

  /** True when the template was created; false when a box or the save stopped it. */
  const handleCreate = async (): Promise<boolean> => {
    if (!templatesModel || saving) return false;
    const boxesValid = form.check();
    const noContent = !newBodyAr.trim() && !newBodyEn.trim() && !newMedia;
    setBodyError(noContent ? t.bodyRequired : undefined);
    if (!boxesValid || noContent) return false;
    setSaving(true);
    try {
      const now = new Date().toISOString();
      const record: AppRecord = {
        id: uuid(),
        model_id: templatesModel.id,
        data: {
          name: newName.trim(),
          category: newCategory,
          language: newLanguage,
          tags: [],
          body_ar: newBodyAr,
          body_en: newBodyEn,
          media_kind: newMedia?.kind ?? '',
          media_file_id: newMedia?.fileId ?? null,
          media_mime: newMedia?.mime ?? null,
          media_size: newMedia?.size ?? null,
          media_filename: newMedia?.filename ?? null,
        },
        created_at: now,
        updated_at: now,
      };
      const result = await saveRecord(record);
      if (result.status !== 'saved') {
        // Not saved: the form stays as typed and says why (a refusal) or that it waits (no connection).
        fail(result.status === 'conflict' ? saveConflictText(result, isAr) : t.queued);
        return false;
      }
      setFailure(null);
      // Back to the list — the new record is already in the store, and the
      // active tab follows its classification so it's visible right away.
      setCategoryFilter(newCategory);
      setSearch('');
      setTagFilter(null);
      setLangFilter('all');
      setNewName('');
      setNewBodyAr('');
      setNewBodyEn('');
      setNewMedia(null);
      setView('list');
      return true;
    } catch (err) {
      fail(saveConflictText({ message: err instanceof Error ? err.message : String(err) }, isAr));
      return false;
    } finally {
      setSaving(false);
    }
  };

  const Back = isAr ? ArrowRight : ArrowLeft;
  const NewMediaIcon = mediaIcon(newMedia?.kind);
  const languageOptions = [
    { value: 'ar', label: t.arabic },
    { value: 'en', label: t.english },
    { value: 'both', label: t.both },
  ];

  const createView = (
    <StandardForm form={form} className="chats-form" onSubmit={() => { void handleCreate(); }}>
      <div ref={atTheTop} className="chats-form" dir={standardDirection(currentLanguage)}>
        <div>
          <Button tone="quiet" icon={<Back />} onClick={() => { if (!saving) setView('list'); }}>{t.back}</Button>
        </div>
        {failure && (
          <FailureBanner
            message={failure.message}
            attempt={failure.attempt}
            onRetry={async () => { if (!await handleCreate()) throw new Error(failure.message); }}
            onClose={() => setFailure(null)}
          />
        )}
        <ChoiceCards
          label={t.category}
          options={(['project', 'contact'] as const).map((c) => ({
            value: c,
            label: templateCategoryLabel(c, isAr),
            description: c === 'project' ? t.projectHint : t.contactHint,
          }))}
          value={newCategory}
          onChange={(value) => setNewCategory(value as TemplateCategory)}
        />
        <TextField
          label={t.name}
          value={newName}
          onChange={setNewName}
          hint={t.nameHint}
          validate={(value) => (value.trim() ? undefined : t.nameError)}
          required
          dir="auto"
        />
        <div className="chats-form__group">
          <span className="chats-form__label">{t.language}</span>
          <ChoiceButtons label={t.language} options={languageOptions} value={newLanguage} onChange={setNewLanguage} />
        </div>
        {(newLanguage === 'ar' || newLanguage === 'both') && (
          <TextField label={t.bodyAr} value={newBodyAr} onChange={(value) => { setNewBodyAr(value); setBodyError(undefined); }} textarea rows={4} dir="rtl" />
        )}
        {(newLanguage === 'en' || newLanguage === 'both') && (
          <TextField label={t.bodyEn} value={newBodyEn} onChange={(value) => { setNewBodyEn(value); setBodyError(undefined); }} textarea rows={4} dir="ltr" />
        )}
        {bodyError && <p className="standard-field__error" role="alert">{bodyError}</p>}

        <div className="chats-form__group">
          <span className="chats-form__label">{t.attachment}</span>
          {newMedia ? (
            <div className="chats-file">
              <span className="chats-file__icon" aria-hidden="true"><NewMediaIcon /></span>
              <span className="chats-file__copy">
                <span className="chats-file__name"><FileName name={newMedia.filename ?? t.attachmentFallback} /></span>
                <span className="chats-file__meta">{fileKindWords(newMedia.kind, newMedia.mime, isAr)} · <Num>{fileSize(newMedia.size, currentLanguage)}</Num></span>
              </span>
              <IconButton label={t.remove} icon={<X />} onClick={() => setNewMedia(null)} />
            </div>
          ) : uploading ? (
            <p className="chats-form__note" role="status">{t.uploading}</p>
          ) : (
            <FileAdder onAdd={(files) => { void handleFilePicked(files); }} accept={ACCEPT} hint={t.attachmentHint} label={t.attachment} />
          )}
          {fileError && <p className="standard-field__error" role="alert">{fileError}</p>}
        </div>
      </div>
    </StandardForm>
  );

  const listView = (
    <div ref={atTheTop} className="chats-form" dir={standardDirection(currentLanguage)}>
      <div>
        <Button tone="secondary" icon={<Plus />} onClick={openCreate}>{t.add}</Button>
      </div>
      <div className="chats-chip-row" role="group" aria-label={t.category}>
        {(['all', 'project', 'contact'] as const).map((c) => (
          <FilterChip key={c} pressed={categoryFilter === c} onChange={() => setCategoryFilter(c)}>
            {c === 'all' ? t.all : templateCategoryLabel(c, isAr)}
          </FilterChip>
        ))}
      </div>
      <TextField label={t.search} type="search" value={search} onChange={setSearch} autoComplete="off" />
      <div className="chats-chip-row" role="group" aria-label={t.languages}>
        {(['all', 'ar', 'en', 'both'] as const).map((l) => (
          <FilterChip key={l} pressed={langFilter === l} onChange={() => setLangFilter(l)}>
            {l === 'all' ? t.allLanguages : l === 'ar' ? t.arabic : l === 'en' ? t.english : t.both}
          </FilterChip>
        ))}
      </div>
      {allTags.length > 0 && (
        <div className="chats-chip-row" role="group" aria-label={t.tags}>
          <FilterChip pressed={tagFilter === null} onChange={() => setTagFilter(null)}>{t.allTags}</FilterChip>
          {allTags.map((tag) => (
            <FilterChip key={tag} pressed={tagFilter === tag} onChange={() => setTagFilter(tag)}>{tag}</FilterChip>
          ))}
        </div>
      )}

      {visible.length === 0 ? (
        <EmptyState
          icon={icons.whatsapp}
          message={templates.length === 0 ? t.none : t.noMatches}
          action={{ label: t.add, icon: <Plus />, onClick: openCreate }}
        />
      ) : (
        <ul className="chats-templates">
          {visible.map((tpl) => {
            const d = tpl.data as Record<string, unknown>;
            const name = (d.name as string | null) ?? '';
            const bodyAr = ((d.body_ar as string | null) ?? '').trim();
            const bodyEn = ((d.body_en as string | null) ?? '').trim();
            const preview = isAr ? (bodyAr || bodyEn) : (bodyEn || bodyAr);
            const tags = Array.isArray(d.tags) ? (d.tags as string[]) : [];
            const category = resolveTemplateCategory(d);
            const imageSendCount = templateImageSends(d).length;
            const mediaKind = (d.media_kind as string | null) ?? '';
            const hasMedia = !!d.media_file_id;
            const MediaIcon = hasMedia ? mediaIcon(mediaKind) : MessageSquare;

            // Both bodies present + this row chosen → show the language picker
            // instead of the normal row (the user selects ar/en to insert).
            if (langChoiceId === tpl.id && bodyAr && bodyEn) {
              return (
                <li key={tpl.id} className="chats-template chats-template--choosing">
                  <div className="chats-template__head">
                    <span className="chats-template__name" dir="auto">{name || t.unnamed}</span>
                    <IconButton label={t.back} icon={<X />} onClick={() => setLangChoiceId(null)} />
                  </div>
                  <p className="chats-form__note">{t.chooseLanguage}</p>
                  <div className="chats-template__choices">
                    <Button tone="secondary" onClick={() => pickWithBody(tpl, bodyAr)}>{t.arabic}</Button>
                    <Button tone="secondary" onClick={() => pickWithBody(tpl, bodyEn)}>{t.english}</Button>
                  </div>
                </li>
              );
            }

            return (
              <li key={tpl.id}>
                <button type="button" onClick={() => handlePick(tpl)} className="chats-template">
                  <span className="chats-template__icon" aria-hidden="true"><MediaIcon /></span>
                  <span className="chats-template__body">
                    <span className="chats-template__name" dir="auto">{name || t.unnamed}</span>
                    <span className="chats-template__chips">
                      <StatusChip tone={category === 'project' ? 'sand' : 'quiet'}>
                        {category === 'project' ? <Building2 aria-hidden="true" className="chats-chip-icon" /> : <UserRound aria-hidden="true" className="chats-chip-icon" />}
                        {templateCategoryLabel(category, isAr)}
                      </StatusChip>
                      {bodyAr && bodyEn && <StatusChip tone="quiet">{t.twoLanguages}</StatusChip>}
                      {hasMedia && <StatusChip tone="quiet">{mediaKindLabel(mediaKind, isAr)}</StatusChip>}
                      {imageSendCount > 0 && <StatusChip tone="quiet"><Num>{t.images(imageSendCount)}</Num></StatusChip>}
                      {tags.slice(0, 3).map((tag) => <StatusChip key={tag} tone="quiet">{tag}</StatusChip>)}
                    </span>
                    {preview && <span className="chats-template__preview currency-letters" dir="auto">{preview}</span>}
                  </span>
                </button>
              </li>
            );
          })}
        </ul>
      )}
    </div>
  );

  return (
    <Overlay
      open
      onClose={onClose}
      title={view === 'create' ? t.create : t.pick}
      phonePresentation="full-screen"
      primary={view === 'create' ? {
        label: t.save,
        busy: saving,
        disabledReason: uploading ? t.uploading : undefined,
        onClick: async () => { await handleCreate(); },
      } : undefined}
      closeBlocked={saving}
    >
      {view === 'create' ? createView : listView}
    </Overlay>
  );
}
