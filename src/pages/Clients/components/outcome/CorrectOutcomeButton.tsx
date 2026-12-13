import { useState } from 'react';
import { Button } from '@/components/ui/standard/Button';
import { useStandardLanguage } from '@/components/ui/standard/language';
import { canOfferCorrection, type CorrectionApi } from '@/lib/appSales/outcomeCorrection';
import CorrectOutcomeWindow from './CorrectOutcomeWindow';

/** «تصحيح النتيجة» on a closed follow-up; nothing on any other. `about` says which one, for screen readers. */
export function CorrectOutcomeButton({ followup, about, api }: { followup: { id: string; data: Record<string, unknown> }; about?: string; api?: CorrectionApi }) {
  const isAr = useStandardLanguage() === 'ar';
  const [open, setOpen] = useState(false);
  const words = isAr ? 'تصحيح النتيجة' : 'Correct outcome';
  if (!open && !canOfferCorrection(followup.data)) return null;
  return <>
    <Button tone="quiet" aria-haspopup="dialog" aria-label={about ? `${words}: ${about}` : undefined} onClick={() => setOpen(true)}>{words}</Button>
    {open && <CorrectOutcomeWindow followupId={followup.id} onClose={() => setOpen(false)} api={api} />}
  </>;
}
