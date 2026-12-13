/**
 * Who a Studio preview speaks as: the company's name, logo, first colour and first call to action, from the brand and
 * company reads the Studio pages already use. Only what the company saved; nothing saved gives neutral values.
 */
import { useMemo } from 'react';
import { useStandardLanguage } from '@/components/ui/standard/language';
import type { PostPreviewProps } from '@/components/ui/standard/PostPreview';
import { companyLogoUrl } from '@/lib/companyProfile/client';
import { privateFileUrl } from '@/lib/files/privateUrls';
import { resolveBrand, type BrandSettings, type CompanyFacts } from '@/lib/studioWriter/core';
import { supabase } from '@/lib/supabase';
import { useMarketingRead, useMarketingWriterApi } from '../../MarketingFeedback';
import { readableHex } from './wordsInk';

export interface StudioAccount {
  /** For PostPreview's `account`. With no name saved, `name` is the plain words «اسم الشركة». */
  account: PostPreviewProps['account'];
  /** False while no company name is saved, so a page can say so. */
  named: boolean;
  /** The company's first colour as #rrggbb, for WordsArt. */
  color?: string;
  /** The company's first call to action, for PostPreview's `cta`. Never one of the product's ready-made ones. */
  cta?: string;
}

/** The account from a brand and a company already in hand, such as Brand's unsaved draft. */
export function studioAccountFrom(brand: Partial<BrandSettings> | null | undefined, company: CompanyFacts | null | undefined, ar: boolean, logoUrl?: string | null): StudioAccount {
  const { nameAr, nameEn } = resolveBrand(brand, company);
  const name = ar ? nameAr || nameEn : nameEn || nameAr;
  const color = [...(brand?.colors ?? []).map((c) => c?.hex), company?.primary_color].map(readableHex).find(Boolean);
  const first = (brand?.ctas ?? []).find((c) => c?.ar?.trim() || c?.en?.trim());
  const cta = first && (ar ? first.ar?.trim() || first.en : first.en?.trim() || first.ar)?.trim();
  return {
    account: { name: name || (ar ? 'اسم الشركة' : 'Company name'), ...(logoUrl ? { avatarUrl: logoUrl } : {}) },
    named: Boolean(name),
    ...(color ? { color } : {}),
    ...(cta ? { cta } : {}),
  };
}

/**
 * The account of the company in use. Each read stands alone and a refused one only leaves its part out: a page never
 * shows an error, or waits, because of its preview. Call it once in a page and pass the result down.
 */
export function useStudioAccount(): StudioAccount & { loading: boolean } {
  const ar = useStandardLanguage() === 'ar';
  const api = useMarketingWriterApi();
  const brandRead = useMarketingRead(() => api.brand());
  const companyRead = useMarketingRead(() => api.company());
  const brand = brandRead.data, company = companyRead.data;
  const fileId = brand?.logo_file_id ?? null;
  const logoRead = useMarketingRead(async () => (fileId && supabase ? (await privateFileUrl(supabase, fileId)).url : null), [fileId]);
  const logo = logoRead.data ?? (company?.logo_path ? companyLogoUrl({ logo_path: company.logo_path }) : null);
  const loading = (brandRead.loading && !brand) || (companyRead.loading && !company);
  return useMemo(() => ({ ...studioAccountFrom(brand, company, ar, logo), loading }), [brand, company, ar, logo, loading]);
}
