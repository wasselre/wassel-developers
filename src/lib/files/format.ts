/**
 * Small UI helpers for the Files System (formatting, icon resolution, etc.).
 */

import {
  FileText,
  FileImage,
  Film,
  Music,
  FileArchive,
  File,
  FileEdit,
  type LucideIcon,
} from 'lucide-react';
import type { FilePreviewKind } from '@/types';

export function formatBytes(bytes: number, isAr = false): string {
  if (!Number.isFinite(bytes) || bytes < 0) return '—';
  if (bytes === 0) return isAr ? '0 بايت' : '0 B';
  const KB = 1024;
  const MB = KB * 1024;
  const GB = MB * 1024;
  if (bytes >= GB) return `${(bytes / GB).toFixed(2)} ${isAr ? 'جيجابايت' : 'GB'}`;
  if (bytes >= MB) return `${(bytes / MB).toFixed(1)} ${isAr ? 'ميجابايت' : 'MB'}`;
  if (bytes >= KB) return `${(bytes / KB).toFixed(0)} ${isAr ? 'كيلوبايت' : 'KB'}`;
  return `${bytes} ${isAr ? 'بايت' : 'B'}`;
}

export const kindIcon: Record<FilePreviewKind, LucideIcon> = {
  image: FileImage,
  pdf: FileText,
  video: Film,
  audio: Music,
  document: FileText,
  wassel_doc: FileEdit,
  archive: FileArchive,
  other: File,
};

/** Brand-aware accent color per file kind, used for card tile backgrounds. */
/**
 * The generated glyph tile shown when a file has no picture of its own. It is app chrome, not the file's content or
 * a status, so it uses the named palette (B1): a cream tile with an earth glyph; Wassel's own documents keep the
 * copper glyph (copper is for icons) so they still read as the native type. The kind's icon and label still tell
 * the kinds apart.
 */
export const kindAccent: Record<FilePreviewKind, { bg: string; fg: string }> = {
  image:      { bg: 'bg-(--standard-cream)', fg: 'text-(--standard-earth)' },
  pdf:        { bg: 'bg-(--standard-cream)', fg: 'text-(--standard-earth)' },
  video:      { bg: 'bg-(--standard-cream)', fg: 'text-(--standard-earth)' },
  audio:      { bg: 'bg-(--standard-cream)', fg: 'text-(--standard-earth)' },
  document:   { bg: 'bg-(--standard-cream)', fg: 'text-(--standard-earth)' },
  wassel_doc: { bg: 'bg-(--standard-cream)', fg: 'text-(--standard-copper)' },
  archive:    { bg: 'bg-(--standard-cream)', fg: 'text-(--standard-earth)' },
  other:      { bg: 'bg-(--standard-cream)', fg: 'text-(--standard-earth)' },
};

/** Human-friendly file kind label. */
export function kindLabel(kind: FilePreviewKind, isAr: boolean): string {
  if (isAr) {
    return {
      image: 'صورة',
      pdf: 'PDF',
      video: 'فيديو',
      audio: 'صوت',
      document: 'مستند',
      wassel_doc: 'مستند وصل',
      archive: 'أرشيف',
      other: 'ملف',
    }[kind];
  }
  return {
    image: 'Image',
    pdf: 'PDF',
    video: 'Video',
    audio: 'Audio',
    document: 'Document',
    wassel_doc: 'Wassel Doc',
    archive: 'Archive',
    other: 'File',
  }[kind];
}
