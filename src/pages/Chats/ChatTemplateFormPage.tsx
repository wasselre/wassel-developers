import { useEffect, useMemo, useRef, useState } from 'react';
import { useNavigate, useParams } from 'react-router-dom';
import { useModelHomePath, useReturnTarget } from '@/lib/navigation/useReturnTarget';
import { v4 as uuid } from 'uuid';
import { Trash2, X, Image as ImageIcon, Video, Mic, FileText, Sparkles } from 'lucide-react';
import { useAppStore } from '@/stores/appStore';
import { uploadFile } from '@/lib/haberchat/client';
import { uploadImage } from '@/lib/imageUpload';
import { signViewUrls } from '@/lib/files/client';
import { resolveTemplateCategory, templateCategoryLabel, type TemplateCategory } from '@/lib/chatTemplates';
import { saveConflictText } from '@/lib/parties/errors';
import { Button, IconButton } from '@/components/ui/standard/Button';
import { ChoiceButtons } from '@/components/ui/standard/ChoiceButtons';
import { ConfirmAction } from '@/components/ui/standard/ConfirmAction';
import { FailureBanner } from '@/components/ui/standard/FailureBanner';
import { ChoiceCards, FormRow, StandardForm, TextField, useStandardForm } from '@/components/ui/standard/Field';
import { FileAdder } from '@/components/ui/standard/FileAdder';
import { Num } from '@/components/ui/standard/Num';
import { PageTop } from '@/components/ui/standard/PageTop';
import { EmptyState, ScreenState, type ScreenStatus } from '@/components/ui/standard/States';
import { backIcon, icons } from '@/components/ui/standard/icons';
import { standardDirection, useStandardLanguage } from '@/components/ui/standard/language';
import { useNarrowScreen } from '@/components/ui/standard/responsive';
import { useDraft } from '@/components/ui/standard/useDraft';
import ProjectMessageGeneratorModal from './components/ProjectMessageGeneratorModal';
import { fileSize } from './components/chatFormat';
import FileName, { fileKindWords } from './components/FileName';
import { failureWords } from './components/failureWords';
import type { AppRecord } from '@/types';
import '@/components/ui/standard/tokens.css';
import './components/chats.css';

const MAX_TEMPLATE_FILE = 10 * 1024 * 1024;
/** WhatsApp rejects videos over ~16 MB — refuse oversize manual uploads. */
const MAX_VIDEO_UPLOAD_BYTES = 15_500_000;
const ACCEPT = 'image/*,video/*,audio/*,.pdf,.docx,.xlsx,.pptx,.zip,.txt';

