import { useId } from 'react';
import { FileText } from 'lucide-react';
import { Button } from '@/components/ui/standard/Button';
import { useStandardLanguage } from '@/components/ui/standard/language';
import { useHas } from '@/lib/access/useAccess';
import { whatsappCloudCapability } from '@/lib/isolation/whatsappCloud';

/**
 * A Wassel line's chat shows the official line's template action it cannot use, disabled, with the reason beside it
 * (owner, 2026-11-15: one chat screen for both line types, only the allowed actions differ; SPEC P1.5).
 * Only where it means something: the company has an official line, templates are on, and this person may send.
 * One slim row (a 44 px button and a short reason), so the thread keeps its room on a phone.
 */
export default function WasselLineActions({ companyHasOfficialLine }: { companyHasOfficialLine: boolean }) {
  const isAr = useStandardLanguage() === 'ar';
  const canSend = useHas('sales', 'conversations.send');
  const reasonId = useId();
  if (!companyHasOfficialLine || !whatsappCloudCapability.templateSendingEnabled || !canSend) return null;
  return (
    <div className="chats-line-actions" data-line-actions="wassel">
      <Button tone="quiet" icon={<FileText />} disabled aria-describedby={reasonId}>
        {isAr ? 'إرسال قالب' : 'Send a template'}
      </Button>
      <p id={reasonId} className="chats-line-actions__reason">
        {isAr ? 'القوالب على الخط الرسمي فقط.' : 'Templates: official line only.'}
      </p>
    </div>
  );
}
