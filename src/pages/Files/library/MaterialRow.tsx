/**
 * One line of Marketing material's list view. It says and does what LibraryFileRow does on the other pages (title, tags,
 * type, linked records, owner, date, size and length; open, Ctrl/Shift click), at the standard's text sizes; on a phone
 * the facts step under the title.
 */
import { useTranslation } from 'react-i18next';
import { StatusChip } from '@/components/ui/standard/Chips';
import { formatBytes, kindIcon } from '@/lib/files/format';
import { formatVideoDuration } from '@/lib/files/transcripts';
import { useAppStore } from '@/stores/appStore';
import type { BusinessFileRow, FileDocumentTypeRow, PageLinkSummary } from '@/types';
import ThumbImg from '../components/ThumbImg';
import { documentTypeLabel, ownerLabel } from './labels';
import { materialTags } from './MaterialTile';
import './material.css';

/** «4 Dec 2026»: the library's own short date writes the day with a zero, «04 Dec 2026». */
export function rowDate(iso: string, ar: boolean): string {
  return new Date(iso).toLocaleDateString(ar ? 'ar-SA-u-nu-latn-ca-gregory' : 'en-GB', { day: 'numeric', month: 'short', year: 'numeric' });
}

interface Props {
  file: BusinessFileRow;
  types: FileDocumentTypeRow[];
  links: PageLinkSummary[] | undefined;
  thumbUrl: string | null;
  fullUrl: string | null;
  hideType: boolean;
  active: boolean;
  selected: boolean;
  selectionActive: boolean;
  onOpen: (f: BusinessFileRow) => void;
  onToggle: (f: BusinessFileRow, additive: boolean) => void;
}

export default function MaterialRow({ file, types, links, thumbUrl, fullUrl, hideType, active, selected, selectionActive, onOpen, onToggle }: Props) {
  const { t } = useTranslation();
  const ar = useAppStore((s) => s.language === 'ar');
  const users = useAppStore((s) => s.users);
  const Icon = kindIcon[file.kind];
  const duration = file.kind === 'video' ? formatVideoDuration(file.duration_seconds) : null;
  const linked = links?.length
    ? links.map((l) => `${(ar ? l.model_label_ar : l.model_label_en) || l.model_name} (${l.count})`).join(ar ? '، ' : ', ')
    : file.link_count > 0 ? t('files.library.linked_count', { count: file.link_count }) : t('files.library.badge.unlinked');
  return (
    <button
      type="button"
      data-selectable-id={file.id}
      data-selectable-kind="file"
      className="material-row"
      data-chosen={selected || active ? 'yes' : undefined}
      aria-pressed={selected || active}
      onClick={(e) => {
        if (e.ctrlKey || e.metaKey || e.shiftKey) { onToggle(file, true); return; }
        if (selectionActive) { onToggle(file, false); return; }
        onOpen(file);
      }}
    >
      <span className="material-row__thumb">{thumbUrl ? <ThumbImg src={thumbUrl} fallbackSrc={file.kind === 'image' ? fullUrl : null} /> : <Icon aria-hidden />}</span>
      <span className="material-row__main">
        <span className="material-tile__title" dir="auto" title={file.title}>{file.title}</span>
        {!hideType && <span className="material-row__fact">{documentTypeLabel(file.document_type, types, ar)}</span>}
      </span>
      <span className="material-row__tags">{materialTags(file, types, true, ar, t).map((tag) => <StatusChip key={tag.key} tone={tag.tone}>{tag.text}</StatusChip>)}</span>
      <span className="material-row__facts">
        <span className="material-row__fact" dir="auto" title={linked}>{linked}</span>
        <span className="material-row__fact material-row__owner" dir="auto">{ownerLabel(file.owner_user_id, users, ar)}</span>
        <span className="material-row__fact material-row__end">
          <span>{rowDate(file.created_at, ar)}</span>
          <span className="material-row__size">{formatBytes(file.size_bytes, ar)}{duration && <> · <bdi>{duration}</bdi></>}</span>
        </span>
      </span>
    </button>
  );
}
