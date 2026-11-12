import { useEffect, useRef, useState } from 'react';
import { ImagePlus, RefreshCw, Sparkles, Trash2 } from 'lucide-react';
import { Button, IconButton } from '@/components/ui/standard/Button';
import { FailureBanner } from '@/components/ui/standard/FailureBanner';
import { TextField } from '@/components/ui/standard/Field';
import { Num } from '@/components/ui/standard/Num';
import { Overlay } from '@/components/ui/standard/Overlay';
import { useAppStore } from '@/stores/appStore';
import { saveConflictText } from '@/lib/parties/errors';
import type { AppRecord } from '@/types';
import '../records.css';
import {
  applyCleanedToListing,
  generateListingMessageText,
  isCleaningInFlight,
  redoListingClean,
  type CleaningEntry,
} from '@/lib/listingMessage/client';
import { uploadImage } from '@/lib/imageUpload';
import {
  ensureListingMessageJob,
  getListingJobState,
  subscribeListingJob,
  retryListingText,
  resumeListingPolling,
  setListingJobBodies,
  clearListingJob,
} from '@/lib/listingMessage/jobRunner';

interface Props {
  listingId: string;
  listingTitle: string;
  chatTemplatesModelId: string;
  /** An existing 'ready' template for this listing, if one was found (reuse-first). */
  existing: AppRecord | null;
  onClose: () => void;
}

/** One entry of a saved template's data.images[] (cleaned or manually added). */
interface TemplateImage {
  asset_id?: string | null;
  public_url?: string | null;
  source_url?: string | null;
  image_index: number;
}

/** One entry of a saved template's data.videos[] (converted stream / direct file / manual upload). */
interface TemplateVideo {
  source_url?: string | null;
  public_url: string;
}

type Mode = 'existing' | 'generating';

/**
 * Generate (or view) the reusable WhatsApp message for ONE market listing:
 * AI-written editable text + every listing photo cleaned of text. Reuse-first is
 * decided by the caller (existing != null → start in 'existing' mode). On Approve
 * the draft becomes a ready chat_templates record linked to the listing, and any
 * other template for the same listing is removed (one current message per listing).
 */