const TEXT = {
  ar: {
    templates: 'القوالب',
    back: 'العودة للقوالب',
    backPlain: 'رجوع',
    newTitle: 'قالب جديد',
    editTitle: 'تعديل قالب',
    subtitle: 'يُستخدم من داخل المحادثات لإرسال رسائل جاهزة مع أو بدون مرفق.',
    generate: 'توليد رسائل المشاريع',
    name: 'اسم القالب',
    nameHint: 'مثال: ترحيب بعميل جديد',
    nameError: 'الاسم مطلوب',
    language: 'اللغة',
    arabic: 'العربية',
    english: 'الإنجليزية',
    both: 'الاثنان',
    category: 'التصنيف',
    tags: 'التصنيفات (فاصلة بينها)',
    tagsHint: 'ترحيب، عرض سعر، متابعة',
    bodyAr: 'النص العربي',
    bodyEn: 'النص الإنجليزي',
    bodyRequired: 'يجب إدخال نص أو مرفق على الأقل',
    attachment: 'المرفق (اختياري)',
    attachmentHint: 'صورة أو فيديو أو صوت أو مستند · حتى 10 ميغابايت',
    attachmentNote: 'يُرفع الملف مرة واحدة ويُعاد استخدامه في كل إرسال لهذا القالب.',
    attachmentFallback: 'مرفق',
    remove: 'إزالة',
    tooBig: 'حجم الملف أكبر من 10 ميغابايت',
    uploading: 'جارٍ الرفع…',
    uploadFailed: (why: string) => `لم يُرفع الملف: ${why}`,
    gallery: 'صور الرسالة (تُرسل بعد النص)',
    galleryAdd: 'إضافة صور / فيديو',
    galleryUploading: (n: number) => `جارٍ رفع ${n} ملف…`,
    galleryNone: 'لا توجد صور — أضِف صورًا لإرسالها مع الرسالة.',
    galleryNote: 'الإزالة تحذف الصورة من الرسالة فقط، ولا تمس معرض المشروع أو صور الإعلان.',
    videoTooBig: (name: string) => `«${name}» أكبر من 15.5 ميغابايت — واتساب لا يقبل فيديو أكبر من ذلك.`,
    previewFailed: 'تعذّر تجهيز معاينة صور المشروع',
    removeImage: 'إزالة الصورة',
    removeVideo: 'إزالة الفيديو',
    imageLoading: 'جارٍ تجهيز المعاينة',
    save: 'حفظ',
    queued: 'حُفظ القالب على هذا الجهاز؛ يُرسل عند عودة الاتصال.',
    delete: 'حذف',
    deleteTitle: 'حذف هذا القالب؟',
    deleteConsequence: (name: string) => `سيُحذف القالب «${name}» ولن يظهر في اختيار القوالب. الرسائل التي أُرسلت به تبقى في المحادثات.`,
    deleteAction: 'حذف القالب',
    deleted: 'تم الحذف',
    loading: 'جارٍ تحميل القالب',
    failed: 'نموذج القوالب غير متوفر. حدّث الصفحة، وإن تكرر فأبلغ المسؤول.',
    notFound: 'لم يُعثر على هذا القالب، أو لا يمكنك رؤيته.',
    savedFailed: 'لم يُحفظ القالب',
  },
  en: {
    templates: 'Templates',
    back: 'Back to templates',
    backPlain: 'Back',
    newTitle: 'New template',
    editTitle: 'Edit template',
    subtitle: 'Used inside conversations to send prewritten messages with or without an attachment.',
    generate: 'Generate project messages',
    name: 'Template name',
    nameHint: 'e.g. New client welcome',
    nameError: 'Name is required',
    language: 'Language',
    arabic: 'Arabic',
    english: 'English',
    both: 'Both',
    category: 'Category',
    tags: 'Tags (comma separated)',
    tagsHint: 'welcome, quotation, follow-up',
    bodyAr: 'Arabic body',
    bodyEn: 'English body',
    bodyRequired: 'Add at least a body or an attachment',
    attachment: 'Attachment (optional)',
    attachmentHint: 'Image, video, audio or document · up to 10 MB',
    attachmentNote: 'The file is uploaded once and reused every time the template is sent.',
    attachmentFallback: 'Attachment',
    remove: 'Remove',
    tooBig: 'File is larger than 10 MB',
    uploading: 'Uploading…',
    uploadFailed: (why: string) => `Upload failed: ${why}`,
    gallery: 'Message images (sent after the text)',
    galleryAdd: 'Add images / videos',
    galleryUploading: (n: number) => `Uploading ${n} file(s)…`,
    galleryNone: 'No images — add some to send with the message.',
    galleryNote: 'Removing only takes the image out of this message — the project gallery / listing photos are untouched.',
    videoTooBig: (name: string) => `"${name}" is over 15.5 MB — WhatsApp rejects larger videos.`,
    previewFailed: 'Could not prepare the project image previews',
    removeImage: 'Remove image',
    removeVideo: 'Remove video',
    imageLoading: 'Preparing the preview',
    save: 'Save',
    queued: 'The template is saved on this device; it is sent when the connection is back.',
    delete: 'Delete',
    deleteTitle: 'Delete this template?',
    deleteConsequence: (name: string) => `The template "${name}" is deleted and no longer offered in the template picker. Messages already sent with it stay in the chats.`,
    deleteAction: 'Delete template',
    deleted: 'Deleted',
    loading: 'Loading the template',
    failed: 'Templates model not available. Reload the page; if it happens again, tell your administrator.',
    notFound: 'This template was not found, or you cannot see it.',
    savedFailed: 'The template was not saved',
  },
} as const;

