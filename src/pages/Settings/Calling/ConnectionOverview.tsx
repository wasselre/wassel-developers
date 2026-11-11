import { useState } from 'react';
import { Pause, Play, RefreshCw, Trash2 } from 'lucide-react';
import Button from '@/components/ui/Button';
import Input from '@/components/ui/Input';
import ConfirmModal from '@/components/ui/ConfirmModal';
import { connectionRequest, hatifWebhookUrl } from './api';
import WebhookAddress from './WebhookAddress';
import { callStatusText, formatCallDuration, formatCallingDate, formatCallingPhone } from './format';
import type { CallingChannel, CallingConnection } from './types';

interface Props {
  connection: CallingConnection;
  isAr: boolean;
  busy: boolean;
  onAction: (action: 'pause' | 'resume' | 'archive') => Promise<void>;
  onRefresh: () => Promise<void>;
  onConnection: (connection: CallingConnection) => void;
}

const statusWords = {
  draft: ['مسودة غير مرتبطة', 'Draft, not connected'], checking: ['جارٍ الفحص', 'Checking'],
  waiting_for_test_call: ['بانتظار مكالمة تجريبية', 'Waiting for a test call'], live: ['متصل ويعمل', 'Connected and live'],
  paused: ['متوقف مؤقتاً', 'Paused'], failed: ['يحتاج إلى إصلاح', 'Needs attention'], archived: ['محذوف', 'Removed'],
};

function ChannelRepair({ connection, channel, isAr, onConnection }: { connection: CallingConnection; channel: CallingChannel; isAr: boolean; onConnection: (connection: CallingConnection) => void }) {
  const [open, setOpen] = useState(false);
  const [key, setKey] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [saved, setSaved] = useState(false);
  const save = async () => {
    if (key.trim().length < 16) { setError(isAr ? 'أدخل مفتاحاً من 16 خانة على الأقل.' : 'Enter a key of at least 16 characters.'); return; }
    setBusy(true); setError('');
    try {
      const rows = await connectionRequest('save_channel_signing_key', { connection_id: connection.id, provider_channel_id: channel.provider_channel_id, signing_key: key.trim() });
      if (!rows[0]) throw new Error('Connection was not returned');
      onConnection(rows[0]); setKey(''); setSaved(true);
    } catch { setError(isAr ? 'لم يُحفظ المفتاح. حاول مرة أخرى.' : 'The key was not saved. Try again.'); }
    finally { setBusy(false); }
  };
  return <div className="mt-3">
    <Button variant="secondary" className="min-h-11" onClick={() => { setOpen(value => !value); setSaved(false); }}>
      {open ? (isAr ? 'إخفاء إعداد القناة' : 'Hide channel setup') : channel.signing_key_saved ? (isAr ? 'مراجعة العنوان والتوقيع' : 'Review address and signing') : (isAr ? 'إضافة مفتاح التوقيع' : 'Add signing key')}
    </Button>
    {open && <div className="mt-3 space-y-3 rounded-xl bg-cream p-4">
      <WebhookAddress value={hatifWebhookUrl(connection.id)} isAr={isAr} id={`webhook-${channel.id}`} />
      <p className="text-sm text-chocolate">{isAr ? 'الصق العنوان في هذه القناة، وانسخ مفتاحها من «الإعدادات» ثم «API Connect» في هاتف.' : 'Paste this address into the channel, and copy its key from Hatif Settings → API Connect.'}</p>
      <Input type="password" dir="ltr" autoComplete="new-password" label={isAr ? 'مفتاح توقيع القناة' : 'Channel signing key'} value={key} error={error} onChange={event => setKey(event.target.value)} className="min-h-14 text-base" />
      <Button variant="secondary" className="min-h-11" disabled={busy} onClick={() => void save()}>{busy ? (isAr ? 'جارٍ الحفظ…' : 'Saving…') : (isAr ? 'حفظ المفتاح' : 'Save key')}</Button>
      {saved && <p role="status" className="text-sm" style={{ color: '#2F5634' }}>{isAr ? 'حُفظ المفتاح وبقي الربط متصلاً.' : 'The key was saved and the connection stayed live.'}</p>}
    </div>}
  </div>;
}

