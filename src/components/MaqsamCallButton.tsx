import { Phone, Loader2 } from 'lucide-react';
import { useMaqsamDialer } from '@/lib/maqsam/store';
import { openMaqsamDialer } from '@/lib/maqsam/session';
import { maqsamEnabled } from '@/lib/maqsam/client';
import { externalMaqsamCallUrl } from '@/lib/maqsam/external';
import './maqsam.css';

export default function MaqsamCallButton({ phone, isAr, className = 'alk-button', compact = false }: { phone: string | null | undefined; isAr: boolean; className?: string; compact?: boolean }) {
  const loading = useMaqsamDialer(s => s.loading);
  if (!maqsamEnabled()) {
    const href = externalMaqsamCallUrl(phone);
    const label = isAr ? 'اتصال عبر مقسم · يفتح في نافذة جديدة' : 'Call with Maqsam · opens in a new tab';
    return href ? <a href={href} target="_blank" rel="noopener noreferrer" onClick={e => e.stopPropagation()} title={label} aria-label={label} className={`maqsam-call-button ${className}`}>
      <Phone size={16}/>{!compact && (isAr ? 'اتصال عبر مقسم' : 'Call with Maqsam')}
    </a> : <button type="button" disabled className={`maqsam-call-button ${className}`} aria-label={label}><Phone size={16}/>{!compact && (isAr ? 'اتصال عبر مقسم' : 'Call with Maqsam')}</button>;
  }
  return <button type="button" disabled={!phone || loading} onClick={e => { e.stopPropagation(); if (phone) void openMaqsamDialer(phone); }}
    title={isAr ? 'اتصال عبر مقسم' : 'Call with Maqsam'} aria-label={isAr ? 'اتصال عبر مقسم' : 'Call with Maqsam'} className={`maqsam-call-button ${className}`}>
    {loading ? <Loader2 size={16} className="animate-spin"/> : <Phone size={16}/>}{!compact && (isAr ? 'اتصال عبر مقسم' : 'Call with Maqsam')}
  </button>;
}