interface TemplateMedia {
  kind: string;
  fileId: string | null;
  mime: string | null;
  size: number | null;
  filename: string | null;
}

/** Everything the form edits, kept as one draft per template and version (L4.4, wave 2 lesson 6). */
interface TemplateDraft {
  name: string;
  category: TemplateCategory;
  language: string;
  tags: string;
  bodyAr: string;
  bodyEn: string;
  media: TemplateMedia;
  projectImageIds: string[];
  listingImages: Array<Record<string, unknown>>;
  listingVideos: Array<Record<string, unknown>>;
}

function draftFrom(existing: AppRecord | null): TemplateDraft {
  const d = (existing?.data as Record<string, unknown> | undefined) ?? {};
  return {
    name: (d.name as string) ?? '',
    category: existing ? resolveTemplateCategory(d) : 'contact',
    language: (d.language as string) ?? 'ar',
    tags: Array.isArray(d.tags) ? (d.tags as string[]).join(', ') : '',
    bodyAr: (d.body_ar as string) ?? '',
    bodyEn: (d.body_en as string) ?? '',
    media: {
      kind: (d.media_kind as string) ?? '',
      fileId: (d.media_file_id as string) ?? null,
      mime: (d.media_mime as string) ?? null,
      size: (d.media_size as number) ?? null,
      filename: (d.media_filename as string) ?? null,
    },
    projectImageIds: Array.isArray(d.project_image_file_ids)
      ? (d.project_image_file_ids as unknown[]).filter((x): x is string => typeof x === 'string' && x.length > 0)
      : [],
    listingImages: Array.isArray(d.images)
      ? (d.images as unknown[]).filter((im): im is Record<string, unknown> => !!im && typeof im === 'object')
      : [],
    listingVideos: Array.isArray(d.videos)
      ? (d.videos as unknown[]).filter(
        (v): v is Record<string, unknown> => !!v && typeof v === 'object' && typeof (v as Record<string, unknown>).public_url === 'string',
      )
      : [],
  };
}

const NO_MEDIA: TemplateMedia = { kind: '', fileId: null, mime: null, size: null, filename: null };

/**
 * Custom editor for a chat template record. Replaces the generic
 * RecordFormPage for the `chat_templates` model — see the dispatcher in
 * App.tsx. Owns the media upload flow so the user gets inline preview
 * and a single save button instead of the generic "save text fields →
 * open separate upload dialog" flow.
 *
 * Drawn with the design standard (L4): the page title and breadcrumb (F2), boxes with real labels (P7), choices as
 * buttons and cards instead of dropdowns (P4.1, P7.3), the standard file adder (P9.2), the save's result on the
 * button (P5.1) with the phone's save bar fixed at the bottom (L4.3), a refusal in a banner scrolled into view
 * (P5.3, C3), typing kept as a draft per template and version (L4.4), and delete asking first with what is lost
 * (P3.2) instead of the browser's box. A saved form replaces its own history entry (C1).
 */
