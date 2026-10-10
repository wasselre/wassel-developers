import { PhoneIncoming } from 'lucide-react';
import { useAppStore } from '@/stores/appStore';
import { maqsamEnabled } from '@/lib/maqsam/client';
import { useMaqsamDialer } from '@/lib/maqsam/store';
import { openMaqsamDialer } from '@/lib/maqsam/session';

export default function MaqsamReceiver() {
  const isAr = useAppStore(s => s.language === 'ar');
  const actor = useAppStore(s => s.currentUserId);
  const { loading, receiving, url } = useMaqsamDialer();
  if (!maqsamEnabled()) return null;
  return <button type="button" className="maqsam-secondary" disabled={!actor || !maqsamEnabled() || loading}
    onClick={() => { void openMaqsamDialer(); }}>
    <PhoneIncoming size={16}/>{loading ? (isAr ? 'جارٍ فتح الهاتف…' : 'Opening phone…') : receiving && url ? (isAr ? 'فتح هاتف الاستقبال' : 'Open receiving phone') : (isAr ? 'استقبال المكالمات' : 'Receive calls')}
  </button>;
}
