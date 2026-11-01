/**
 * Browser access to the company profile: the public read customer pages use, the
 * full read and the save for the Settings screen, and the logo and stamp files.
 * The database decides who may write (company.profile.manage).
 */
import { useEffect } from 'react';
import { v4 as uuid } from 'uuid';
import { create } from 'zustand';
import { supabase } from '@/lib/supabase';
import {
  COMPANY_PRIVATE_BUCKET, COMPANY_PUBLIC_BUCKET, EMPTY_COMPANY_PROFILE, companyMarkHtml, companyNameForText, companyPrimaryColor,
  type CompanyLang, type CompanyProfile, type PublicCompanyProfile,
} from './format';

export const COMPANY_FILE_MAX_BYTES = 2 * 1024 * 1024;
const FILE_TYPES: Record<string, string> = { 'image/png': 'png', 'image/jpeg': 'jpg', 'image/webp': 'webp' };

async function fetchPublicProfile(): Promise<PublicCompanyProfile> {
  if (!supabase) return EMPTY_COMPANY_PROFILE; // Offline mode has no company.
  const { data, error } = await supabase.rpc('app_company_profile_public');
  if (error) throw new Error(error.message);
  return { ...EMPTY_COMPANY_PROFILE, ...(data as Partial<PublicCompanyProfile> | null) };
}

interface CompanyState {
  profile: PublicCompanyProfile;
  status: 'idle' | 'loading' | 'ready' | 'error';
  error: string;
  load: () => Promise<void>;
  /** After a save, so open screens show the new facts at once. */
  apply: (profile: PublicCompanyProfile) => void;
}

let loading: Promise<void> | null = null;

/** One copy per page load; a failed load is retried by the next reader. */
export const useCompanyStore = create<CompanyState>((set, get) => ({
  profile: EMPTY_COMPANY_PROFILE,
  status: 'idle',
  error: '',
  load: () => {
    if (get().status === 'ready') return Promise.resolve();
    loading ??= (async () => {
      set({ status: 'loading', error: '' });
      try {
        set({ profile: await fetchPublicProfile(), status: 'ready' });
      } catch (e) {
        const error = e instanceof Error ? e.message : String(e);
        console.error('[companyProfile] could not read the company profile', e);
        set({ status: 'error', error });
      } finally {
        loading = null;
      }
    })();
    return loading;
  },
  apply: (profile) => set({ profile, status: 'ready', error: '' }),
}));

/** The company's public facts for a screen; empty until they arrive. */
export function useCompanyProfile(): PublicCompanyProfile {
  const profile = useCompanyStore((s) => s.profile);
  const load = useCompanyStore((s) => s.load);
  useEffect(() => { void load(); }, [load]);
  return profile;
}

/** The name for a sentence a customer reads ({{company}} in templates). */
export function useCompanyName(isAr: boolean): string {
  return companyNameForText(useCompanyProfile(), isAr ? 'ar' : 'en');
}

/**
 * The profile for a document being built now. It throws when the profile cannot be
 * read, so a customer never receives a document stripped of the company's identity.
 */
export async function companyProfileNow(): Promise<PublicCompanyProfile> {
  await useCompanyStore.getState().load();
  const { status, error, profile } = useCompanyStore.getState();
  if (status === 'error') throw new Error(`Could not read the company profile: ${error}`);
  return profile;
}

export function companyLogoUrl(profile: Pick<PublicCompanyProfile, 'logo_path'>): string | null {
  if (!profile.logo_path || !supabase) return null;
  return supabase.storage.from(COMPANY_PUBLIC_BUCKET).getPublicUrl(profile.logo_path).data.publicUrl;
}

/** The logo (or the name, while there is no logo) for a document built as HTML. */
export function companyMark(profile: PublicCompanyProfile, lang: CompanyLang, imageStyle: string): string {
  return companyMarkHtml(profile, companyLogoUrl(profile), lang, imageStyle);
}

/** Stand-ins for document HTML built before the profile is read; applyCompany fills them. */
export const COMPANY_COLOR = 'var(--company)';
export const companyMarkToken = (isAr: boolean, heightPx: number) => `<!--company-mark:${isAr ? 'ar' : 'en'}:${heightPx}-->`;

export async function applyCompany(html: string): Promise<string> {
  const company = await companyProfileNow();
  return html.split(COMPANY_COLOR).join(companyPrimaryColor(company)).replace(/<!--company-mark:(ar|en):(\d+)-->/g,
    (_: string, lang: CompanyLang, height: string) => companyMark(company, lang, `height:${height}px;width:auto;max-width:300px;object-fit:contain;display:block`));
}

// ---------------------------------------------------------------- the Settings screen
export async function getCompanyProfile(): Promise<CompanyProfile> {
  if (!supabase) throw new Error('Supabase is not configured');
  const { data, error } = await supabase.rpc('app_company_profile_get');
  if (error) throw new Error(error.message);
  return data as CompanyProfile;
}

export async function saveCompanyProfile(profile: CompanyProfile): Promise<CompanyProfile> {
  if (!supabase) throw new Error('Supabase is not configured');
  const { data, error } = await supabase.rpc('app_company_profile_save', { p_profile: profile, p_base_version: profile.version });
  if (error) throw new Error(error.message);
  const saved = data as CompanyProfile;
  useCompanyStore.getState().apply(saved);
  return saved;
}

/** Uploads a new file under a fresh name and returns its reference; saving the profile points to it. */
export async function uploadCompanyFile(kind: 'logo' | 'stamp', file: File): Promise<string> {
  if (!supabase) throw new Error('Supabase is not configured');
  const extension = FILE_TYPES[file.type];
  if (!extension || (kind === 'stamp' && extension === 'webp')) throw new Error('unsupported_type');
  if (file.size > COMPANY_FILE_MAX_BYTES) throw new Error('too_large');
  const path = `${kind}/${uuid()}.${extension}`;
  const bucket = kind === 'logo' ? COMPANY_PUBLIC_BUCKET : COMPANY_PRIVATE_BUCKET;
  const { error } = await supabase.storage.from(bucket).upload(path, file, { contentType: file.type, upsert: false });
  if (error) throw new Error(error.message);
  return path;
}

/** The stamp is private: a short-lived link for someone signed in. */
export async function companyStampUrl(path: string): Promise<string> {
  if (!supabase) throw new Error('Supabase is not configured');
  const { data, error } = await supabase.storage.from(COMPANY_PRIVATE_BUCKET).createSignedUrl(path, 300);
  if (error) throw new Error(error.message);
  return data.signedUrl;
}