export default function ChatTemplateFormPage() {
  const { recordId } = useParams();
  const navigate = useNavigate();
  const backTarget = useReturnTarget('chat_templates');
  const templatesHome = useModelHomePath('chat_templates');
  const language = useStandardLanguage();
  const isAr = language === 'ar';
  const t = TEXT[language];
  const narrow = useNarrowScreen();
  const initialized = useAppStore((s) => s.initialized);
  const models = useAppStore((s) => s.models);
  const records = useAppStore((s) => s.records);
  const saveRecord = useAppStore((s) => s.saveRecord);
  const deleteRecord = useAppStore((s) => s.deleteRecord);
  const addToast = useAppStore((s) => s.addToast);
  const form = useStandardForm();

  const model = useMemo(() => models.find((m) => m.name === 'chat_templates'), [models]);
  const existing = useMemo(() => {
    if (!model || !recordId || recordId === 'new') return null;
    return (records[model.id] ?? []).find((r) => r.id === recordId) ?? null;
  }, [model, records, recordId]);
  const isNew = !recordId || recordId === 'new';

  // One draft per template and version: a draft never carries over to another template, and a draft written against
  // an older version of this one is dropped (wave 2 lesson 6). The key changes when the record arrives, which
  // also seeds the form from it after a hard reload.
  const initial = useMemo(() => draftFrom(existing), [existing]);
  const [draft, setDraft, clearDraft] = useDraft<TemplateDraft>(
    `chat-template:${existing?.id ?? (isNew ? 'new' : `pending:${recordId}`)}:${existing?.version ?? 0}`,
    initial,
    { baseVersion: existing?.updated_at ?? null },
  );
  const update = <K extends keyof TemplateDraft>(key: K, value: TemplateDraft[K]) => setDraft((d) => ({ ...d, [key]: value }));

  const [uploading, setUploading] = useState(false);
  const [attachmentError, setAttachmentError] = useState<string>();
  const [bodyError, setBodyError] = useState<string>();
  const [saving, setSaving] = useState(false);
  const [saved, setSaved] = useState<{ to: string } | null>(null);
  const [failure, setFailure] = useState<{ message: string; attempt: number } | null>(null);
  const [showGenerator, setShowGenerator] = useState(false);
  const [confirmDelete, setConfirmDelete] = useState(false);
  const failureRef = useRef<HTMLDivElement>(null);

  // ── Gallery (the images fanned out after the text message) ───────────
  // Two storage shapes, edited in ONE grid:
  //   • project templates → `project_image_file_ids` (CRM `files` ids of the
  //     linked project gallery; raw public URLs are also legal entries — the
  //     send fan-out handles both). Manual adds append a public URL here so
  //     EVERY send surface (composer picker + follow-up project flow) sees it.
  //   • listing templates → `images[]` ({public_url}) written on Approve.
  // Removal drops only the entry — storage bytes are never deleted (cleaned
  // outputs are shared with the listing's applied photos; project files are
  // the project gallery). Persisted with the normal Save button.
  const [signedById, setSignedById] = useState<Record<string, string>>({});
  const [galleryUploading, setGalleryUploading] = useState(0);
  const [galleryError, setGalleryError] = useState<string>();
  const isProjectGallery = draft.projectImageIds.length > 0 || draft.category === 'project';

  // Sign the project file ids for PREVIEW (private files bucket). Best-effort:
  // a failed sign leaves loading tiles but never blocks editing — said once under the gallery.
  useEffect(() => {
    const fileIds = draft.projectImageIds.filter((id) => !/^https?:\/\//i.test(id) && !(id in signedById));
    if (fileIds.length === 0) return;
    let cancelled = false;
    void signViewUrls(fileIds)
      .then((m) => {
        if (!cancelled) setSignedById((prev) => ({ ...prev, ...m }));
      })
      .catch((err) => {
        console.error('[chat-template] gallery preview sign failed:', err);
        if (!cancelled) setGalleryError(t.previewFailed);
      });
    return () => {
      cancelled = true;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [draft.projectImageIds]);

  // C3: a failed save's banner comes into view and takes focus, so a person at the end of a long form sees it.
  useEffect(() => {
    if (!failure || !failureRef.current) return;
    failureRef.current.scrollIntoView?.({ block: 'center' });
    failureRef.current.focus({ preventScroll: true });
  }, [failure]);

  const galleryTiles: Array<{ key: string; url: string | null; remove: () => void }> = [
    ...draft.projectImageIds.map((id, i) => ({
      key: `p-${id}-${i}`,
      url: /^https?:\/\//i.test(id) ? id : (signedById[id] ?? null),
      remove: () => setDraft((d) => ({ ...d, projectImageIds: d.projectImageIds.filter((_, j) => j !== i) })),
    })),
    ...draft.listingImages.map((im, i) => ({
      key: `l-${String(im.public_url ?? i)}-${i}`,
      url: typeof im.public_url === 'string' ? im.public_url : null,
      remove: () => setDraft((d) => ({ ...d, listingImages: d.listingImages.filter((_, j) => j !== i) })),
    })),
  ];

  const addGalleryImages = async (files: File[]) => {
    const list = files.filter((f) => f.type.startsWith('image/') || f.type.startsWith('video/'));
    if (list.length === 0) return;
    setGalleryError(undefined);
    setGalleryUploading(list.length);
    try {
      for (const file of list) {
        if (file.type.startsWith('video/') && file.size > MAX_VIDEO_UPLOAD_BYTES) {
          setGalleryError(t.videoTooBig(file.name));
          setGalleryUploading((n) => n - 1);
          continue;
        }
        const url = await uploadImage(file, 'listing-manual');
        if (file.type.startsWith('video/')) {
          // Videos: project templates send project_image_file_ids entries (the
          // fan-out classifies by mime, so a video URL there sends as video);
          // listing/contact templates use the curated videos[] list.
          if (isProjectGallery) setDraft((d) => ({ ...d, projectImageIds: [...d.projectImageIds, url] }));
          else setDraft((d) => ({ ...d, listingVideos: [...d.listingVideos, { source_url: null, public_url: url }] }));
        } else if (isProjectGallery) {
          setDraft((d) => ({ ...d, projectImageIds: [...d.projectImageIds, url] }));
        } else {
          setDraft((d) => ({
            ...d,
            listingImages: [
              ...d.listingImages,
              {
                asset_id: null,
                public_url: url,
                source_url: null,
                image_index: d.listingImages.reduce((m, im) => Math.max(m, Number(im.image_index ?? 0)), -1) + 1,
              },
            ],
          }));
        }
        setGalleryUploading((n) => n - 1);
      }
    } catch (err) {
      setGalleryUploading(0);
      setGalleryError(t.uploadFailed(failureWords(err, isAr)));
    }
  };

  const handleFilePicked = async (files: File[]) => {
    const f = files[0];
    if (!f) return;
    if (f.size > MAX_TEMPLATE_FILE) {
      setAttachmentError(t.tooBig);
      return;
    }
    setAttachmentError(undefined);
    setUploading(true);
    try {
      // Upload once at template-save time. The returned file id is what we
      // send with every future message that uses this template — no
      // re-upload on each send.
      const uploaded = await uploadFile(f);
      update('media', {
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
      setAttachmentError(t.uploadFailed(failureWords(err, isAr)));
    } finally {
      setUploading(false);
    }
  };

  /** True when saved (or kept on the device); false when a box or the save stopped it. */
  const handleSave = async (): Promise<boolean> => {
    if (!model || saving || saved) return false;
    const boxesValid = form.check();
    const noContent = !draft.bodyAr.trim() && !draft.bodyEn.trim() && !draft.media.fileId;
    setBodyError(noContent ? t.bodyRequired : undefined);
    if (!boxesValid || noContent) return false;
    setSaving(true);
    try {
      const tags = draft.tags
        .split(',')
        .map((s) => s.trim())
        .filter(Boolean);
      const now = new Date().toISOString();
      const record: AppRecord = {
        id: existing?.id ?? uuid(),
        model_id: model.id,
        data: {
          // Preserve listing-message keys (listing_id, images, status, cleaning,
          // project_id, …) that this generic editor doesn't expose — otherwise
          // saving here would wipe a listing template's cleaned photos + link.
          ...((existing?.data as Record<string, unknown>) ?? {}),
          name: draft.name.trim(),
          category: draft.category,
          language: draft.language,
          tags,
          body_ar: draft.bodyAr,
          body_en: draft.bodyEn,
          media_kind: draft.media.kind,
          media_file_id: draft.media.fileId,
          media_mime: draft.media.mime,
          media_size: draft.media.size,
          media_filename: draft.media.filename,
          project_image_file_ids: draft.projectImageIds,
          images: draft.listingImages,
          videos: draft.listingVideos,
          // A human edited this template → mark it MANUAL so the daily
          // auto-picker maintainer (api/cron/build-project-templates) never
          // overwrites the rep's curation. Auto-built templates carry
          // media_source:'auto'; a rep save flips it to 'manual' permanently.
          media_source: 'manual',
        },
        created_at: existing?.created_at ?? now,
        updated_at: now,
      };
      const result = await saveRecord(record);
      if (result.status === 'conflict') {
        // A refusal says why in the person's words; what was typed stays (P5.3).
        setFailure((current) => ({ message: saveConflictText(result, isAr), attempt: (current?.attempt ?? 0) + 1 }));
        return false;
      }
      setFailure(null);
      // A queued save is not visible anywhere yet, so it is said (P5.5); a saved one shows on the button (P5.1).
      if (result.status === 'queued') addToast(t.queued, 'info');
      clearDraft();
      setSaved({ to: backTarget });
      return true;
    } catch (err) {
      setFailure((current) => ({ message: `${t.savedFailed}: ${failureWords(err, isAr)}`, attempt: (current?.attempt ?? 0) + 1 }));
      return false;
    } finally {
      setSaving(false);
    }
  };

  const handleDelete = async () => {
    if (!existing || !model) return;
    deleteRecord(model.id, existing.id);
    clearDraft();
    addToast(t.deleted, 'success');
    // The template is gone: its page is replaced, so back does not return to it (C1).
    navigate(backTarget, { replace: true });
  };

  const Back = backIcon(standardDirection(language));
  // Back goes exactly where its label says (wave 2 lesson 2): «العودة للقوالب» only when that is where it goes.
  const backLabel = backTarget === templatesHome ? t.back : t.backPlain;
  const goBack = () => navigate(backTarget);
  const title = isNew ? t.newTitle : draft.name || t.editTitle;
  const MediaIcon =
    draft.media.kind === 'image' ? ImageIcon
    : draft.media.kind === 'video' ? Video
    : draft.media.kind === 'audio' ? Mic
    : FileText;

  const status: ScreenStatus = !initialized ? 'loading' : !model ? 'failed' : 'ready';
  const locked = Boolean(saved);

  const saveButton = (
    <Button
      fullWidth={narrow}
      busy={saving}
      disabledReason={uploading ? t.uploading : galleryUploading > 0 ? t.galleryUploading(galleryUploading) : undefined}
      result={saved ? 'saved' : undefined}
      // A saved form replaces its own entry, so back does not reopen it (C1).
      onResultEnd={() => { if (saved) navigate(saved.to, { replace: true }); }}
      onClick={() => { void handleSave(); }}
    >
      {t.save}
    </Button>
  );

  if (!isNew && initialized && model && !existing) {
    return (
      <div className="chats-page" dir={standardDirection(language)}>
        <PageTop title={t.editTitle} phone={narrow} breadcrumb={[{ label: t.templates, href: templatesHome }, { label: t.editTitle }]} />
        <EmptyState icon={icons.fileText} message={t.notFound} action={{ label: backLabel, icon: <Back />, onClick: goBack }} />
      </div>
    );
  }

  return (
    <div className="chats-page" dir={standardDirection(language)}>
      {showGenerator && <ProjectMessageGeneratorModal onClose={() => setShowGenerator(false)} />}
      {narrow && (
        <div>
          <Button tone="quiet" icon={<Back />} onClick={goBack}>{backLabel}</Button>
        </div>
      )}
      <PageTop
        title={title}
        subtitle={t.subtitle}
        phone={narrow}
        breadcrumb={[{ label: t.templates, href: templatesHome, onClick: backTarget === templatesHome ? goBack : undefined }, { label: title }]}
      />
      <ScreenState
        status={status}
        loading={{ variant: 'form', label: t.loading }}
        failed={{ message: t.failed, onRetry: () => { window.location.reload(); } }}
      >
        <div className="chats-form">
          <div>
            <Button tone="secondary" icon={<Sparkles />} onClick={() => setShowGenerator(true)}>{t.generate}</Button>
          </div>
          {failure && (
            <div ref={failureRef} tabIndex={-1} className="chats-page__failure">
              <FailureBanner
                message={failure.message}
                attempt={failure.attempt}
                onRetry={async () => { if (!await handleSave()) throw new Error(failure.message); }}
                onClose={() => setFailure(null)}
              />
            </div>
          )}
          <StandardForm form={form} className="chats-form chats-form--page" onSubmit={() => { void handleSave(); }}>
            <section className="chats-card">
              <FormRow>
                <TextField
                  label={t.name}
                  value={draft.name}
                  onChange={(value) => update('name', value)}
                  hint={t.nameHint}
                  validate={(value) => (value.trim() ? undefined : t.nameError)}
                  required
                  dir="auto"
                  disabled={locked}
                />
                <TextField label={t.tags} value={draft.tags} onChange={(value) => update('tags', value)} hint={t.tagsHint} disabled={locked} />
              </FormRow>
              <div className="chats-form__group">
                <span className="chats-form__label">{t.language}</span>
                <ChoiceButtons
                  label={t.language}
                  options={[
                    { value: 'ar', label: t.arabic, disabled: locked },
                    { value: 'en', label: t.english, disabled: locked },
                    { value: 'both', label: t.both, disabled: locked },
                  ]}
                  value={draft.language}
                  onChange={(value) => update('language', value)}
                />
              </div>
              <ChoiceCards
                label={t.category}
                options={(['contact', 'project'] as const).map((c) => ({ value: c, label: templateCategoryLabel(c, isAr), disabled: locked }))}
                value={draft.category}
                onChange={(value) => update('category', value as TemplateCategory)}
              />
              <TextField label={t.bodyAr} value={draft.bodyAr} onChange={(value) => { update('bodyAr', value); setBodyError(undefined); }} textarea rows={4} dir="rtl" disabled={locked} />
              <TextField label={t.bodyEn} value={draft.bodyEn} onChange={(value) => { update('bodyEn', value); setBodyError(undefined); }} textarea rows={4} dir="ltr" disabled={locked} />
              {bodyError && <p className="standard-field__error" role="alert">{bodyError}</p>}
            </section>

            <section className="chats-card" aria-labelledby="template-attachment">
              <h2 id="template-attachment" className="chats-card__title">{t.attachment}</h2>
              {draft.media.fileId ? (
                <div className="chats-file">
                  <span className="chats-file__icon" aria-hidden="true"><MediaIcon /></span>
                  <span className="chats-file__copy">
                    <span className="chats-file__name"><FileName name={draft.media.filename ?? t.attachmentFallback} /></span>
                    <span className="chats-file__meta">{fileKindWords(draft.media.kind, draft.media.mime, isAr)}{draft.media.size ? <> · <Num>{fileSize(draft.media.size, language)}</Num></> : null}</span>
                  </span>
                  <IconButton label={t.remove} icon={<X />} onClick={() => update('media', NO_MEDIA)} disabled={locked} />
                </div>
              ) : uploading ? (
                <p className="chats-form__note" role="status">{t.uploading}</p>
              ) : (
                <FileAdder onAdd={(files) => { void handleFilePicked(files); }} accept={ACCEPT} hint={t.attachmentHint} label={t.attachment} />
              )}
              {attachmentError && <p className="standard-field__error" role="alert">{attachmentError}</p>}
              <p className="chats-form__note">{t.attachmentNote}</p>
            </section>

            {/* Gallery — the images fanned out after the text message. Editable:
              * remove any tile, add manual uploads. Covers both project templates
              * (project_image_file_ids) and listing templates (cleaned images[]). */}
            {(galleryTiles.length > 0 || draft.category === 'project' || draft.listingImages.length > 0 || draft.listingVideos.length > 0) && (
              <section className="chats-card" aria-labelledby="template-gallery">
                <h2 id="template-gallery" className="chats-card__title">{t.gallery}</h2>
                {galleryUploading > 0 ? (
                  <p className="chats-form__note" role="status"><Num>{t.galleryUploading(galleryUploading)}</Num></p>
                ) : (
                  <FileAdder onAdd={(files) => { void addGalleryImages(files); }} accept="image/*,video/*" multiple hint={t.galleryAdd} label={t.galleryAdd} />
                )}
                {galleryError && <p className="standard-field__error" role="alert">{galleryError}</p>}
                {draft.listingVideos.length > 0 && (
                  <ul className="chats-gallery chats-gallery--videos">
                    {draft.listingVideos.map((v, i) => (
                      <li key={`${String(v.public_url)}-${i}`} className="chats-gallery__item">
                        <video src={String(v.public_url)} controls preload="metadata" className="chats-gallery__video" />
                        <IconButton
                          className="chats-gallery__remove"
                          label={t.removeVideo}
                          icon={<Trash2 />}
                          onClick={() => setDraft((d) => ({ ...d, listingVideos: d.listingVideos.filter((_, j) => j !== i) }))}
                          disabled={locked}
                        />
                      </li>
                    ))}
                  </ul>
                )}
                {galleryTiles.length > 0 ? (
                  <ul className="chats-gallery">
                    {galleryTiles.map((tile) => (
                      <li key={tile.key} className="chats-gallery__item">
                        {tile.url ? (
                          <img src={tile.url} alt="" className="chats-gallery__image" />
                        ) : (
                          <span className="chats-gallery__image chats-gallery__image--loading" role="img" aria-label={t.imageLoading} />
                        )}
                        <IconButton className="chats-gallery__remove" label={t.removeImage} icon={<Trash2 />} onClick={tile.remove} disabled={locked} />
                      </li>
                    ))}
                  </ul>
                ) : (
                  <p className="chats-form__note">{t.galleryNone}</p>
                )}
                <p className="chats-form__note">{t.galleryNote}</p>
              </section>
            )}

            {!narrow && (
              <div className="chats-page__actions">
                {existing && <Button tone="quiet" icon={<Trash2 />} onClick={() => setConfirmDelete(true)} disabled={locked}>{t.delete}</Button>}
                <span className="chats-page__save">{saveButton}</span>
              </div>
            )}
            {narrow && existing && (
              <div>
                <Button tone="quiet" icon={<Trash2 />} onClick={() => setConfirmDelete(true)} disabled={locked}>{t.delete}</Button>
              </div>
            )}
          </StandardForm>
        </div>
      </ScreenState>
      {narrow && status === 'ready' && (
        <>
          {/* Keeps the last box clear of the fixed save bar, which may grow with its reason line (L4.3, wave 2 lesson 7). */}
          <div aria-hidden="true" className="chats-page__bar-space" />
          <div className="standard-frame__bottom">
            <div className="standard-frame__phone-action">{saveButton}</div>
          </div>
        </>
      )}
      <ConfirmAction
        open={confirmDelete}
        onClose={() => setConfirmDelete(false)}
        title={t.deleteTitle}
        consequence={t.deleteConsequence(draft.name || t.editTitle)}
        actionLabel={t.deleteAction}
        onConfirm={handleDelete}
      />
    </div>
  );
}
