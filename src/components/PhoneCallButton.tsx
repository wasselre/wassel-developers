import { Phone } from 'lucide-react';
import { telUrl } from '@/lib/phone';

export default function PhoneCallButton({ phone, isAr, className = 'alk-button', compact = false }: {
  phone: string | null | undefined;
  isAr: boolean;
  className?: string;
  compact?: boolean;
}) {
  const href = telUrl(phone);
  const label = isAr ? 'اتصال' : 'Call';
  const content = <><Phone size={16}/>{!compact && label}</>;
  return href
    ? <a href={href} onClick={e => e.stopPropagation()} aria-label={label} className={className}>{content}</a>
    : <button type="button" disabled aria-label={label} className={className}>{content}</button>;
}
