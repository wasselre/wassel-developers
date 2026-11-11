import { useState } from 'react';
import { Pause, Play, RotateCcw, Trash2 } from 'lucide-react';
import Button from '@/components/ui/Button';
import ConfirmModal from '@/components/ui/ConfirmModal';
import type { CallingConnection } from './types';

interface Props {
  connection: CallingConnection;
  isAr: boolean;
  busy: boolean;
  onAction: (action: 'pause' | 'resume' | 'archive' | 'rotate_webhook_secret') => Promise<void>;
}

const statusWords = {
  draft: ['مسودة غير مرتبطة', 'Draft, not connected'], checking: ['جارٍ الفحص', 'Checking'],
  waiting_for_test_call: ['بانتظار مكالمة تجريبية', 'Waiting for a test call'], live: ['متصل ويعمل', 'Connected and live'],
  paused: ['متوقف مؤقتاً', 'Paused'], failed: ['يحتاج إلى إصلاح', 'Needs attention'], archived: ['محذوف', 'Removed'],
};

export function formatCallingDate(value: string | null, isAr: boolean): string {
  if (!value) return isAr ? 'لم تصل مكالمة بعد' : 'No call received yet';
  return new Intl.DateTimeFormat(isAr ? 'ar-SA-u-nu-latn-ca-gregory' : 'en-GB', { dateStyle: 'medium', timeStyle: 'short' }).format(new Date(value));
}

