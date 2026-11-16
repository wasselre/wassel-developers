/**
 * Settings → File AI (Sales V1 S5): the company's File AI settings, lists, queue and use, through the
 * permission-checked functions of migration 20261116500000 (files.ai_settings_view to read,
 * files.ai_settings_manage to change). The page takes this as a prop so the preview can answer in memory.
 */
import { supabase } from '@/lib/supabase';

export type FileKind = 'image' | 'pdf' | 'document' | 'video' | 'audio';
export type FillField = 'description' | 'title' | 'primary_category' | 'subjects' | 'asset_nature' | 'acquisition_source'
  | 'usage_rights' | 'production_state' | 'tags';
export const FILE_KINDS: readonly FileKind[] = ['image', 'pdf', 'document', 'video', 'audio'];
export const FILL_FIELDS: readonly FillField[] = ['description', 'title', 'primary_category', 'subjects', 'asset_nature',
  'acquisition_source', 'usage_rights', 'production_state', 'tags'];

export interface LinkTarget { model: string; min_confidence: number }

export interface FileAiSettings {
  is_enabled: boolean;
  auto_link_enabled: boolean;
  read_kinds: FileKind[];
  fill_fields: FillField[];
  link_targets: LinkTarget[];
  output_language: 'ar' | 'en';
  tag_list: string[];
  tags_from_list_only: boolean;
  version: number;
  updated_at: string | null;
}

export interface ListEntry { value: string; label_ar: string; label_en: string; active: boolean }

export interface FileAiPage {
  can_manage: boolean;
  in_plan: boolean;
  settings: FileAiSettings;
  models: Array<{ name: string; label_ar: string; label_en: string }>;
  categories: ListEntry[];
  subjects: ListEntry[];
  queue: { queued: number; waiting: number; running: number; oldest_queued_at: string | null; completed_30d: number; failed_30d: number };
  failures: Array<{ file_id: string; name: string | null; error: string | null; at: string }>;
  usage: null | {
    month: string; calls: number; failed_calls: number; sar: number;
    months: Array<{ month: string; calls: number; sar: number }>;
    state?: string; paused_reason?: string | null;
  };
}

export type SettingsPatch = Partial<Omit<FileAiSettings, 'version' | 'updated_at'>>;

/** A refusal the page words: no permission, or someone changed the settings meanwhile. */
export class FileAiSettingsError extends Error {
  constructor(readonly kind: 'no_access' | 'changed' | 'invalid' | 'failed', message: string) { super(message); }
}

export interface FileAiApi {
  read(): Promise<FileAiPage>;
  save(patch: SettingsPatch, version: number): Promise<{ version: number }>;
  saveListEntry(list: 'category' | 'subject', value: string | null, labelAr: string, labelEn: string, active: boolean): Promise<{ value: string }>;
  retryFailed(): Promise<number>;
}

function refusal(error: { code?: string; message?: string }): FileAiSettingsError {
  if (error.code === '42501') return new FileAiSettingsError('no_access', error.message ?? '');
  if (error.code === '40001') return new FileAiSettingsError('changed', error.message ?? '');
  if (error.code === '22023') return new FileAiSettingsError('invalid', error.message ?? '');
  return new FileAiSettingsError('failed', error.message ?? '');
}

async function rpc<T>(name: string, args?: Record<string, unknown>): Promise<T> {
  if (!supabase) throw new FileAiSettingsError('failed', 'not connected');
  const { data, error } = await supabase.rpc(name, args);
  if (error) throw refusal(error);
  return data as T;
}

export const fileAiApi: FileAiApi = {
  read: () => rpc<FileAiPage>('file_ai_settings_read'),
  save: (patch, version) => rpc<{ version: number }>('file_ai_settings_save', { p_settings: patch, p_version: version }),
  saveListEntry: (list, value, labelAr, labelEn, active) => rpc<{ value: string }>('file_ai_list_save',
    { p_list: list, p_value: value, p_label_ar: labelAr, p_label_en: labelEn, p_active: active }),
  retryFailed: () => rpc<number>('file_ai_retry_failed'),
};

/** The plain part of a stored failure, in the reader's language ("English / عربي"); a technical one becomes a plain line. */
export function failureLine(error: string | null, language: 'ar' | 'en'): string {
  const fallback = language === 'ar' ? 'تعذّرت قراءة الملف.' : 'The file could not be read.';
  if (!error) return fallback;
  const parts = error.split(' / ');
  if (parts.length === 2) return (language === 'ar' ? parts[1] : parts[0])!.trim();
  return fallback;
}
