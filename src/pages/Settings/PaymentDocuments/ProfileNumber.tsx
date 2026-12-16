import { standardLinkClassName } from '@/components/ui/standard/Link';
import { DOC_SPECS } from '@/lib/payments/documentTypes';
import type { PaperRow } from '@/lib/payments/status';
import type { Lang, Texts } from './texts';

/** The Company profile's number for a CR or VAT row, read-only, with the way to change it there (never typed here). */
export function ProfileNumber({ row, t, lang }: { row: PaperRow; t: Texts; lang: Lang }) {
  if (!row.profile) return null;
  const field = DOC_SPECS[row.type].fields.find((f) => f.key === 'number');
  const label = field ? (lang === 'ar' ? field.ar : field.en) : '';
  return (
    <span className="pay-docs__profile">
      {row.profile.valid
        ? <span title={`${label} · ${t.fromProfile}`}><bdi dir="ltr">{row.profile.value}</bdi></span>
        : <span className="pay-docs__profile-missing">{row.profile.value ? t.profileInvalid(label) : t.profileMissing(label)}</span>}
      <a href="/settings/company" className={standardLinkClassName('pay-docs__profile-link', true)}>{t.changeInProfile}</a>
    </span>
  );
}

