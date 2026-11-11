import { useEffect, useState, type Dispatch } from 'react';
import { CheckCircle2, PhoneCall } from 'lucide-react';
import Button from '@/components/ui/Button';
import Input from '@/components/ui/Input';
import { CallingApiError, connectionRequest, draftConnection, hatifWebhookUrl } from './api';
import WebhookAddress from './WebhookAddress';
import { formatCallingPhone } from './format';
import type { CallingConnection, CallingErrorCode, CallingProvider } from './types';
import type { WizardEvent, WizardState, WizardStep } from './wizard';

interface Props { state: WizardState; dispatch: Dispatch<WizardEvent>; isAr: boolean; pollIntervalMs?: number }

const providerSteps = (provider: CallingProvider | null): WizardStep[] => provider === 'maqsam'
  ? ['provider', 'credentials', 'check', 'test_call', 'staff', 'live']
  : ['provider', 'credentials', 'check', 'webhook', 'test_call', 'staff', 'live'];

export function callingErrorText(code: CallingErrorCode, isAr: boolean, provider: CallingProvider = 'hatif'): string {
  if (code === 'wrong_credentials') return provider === 'hatif'
    ? (isAr ? 'رفض هاتف مفاتيح الربط. راجع معرّف العميل وسر العميل ثم حاول مرة أخرى.' : 'Hatif rejected the keys. Check the client ID and client secret, then retry.')
    : (isAr ? 'رفض مقسم مفاتيح الربط. راجع المعرّف والسر وعنوان API ثم حاول مرة أخرى.' : 'Maqsam rejected the keys. Check the ID, secret and API address, then retry.');
  if (code === 'test_call_timeout') return provider === 'maqsam'
    ? (isAr ? 'لم تصل مكالمة جديدة بعد 10 دقائق. راجع عنوان API وتأكد أن المكالمة جرت على هذا الحساب بعد فحص الربط.' : 'No new call arrived after 10 minutes. Check the API address and make sure the call was on this account after the connection check.')
    : (isAr ? 'لم تصل مكالمة بعد 10 دقائق. تأكد أنك لصقت العنوان في القناة التي استقبلت المكالمة، وأن مفتاح توقيعها صحيح.' : 'No call arrived after 10 minutes. Check you pasted the address into the channel that received the call, and that its signing key is correct.');
  const messages: Record<Exclude<CallingErrorCode, 'wrong_credentials' | 'test_call_timeout'>, [string, string]> = {
    no_channels: ['لم يجد المزود أي قناة هاتف. أنشئ قناة في حساب المزود أولاً ثم أعد الفحص.', 'The provider found no phone channels. Create a channel in the provider account, then check again.'],
    provider_unavailable: ['المزود لا يجيب الآن. لم تفقد مفاتيحك؛ حاول مرة أخرى بعد قليل.', 'The provider is not answering. Your keys are still saved; try again shortly.'],
    invalid_provider_response: ['وصلت إجابة غير مفهومة من المزود. حاول مرة أخرى أو راجع دعم المزود.', 'The provider returned an unreadable response. Retry or contact provider support.'],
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
  const [fieldErrors, setFieldErrors] = useState<Record<string, string>>({});
  const [localError, setLocalError] = useState('');
  const connectionId = connection?.id;
  useEffect(() => { setOrigin(connection?.api_origin ?? ''); setClientId(''); setClientSecret(''); setSigningKeys({}); setFieldErrors({}); setLocalError(''); }, [connectionId]);

  const fail = (caught: unknown) => dispatch({ type: 'FAIL', error: caught instanceof CallingApiError ? caught.code : 'request_failed' });
  const first = (rows: CallingConnection[]) => {
    const next = rows[0];
    if (!next) throw new CallingApiError('request_failed', 'Connection was not returned.', 409);
    return next;
  };
  const saveCredentials = async () => {
    const cleanOrigin = origin.trim().replace(/\/+$/, '');
    const errors: Record<string, string> = {};
    if (!clientId.trim()) errors.clientId = isAr ? 'أدخل معرّف الربط.' : 'Enter the connection ID.';
    if (!clientSecret) errors.clientSecret = isAr ? 'أدخل سر الربط.' : 'Enter the connection secret.';
    if (provider === 'maqsam' && !/^https:\/\/api\.[a-z0-9-]+\.maqsam\.com$/.test(cleanOrigin)) errors.origin = isAr ? 'اكتب العنوان بهذا الشكل: https://api.اسم-حسابك.maqsam.com' : 'Use this form: https://api.your-account.maqsam.com';
    setFieldErrors(errors);
    if (!provider || Object.keys(errors).length) return;
    setOrigin(cleanOrigin);
    dispatch({ type: 'BUSY', busy: true }); setLocalError('');
    try {
      const id = connection?.id ?? (await draftConnection(provider, cleanOrigin)).connection_id;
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
    if (!connection) return;
    const entered = connection.channels.filter(channel => (signingKeys[channel.provider_channel_id]?.trim().length ?? 0) > 0);
    if (entered.some(channel => (signingKeys[channel.provider_channel_id]?.trim().length ?? 0) < 16)) {
      setLocalError(isAr ? 'مفتاح التوقيع يجب أن يكون 16 خانة على الأقل. صححه أو اترك القناة غير المستخدمة فارغة.' : 'A signing key must contain at least 16 characters. Correct it or leave an unused channel empty.'); return;
    }
    if (!entered.length && !connection.channels.some(channel => channel.signing_key_saved)) {
      setLocalError(isAr ? 'أدخل مفتاح توقيع قناة واحدة مستخدمة على الأقل. يمكنك إضافة بقية القنوات لاحقاً.' : 'Enter a signing key for at least one channel in use. You can add the other channels later.'); return;
    }
    dispatch({ type: 'BUSY', busy: true }); setLocalError('');
    try {
      let latest = connection;
      for (const channel of entered) {
        latest = first(await connectionRequest('save_channel_signing_key', { connection_id: connection.id, provider_channel_id: channel.provider_channel_id, signing_key: signingKeys[channel.provider_channel_id]!.trim() }));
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

  const title = {
    provider: ['اختر نظام الهاتف', 'Choose your phone system'], credentials: ['أدخل مفاتيح الربط', 'Enter the connection keys'],
    check: ['افحص المفاتيح والقنوات', 'Check the keys and channels'], webhook: ['جهّز Webhook والتوقيع', 'Prepare the webhook and signing'],
    test_call: ['أجرِ مكالمة تجريبية الآن', 'Make a test call now'], staff: ['اربط الموظفين', 'Link your staff'], live: ['اكتمل الربط', 'Connection complete'],
  }[step];
  const steps = providerSteps(provider);
  const currentProvider = connection?.provider ?? provider ?? 'hatif';

  return (
    <section className="rounded-2xl border border-sand/30 bg-white p-5 md:p-6" aria-labelledby="calling-wizard">
      <div className="flex items-center justify-between gap-4">
        <h2 id="calling-wizard" className="text-xl font-bold text-chocolate">{isAr ? title[0] : title[1]}</h2>
        <span className="text-sm text-chocolate" dir="ltr">{steps.indexOf(step) + 1} / {steps.length}</span>
      </div>
      <div className="mt-6">
        {step === 'provider' && <div>
          <p className="text-base text-chocolate">{isAr ? 'اختر المزود الذي تستقبل المكالمات في تطبيقه اليوم.' : 'Choose the provider whose app answers your calls today.'}</p>
          <div className="grid sm:grid-cols-2 gap-3 mt-5">
            {(['hatif', 'maqsam'] as const).map(value => <button type="button" key={value} onClick={() => dispatch({ type: 'PROVIDER', provider: value })} aria-pressed={provider === value} className="min-h-20 rounded-xl border p-4 text-start" style={{ borderColor: provider === value ? '#B8734F' : 'rgba(107,66,38,0.30)', backgroundColor: provider === value ? '#E8D9C0' : '#FFFFFF' }}>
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
          {provider === 'maqsam' && <Input label={isAr ? 'عنوان API للحساب' : 'Account API address'} dir="ltr" value={origin} onChange={event => setOrigin(event.target.value)} error={fieldErrors.origin} placeholder="https://api.your-account.maqsam.com" className="min-h-14 text-base" autoComplete="url" />}
          <Input label={provider === 'hatif' ? (isAr ? 'معرّف العميل' : 'Client ID') : (isAr ? 'معرّف API' : 'API ID')} dir="ltr" value={clientId} onChange={event => setClientId(event.target.value)} error={fieldErrors.clientId} className="min-h-14 text-base" autoComplete="off" />
          <Input type="password" label={provider === 'hatif' ? (isAr ? 'سر العميل' : 'Client secret') : (isAr ? 'سر API' : 'API secret')} dir="ltr" value={clientSecret} onChange={event => setClientSecret(event.target.value)} error={fieldErrors.clientSecret} className="min-h-14 text-base" autoComplete="new-password" />
          <Button className="min-h-12 w-full sm:w-auto" disabled={busy} onClick={() => void saveCredentials()}>{busy ? (isAr ? 'جارٍ الحفظ…' : 'Saving…') : (isAr ? 'حفظ المفاتيح بأمان' : 'Save keys securely')}</Button>
        </div>}

        {step === 'check' && <div>
          <p className="text-base text-chocolate">{isAr ? 'سيتحقق التطبيق من المفاتيح ويقرأ القنوات والأرقام المتاحة. لا يتم إجراء مكالمة في هذه الخطوة.' : 'The app checks the keys and reads available channels and numbers. It does not make a call in this step.'}</p>
          {connection && connection.channels.length > 0 && <div className="mt-4 space-y-2">{connection.channels.map(channel => <p key={channel.id} className="rounded-xl border border-sand/30 p-3 text-base text-charcoal">{channel.name || (isAr ? 'قناة الهاتف' : 'Phone channel')} <bdi dir="ltr">{formatCallingPhone(channel.number, isAr)}</bdi></p>)}</div>}
          <Button className="min-h-12 w-full sm:w-auto mt-5" disabled={busy} onClick={() => void check()}>{busy ? (isAr ? 'جارٍ الفحص…' : 'Checking…') : error ? (isAr ? 'إعادة الفحص' : 'Check again') : (isAr ? 'فحص' : 'Check')}</Button>
        </div>}

        {step === 'webhook' && connection && <div className="space-y-5">
          <p className="text-base text-chocolate">{isAr ? 'في هاتف، افتح كل قناة والصق هذا العنوان في «رابط Webhook ما بعد المكالمة». استخدم نفس العنوان لكل قنوات هذا الربط.' : 'In Hatif, open each channel and paste this address into “Post-call Webhook URL” (رابط Webhook ما بعد المكالمة). Use the same address for every channel on this connection.'}</p>
          <WebhookAddress value={hatifWebhookUrl(connection.id)} isAr={isAr} />
          {connection.channels.map(channel => <Input key={channel.id} type="password" dir="ltr" autoComplete="new-password" label={`${isAr ? 'مفتاح توقيع القناة' : 'Channel signing key'} — ${channel.name || formatCallingPhone(channel.number, isAr)}`} value={signingKeys[channel.provider_channel_id] ?? ''} onChange={event => setSigningKeys(current => ({ ...current, [channel.provider_channel_id]: event.target.value }))} className="min-h-14 text-base" />)}
          <p className="text-sm text-chocolate">{isAr ? 'انسخ مفتاح كل قناة مستخدمة من «الإعدادات» ثم «API Connect» في هاتف. اترك القنوات غير المستخدمة فارغة؛ يمكنك إضافتها لاحقاً. تُحفظ المفاتيح في خزنة الشركة ولا تظهر مرة أخرى.' : 'Copy each active channel’s key from Hatif Settings → API Connect. Leave unused channels empty; you can add them later. Keys are stored in the company vault and never shown again.'}</p>
          <Button className="min-h-12 w-full sm:w-auto" disabled={busy || connection.channels.length === 0} onClick={() => void saveWebhook()}>{busy ? (isAr ? 'جارٍ الحفظ…' : 'Saving…') : (isAr ? 'حفظ التوقيع ومتابعة' : 'Save signing and continue')}</Button>
        </div>}

        {step === 'test_call' && <div>
          <div className="rounded-xl bg-cream p-5 flex items-start gap-3"><PhoneCall size={24} aria-hidden="true" className="text-copper shrink-0" /><div>
            <h3 className="text-base font-bold text-charcoal">{isAr ? 'اتصل برقمك من هاتف آخر الآن' : 'Call your number from another phone now'}</h3>
            <p className="text-sm text-chocolate mt-2 leading-relaxed">{connection?.provider === 'hatif' ? (isAr ? 'أجب في تطبيق هاتف كالمعتاد ثم أنهِ المكالمة. تتحقق هذه الصفحة تلقائياً كل 10 ثوانٍ.' : 'Answer in the Hatif app as usual, then end the call. This page checks automatically every 10 seconds.') : (isAr ? 'أجب في تطبيق مقسم كالمعتاد ثم أنهِ المكالمة. يتحول هذا القسم إلى الأخضر بعد استيراد مكالمة جديدة.' : 'Answer in the Maqsam app as usual, then end the call. This section turns green after a new call is imported.')}</p>
          </div></div>
          <p className="text-sm text-chocolate mt-4">{isAr ? 'ينتظر التطبيق 10 دقائق. يمكنك متابعة العمل والعودة إلى هنا.' : 'The app waits 10 minutes. You can keep working and return here.'}</p>
          {error && <div className="flex flex-wrap gap-2 mt-4"><Button className="min-h-11" onClick={() => dispatch({ type: 'KEEP_WAITING', now: Date.now() })}>{isAr ? 'إعادة المحاولة والانتظار' : 'Retry and keep waiting'}</Button>{currentProvider === 'hatif' && <Button variant="secondary" className="min-h-11" onClick={() => dispatch({ type: 'REVIEW_WEBHOOK' })}>{isAr ? 'مراجعة العنوان ومفاتيح التوقيع' : 'Review address and signing keys'}</Button>}</div>}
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
      {error && <div role="alert" className="mt-5 rounded-xl p-4 text-sm" style={{ color: '#8E2F22', backgroundColor: '#F6DED8' }}>{callingErrorText(error, isAr, currentProvider)}{step === 'credentials' && error === 'wrong_credentials' && <p className="mt-2">{isAr ? 'عدّل الحقلين أعلاه ثم احفظهما من جديد.' : 'Correct the two fields above and save again.'}</p>}</div>}
      {localError && <p role="alert" className="mt-4 text-sm" style={{ color: '#8E2F22' }}>{localError}</p>}
    </section>
  );
}
