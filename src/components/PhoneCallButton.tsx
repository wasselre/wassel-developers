import { Phone } from 'lucide-react';
import { telUrl } from '@/lib/phone';
import { tapThenCall } from '@/lib/levelZero/callTap';

/**
 * The Call button. On a follow-up task (`taskId`) the tap is logged on the
 * task first (docs/level-zero.md, "Call-button tap") and the phone app opens
 * right after (at most a moment later, even when the network is slow).
 */
export default function PhoneCallButton({ phone, isAr, className = 'app-button', compact = false, taskId, onTapped }: {
  phone: string | null | undefined;
  isAr: boolean;
  className?: string;
  compact?: boolean;
  /** The follow-up this call is for: the tap is recorded on it. */
  taskId?: string | null;
  onTapped?: (logged: boolean) => void;
}) {
  const href = telUrl(phone);
  const label = isAr ? 'اتصال' : 'Call';
  const content = <><Phone size={16}/>{!compact && label}</>;
  if (!href) return <button type="button" disabled aria-label={label} className={className}>{content}</button>;
  return (
    <a href={href} aria-label={label} className={className} data-call-task={taskId ?? undefined}
      onClick={(e) => {
        e.stopPropagation();
        if (!taskId) return;
        e.preventDefault();
        void tapThenCall(taskId, href, { onError: () => onTapped?.(false) }).then((r) => { if (r) onTapped?.(r.logged || r.reason === 'repeat'); });
      }}>
      {content}
    </a>
  );
}
