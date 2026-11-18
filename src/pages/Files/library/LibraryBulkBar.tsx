/**
 * Phase 3 · B7 (bulk half) — the floating bar shown while files are selected.
 *
 * `position: fixed`, bottom-centre, deliberately OUT of the document flow: the
 * folder page learned that a bar in the flow reflows the grid the moment a
 * selection starts, which moves the tiles out from under the cursor mid-drag
 * and makes the marquee hit-test disagree with what the user sees.
 */
import { useTranslation } from 'react-i18next';
import { Download, Link2, Pencil, Trash2, X } from 'lucide-react';
import { Button, IconButton } from '@/components/ui/standard/Button';

interface Props {
  count: number;
  busy: boolean;
  onEdit: () => void;
  onLink: () => void;
  onDownload: () => void;
  /** Omitted where the host page offers no delete. */
  onDelete?: () => void;
  onClear: () => void;
}

export default function LibraryBulkBar({ count, busy, onEdit, onLink, onDownload, onDelete, onClear }: Props) {
  const { t } = useTranslation();
  if (count === 0) return null;

  // Contained on every screen (UI-DS4-2): on a phone it spans the width with a margin, the count and Clear on the
  // first line and the actions wrapping below at the standard tap size; on a computer it floats bottom-centre.
  return (
    <div
      // data-no-marquee: a mousedown on the bar must never start a rectangle,
      // and the bar sits over the grid.
      data-no-marquee
      data-library-bulk-bar
      className="fixed z-40 bottom-3 inset-x-3 md:inset-x-auto md:bottom-6 md:left-1/2 md:-translate-x-1/2 md:max-w-[calc(100vw-48px)] flex flex-wrap items-center gap-2 px-3 py-2 rounded-2xl bg-(--standard-white) border border-(--standard-sand) shadow-(--standard-shadow)"
      role="toolbar"
      aria-label={t('files.bulk.toolbar')}
    >
      <span className="ps-1 text-sm font-bold text-charcoal tabular-nums">
        {t('files.bulk.selected', { count })}
      </span>
      <IconButton label={t('files.bulk.clear')} icon={<X aria-hidden />} onClick={onClear} className="ms-auto md:order-last md:ms-0" />
      <div className="w-full md:w-auto flex flex-wrap gap-2">
        <Button tone="secondary" busy={busy} icon={<Pencil aria-hidden />} onClick={onEdit}>{t('files.bulk.edit')}</Button>
        <Button tone="secondary" disabled={busy} icon={<Link2 aria-hidden />} onClick={onLink}>{t('files.bulk.link')}</Button>
        <Button tone="secondary" disabled={busy} icon={<Download aria-hidden />} onClick={onDownload}>{t('files.bulk.download')}</Button>
        {onDelete && (
          <Button tone="danger" disabled={busy} icon={<Trash2 aria-hidden />} onClick={onDelete}>{t('files.bulk.delete')}</Button>
        )}
      </div>
    </div>
  );
}
