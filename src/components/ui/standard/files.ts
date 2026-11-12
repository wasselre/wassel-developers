import { number } from './format';
import type { StandardLanguage } from './language';

export type FileKind = 'image' | 'pdf' | 'other';

export type FileStatus = 'uploading' | 'done' | 'failed';

/** A file as a screen shows it. Uploading stays with the caller; this only describes where it is. */
export interface StandardFile {
  id: string;
  name: string;
  /** The MIME type ("image/jpeg", "application/pdf"). */
  type?: string;
  size?: number;
  /** Where the finished file can be viewed and downloaded (an object URL or a signed link). */
  url?: string;
  status: FileStatus;
  /** Upload progress from 0 to 1 while uploading (P9.3). */
  progress?: number;
  /** Why the upload failed, in words the person understands (W4). */
  error?: string;
  /** A line under the name, for example who accepted it. */
  meta?: string;
}

export function fileKind(file: Pick<StandardFile, 'name' | 'type'>): FileKind {
  const type = file.type?.toLowerCase() ?? '';
  const name = file.name.toLowerCase();
  if (type.startsWith('image/') || /\.(png|jpe?g|gif|webp|heic|heif|avif)$/.test(name)) return 'image';
  if (type === 'application/pdf' || name.endsWith('.pdf')) return 'pdf';
  return 'other';
}

const UNITS = {
  ar: ['بايت', 'كيلوبايت', 'ميجابايت', 'جيجابايت'],
  en: ['B', 'KB', 'MB', 'GB'],
} as const;

/** "420 كيلوبايت", "1.1 ميجابايت" with Latin digits (B6.1). */
export function fileSize(bytes: number, language: StandardLanguage = 'ar') {
  let value = Math.max(0, bytes);
  let unit = 0;
  while (value >= 1024 && unit < UNITS.ar.length - 1) {
    value /= 1024;
    unit += 1;
  }
  const rounded = unit === 0 || value >= 100 ? Math.round(value) : Math.round(value * 10) / 10;
  return `${number(rounded, 1)} ${UNITS[language][unit]}`;
}

const KIND_WORDS = {
  ar: { image: 'صورة', pdf: 'PDF', other: 'ملف' },
  en: { image: 'Image', pdf: 'PDF', other: 'File' },
} as const;

export function fileKindWord(kind: FileKind, language: StandardLanguage = 'ar') {
  return KIND_WORDS[language][kind];
}

/** A whole-number percentage for 0–1 progress, clamped. */
export function progressPercent(progress: number | undefined) {
  if (progress === undefined || !Number.isFinite(progress)) return 0;
  return Math.round(Math.min(1, Math.max(0, progress)) * 100);
}

/** Starts a download without leaving the page (P9.4). */
export function downloadFile(url: string, name: string) {
  if (typeof document === 'undefined') return;
  const link = document.createElement('a');
  link.href = url;
  link.download = name;
  link.target = '_blank';
  link.rel = 'noopener';
  link.style.display = 'none';
  document.body.appendChild(link);
  link.click();
  link.remove();
}
