import { Phone, Loader2 } from 'lucide-react';
import { useMaqsamDialer } from '@/lib/maqsam/store';
import { openMaqsamDialer } from '@/lib/maqsam/session';
import './maqsam.css';

export default function MaqsamCallButton({ phone, isAr, className = 'alk-button', compact = false }: { phone: string | null | undefined; isAr: boolean; className?: string; compact?: boolean }) {
  const loading = useMaqsamDialer(s => s.loading);
  return <button type="button" disabled={!phone || loading} onClick={e => { e.stopPropagation(); if (phone) void openMaqsamDialer(phone); }}
    title={isAr ? 'اتصال عبر مقسم' : 'Call with Maqsam'} aria-label={isAr ? 'اتصال عبر مقسم' : 'Call with Maqsam'} className={`maqsam-call-button ${className}`}>
    {loading ? <Loader2 size={16} className="animate-spin"/> : <Phone size={16}/>}{!compact && (isAr ? 'اتصال عبر مقسم' : 'Call with Maqsam')}
  </button>;
}
