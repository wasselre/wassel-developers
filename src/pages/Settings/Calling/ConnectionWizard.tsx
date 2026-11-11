import { useEffect, useState, type Dispatch } from 'react';
import { Check, CheckCircle2, Copy, PhoneCall } from 'lucide-react';
import Button from '@/components/ui/Button';
import Input from '@/components/ui/Input';
import { CallingApiError, connectionRequest, draftConnection, hatifWebhookUrl } from './api';
import type { CallingErrorCode, CallingProvider } from './types';
import type { WizardEvent, WizardState } from './wizard';

interface Props { state: WizardState; dispatch: Dispatch<WizardEvent>; isAr: boolean; pollIntervalMs?: number }

const stepNumbers = { provider: 1, credentials: 2, check: 3, webhook: 4, test_call: 5, staff: 6, live: 7 };

export function callingErrorText(code: CallingErrorCode, isAr: boolean): string {
  const messages: Record<CallingErrorCode, [string, string]> = {
    wrong_credentials: ['رفض المزود المفاتيح. راجع المعرّف والسر وعنوان API ثم حاول مرة أخرى.', 'The provider rejected the keys. Check the ID, secret and API address, then retry.'],
    no_channels: ['لم يجد المزود أي قناة هاتف. أنشئ قناة في حساب المزود أولاً ثم أعد الفحص.', 'The provider found no phone channels. Create a channel in the provider account, then check again.'],
    provider_unavailable: ['المزود لا يجيب الآن. لم تفقد مفاتيحك؛ حاول مرة أخرى بعد قليل.', 'The provider is not answering. Your keys are still saved; try again shortly.'],
    invalid_provider_response: ['وصلت إجابة غير مفهومة من المزود. حاول مرة أخرى أو راجع دعم المزود.', 'The provider returned an unreadable response. Retry or contact provider support.'],
    test_call_timeout: ['لم تصل مكالمة بعد 10 دقائق. تأكد أنك لصقت العنوان في القناة التي استقبلت المكالمة، وأن مفتاح توقيعها صحيح.', 'No call arrived after 10 minutes. Check you pasted the address into the channel that received the call, and that its signing key is correct.'],
    request_failed: ['لم تكتمل العملية. راجع البيانات وحاول مرة أخرى.', 'The operation did not complete. Check the details and try again.'],
  };
  return isAr ? messages[code][0] : messages[code][1];
}

