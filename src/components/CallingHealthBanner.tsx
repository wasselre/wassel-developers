import { Link } from 'react-router-dom';
import { PhoneCall } from 'lucide-react';
import { useAppStore } from '@/stores/appStore';
import { useHas } from '@/lib/access/useAccess';
import { serviceOn } from '@/lib/services';
import { supabase } from '@/lib/supabase';
import { usePolled } from '@/lib/whatsappLine/usePolled';

export interface CallingHealthRow {
  connection_id: string;
  provider: 'hatif' | 'maqsam';
  status: string;
  health_status: 'ok' | 'off' | 'stale' | 'error';
  silent: boolean;
  needs_credentials: boolean;
  last_error: string | null;
  provider_auth_failures: number;
  silent_hours_alert: number;
}

export default function CallingHealthBanner() {
  const isAr = useAppStore(state => state.language) === 'ar';
  const allowed = useHas('technical', 'calls.connection_manage');
  const enabled = allowed && serviceOn('/api/telephony/connection');
  const [rows] = usePolled<CallingHealthRow[]>(async () => {
    if (!supabase) return [];
    const { data, error } = await supabase.rpc('app_telephony_health');
    if (error) throw error;
    return (data ?? []) as CallingHealthRow[];
  }, [], enabled, 'calling-health');
  const problems = rows.filter(row => row.health_status === 'error' || row.health_status === 'stale');
  if (!enabled || problems.length === 0) return null;
  return (
    <div className="border-y px-4 md:px-8 py-3" style={{ borderColor: '#8E2F22', backgroundColor: '#F6DED8', color: '#8E2F22' }} role="alert">
      <div className="max-w-7xl mx-auto flex flex-col sm:flex-row sm:items-center justify-between gap-3">
        <div className="flex items-start gap-2">
          <PhoneCall size={20} aria-hidden="true" className="shrink-0 mt-0.5" />
          <div className="space-y-1">
            {problems.map(row => <p key={row.connection_id} className="text-sm">
              <strong>{row.provider === 'hatif' ? (isAr ? 'هاتف' : 'Hatif') : (isAr ? 'مقسم' : 'Maqsam')}: </strong>
              {row.needs_credentials
                ? (isAr ? 'رفض المزود مفاتيح الربط 3 مرات متتالية. راجع المفاتيح.' : 'The provider rejected the connection keys 3 times in a row. Review the keys.')
                : row.health_status === 'error'
                  ? (isAr ? 'فشل فحص المزود. راجع الربط وحاول مرة أخرى.' : 'The provider check failed. Review the connection and try again.')
                  : (isAr ? `لم تصل مكالمة خلال ${row.silent_hours_alert} ساعات عمل. افحص القناة والربط.` : `No call arrived during ${row.silent_hours_alert} working hours. Check the channel and connection.`)}
            </p>)}
          </div>
        </div>
        <Link to="/settings/calling" className="min-h-11 inline-flex items-center justify-center rounded-xl border px-4 text-sm font-bold shrink-0" style={{ borderColor: '#8E2F22' }}>{isAr ? 'فتح إعدادات الاتصال' : 'Open Calling settings'}</Link>
      </div>
    </div>
  );
}
