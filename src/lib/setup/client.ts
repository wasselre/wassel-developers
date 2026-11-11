import { accessRpc } from '@/lib/access/client';
import { useCompanyStore } from '@/lib/companyProfile/client';
import type { CompanyProfile } from '@/lib/companyProfile/format';
import type { SetupStatusItem } from './items';

export const getSetupStatus = () => accessRpc<SetupStatusItem[]>('app_setup_status');
export const skipSetupItem = (key: string, reason: string) => accessRpc<void>('app_setup_skip', { p_key: key, p_reason: reason });
export const unskipSetupItem = (key: string) => accessRpc<void>('app_setup_unskip', { p_key: key });

export async function saveCompanyBilling(profile: CompanyProfile, original?: CompanyProfile): Promise<CompanyProfile> {
  const saved = await accessRpc<CompanyProfile>('app_company_billing_save', {
    p: {
      base_version: profile.version,
      display_name_ar: profile.display_name_ar,
      display_name_en: profile.display_name_en,
      legal_name_ar: profile.legal_name_ar,
      legal_name_en: profile.legal_name_en,
      logo_path: profile.logo_path,
      stamp_path: profile.stamp_path,
      website: profile.website,
      support_phone: profile.support_phone,
      support_email: profile.support_email,
      address_ar: profile.address_ar,
      address_en: profile.address_en,
      ...(!original || profile.commercial_registration.trim() !== original.commercial_registration.trim()
        ? { commercial_registration: profile.commercial_registration } : {}),
      vat_number: profile.vat_number,
      primary_color: profile.primary_color,
    },
  });
  useCompanyStore.getState().apply(saved);
  return saved;
}