export default function ConnectionWizard({ state, dispatch, isAr, pollIntervalMs = 10_000 }: Props) {
  const { connection, provider, step, busy, error } = state;
  const [clientId, setClientId] = useState('');
  const [clientSecret, setClientSecret] = useState('');
  const [origin, setOrigin] = useState(connection?.api_origin ?? '');
  const [signingKeys, setSigningKeys] = useState<Record<string, string>>({});
  const [copied, setCopied] = useState(false);
  const [localError, setLocalError] = useState('');
  const connectionId = connection?.id;
  useEffect(() => { setOrigin(connection?.api_origin ?? ''); setClientId(''); setClientSecret(''); setSigningKeys({}); setLocalError(''); }, [connectionId]);

  const fail = (caught: unknown) => dispatch({ type: 'FAIL', error: caught instanceof CallingApiError ? caught.code : 'request_failed' });
  const first = (rows: Awaited<ReturnType<typeof connectionRequest>>) => {
    const next = rows[0];
    if (!next) throw new CallingApiError('request_failed', 'Connection was not returned.', 409);
    return next;
  };
  const saveCredentials = async () => {
    if (!provider || !clientId.trim() || !clientSecret || (provider === 'maqsam' && !/^https:\/\/api\.[a-z0-9-]+\.maqsam\.com$/.test(origin))) {
      setLocalError(isAr ? 'أكمل المعرّف والسر وعنوان API الصحيح.' : 'Complete the ID, secret and valid API address.'); return;
    }
    dispatch({ type: 'BUSY', busy: true }); setLocalError('');
    try {
      const id = connection?.id ?? (await draftConnection(provider, origin)).connection_id;
      const saved = first(await connectionRequest('save_credentials', { connection_id: id, client_id: clientId.trim(), client_secret: clientSecret }));
      setClientSecret(''); dispatch({ type: 'CONNECTION', connection: saved, step: 'check' });
    } catch (caught) { fail(caught); }
  };
  const check = async () => {
    if (!connection) return;
    dispatch({ type: 'BUSY', busy: true });
    try { dispatch({ type: 'CHECKED', connection: first(await connectionRequest('check', { connection_id: connection.id })), now: Date.now() }); }
    catch (caught) { fail(caught); }
  };
  const saveWebhook = async () => {
    if (!connection || connection.channels.some(channel => (signingKeys[channel.provider_channel_id]?.length ?? 0) < 16)) {
      setLocalError(isAr ? 'أدخل مفتاح توقيع من 16 خانة على الأقل لكل قناة.' : 'Enter a signing key of at least 16 characters for every channel.'); return;
    }
    dispatch({ type: 'BUSY', busy: true }); setLocalError('');
    try {
      let latest = connection;
      for (const channel of connection.channels) {
        latest = first(await connectionRequest('save_channel_signing_key', { connection_id: connection.id, provider_channel_id: channel.provider_channel_id, signing_key: signingKeys[channel.provider_channel_id] }));
      }
      setSigningKeys({}); dispatch({ type: 'CONNECTION', connection: latest, step: 'test_call' });
      dispatch({ type: 'TEST_CALL', now: Date.now() });
      void connectionRequest('list_agents', { connection_id: connection.id }).then(rows => { if (rows[0]) dispatch({ type: 'CONNECTION', connection: rows[0] }); }).catch(() => undefined);
    } catch (caught) { fail(caught); }
  };
  useEffect(() => {
    if (step !== 'test_call' || !connection || error) return undefined;
    let live = true;
    const poll = async () => {
      try {
        const rows = await connectionRequest('status', { connection_id: connection.id });
        if (live) dispatch({ type: 'TEST_TICK', connection: rows[0] ?? null, now: Date.now() });
      } catch { if (live) dispatch({ type: 'FAIL', error: 'provider_unavailable' }); }
    };
    void poll();
    const timer = window.setInterval(() => void poll(), pollIntervalMs);
    return () => { live = false; window.clearInterval(timer); };
  }, [step, connection?.id, error, dispatch, pollIntervalMs]);

  const webhook = connection ? hatifWebhookUrl(connection.id) : '';
  const copyWebhook = async () => {
    try { await navigator.clipboard.writeText(webhook); setCopied(true); }
    catch { setLocalError(isAr ? 'تعذر النسخ التلقائي. حدّد العنوان وانسخه من الحقل.' : 'Automatic copy failed. Select and copy the address from the field.'); }
  };
  const choose = (value: CallingProvider) => dispatch({ type: 'PROVIDER', provider: value });
  const title = {
    provider: ['اختر نظام الهاتف', 'Choose your phone system'], credentials: ['أدخل مفاتيح الربط', 'Enter the connection keys'],
    check: ['افحص المفاتيح والقنوات', 'Check the keys and channels'], webhook: ['جهّز Webhook والتوقيع', 'Prepare the webhook and signing'],
    test_call: ['أجرِ مكالمة تجريبية الآن', 'Make a test call now'], staff: ['اربط الموظفين', 'Link your staff'], live: ['اكتمل الربط', 'Connection complete'],
  }[step];

  return (
    <section className="rounded-2xl border border-sand/30 bg-white p-5 md:p-6" aria-labelledby="calling-wizard">
      <div className="flex items-center justify-between gap-4">
        <h2 id="calling-wizard" className="text-xl font-bold text-chocolate">{isAr ? title[0] : title[1]}</h2>
        <span className="text-sm text-chocolate" dir="ltr">{stepNumbers[step]} / 7</span>
      </div>
      <div className="mt-6">
        {step === 'provider' && <div>
          <p className="text-base text-chocolate">{isAr ? 'اختر المزود الذي تستقبل المكالمات في تطبيقه اليوم.' : 'Choose the provider whose app answers your calls today.'}</p>
          <div className="grid sm:grid-cols-2 gap-3 mt-5">
            {(['hatif', 'maqsam'] as const).map(value => <button type="button" key={value} onClick={() => choose(value)} aria-pressed={provider === value} className="min-h-20 rounded-xl border p-4 text-start" style={{ borderColor: provider === value ? '#B8734F' : 'rgba(107,66,38,0.30)', backgroundColor: provider === value ? '#E8D9C0' : '#FFFFFF' }}>
              <span className="block text-base font-bold text-charcoal">{value === 'hatif' ? (isAr ? 'هاتف' : 'Hatif') : (isAr ? 'مقسم' : 'Maqsam')}</span>
              <span className="block text-sm text-chocolate mt-1">{value === 'hatif' ? (isAr ? 'ربط Webhook لكل قناة' : 'Webhook connection for each channel') : (isAr ? 'استيراد المكالمات عبر API' : 'Call import through the API')}</span>
            </button>)}
          </div>
          <Button className="min-h-12 w-full sm:w-auto mt-5" disabled={!provider} onClick={() => dispatch({ type: 'CREDENTIALS' })}>{isAr ? 'متابعة إلى المفاتيح' : 'Continue to keys'}</Button>
          {!provider && <p className="text-sm text-chocolate mt-2">{isAr ? 'اختر هاتف أو مقسم للمتابعة.' : 'Choose Hatif or Maqsam to continue.'}</p>}
        </div>}

        {step === 'credentials' && provider && <div className="space-y-4">
          <div className="rounded-xl bg-cream p-4 text-sm text-chocolate leading-relaxed">
            {provider === 'hatif' ? (isAr ? 'في هاتف، افتح «الإعدادات» ثم «API Connect». انسخ معرّف العميل وسر العميل والصقهما هنا. لن يظهرا مرة أخرى بعد الحفظ.' : 'In Hatif, open Settings → API Connect. Copy the client ID and client secret here. They are never shown again after saving.') : (isAr ? 'في مقسم، افتح «إعدادات الحساب» ثم «API Credentials». انسخ المعرّف والسر، وأدخل عنوان API الخاص بحسابك.' : 'In Maqsam, open Account Settings → API Credentials. Copy the ID and secret, and enter your account’s API address.')}
          </div>
          {provider === 'maqsam' && <Input label={isAr ? 'عنوان API للحساب' : 'Account API address'} dir="ltr" value={origin} onChange={event => setOrigin(event.target.value)} placeholder="https://api.your-account.maqsam.com" className="min-h-14 text-base" autoComplete="url" />}
          <Input label={provider === 'hatif' ? (isAr ? 'معرّف العميل' : 'Client ID') : (isAr ? 'معرّف API' : 'API ID')} dir="ltr" value={clientId} onChange={event => setClientId(event.target.value)} className="min-h-14 text-base" autoComplete="off" />
          <Input type="password" label={provider === 'hatif' ? (isAr ? 'سر العميل' : 'Client secret') : (isAr ? 'سر API' : 'API secret')} dir="ltr" value={clientSecret} onChange={event => setClientSecret(event.target.value)} className="min-h-14 text-base" autoComplete="new-password" />
          <Button className="min-h-12 w-full sm:w-auto" disabled={busy} onClick={() => void saveCredentials()}>{busy ? (isAr ? 'جارٍ الحفظ…' : 'Saving…') : (isAr ? 'حفظ المفاتيح بأمان' : 'Save keys securely')}</Button>
        </div>}

        {step === 'check' && <div>
          <p className="text-base text-chocolate">{isAr ? 'سيتحقق التطبيق من المفاتيح ويقرأ القنوات والأرقام المتاحة. لا يتم إجراء مكالمة في هذه الخطوة.' : 'The app checks the keys and reads available channels and numbers. It does not make a call in this step.'}</p>
          {connection && connection.channels.length > 0 && <div className="mt-4 space-y-2">{connection.channels.map(channel => <p key={channel.id} className="rounded-xl border border-sand/30 p-3 text-base text-charcoal">{channel.name} <span dir="ltr">{channel.number ?? channel.provider_channel_id}</span></p>)}</div>}
          <Button className="min-h-12 w-full sm:w-auto mt-5" disabled={busy} onClick={() => void check()}>{busy ? (isAr ? 'جارٍ الفحص…' : 'Checking…') : (isAr ? 'فحص' : 'Check')}</Button>
        </div>}

        {step === 'webhook' && connection && <div className="space-y-5">
          <p className="text-base text-chocolate">{isAr ? 'في هاتف، افتح كل قناة والصق هذا العنوان في «رابط Webhook ما بعد المكالمة». استخدم نفس العنوان لكل قنوات هذا الربط.' : 'In Hatif, open each channel and paste this address into “Post-call Webhook URL” (رابط Webhook ما بعد المكالمة). Use the same address for every channel on this connection.'}</p>
          <div>
            <label htmlFor="calling-webhook" className="block text-base font-bold text-charcoal mb-2">{isAr ? 'عنوان Webhook لهذا الربط' : 'Webhook address for this connection'}</label>
            <div className="flex flex-col sm:flex-row gap-2">
              <input id="calling-webhook" readOnly dir="ltr" value={webhook} onFocus={event => event.target.select()} className="form-input min-h-11 text-sm flex-1" />
              <Button variant="secondary" className="min-h-11" disabled={!webhook} onClick={() => void copyWebhook()}>{copied ? <Check size={20} aria-hidden="true" /> : <Copy size={20} aria-hidden="true" />}{copied ? (isAr ? 'تم النسخ' : 'Copied') : (isAr ? 'نسخ العنوان' : 'Copy address')}</Button>
            </div>
          </div>
          {connection.channels.map(channel => <Input key={channel.id} type="password" dir="ltr" autoComplete="new-password" label={`${isAr ? 'مفتاح توقيع القناة' : 'Channel signing key'} — ${channel.name || channel.number || channel.provider_channel_id}`} value={signingKeys[channel.provider_channel_id] ?? ''} onChange={event => setSigningKeys(current => ({ ...current, [channel.provider_channel_id]: event.target.value }))} className="min-h-14 text-base" />)}
          <p className="text-sm text-chocolate">{isAr ? 'انسخ مفتاح التوقيع الخاص بكل قناة من صفحتها في هاتف. تُحفظ المفاتيح في خزنة الشركة ولا تظهر مرة أخرى.' : 'Copy each channel’s own signing key from its Hatif page. Keys are stored in the company vault and never shown again.'}</p>
          <Button className="min-h-12 w-full sm:w-auto" disabled={busy || connection.channels.length === 0} onClick={() => void saveWebhook()}>{busy ? (isAr ? 'جارٍ الحفظ…' : 'Saving…') : (isAr ? 'حفظ التوقيع ومتابعة' : 'Save signing and continue')}</Button>
        </div>}

        {step === 'test_call' && <div>
          <div className="rounded-xl bg-cream p-5 flex items-start gap-3"><PhoneCall size={24} aria-hidden="true" className="text-copper shrink-0" /><div>
            <h3 className="text-base font-bold text-charcoal">{isAr ? 'اتصل برقمك من هاتف آخر الآن' : 'Call your number from another phone now'}</h3>
            <p className="text-sm text-chocolate mt-2 leading-relaxed">{connection?.provider === 'hatif' ? (isAr ? 'أجب في تطبيق هاتف كالمعتاد ثم أنهِ المكالمة. تتحقق هذه الصفحة تلقائياً كل 10 ثوانٍ.' : 'Answer in the Hatif app as usual, then end the call. This page checks automatically every 10 seconds.') : (isAr ? 'أجب في تطبيق مقسم كالمعتاد ثم أنهِ المكالمة. يتحول هذا القسم إلى الأخضر بعد أول استيراد للمكالمة.' : 'Answer in the Maqsam app as usual, then end the call. This section turns green after the first call import.')}</p>
          </div></div>
          <p className="text-sm text-chocolate mt-4">{isAr ? 'ينتظر التطبيق 10 دقائق. لا تغلق مكالمتك لتجربة الربط؛ يمكنك متابعة العمل والعودة إلى هنا.' : 'The app waits 10 minutes. You can keep working and return here.'}</p>
          {error && <Button variant="secondary" className="min-h-11 mt-4" onClick={() => dispatch({ type: 'KEEP_WAITING', now: Date.now() })}>{isAr ? 'إعادة المحاولة والانتظار' : 'Retry and keep waiting'}</Button>}
        </div>}

        {step === 'staff' && <div>
          <div className="rounded-xl p-4" style={{ color: '#2F5634', backgroundColor: '#E2ECDF' }}><CheckCircle2 size={24} aria-hidden="true" /><p className="text-base font-bold mt-2">{isAr ? 'وصلت المكالمة التجريبية بنجاح.' : 'Your test call arrived successfully.'}</p></div>
          <p className="text-base text-chocolate mt-4">{isAr ? 'راجع اقتراحات الموظفين في قسم «موظفو الهاتف ومستخدمو التطبيق» أسفل الصفحة. يمكنك إكمال الربط الآن وتعديلهم لاحقاً.' : 'Review staff proposals in “Phone staff and app users” below. You can finish now and change links later.'}</p>
          <Button className="min-h-12 w-full sm:w-auto mt-5" onClick={() => dispatch({ type: 'STAFF' })}>{isAr ? 'إكمال الربط' : 'Finish connection'}</Button>
        </div>}

        {step === 'live' && <div className="rounded-xl p-4" style={{ color: '#2F5634', backgroundColor: '#E2ECDF' }}>
          <CheckCircle2 size={24} aria-hidden="true" /><p className="text-base font-bold mt-2">{connection?.status === 'paused' ? (isAr ? 'الربط متوقف مؤقتاً.' : 'The connection is paused.') : (isAr ? 'الربط جاهز ويستقبل المكالمات.' : 'The connection is ready and receiving calls.')}</p>
          <p className="text-sm mt-1">{isAr ? 'راجع القنوات والموظفين وآخر مكالمة في هذه الصفحة.' : 'Review channels, staff and the last call on this page.'}</p>
        </div>}
      </div>
      {error && <div role="alert" className="mt-5 rounded-xl p-4 text-sm" style={{ color: '#8E2F22', backgroundColor: '#F6DED8' }}>{callingErrorText(error, isAr)}{step !== 'test_call' && (step === 'check' || step === 'credentials') && <Button variant="secondary" className="min-h-11 mt-3" onClick={() => dispatch({ type: 'EDIT_CREDENTIALS' })}>{isAr ? 'تعديل المفاتيح' : 'Edit keys'}</Button>}</div>}
      {localError && <p role="alert" className="mt-4 text-sm" style={{ color: '#8E2F22' }}>{localError}</p>}
    </section>
  );
}