export default function ConnectionOverview({ connection, isAr, busy, onAction }: Props) {
  const [confirm, setConfirm] = useState<'archive' | 'rotate_webhook_secret' | null>(null);
  const state = statusWords[connection.status];
  const unhealthy = connection.status === 'failed';
  const lastCall = connection.last_call;
  return (
    <section className="rounded-2xl border border-sand/30 bg-white p-5 md:p-6" aria-labelledby="calling-connection-state">
      <div className="flex flex-col sm:flex-row sm:items-start justify-between gap-4">
        <div>
          <p className="text-sm text-chocolate">{connection.provider === 'hatif' ? (isAr ? 'هاتف' : 'Hatif') : (isAr ? 'مقسم' : 'Maqsam')}</p>
          <h2 id="calling-connection-state" className="text-xl font-bold text-chocolate mt-1">{isAr ? state[0] : state[1]}</h2>
          <p className="text-sm text-chocolate mt-2">
            {connection.credentials_saved ? (isAr ? 'المفاتيح محفوظة بأمان' : 'Keys saved securely') : (isAr ? 'المفاتيح غير مكتملة' : 'Keys are incomplete')}
            {connection.client_id_last4 ? ` · ····${connection.client_id_last4}` : ''}
          </p>
        </div>
        <span className="rounded-full px-3 py-1.5 text-sm font-bold w-fit" style={{ color: unhealthy ? '#8E2F22' : connection.status === 'live' ? '#2F5634' : '#6B4226', backgroundColor: unhealthy ? '#F6DED8' : connection.status === 'live' ? '#E2ECDF' : '#E8D9C0' }}>
          {connection.provider === 'hatif' ? 'Hatif' : 'Maqsam'}
        </span>
      </div>

      <div className="mt-6 space-y-3">
        <h3 className="text-base font-bold text-charcoal">{isAr ? 'القنوات والأرقام' : 'Channels and numbers'}</h3>
        {connection.channels.length === 0 && <p className="text-sm text-chocolate">{isAr ? 'ستظهر القنوات بعد فحص المفاتيح.' : 'Channels appear after the key check.'}</p>}
        {connection.channels.map(channel => (
          <div key={channel.id} className="rounded-xl border border-sand/30 p-4 flex flex-col gap-2">
            <div className="flex flex-wrap items-center justify-between gap-3">
              <p className="text-base font-bold text-charcoal break-words">{channel.name || (isAr ? 'قناة الهاتف' : 'Phone channel')}</p>
              <bdi dir="ltr" className="text-sm text-chocolate break-all">{channel.number ?? channel.provider_channel_id}</bdi>
            </div>
            <p className="text-sm text-chocolate">
              {connection.provider === 'maqsam' ? (isAr ? 'لا يحتاج إلى Webhook' : 'No webhook needed') : channel.webhook_confirmed_at ? (isAr ? 'تم تأكيد Webhook' : 'Webhook confirmed') : (isAr ? 'Webhook غير مؤكد' : 'Webhook not confirmed')}
              {' · '}
              {connection.provider === 'maqsam' ? (isAr ? 'مفتاح التوقيع غير مطلوب' : 'No signing key needed') : channel.signing_key_saved ? (isAr ? 'مفتاح التوقيع محفوظ' : 'Signing key saved') : (isAr ? 'مفتاح التوقيع غير محفوظ' : 'Signing key not saved')}
            </p>
          </div>
        ))}
      </div>

      <div className="mt-6 rounded-xl bg-cream p-4">
        <h3 className="text-base font-bold text-charcoal">{isAr ? 'آخر مكالمة وصلت' : 'Last call received'}</h3>
        <p className="text-sm text-chocolate mt-1">{formatCallingDate(lastCall?.received_at ?? connection.last_event_at, isAr)}</p>
        {lastCall && <p className="text-sm text-chocolate mt-1">{lastCall.direction === 'inbound' ? (isAr ? 'واردة' : 'Incoming') : (isAr ? 'صادرة' : 'Outgoing')} · {lastCall.status === 'completed' ? (isAr ? 'مكتملة' : 'Completed') : lastCall.status === 'missed' ? (isAr ? 'فائتة' : 'Missed') : lastCall.status}{lastCall.duration_seconds !== null ? ` · ${lastCall.duration_seconds}s` : ''}</p>}
      </div>

      <div className="flex flex-wrap gap-2 mt-6">
        {connection.status === 'paused' && <Button className="min-h-12 w-full sm:w-auto" disabled={busy} onClick={() => void onAction('resume')}><Play size={20} aria-hidden="true" />{isAr ? 'استئناف الربط' : 'Resume connection'}</Button>}
        {['live', 'waiting_for_test_call', 'failed'].includes(connection.status) && <Button variant="secondary" className="min-h-11" disabled={busy} onClick={() => void onAction('pause')}><Pause size={20} aria-hidden="true" />{isAr ? 'إيقاف مؤقت' : 'Pause'}</Button>}
        {connection.provider === 'hatif' && <Button variant="secondary" className="min-h-11" disabled={busy} onClick={() => setConfirm('rotate_webhook_secret')}><RotateCcw size={20} aria-hidden="true" />{isAr ? 'تدوير سر Webhook' : 'Rotate webhook secret'}</Button>}
        <Button variant="secondary" className="min-h-11" disabled={busy} onClick={() => setConfirm('archive')}><Trash2 size={20} aria-hidden="true" />{isAr ? 'حذف الربط' : 'Remove connection'}</Button>
      </div>

      <ConfirmModal open={confirm !== null} onClose={() => setConfirm(null)} busy={busy}
        title={confirm === 'archive' ? (isAr ? 'حذف ربط الهاتف؟' : 'Remove the phone connection?') : (isAr ? 'تدوير سر Webhook؟' : 'Rotate the webhook secret?')}
        message={confirm === 'archive' ? (isAr ? 'يتوقف استقبال المكالمات الجديدة في التطبيق. تبقى المكالمات والتسجيلات السابقة محفوظة.' : 'New calls stop arriving in the app. Previous calls and recordings stay saved.') : (isAr ? 'سيطلب التطبيق مكالمة تجريبية جديدة. احتفظ بمفاتيح توقيع القنوات كما هي.' : 'The app will ask for a new test call. Keep each channel’s signing key unchanged.')}
        confirmLabel={confirm === 'archive' ? (isAr ? 'حذف الربط' : 'Remove connection') : (isAr ? 'تدوير السر' : 'Rotate secret')}
        cancelLabel={isAr ? 'إلغاء' : 'Cancel'}
        onConfirm={() => { const action = confirm; setConfirm(null); if (action) void onAction(action); }} />
    </section>
  );
}
