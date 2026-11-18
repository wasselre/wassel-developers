/**
 * Phase 3 · B5 — the badge ladder.
 *
 * Spec §6, verbatim: "Badges in priority order — unlinked → expired →
 * duplicate → status → type." Marketing's badge ladder, retargeted at file
 * health, and the ORDER is the point: a tile has room for two badges, so the
 * first thing you see about a file should be the thing most likely to need
 * doing something about.
 *
 * `duplicate` is deliberately NOT rendered per row. `checksum_sha256` is NULL
 * for every file uploaded before B7 (back-computing it would mean downloading
 * 6.3 GB), so a "duplicate" badge today would mark the handful of files that
 * happen to have a checksum and silently miss every real duplicate — worse
 * than no badge. The facet counter still exposes it as a filter, where the
 * partial coverage is visible rather than implied.
 */
import { useTranslation } from 'react-i18next';
import { useAppStore } from '@/stores/appStore';
import type { BusinessFileRow, FileDocumentTypeRow } from '@/types';
import { reachLabel } from '@/lib/files/reach';
import { documentTypeLabel, primaryCategoryLabel, statusLabel } from './labels';

interface Props {
  file: BusinessFileRow;
  types: FileDocumentTypeRow[];
  /** Tiles show at most two badges; the detail panel shows all of them. */
  max?: number;
  /** The LIST layout carries document type in its own column, so repeating it
   *  as the last badge is pure duplication — every row read "Gallery image
   *  Gallery image". Health badges still show, because those have no column. */
  hideType?: boolean;
}

type Badge = { key: string; text: string; tone: 'warn' | 'bad' | 'muted' | 'type' | 'cat' | 'good' | 'public' };

const TONE: Record<Badge['tone'], string> = {
  warn:  'bg-(--standard-earth)/15 text-(--standard-earth) border-(--standard-earth)/25',
  bad:   'bg-(--standard-danger)/15 text-(--standard-danger) border-(--standard-danger)/25',
  muted: 'bg-charcoal/10 text-charcoal/70 border-charcoal/15',
  type:  'bg-copper/10 text-copper border-copper/20',
  // Content category ("what the file IS") — a distinct colour from the copper
  // document-type badge ("which slot it fills"), so the two read as different.
  cat:   'bg-(--standard-success)/12 text-(--standard-success) border-(--standard-success)/25',
  // How far the file may go (files.reach): may leave, public, or stays inside.
  good:  'bg-(--standard-success)/15 text-(--standard-success) border-(--standard-success)/25',
  public: 'bg-copper/15 text-copper border-copper/25',
};

export function badgesFor(
  file: BusinessFileRow,
  types: FileDocumentTypeRow[],
  isAr: boolean,
  t: (k: string, o?: Record<string, unknown>) => string,
): Badge[] {
  const out: Badge[] = [];

  // Whether a file may go to a client is the first thing a person needs to know about it, so the
  // label (and a wait for an approver) comes before the health badges.
  if (file.reach_waiting) {
    out.push({ key: 'waiting', tone: 'warn', text: isAr ? 'بانتظار الاعتماد' : 'Waiting for approval' });
  } else if (file.reach) {
    const tone: Badge['tone'] = file.reach === 'named' ? 'bad' : file.reach === 'public' ? 'public' : file.reach === 'clients' ? 'good' : 'muted';
    out.push({ key: 'reach', tone, text: reachLabel(file.reach, isAr) });
  }

  // link_count counts every place the file is used, seen by the caller or not (record links,
  // property rows, broker approvals, marketing content: app_private.file_use_count).
  if (file.link_count === 0) {
    out.push({ key: 'unlinked', tone: 'warn', text: t('files.library.badge.unlinked') });
  }
  if (file.valid_until && new Date(file.valid_until).getTime() < Date.now()) {
    out.push({ key: 'expired', tone: 'bad', text: t('files.library.badge.expired') });
  }
  if (file.status !== 'active') {
    out.push({ key: 'status', tone: 'muted', text: statusLabel(file.status, t as never) });
  }
  if (!file.reach && file.confidentiality === 'restricted') {
    out.push({ key: 'restricted', tone: 'bad', text: t('files.library.badge.restricted') });
  }
  // Content category ("what it IS") ranks ABOVE document type ("which slot"):
  // with two badge slots on a tile, the category is the one operators asked to
  // see (they were reading the document-type badge as the category). Only shown
  // when set — an unclassified file has no category to show.
  if (file.primary_category) {
    out.push({ key: 'category', tone: 'cat', text: primaryCategoryLabel(file.primary_category, isAr) });
  }
  out.push({
    key: 'type',
    tone: 'type',
    text: documentTypeLabel(file.document_type, types, isAr),
  });
  return out;
}

export default function LibraryBadges({ file, types, max, hideType }: Props) {
  const { t } = useTranslation();
  const isAr = useAppStore((s) => s.language === 'ar');
  const all = badgesFor(file, types, isAr, t).filter((b) => !(hideType && b.key === 'type'));
  const shown = typeof max === 'number' ? all.slice(0, max) : all;

  return (
    <div className="flex flex-wrap items-center gap-1">
      {shown.map((b) => (
        <span
          key={b.key}
          className={`inline-flex items-center px-1.5 py-0.5 rounded-md border text-[10px] font-bold leading-none ${TONE[b.tone]}`}
        >
          {b.text}
        </span>
      ))}
      {typeof max === 'number' && all.length > max && (
        <span className="text-[10px] font-bold text-charcoal/40">+{all.length - max}</span>
      )}
    </div>
  );
}
