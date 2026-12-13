/**
 * One picture card of Marketing material (/m/library): a 4:3 picture, the title on one line, who can see the file and
 * what it is as tags, and where it is used. The description and the size are in the file's details.
 *
 * It presses like LibraryFileTile (open, Ctrl/Shift click, a press while selecting, the tick box, the drag) and keeps
 * the same data attributes, which the drag selection reads.
 */
import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Link2, Play } from 'lucide-react';
import { StatusChip, type StatusTone } from '@/components/ui/standard/Chips';
import { kindIcon } from '@/lib/files/format';
import { mayLeave, reachLabel } from '@/lib/files/reach';
import { formatVideoDuration } from '@/lib/files/transcripts';
import { useAppStore } from '@/stores/appStore';
import type { BusinessFileRow, FileDocumentTypeRow } from '@/types';
import ThumbImg from '../components/ThumbImg';
import { documentTypeLabel, primaryCategoryLabel, statusLabel } from './labels';
import './material.css';

interface Props {
  file: BusinessFileRow;
  types: FileDocumentTypeRow[];
  thumbUrl: string | null;
  fullUrl: string | null;
  /** The page has asked for its pictures and has the answer: a file with none can say so. */
  picturesReady: boolean;
  /** The group's heading already names the type, so the card does not repeat it (P13.S2.1). */
  hideType: boolean;
  active: boolean;
  selected: boolean;
  selectionActive: boolean;
  onOpen: (f: BusinessFileRow) => void;
  onToggle: (f: BusinessFileRow, additive: boolean) => void;
}

/** A type and the content categories that only say it again, where the two are stored under different names. */
const SAME_AS_TYPE: Record<string, readonly string[]> = {
  raw_footage: ['raw_photo', 'raw_video'],
  other: ['general_file'],
  floor_plan: ['unit_plan'],
};

/** Whether the category tells nothing the type does not. By the stored values: their names are each company's, per language. */
export function categoryRepeatsType(category: string, type: string): boolean {
  return category === type || SAME_AS_TYPE[type]?.includes(category) === true;
}

/** Who can see the file, then what needs attention, then what it is. Shared by the card and the list row. */
export function materialTags(file: BusinessFileRow, types: FileDocumentTypeRow[], hideType: boolean, isAr: boolean, t: ReturnType<typeof useTranslation>['t']) {
  const tags: Array<{ key: string; tone: StatusTone; text: string }> = [];
  if (file.reach_waiting) tags.push({ key: 'reach', tone: 'sand', text: isAr ? 'بانتظار الاعتماد' : 'Waiting for approval' });
  else if (file.reach) tags.push({ key: 'reach', tone: mayLeave(file.reach) ? 'sand' : 'quiet', text: reachLabel(file.reach, isAr) });
  else if (file.confidentiality === 'restricted') tags.push({ key: 'reach', tone: 'quiet', text: t('files.library.badge.restricted') });
  if (file.valid_until && new Date(file.valid_until).getTime() < Date.now()) tags.push({ key: 'expired', tone: 'danger', text: t('files.library.badge.expired') });
  if (file.status !== 'active') tags.push({ key: 'status', tone: 'quiet', text: statusLabel(file.status, t) });
  if (file.primary_category && !categoryRepeatsType(file.primary_category, file.document_type)) {
    tags.push({ key: 'category', tone: 'quiet', text: primaryCategoryLabel(file.primary_category, isAr) });
  }
  if (!hideType) tags.push({ key: 'type', tone: 'quiet', text: documentTypeLabel(file.document_type, types, isAr) });
  return tags;
}

/** A wide picture fills the area; a square or tall one, and any document page, is shown whole. Never stretched. */
function Picture({ file, src, fallback, onFailed }: { file: BusinessFileRow; src: string; fallback: string | null; onFailed: () => void }) {
  const [wide, setWide] = useState(Boolean(file.width_px && file.height_px && file.width_px > file.height_px));
  return (
    <span
      className={`material-tile__frame${wide && file.kind !== 'pdf' ? ' material-tile__frame--fill' : ''}`}
      onLoadCapture={(e) => { const img = e.target as HTMLImageElement; setWide(img.naturalWidth > img.naturalHeight); }}
      // ThumbImg tries the original once; when that fails too there is no picture to show.
      onErrorCapture={(e) => { if ((e.target as HTMLImageElement).getAttribute('src') === (fallback ?? src)) onFailed(); }}
    >
      <ThumbImg src={src} fallbackSrc={fallback} />
    </span>
  );
}

export default function MaterialTile({ file, types, thumbUrl, fullUrl, picturesReady, hideType, active, selected, selectionActive, onOpen, onToggle }: Props) {
  const { t } = useTranslation();
  const isAr = useAppStore((s) => s.language === 'ar');
  const [failedUrl, setFailedUrl] = useState<string | null>(null);
  const Icon = kindIcon[file.kind];
  const picture = thumbUrl && thumbUrl !== failedUrl ? thumbUrl : null;
  const duration = file.kind === 'video' ? formatVideoDuration(file.duration_seconds) : null;

  return (
    <div className="material-tile" data-selecting={selected || selectionActive ? 'yes' : undefined}>
      {/* A sibling of the card button, never inside it. Always shown on a phone, which has no hover. */}
      <label data-library-select data-no-marquee className="material-tile__select">
        <input type="checkbox" checked={selected} onChange={() => onToggle(file, true)}
          aria-label={t('files.library.select_file', { name: file.title })} />
      </label>
      <button
        type="button"
        data-selectable-id={file.id}
        data-selectable-kind="file"
        className="material-tile__card"
        data-chosen={selected || active ? 'yes' : undefined}
        aria-pressed={selected || active}
        onClick={(e) => {
          if (e.ctrlKey || e.metaKey || e.shiftKey) { onToggle(file, true); return; }
          if (selectionActive) { onToggle(file, false); return; }
          onOpen(file);
        }}
      >
        <span className="material-tile__picture">
          {picture ? (
            <Picture key={picture} file={file} src={picture} fallback={file.kind === 'image' ? fullUrl : null} onFailed={() => setFailedUrl(picture)} />
          ) : (picturesReady || thumbUrl) && (
            <span className="material-tile__none">
              <Icon aria-hidden />
              <span>{isAr ? 'لا صورة لعرضها' : 'No picture to show'}</span>
            </span>
          )}
          {file.kind === 'video' && (
            <span className="material-tile__video" dir="ltr">
              <Play aria-hidden />
              {duration ?? <span className="standard-visually-hidden">{t('files.library.kind.video')}</span>}
            </span>
          )}
        </span>
        <span className="material-tile__text">
          <span className="material-tile__title" dir="auto" title={file.title}>{file.title}</span>
          <span className="material-tile__tags">
            {materialTags(file, types, hideType, isAr, t).map((tag) => <StatusChip key={tag.key} tone={tag.tone} className={`material-tag--${tag.key}`}>{tag.text}</StatusChip>)}
          </span>
          <span className="material-tile__used">
            <Link2 aria-hidden />
            {file.link_count > 0 ? (isAr ? `مستخدم في ${file.link_count}` : `Used in ${file.link_count}`) : t('files.library.badge.unlinked')}
          </span>
        </span>
      </button>
    </div>
  );
}
