import { FileText } from 'lucide-react';
import { Button } from '@/components/ui/standard/Button';
import { useStandardLanguage } from '@/components/ui/standard/language';

/**
 * A Wassel-line chat shows the official line's actions it cannot use, disabled, with the reason in words
 * (owner, 2026-11-15: one chat screen for both line types, only the allowed actions differ; SPEC P1.5).
 * Sending stays in the composer below; this row never blocks it.
 */
export default function WasselLineActions() {
  const isAr = useStandardLanguage() === 'ar';
  return (
    <div className="chats-line-actions" data-line-actions="wassel">
      <Button
        tone="quiet"
        icon={<FileText />}
        disabled
        disabledReason={isAr
          ? 'القوالب والوسوم والمسارات متاحة على الخطوط الرسمية فقط.'
          : 'Templates, tags and flows are only on official lines.'}
      >
        {isAr ? 'إرسال قالب' : 'Send a template'}
      </Button>
    </div>
  );
}
