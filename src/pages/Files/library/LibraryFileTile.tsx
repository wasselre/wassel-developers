/** One file card. Thumbnails are batch-signed by the page, never per tile. */
import { useTranslation } from 'react-i18next';
import { Link2, Play } from 'lucide-react';
import { useAppStore } from '@/stores/appStore';
import { formatBytes, kindAccent, kindIcon } from '@/lib/files/format';
import type { BusinessFileRow, FileDocumentTypeRow } from '@/types';
import LibraryBadges from './LibraryBadges';
import ThumbImg from '../components/ThumbImg';
import VideoDurationBadge from '@/components/files/VideoDurationBadge';

interface Props {
  file: BusinessFileRow;
  types: FileDocumentTypeRow[];
  thumbUrl?: string | null;
  fullUrl?: string | null;
  active: boolean;
  selected: boolean;
  selectionActive: boolean;
  onOpen: (f: BusinessFileRow) => void;
  onToggle: (f: BusinessFileRow, additive: boolean) => void;
}

export default function LibraryFileTile({ file, types, thumbUrl, fullUrl, active, selected, selectionActive, onOpen, onToggle }: Props) {
  const { t } = useTranslation();
  const isAr = useAppStore((s) => s.language === 'ar');
  const Icon = kindIcon[file.kind];
  const accent = kindAccent[file.kind];

  return (
    <div className="group relative w-full">
      {/* A native input is keyboard-focusable and named. It is a sibling of the
          card button, never a nested interactive element. */}
      {/* The 20px box sits in a label that is the standard tap size (UI-DS4-2); on a phone, which has no hover,
          it is always shown so touch selection is discoverable. */}
      <label
        data-library-select
        data-no-marquee
        className={`absolute top-0 inset-s-0 z-10 w-(--standard-tap-phone) h-(--standard-tap-phone) md:w-(--standard-tap-computer) md:h-(--standard-tap-computer) flex items-center justify-center cursor-pointer transition-opacity max-md:opacity-100 ${
          selected || selectionActive ? 'opacity-100' : 'opacity-0 group-hover:opacity-100 focus-within:opacity-100'
        }`}
      >
        <input
          type="checkbox"
          checked={selected}
          onChange={() => onToggle(file, true)}
          aria-label={t('files.library.select_file', { name: file.title })}
          className="w-5 h-5 rounded-md accent-(--standard-copper) cursor-pointer focus:outline-hidden focus-visible:ring-2 focus-visible:ring-(--standard-copper)"
        />
      </label>
      <button
        type="button"
        data-selectable-id={file.id}
        data-selectable-kind="file"
        onClick={(e) => {
          if (e.ctrlKey || e.metaKey || e.shiftKey) { onToggle(file, true); return; }
          if (selectionActive) { onToggle(file, false); return; }
          onOpen(file);
        }}
        className={`text-start w-full rounded-2xl border bg-white overflow-hidden transition-all hover:shadow-md focus:outline-hidden focus:ring-2 focus:ring-copper/30 ${
          selected ? 'border-copper ring-2 ring-copper/30'
            : active ? 'border-copper ring-2 ring-copper/15'
            : 'border-sand/30'
        }`}
        aria-pressed={selected || active}
      >
        <div className={`relative h-32 flex items-center justify-center ${accent.bg}`}>
          {thumbUrl ? (
            <ThumbImg src={thumbUrl} fallbackSrc={file.kind === 'image' ? fullUrl : null} className="w-full h-full object-cover" />
          ) : (
            <Icon size={30} className={accent.fg} aria-hidden />
          )}
          {file.kind === 'video' && (
            <>
              <span className="absolute inset-0 flex items-center justify-center" aria-hidden>
                <span className="flex h-9 w-9 items-center justify-center rounded-full bg-white/90 text-charcoal shadow-sm">
                  <Play size={15} className="ms-0.5" fill="currentColor" />
                </span>
              </span>
              <VideoDurationBadge seconds={file.duration_seconds} />
            </>
          )}
          {file.link_count > 0 && (
            <span
              className="absolute top-2 inset-e-2 inline-flex items-center gap-1 px-1.5 py-0.5 rounded-md bg-white/90 border border-sand/40 text-[10px] font-bold text-charcoal/70"
              title={t('files.library.linked_count', { count: file.link_count })}
            >
              <Link2 size={10} aria-hidden />
              {file.link_count}
            </span>
          )}
        </div>

        <div className="p-3 space-y-2">
          <div className="text-sm font-bold text-charcoal line-clamp-2 leading-snug" dir="auto" title={file.title}>
            {file.title}
          </div>
          {file.kind === 'video' && file.ai_description && (
            <div className="text-[11px] leading-snug text-charcoal/55 line-clamp-2" dir="auto" title={file.ai_description}>
              {file.ai_description}
            </div>
          )}
          <LibraryBadges file={file} types={types} max={2} />
          <div className="text-[11px] text-charcoal/45">{formatBytes(file.size_bytes, isAr)}</div>
        </div>
      </button>
    </div>
  );
}