export default function ConnectionOverview({ connection, isAr, busy, onAction, onRefresh, onConnection }: Props) {
  const [confirm, setConfirm] = useState(false);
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
          {isAr ? state[0] : state[1]}
        </span>
      </div>

      {connection.provider === 'hatif' && <div className="mt-6"><WebhookAddress value={hatifWebhookUrl(connection.id)} isAr={isAr} id="overview-webhook" /></div>}
      <div className="mt-6 space-y-3">
        <h3 className="text-base font-bold text-charcoal">{isAr ? 'القنوات والأرقام' : 'Channels and numbers'}</h3>
        {connection.channels.length === 0 && <p className="text-sm text-chocolate">{isAr ? 'ستظهر القنوات بعد فحص المفاتيح.' : 'Channels appear after the key check.'}</p>}
        {connection.channels.map(channel => (
          <div key={channel.id} className="rounded-xl border border-sand/30 p-4">
            <div className="flex flex-wrap items-center justify-between gap-3">
              <p className="text-base font-bold text-charcoal break-words">{channel.name || (isAr ? 'قناة الهاتف' : 'Phone channel')}</p>
              <bdi dir="ltr" className="text-sm text-chocolate break-all">{formatCallingPhone(channel.number, isAr)}</bdi>
            </div>
            <p className="text-sm text-chocolate mt-2">
              {connection.provider === 'maqsam' ? (isAr ? 'لا يحتاج إلى Webhook' : 'No webhook needed') : channel.webhook_confirmed_at ? (isAr ? 'تم تأكيد Webhook' : 'Webhook confirmed') : (isAr ? 'Webhook غير مؤكد' : 'Webhook not confirmed')}
              {' · '}
              {connection.provider === 'maqsam' ? (isAr ? 'مفتاح التوقيع غير مطلوب' : 'No signing key needed') : channel.signing_key_saved ? (isAr ? 'مفتاح التوقيع محفوظ' : 'Signing key saved') : (isAr ? 'مفتاح التوقيع غير محفوظ' : 'Signing key not saved')}
            </p>
            {connection.provider === 'hatif' && (!channel.signing_key_saved || !channel.webhook_confirmed_at) && <ChannelRepair connection={connection} channel={channel} isAr={isAr} onConnection={onConnection} />}
          </div>
        ))}
      </div>

      <div className="mt-6 rounded-xl bg-cream p-4">
        <h3 className="text-base font-bold text-charcoal">{isAr ? 'آخر مكالمة وصلت' : 'Last call received'}</h3>
        <p className="text-sm text-chocolate mt-1">{formatCallingDate(lastCall?.received_at ?? connection.last_event_at, isAr)}</p>
        {lastCall && <p className="text-sm text-chocolate mt-1">{lastCall.direction === 'inbound' ? (isAr ? 'واردة' : 'Incoming') : (isAr ? 'صادرة' : 'Outgoing')} · {callStatusText(lastCall.status, isAr)}{lastCall.duration_seconds !== null ? ` · ${formatCallDuration(lastCall.duration_seconds, isAr)}` : ''}</p>}
      </div>

      <div className="flex flex-wrap gap-2 mt-6">
        {connection.status === 'paused' && <Button className="min-h-12 w-full sm:w-auto" disabled={busy} onClick={() => void onAction('resume')}><Play size={20} aria-hidden="true" />{isAr ? 'استئناف الربط' : 'Resume connection'}</Button>}
        <Button variant="secondary" className="min-h-11" disabled={busy} onClick={() => void onRefresh()}><RefreshCw size={20} aria-hidden="true" />{isAr ? 'تحديث الموظفين والقنوات' : 'Refresh staff and channels'}</Button>
        {['live', 'waiting_for_test_call', 'failed'].includes(connection.status) && <Button variant="secondary" className="min-h-11" disabled={busy} onClick={() => void onAction('pause')}><Pause size={20} aria-hidden="true" />{isAr ? 'إيقاف مؤقت' : 'Pause'}</Button>}
        <Button variant="secondary" className="min-h-11" disabled={busy} onClick={() => setConfirm(true)}><Trash2 size={20} aria-hidden="true" />{isAr ? 'حذف الربط' : 'Remove connection'}</Button>
      </div>
      <p className="text-sm text-chocolate mt-3">{isAr ? 'لتغيير المزود، احذف هذا الربط أولاً ثم اربط المزود الآخر.' : 'To switch providers, remove this connection first, then connect the other provider.'}</p>

      <ConfirmModal open={confirm} onClose={() => setConfirm(false)} busy={busy}
        title={isAr ? 'حذف ربط الهاتف؟' : 'Remove the phone connection?'}
        message={isAr ? 'يتوقف استقبال المكالمات الجديدة في التطبيق. تبقى المكالمات والتسجيلات السابقة محفوظة.' : 'New calls stop arriving in the app. Previous calls and recordings stay saved.'}
        confirmLabel={isAr ? 'حذف الربط' : 'Remove connection'} cancelLabel={isAr ? 'إلغاء' : 'Cancel'}
        onConfirm={() => { setConfirm(false); void onAction('archive'); }} />
    </section>
  );
}
