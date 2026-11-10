/**
 * The employment terms under an HR review, read through HR's own checked function
 * (app_hr_terms_for_review): HR decides who may read them and for how long ("access for that
 * case only"). Legal keeps no copy of the terms text; only the handoff's ids travel.
 */
import { useContext, useState } from 'react';
import { LegalApiContext, type HrTermsForReview } from '@/lib/legal/api';
import { legalError, riyadhDay } from '@/lib/legal/labels';
import { FileLink, Refusal, Section, useIsAr, useT } from './parts';

export default function HrTermsPanel({ handoffId }: { handoffId: string }) {
  const t = useT();
  const isAr = useIsAr();
  const api = useContext(LegalApiContext);
  const [data, setData] = useState<HrTermsForReview | null>(null);
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  return <Section title={t('الشروط قيد المراجعة (من الموارد البشرية)', 'The terms under review (from HR)')}>
    <p className="text-[11px] text-charcoal/60">{t('تقرؤها من الموارد البشرية ما دامت المراجعة مفتوحة؛ لا تُنسخ إلى الشؤون القانونية.',
      'Read from HR while the review is open; they are not copied into Legal.')}</p>
    {!data && <button type="button" className="app-secondary w-fit" disabled={busy} onClick={() => {
      setBusy(true); setError('');
      api.hrTerms(handoffId).then(setData).catch((e) => setError(legalError(e, isAr))).finally(() => setBusy(false));
    }}>{t('عرض الشروط', 'Show the terms')}</button>}
    <Refusal text={error} />
    {data?.terms && <div className="grid gap-1 text-xs">
      <p>{t('النسخة', 'Version')} {data.terms.version}{data.terms.effective_from ? ` · ${t('تسري من', 'effective from')} ${riyadhDay(data.terms.effective_from, isAr)}` : ''}</p>
      {(isAr ? data.terms.summary_ar || data.terms.summary_en : data.terms.summary_en || data.terms.summary_ar) &&
        <p className="whitespace-pre-wrap break-words">{isAr ? data.terms.summary_ar || data.terms.summary_en : data.terms.summary_en || data.terms.summary_ar}</p>}
      {data.terms.file_id && <FileLink fileId={data.terms.file_id} name={data.terms.file_name} />}
      {data.case?.contested && <p className="text-amber-900">{t('خروج متنازع عليه', 'A contested exit')}</p>}
    </div>}
  </Section>;
}
