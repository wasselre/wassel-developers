import { useCallback, useEffect, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { BadgeCheck, Clock, Eye } from 'lucide-react';
import { Overlay } from '@/components/ui/standard/Overlay';
import { Button } from '@/components/ui/standard/Button';
import { TextField } from '@/components/ui/standard/Field';
import { FailureBanner } from '@/components/ui/standard/FailureBanner';
import { EmptyState, FailedState, LoadingShapes } from '@/components/ui/standard/States';
import { atTheTop } from '@/lib/atTheTop';
import { useAppStore } from '@/stores/appStore';
import {
  getVersion,
  listVersions,
  snapshotVersion,
  type DocVersionFull,
  type DocVersionMeta,
  type VersionKind,
} from '@/lib/documents/versions';

/**
 * Version history browser. Lists snapshots newest-first, previews one
 * (rendered from its stored content_html inside the doc-styling surface),
 * lets editors stamp a labeled manual version, and restores old content.
 *
 * Restore contract (owned by the PAGE via onRestore): snapshot the CURRENT
 * content first (kind='restore' — the safety net), then setContent + save.
 */

interface Props {
  open: boolean;
  fileId: string;
  /** Current doc version + content getters — for manual snapshots. */
  docVersion: number;
  getJson: () => Record<string, unknown>;
  getHtml: () => string;
  canEdit: boolean;
  onClose: () => void;
  /** Apply a version's content to the live editor (page restores + saves). */
  onRestore: (v: DocVersionFull) => Promise<void>;
}

export default function VersionHistoryModal({
  open,
  fileId,
  docVersion,
  getJson,
  getHtml,
  canEdit,
  onClose,
  onRestore,
}: Props) {
  const { t } = useTranslation();
  const isAr = useAppStore((s) => s.language === 'ar');
  const users = useAppStore((s) => s.users);

  const [versions, setVersions] = useState<DocVersionMeta[]>([]);
  const [loading, setLoading] = useState(false);
  const [preview, setPreview] = useState<DocVersionFull | null>(null);
  const [previewLoading, setPreviewLoading] = useState<string | null>(null);
  const [label, setLabel] = useState('');
  const [saving, setSaving] = useState(false);
  const [confirmRestore, setConfirmRestore] = useState<DocVersionFull | null>(null);
  const [restoring, setRestoring] = useState(false);
  /** Failed list loads in a row; a failed list is never shown as "no versions yet". */
  const [listFailure, setListFailure] = useState(0);
  const [restoreFailure, setRestoreFailure] = useState<{ message: string; attempt: number } | null>(null);

  const refresh = useCallback(() => {
    if (!fileId) return;
    setLoading(true);
    return listVersions(fileId)
      .then((rows) => { setVersions(rows); setListFailure(0); })
      .catch((reason) => { setListFailure((n) => n + 1); throw reason; })
      .finally(() => setLoading(false));
  }, [fileId]);

  useEffect(() => {
    if (open) {
      void refresh()?.catch(() => undefined);
      setPreview(null);
      setConfirmRestore(null);
      setRestoreFailure(null);
      setLabel('');
    }
  }, [open, refresh]);

  const userName = (id: string | null): string => {
    if (!id) return t('doc.versions.system');
    const u = users.find((x) => x.id === id);
    return u ? (isAr ? u.name_ar : u.name_en) || u.email : t('doc.comments.unknown_user');
  };

  const fmtTime = (iso: string): string =>
    new Date(iso).toLocaleString(isAr ? 'ar-SA' : 'en-GB', { dateStyle: 'medium', timeStyle: 'short' });

  const kindMeta: Record<VersionKind, { label: string; cls: string }> = {
    auto: { label: t('doc.versions.kind_auto'), cls: 'bg-(--standard-cream) text-(--standard-earth)' },
    manual: { label: t('doc.versions.kind_manual'), cls: 'bg-(--standard-cream) text-charcoal' },
    approval: { label: t('doc.versions.kind_approval'), cls: 'bg-(--standard-success-surface) text-(--standard-success)' },
    restore: { label: t('doc.versions.kind_restore'), cls: 'bg-(--standard-sand) text-(--standard-earth)' },
  };

  const saveManual = async () => {
    if (saving) return;
    setSaving(true);
    try {
      await snapshotVersion({
        fileId,
        docVersion,
        kind: 'manual',
        label,
        contentJson: getJson(),
        contentHtml: getHtml(),
      });
      setLabel('');
      refresh();
    } catch {
      // surfaced by the lib
    } finally {
      setSaving(false);
    }
  };

  const openPreview = async (meta: DocVersionMeta) => {
    setPreviewLoading(meta.id);
    try {
      const full = await getVersion(meta.id);
      if (full) setPreview(full);
    } catch {
      // surfaced by the lib
    } finally {
      setPreviewLoading(null);
    }
  };

  const restore = async () => {
    if (!confirmRestore || restoring) return;
    setRestoring(true);
    try {
      // The page snapshots the current content first, so a restore can itself be restored later.
      await onRestore(confirmRestore);
      setConfirmRestore(null);
      setPreview(null);
      setRestoreFailure(null);
      void refresh()?.catch(() => undefined);
    } catch (reason) {
      setRestoreFailure((current) => ({ message: reason instanceof Error ? reason.message : String(reason), attempt: (current?.attempt ?? 0) + 1 }));
    } finally {
      setRestoring(false);
    }
  };

  // One dialog, three steps (list, a version, confirm restore); Back returns a step and never stacks a second dialog.
  const step: 'list' | 'preview' | 'confirm' = confirmRestore ? 'confirm' : preview ? 'preview' : 'list';
  const back = () => {
    if (step === 'confirm') { setConfirmRestore(null); setRestoreFailure(null); }
    else if (step === 'preview') setPreview(null);
    else onClose();
  };
  const versionLine = (v: DocVersionFull) => (
    <div className="flex flex-wrap items-center gap-2 text-sm text-(--standard-earth)">
      <BadgeCheck size={15} className="text-(--standard-earth)" aria-hidden />
      <span className="font-bold text-charcoal">{fmtTime(v.created_at)}</span>
      <span>· {userName(v.created_by_user_id)}</span>
      {v.label && <span dir="auto">· {v.label}</span>}
    </div>
  );

  return (
    <Overlay
      open={open}
      onClose={step === 'list' ? onClose : back}
      closeBlocked={restoring}
      size="wide"
      title={step === 'confirm' ? t('doc.versions.restore_title') : t('doc.versions.title')}
      primary={
        step === 'preview' && canEdit && preview ? { label: t('doc.versions.restore'), onClick: () => setConfirmRestore(preview) }
        : step === 'confirm' ? { label: t('doc.versions.restore'), onClick: () => void restore(), busy: restoring }
        : undefined
      }
      secondary={step !== 'list' ? { label: isAr ? 'رجوع' : 'Back', onClick: back } : undefined}
    >
      {step === 'confirm' && confirmRestore ? (
        <div key="confirm" ref={atTheTop} className="space-y-3">
          {versionLine(confirmRestore)}
          <p className="text-sm text-charcoal">{t('doc.versions.restore_msg')}</p>
          {restoreFailure && (
            <FailureBanner message={restoreFailure.message} attempt={restoreFailure.attempt} onRetry={restore} onClose={() => setRestoreFailure(null)} />
          )}
        </div>
      ) : step === 'preview' && preview ? (
        <div key="preview" ref={atTheTop} className="space-y-3">
          {versionLine(preview)}
          <div
            className="wassel-doc-surface max-h-[55vh] overflow-y-auto rounded-lg border border-(--standard-cream) bg-white p-5 doc-version-preview"
            dir="auto"
            // Stored render of OUR OWN editor output (same sanitization path
            // as the live share view) — not arbitrary user HTML.
            dangerouslySetInnerHTML={{ __html: preview.content_html }}
          />
        </div>
      ) : (
        <div key="list" ref={atTheTop} className="space-y-4">
          {/* Manual snapshot composer (editors only). */}
          {canEdit && (
            <div className="flex items-end gap-2 flex-wrap">
              <div className="flex-1 min-w-48">
                <TextField
                  label={t('doc.versions.label_placeholder')}
                  value={label}
                  onChange={setLabel}
                  placeholder={t('doc.versions.label_placeholder')}
                  dir="auto"
                />
              </div>
              <Button tone="secondary" busy={saving} onClick={() => void saveManual()}>
                {t('doc.versions.save_now')}
              </Button>
            </div>
          )}

          {listFailure > 0 ? (
            <FailedState
              attempt={listFailure}
              message={isAr ? 'تعذّر تحميل النسخ. لم يتغير شيء في المستند. أعد المحاولة.' : 'The versions could not be loaded. Nothing in the document changed. Try again.'}
              onRetry={() => refresh() ?? undefined}
            />
          ) : loading && versions.length === 0 ? (
            <LoadingShapes variant="list" rows={3} label={t('doc.versions.title')} />
          ) : versions.length === 0 ? (
            <EmptyState message={t('doc.versions.empty')} />
          ) : (
            <ul className="max-h-[50vh] overflow-y-auto space-y-1.5">
              {versions.map((v) => (
                <li
                  key={v.id}
                  className="flex items-center gap-2.5 rounded-lg border border-(--standard-cream) bg-white ps-3"
                >
                  <Clock size={14} className="text-(--standard-earth) shrink-0" aria-hidden />
                  <div className="flex-1 min-w-0 py-2">
                    <div className="flex items-center gap-2 flex-wrap">
                      <span className="text-sm font-bold text-charcoal">{fmtTime(v.created_at)}</span>
                      <span className={`text-xs font-bold px-1.5 py-0.5 rounded-full ${kindMeta[v.kind].cls}`}>
                        {kindMeta[v.kind].label}
                      </span>
                      {v.label && <span className="text-xs text-charcoal truncate" dir="auto">{v.label}</span>}
                    </div>
                    <div className="text-xs text-(--standard-earth)">
                      {userName(v.created_by_user_id)} · v{v.doc_version}
                    </div>
                  </div>
                  <Button
                    tone="quiet"
                    busy={previewLoading === v.id}
                    icon={<Eye aria-hidden />}
                    aria-label={`${t('doc.versions.preview')} ${fmtTime(v.created_at)}`}
                    onClick={() => void openPreview(v)}
                  >
                    {t('doc.versions.preview')}
                  </Button>
                </li>
              ))}
            </ul>
          )}
        </div>
      )}
    </Overlay>
  );
}