export default function ListingMessageModal({
  listingId,
  listingTitle,
  chatTemplatesModelId,
  existing,
  onClose,
}: Props) {
  const isAr = useAppStore((s) => s.language === 'ar');
  const addToast = useAppStore((s) => s.addToast);
  const saveRecord = useAppStore((s) => s.saveRecord);
  const deleteRecord = useAppStore((s) => s.deleteRecord);
  const records = useAppStore((s) => s.records);
  const tr = (ar: string, en: string) => (isAr ? ar : en);

  const [mode, setMode] = useState<Mode>(existing ? 'existing' : 'generating');
  // Lesson 3: a refused save says the server's reason in words, and the edits stay in the pop-up.
  const [refusal, setRefusal] = useState<{ message: string; attempt: number } | null>(null);
  const refuse = (message: string) => { setQueuedNote(null); setRefusal((current) => ({ message, attempt: (current?.attempt ?? 0) + 1 })); };
  // RV-1: a save that is only kept on this device (queued) is not done: the pop-up stays with its edits and says so.
  const [queuedNote, setQueuedNote] = useState<string | null>(null);

  // ── existing-mode "rewrite text only" state ──────────────────────────
  // Regenerates ONLY body_ar/body_en on the saved template — the cleaned
  // images and the listing photos are never touched (unlike «إعادة الإنشاء»,
  // which re-runs the whole pipeline including photo cleaning).
  const [rewriting, setRewriting] = useState(false);
  const [rewritten, setRewritten] = useState(false);
  const [exAr, setExAr] = useState('');
  const [exEn, setExEn] = useState('');
  const [savingText, setSavingText] = useState(false);

  // ── existing-mode image management ───────────────────────────────────
  // Remove tiles / add manual uploads on the SAVED template. Removal only
  // drops the array entry — storage bytes are never deleted (cleaned outputs
  // are also referenced by the listing's applied photos). Adds upload to
  // marketing-assets/listing-manual (public URL — same render+send path as
  // cleaned photos). Nothing persists until «حفظ التعديلات».
  const [exImagesState, setExImagesState] = useState<TemplateImage[]>(() =>
    Array.isArray((existing?.data as Record<string, unknown> | undefined)?.images)
      ? (((existing!.data as Record<string, unknown>).images as TemplateImage[]).filter(
          (im) => im && typeof im === 'object',
        ) as TemplateImage[])
      : [],
  );
  // Sendable VIDEOS — curated exactly like images. Seeded server-side on
  // Approve ({source_url, public_url}: direct files + worker-converted HLS
  // mp4s); manual adds upload a video FILE (≤15.5 MB — WhatsApp's video cap).
  const [exVideosState, setExVideosState] = useState<TemplateVideo[]>(() =>
    Array.isArray((existing?.data as Record<string, unknown> | undefined)?.videos)
      ? (((existing!.data as Record<string, unknown>).videos as TemplateVideo[]).filter(
          (v) => v && typeof v === 'object' && typeof v.public_url === 'string',
        ) as TemplateVideo[])
      : [],
  );
  const [imagesDirty, setImagesDirty] = useState(false);
  const [uploadingCount, setUploadingCount] = useState(0);
  const fileInputRef = useRef<HTMLInputElement | null>(null);

  const removeTemplateImage = (idx: number) => {
    setExImagesState((arr) => arr.filter((_, i) => i !== idx));
    setImagesDirty(true);
  };

  const removeTemplateVideo = (idx: number) => {
    setExVideosState((arr) => arr.filter((_, i) => i !== idx));
    setImagesDirty(true);
  };

  /** WhatsApp rejects videos over ~16 MB — refuse oversize manual uploads. */
  const MAX_VIDEO_UPLOAD_BYTES = 15_500_000;

  const addTemplateImages = async (files: FileList | null) => {
    if (!files || files.length === 0) return;
    const list = Array.from(files).filter(
      (f) => f.type.startsWith('image/') || f.type.startsWith('video/'),
    );
    if (list.length === 0) return;
    setUploadingCount(list.length);
    try {
      for (const file of list) {
        if (file.type.startsWith('video/') && file.size > MAX_VIDEO_UPLOAD_BYTES) {
          addToast(
            tr(
              `«${file.name}» أكبر من 15.5 ميغابايت — واتساب لا يقبل فيديو أكبر من ذلك.`,
              `"${file.name}" is over 15.5 MB — WhatsApp rejects larger videos.`,
            ),
            'error',
          );
          setUploadingCount((n) => n - 1);
          continue;
        }
        const url = await uploadImage(file, 'listing-manual');
        if (file.type.startsWith('video/')) {
          setExVideosState((arr) => [...arr, { source_url: null, public_url: url }]);
        } else {
          setExImagesState((arr) => [
            ...arr,
            {
              asset_id: null,
              public_url: url,
              source_url: null,
              image_index: arr.reduce((m, im) => Math.max(m, im.image_index ?? 0), -1) + 1,
            },
          ]);
        }
        setImagesDirty(true);
        setUploadingCount((n) => n - 1);
      }
    } catch (err) {
      setUploadingCount(0);
      addToast(
        tr('تعذّر رفع الملف: ', 'Upload failed: ') +
          (err instanceof Error ? err.message : String(err)),
        'error',
      );
    } finally {
      if (fileInputRef.current) fileInputRef.current.value = '';
    }
  };

  const rewriteTextOnly = async () => {
    setRewriting(true);
    try {
      const text = await generateListingMessageText(listingId);
      setExAr(text.body_ar);
      setExEn(text.body_en);
      setRewritten(true);
    } catch (err) {
      addToast(
        tr('تعذّرت إعادة كتابة الرسالة: ', 'Could not rewrite the message: ') +
          (err instanceof Error ? err.message : String(err)),
        'error',
      );
    } finally {
      setRewriting(false);
    }
  };

  const saveTemplateEdits = async () => {
    if (!existing) return;
    setSavingText(true);
    try {
      const rec: AppRecord = {
        ...existing,
        data: {
          ...(existing.data ?? {}),
          ...(rewritten ? { body_ar: exAr, body_en: exEn } : {}),
          ...(imagesDirty ? { images: exImagesState, videos: exVideosState } : {}),
        },
        updated_at: new Date().toISOString(),
      };
      const result = await saveRecord(rec);
      if (result.status === 'conflict') {
        refuse(saveConflictText(result, isAr));
        setSavingText(false);
        return;
      }
      setRefusal(null);
      if (result.status !== 'saved') {
        // As before: only a save the server took closes the pop-up.
        setQueuedNote(tr(
          'حُفظت التعديلات على هذا الجهاز وتنتظر الاتصال؛ احفظها مرة أخرى عند عودته.',
          'The changes are kept on this device and wait for the connection; save them again when it is back.',
        ));
        setSavingText(false);
        return;
      }
      addToast(tr('تم حفظ تعديلات الرسالة', 'Message changes saved'), 'success');
      onClose();
    } catch (err) {
      console.error('[ListingMessageModal] save failed', err);
      refuse(tr('لم تُحفظ التعديلات، وما زالت هنا. أعد المحاولة.', 'The changes were not saved and are still here. Try again.'));
      setSavingText(false);
    }
  };

  // ── generating-mode state ────────────────────────────────────────────
  // The WORK lives in the job runner (src/lib/listingMessage/jobRunner) — it
  // keeps running when this modal closes and shows in the Job Center. The
  // modal is a viewer/editor bound to that shared state.
  const [, setJobTick] = useState(0);
  useEffect(() => subscribeListingJob(listingId, () => setJobTick((n) => n + 1)), [listingId]);

  // Start (or attach to) the job when entering generating mode.
  useEffect(() => {
    if (mode !== 'generating') return;
    ensureListingMessageJob(listingId, isAr ? `رسالة الإعلان ${listingTitle}` : `Listing message ${listingTitle}`);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [mode, listingId]);

  const jobState = getListingJobState(listingId);
  const recordId = jobState?.recordId ?? null;
  const startError = jobState?.startError ?? null;
  const textLoading = jobState?.textLoading ?? false;
  const textError = jobState?.textError ?? null;
  const cleaning = jobState?.cleaning ?? [];

  // Local editable copies — seeded from the runner until the user types, then
  // the user's edits win (and sync back so a re-open shows them).
  const [name, setName] = useState(listingTitle);
  const [bodyAr, setBodyAr] = useState(jobState?.bodyAr ?? '');
  const [bodyEn, setBodyEn] = useState(jobState?.bodyEn ?? '');
  const [saving, setSaving] = useState(false);
  const touchedRef = useRef(false);
  useEffect(() => {
    if (touchedRef.current) return;
    if (jobState && (jobState.bodyAr || jobState.bodyEn)) {
      setBodyAr(jobState.bodyAr);
      setBodyEn(jobState.bodyEn);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [jobState?.bodyAr, jobState?.bodyEn]);

  const editBodies = (ar: string, en: string) => {
    touchedRef.current = true;
    setBodyAr(ar);
    setBodyEn(en);
    setListingJobBodies(listingId, ar, en);
  };

  const runGeneration = () => {
    // Fatal start failure → drop the dead job state and start fresh.
    clearListingJob(listingId);
    ensureListingMessageJob(listingId, isAr ? `رسالة الإعلان ${listingTitle}` : `Listing message ${listingTitle}`);
  };

  const inFlight = isCleaningInFlight(cleaning);
  const completed = cleaning.filter((c) => c.status === 'completed');
  const failedCount = cleaning.filter((c) => c.status === 'failed').length;

  const redo = async (entryIds: string[]) => {
    if (!recordId || entryIds.length === 0) return;
    try {
      await redoListingClean(recordId, entryIds);
      resumeListingPolling(listingId);
    } catch (err) {
      addToast(err instanceof Error ? err.message : String(err), 'error');
    }
  };

  const approve = async () => {
    if (!recordId) return;
    setSaving(true);
    const images = completed.map((c) => ({
      asset_id: c.asset_id ?? null,
      public_url: c.output_url ?? null,
      source_url: c.source_url,
      image_index: c.image_index,
    }));
    const nowIso = new Date().toISOString();
    const rec: AppRecord = {
      id: recordId,
      model_id: chatTemplatesModelId,
      data: {
        name: name.trim() || listingTitle,
        category: 'project',
        language: 'both',
        tags: ['listing'],
        listing_id: listingId,
        status: 'ready',
        body_ar: bodyAr,
        body_en: bodyEn,
        images,
        cleaning,
      },
      created_at: nowIso,
      updated_at: nowIso,
    } as AppRecord;
    try {
      const result = await saveRecord(rec);
      if (result.status === 'conflict') {
        refuse(saveConflictText(result, isAr));
        setSaving(false);
        return;
      }
      setRefusal(null);
      if (result.status !== 'saved') {
        // RV-1, as before: a save only queued on this device must not clean the listing's photos, remove the other
        // messages or clear the job. The pop-up keeps its edits so it can be approved again once online.
        setQueuedNote(tr(
          'حُفظت الرسالة على هذا الجهاز وتنتظر الاتصال؛ اعتمدها مرة أخرى عند عودته',
          'The message is kept on this device and waits for the connection; approve it again when it is back',
        ));
        setSaving(false);
        return;
      }
      setQueuedNote(null);
      // Replace the LISTING's photos with the cleaned (text-removed) versions
      // (server-side; backs up the originals). Non-blocking: a failure here still
      // keeps the saved message — surface it but continue.
      if (completed.length > 0) {
        try {
          await applyCleanedToListing(recordId, listingId);
        } catch (err) {
          addToast(
            tr('تعذّر تحديث صور الإعلان: ', 'Could not update the listing photos: ') +
              (err instanceof Error ? err.message : String(err)),
            'error',
          );
        }
      }
      // One current message per listing: drop any OTHER template (old 'ready' or
      // stray draft) for this same listing.
      const siblings = (records[chatTemplatesModelId] ?? []).filter(
        (r) => r.id !== recordId && (r.data as Record<string, unknown>)?.listing_id === listingId,
      );
      for (const s of siblings) deleteRecord(chatTemplatesModelId, s.id);
      clearListingJob(listingId);
      addToast(tr('تم حفظ رسالة الإعلان', 'Listing message saved'), 'success');
      onClose();
    } catch (err) {
      console.error('[ListingMessageModal] approve failed', err);
      refuse(tr('لم تُحفظ الرسالة، وما زالت هنا. أعد المحاولة.', 'The message was not saved and is still here. Try again.'));
      setSaving(false);
    }
  };

  const refusalBanner = (
    <>
      {refusal && <FailureBanner message={refusal.message} attempt={refusal.attempt} onClose={() => setRefusal(null)} />}
      {queuedNote && <p className="records-papers" role="status" data-queued-note>{queuedNote}</p>}
    </>
  );
  // UI-REC-7: the start failure in plain words — whether the server was reached — never the raw technical string.
  const startErrorKind = jobState?.startErrorKind ?? null;
  const startErrorText = startError && (startErrorKind === 'connection'
    ? tr('تعذّر الوصول إلى الخادم، فلم يبدأ إنشاء الرسالة ولم يُحفظ شيء. تحقّق من الاتصال وأعد المحاولة.',
      'The server could not be reached, so the message was not started and nothing was saved. Check the connection and try again.')
    : tr('رفض الخادم بدء إنشاء الرسالة، ولم يُحفظ شيء. أعد المحاولة بعد قليل.',
      'The server refused to start the message, and nothing was saved. Try again in a moment.'));

  // ── Existing-mode view (reuse-first hit) ─────────────────────────────
  if (mode === 'existing' && existing) {
    const d = (existing.data ?? {}) as Record<string, unknown>;
    const hasEdits = rewritten || imagesDirty;
    return (
      <Overlay
        open
        onClose={onClose}
        title={tr('رسالة الإعلان', 'Listing message')}
        closeBlocked={savingText}
        primary={hasEdits
          ? {
            label: tr('حفظ التعديلات', 'Save changes'),
            onClick: () => saveTemplateEdits(),
            busy: savingText,
            disabledReason: rewriting ? tr('انتظر حتى تنتهي إعادة الكتابة', 'Wait for the rewrite to finish')
              : uploadingCount > 0 ? tr('انتظر حتى ينتهي الرفع', 'Wait for the upload to finish') : undefined,
          }
          : {
            label: tr('إعادة الإنشاء بالكامل', 'Regenerate everything'),
            onClick: () => setMode('generating'),
            disabledReason: rewriting ? tr('انتظر حتى تنتهي إعادة الكتابة', 'Wait for the rewrite to finish') : undefined,
          }}
        secondary={{
          label: rewritten ? tr('إعادة كتابة مرة أخرى', 'Rewrite again') : tr('إعادة كتابة الرسالة فقط', 'Rewrite text only'),
          onClick: () => rewriteTextOnly(),
          busy: rewriting,
          disabledReason: savingText ? tr('جارٍ الحفظ', 'Saving') : undefined,
        }}
      >
        <div className="flex flex-col gap-4">
          <p className="records-note">
            {tr(
              'يوجد بالفعل رسالة محفوظة لهذا الإعلان. يمكنك استخدامها، أو إعادة كتابة النص فقط، أو إعادة إنشائها بالكامل.',
              'A saved message already exists for this listing. Use it, rewrite just the text, or regenerate everything.',
            )}
          </p>
          {refusalBanner}
          {rewritten ? (
            <>
              <p className="records-note">
                {tr(
                  'نص جديد — راجِعه وعدِّله ثم احفظ. الصور لن تتغيّر.',
                  'New text — review/edit it, then save. The images will not change.',
                )}
              </p>
              <div className="records-two">
                <TextField label={tr('النص العربي', 'Arabic text')} textarea rows={8} dir="rtl" value={exAr} onChange={setExAr} />
                <TextField label={tr('النص الإنجليزي', 'English text')} textarea rows={8} dir="ltr" value={exEn} onChange={setExEn} />
              </div>
            </>
          ) : (
            <MessagePreview ar={(d.body_ar as string) ?? ''} en={(d.body_en as string) ?? ''} isAr={isAr} />
          )}
          {/* Media management: remove tiles / add manual uploads (images + videos) */}
          <div className="records-tools" style={{ justifyContent: 'space-between' }}>
            <h3 className="records-h3" style={{ margin: 0 }}>{tr('الوسائط (صور وفيديو)', 'Media (images & videos)')}</h3>
            <Button
              tone="quiet"
              icon={<ImagePlus />}
              busy={uploadingCount > 0}
              disabled={savingText}
              onClick={() => fileInputRef.current?.click()}
            >
              {uploadingCount > 0
                ? tr(`جارٍ رفع ${uploadingCount} ملف…`, `Uploading ${uploadingCount} file(s)…`)
                : tr('إضافة صور / فيديو', 'Add images / videos')}
            </Button>
            <input
              ref={fileInputRef}
              type="file"
              accept="image/*,video/*"
              multiple
              className="hidden"
              aria-label={tr('إضافة صور / فيديو', 'Add images / videos')}
              onChange={(e) => void addTemplateImages(e.target.files)}
            />
          </div>
          {exVideosState.length > 0 && (
            <div className="records-media">
              {exVideosState.map((v, i) => (
                <div key={`${v.public_url}-${i}`} className="records-media__tile">
                  <video src={v.public_url} controls preload="metadata" aria-label={tr(`فيديو ${i + 1}`, `Video ${i + 1}`)} />
                  <IconButton label={tr(`إزالة الفيديو ${i + 1}`, `Remove video ${i + 1}`)} icon={<Trash2 />} onClick={() => removeTemplateVideo(i)} />
                </div>
              ))}
            </div>
          )}
          {exImagesState.length > 0 ? (
            <div className="records-media">
              {exImagesState.map((im, i) =>
                im.public_url ? (
                  <div key={`${im.public_url}-${i}`} className="records-media__tile">
                    <img src={im.public_url} alt="" />
                    <IconButton label={tr(`إزالة الصورة ${i + 1}`, `Remove image ${i + 1}`)} icon={<Trash2 />} onClick={() => removeTemplateImage(i)} />
                  </div>
                ) : null,
              )}
            </div>
          ) : (
            <p className="records-note">{tr('لا توجد صور في هذه الرسالة.', 'No images on this message.')}</p>
          )}
        </div>
      </Overlay>
    );
  }

  // ── Generating-mode view ─────────────────────────────────────────────
  return (
    <Overlay
      open
      onClose={onClose}
      title={tr('إنشاء رسالة الإعلان', 'Generate listing message')}
      closeBlocked={saving}
      primary={{
        label: tr('اعتماد وحفظ', 'Approve & save'),
        onClick: () => approve(),
        busy: saving,
        disabledReason: startError ? tr('لم يبدأ إنشاء الرسالة؛ أعد المحاولة أولاً', 'The message has not started; try again first')
          : inFlight ? tr('انتظر حتى ينتهي تنظيف الصور', 'Wait for the photos to be cleaned')
          : completed.length === 0 ? tr('لا توجد صور منظّفة بعد', 'No cleaned photos yet') : undefined,
      }}
    >
      <div className="flex flex-col gap-4">
        {/* Status line */}
        <p className="records-note" role="status">
          {inFlight
            ? tr(
              `تم إنشاء الرسالة — جارٍ تنظيف الصور (${completed.length}/${cleaning.length})…`,
              `Message created — cleaning images (${completed.length}/${cleaning.length})…`,
            )
            : cleaning.length > 0
              ? tr(
                `اكتمل تنظيف ${completed.length} صورة. راجِع ووافِق.`,
                `Cleaned ${completed.length} image(s). Review and approve.`,
              )
              : tr('جارٍ التحضير…', 'Preparing…')}
        </p>

        {refusalBanner}
        {startErrorText && <ErrorBox message={startErrorText} onRetry={runGeneration} isAr={isAr} />}

        {/* Editable name */}
        <TextField label={tr('اسم القالب', 'Template name')} value={name} onChange={setName} placeholder={listingTitle} />

        {/* Editable message */}
        <div className="records-tools" style={{ justifyContent: 'space-between' }}>
          <h3 className="records-h3" style={{ margin: 0 }}>{tr('نص الرسالة', 'Message text')}</h3>
          <Button tone="quiet" icon={<Sparkles />} busy={textLoading} onClick={() => regenText()}>
            {tr('إعادة كتابة', 'Rewrite')}
          </Button>
        </div>
        {textError && <ErrorBox message={textError} onRetry={regenText} isAr={isAr} />}
        <div className="records-two">
          <TextField label={tr('النص العربي', 'Arabic text')} textarea rows={8} dir="rtl" value={bodyAr} onChange={(v) => editBodies(v, bodyEn)} />
          <TextField label={tr('النص الإنجليزي', 'English text')} textarea rows={8} dir="ltr" value={bodyEn} onChange={(v) => editBodies(bodyAr, v)} />
        </div>

        {/* Cleaning grid */}
        {cleaning.length > 0 && (
          <div className="records-tools" style={{ justifyContent: 'space-between' }}>
            <h3 className="records-h3" style={{ margin: 0 }}>{tr('الصور (بعد إزالة النص)', 'Photos (text removed)')}</h3>
            {!inFlight && (
              <Button tone="quiet" icon={<RefreshCw />} onClick={() => void redo(cleaning.map((c) => c.id))}>
                {tr('إعادة تنظيف الكل', 'Redo all')}
              </Button>
            )}
          </div>
        )}
        <div className="records-media">
          {cleaning
            .slice()
            .sort((a, b) => a.image_index - b.image_index)
            .map((c) => (
              <CleaningTile key={c.id} entry={c} onRedo={() => void redo([c.id])} isAr={isAr} />
            ))}
        </div>

        {failedCount > 0 && !inFlight && (
          <p className="records-table__error">
            {tr(
              `تعذّر تنظيف ${failedCount} صورة — يمكنك إعادة المحاولة أو المتابعة بدونها.`,
              `${failedCount} image(s) failed — redo them or continue without them.`,
            )}
          </p>
        )}

        {(inFlight || textLoading) && (
          <p className="records-note">
            {tr(
              'يمكنك إغلاق النافذة — العمل يستمر في الخلفية وستصلك إشعارات من مؤشر المهام.',
              'You can close this window — the work continues in the background (see the jobs indicator).',
            )}
          </p>
        )}
      </div>
    </Overlay>
  );

  function regenText() {
    touchedRef.current = false; // let the fresh AI text re-seed the editors
    retryListingText(listingId);
  }
}

/* ─── Small presentational helpers ─────────────────────────────────────── */

function MessagePreview({ ar, en, isAr }: { ar: string; en: string; isAr: boolean }) {
  return (
    <div className="records-two">
      <pre dir="rtl" className="records-preview-text" aria-label={isAr ? 'النص العربي' : 'Arabic text'}>{ar || '—'}</pre>
      <pre dir="ltr" className="records-preview-text" aria-label={isAr ? 'النص الإنجليزي' : 'English text'}>{en || '—'}</pre>
    </div>
  );
}

function ErrorBox({ message, onRetry, isAr }: { message: string; onRetry: () => void; isAr: boolean }) {
  return (
    // The job keeps its own error until a retry clears it, so the banner stays in place with «إعادة المحاولة».
    <FailureBanner placement="in-place" message={message} attempt={1} onRetry={onRetry} retryLabel={isAr ? 'إعادة المحاولة' : 'Retry'} />
  );
}

function CleaningTile({
  entry,
  onRedo,
  isAr,
}: {
  entry: CleaningEntry;
  onRedo: () => void;
  isAr: boolean;
}) {
  const busy = entry.status === 'queued' || entry.status === 'cleaning';
  const failed = entry.status === 'failed';
  const src = entry.output_url || entry.source_url;
  const n = entry.image_index + 1;
  return (
    <div className="records-media__tile" data-busy={busy || undefined}>
      <img src={src} alt="" />
      {busy && <span className="records-media__state" role="status">{isAr ? 'جارٍ التنظيف…' : 'Cleaning…'}</span>}
      {failed && <span className="records-media__state records-media__state--failed">{isAr ? 'فشل' : 'Failed'}</span>}
      {!busy && (
        <IconButton label={isAr ? `إعادة تنظيف الصورة ${n}` : `Redo image ${n}`} icon={<RefreshCw />} onClick={onRedo} />
      )}
      <Num className="sr-only">{n}</Num>
    </div>
  );
}
