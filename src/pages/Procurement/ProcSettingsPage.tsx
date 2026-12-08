/** L7 settings: ordinary prefixes autosave; approval/tax rules and the system switch require explicit review. */
import { useCallback, useContext, useEffect, useRef, useState } from 'react';
import { RefreshCw } from 'lucide-react';
import { Button } from '@/components/ui/standard/Button';
import { ConfirmAction } from '@/components/ui/standard/ConfirmAction';
import { FailureBanner } from '@/components/ui/standard/FailureBanner';
import { FormRow, TextField, Tick } from '@/components/ui/standard/Field';
import { latinDigits } from '@/components/ui/standard/format';
import { PageTop } from '@/components/ui/standard/PageTop';
import { FailedState, LoadingShapes, NoAccessState } from '@/components/ui/standard/States';
import { UserFacingError, userFacingMessage } from '@/components/ui/standard/UserFacingError';
import { useNarrowScreen } from '@/components/ui/standard/responsive';
import { ProcApiContext, type ProcSettings } from '@/lib/procurement/api';
import { HISTORY_ACTION, SETTING_WORDS, changeArrow, personName, word } from '@/lib/procurement/labels';
import { Card, Code, Note, When, procMoney, useProcWords } from './standardParts';
import { ProcMoneyField } from './ProcMoneyField';
import { procAuthoritySnapshot, procPrivateValue, procPrivateLifetime, procRetirePrivate, procReadDenied, procSettingsMayWrite, useProcAuthority, useProcPrivate, useProcRead } from './procDesign';
import { knownSettingsRefusal, POLICY_KEYS, PREFIX_KEYS, settingsChanged, settingsPatch, settingEqual, validPolicy,
  type PrefixKey, type SettingKey, type SettingsDraft, type SettingsIntent, type SettingsPatch } from './settingsDesign';

interface Review { kind: 'prefix' | 'policy' | 'switch'; patch: SettingsPatch; base: ProcSettings }
function settingValue(value: unknown, ar: boolean, key = ''): string {
  if (value === null || value === undefined || value === '') return ar ? 'فارغ' : 'empty';
  if (key === 'legal_exemption_limit') return procMoney(value, ar ? 'ar' : 'en');
  if (typeof value === 'boolean') return value ? ar ? 'نعم' : 'yes' : ar ? 'لا' : 'no';
  if (typeof value === 'object') return Object.entries(value as Record<string, unknown>).map(([k, v]) => `${k}: ${String(v)}`).join('، ');
  return String(value);
}
const INTENT_KEY = 'proc-settings-intent';

export default function ProcSettingsPage() {
  const scope = useProcAuthority();
  return <ProcSettingsBody key={scope} />;
}

function ProcSettingsBody() {
  const { t, isAr, dir } = useProcWords(), phone = useNarrowScreen(), api = useContext(ProcApiContext), scope = useProcAuthority();
  const read = useCallback(() => api.settings(), [api]), loaded = useProcRead(`settings:${scope}`, scope, read), data = loaded.data;
  const [draft, setDraft] = useProcPrivate<SettingsDraft>('proc-settings-draft', () => ({}));
  const [reason, setReason] = useProcPrivate<string>('proc-settings-switch-reason', () => '');
  const [intent, setIntent] = useProcPrivate<SettingsIntent | null>(INTENT_KEY, () => null);
  const [problem, setProblem] = useState<{ error: unknown; attempt: number; retry: () => Promise<void> } | null>(null);
  const [review, setReview] = useState<Review | null>(null), [reading, setReading] = useState(false), [notice, setNotice] = useState('');
  const checking = useRef(false), sequence = useRef(0);
  const [policySaved, setPolicySaved] = useState(false);
  const lifetime = procPrivateLifetime();
  const current = () => procAuthoritySnapshot() === scope && procPrivateLifetime() === lifetime && procSettingsMayWrite();
  useEffect(() => { if (loaded.blocked) procRetirePrivate(); }, [loaded.blocked]);
  const blocked = !!intent && ['checking', 'writing', 'unknown', 'ack'].includes(intent.phase), writing = !!intent && ['checking', 'writing', 'ack'].includes(intent.phase);
  const prefixLabel: Record<PrefixKey, string> = {
    order_prefix: t('بادئة أوامر الشراء', 'Order prefix'), request_prefix: t('بادئة الطلبات', 'Request prefix'),
    package_prefix: t('بادئة الحزم', 'Package prefix'), receipt_prefix: t('بادئة الاستلام', 'Receipt prefix'),
  };
  const label = (key: string) => key in prefixLabel ? prefixLabel[key as PrefixKey] : word(SETTING_WORDS, key, isAr);
  const value = (key: SettingKey) => Object.prototype.hasOwnProperty.call(draft, key) ? draft[key] : key === 'legal_exemption_limit' ? String(data?.[key] ?? '').replace(/\.0+$/, '') : data?.[key] ?? '';
  const clearKeys = (patch: SettingsPatch) => setDraft((old) => Object.fromEntries(Object.entries(old).filter(([key]) => !Object.prototype.hasOwnProperty.call(patch, key))));
  useEffect(() => {
    if (intent?.phase !== 'ack' || !intent.result || !current()) return;
    loaded.accept(intent.result); clearKeys(intent.patch); if (intent.kind === 'switch') setReason('');
    setNotice(t('تم الحفظ', 'Saved')); setPolicySaved(intent.kind === 'policy'); setIntent(null);
  });
  useEffect(() => { if (!notice) return; const timer = setTimeout(() => setNotice(''), 2000); return () => clearTimeout(timer); }, [notice]);
  useEffect(() => () => { sequence.current++; }, []);
  const failure = (error: unknown) => userFacingMessage(error, t('تعذّر إكمال التغيير. أعد قراءة الإعدادات للتحقق.', 'The change could not be completed. Reload the settings to check them.'));
  const update = (key: SettingKey, next: string | boolean) => { setPolicySaved(false); setDraft((old) => ({ ...old, [key]: next })); if (intent?.phase === 'refused') setIntent(null); };
  const write = async (patch: SettingsPatch, kind: Review['kind'], base: ProcSettings) => {
    if (!current()) throw new UserFacingError(t('لم يعد هذا التغيير متاحاً.', 'This change is no longer available.'));
    const pending = procPrivateValue<SettingsIntent | null>(INTENT_KEY);
    if (pending && pending.phase !== 'refused') throw new UserFacingError(t('تحقّق من نتيجة التغيير السابق أولاً.', 'Check the previous change first.'));
    const operation: SettingsIntent = { patch, kind, before: base, phase: 'checking' };
    setNotice(''); setPolicySaved(false); setIntent(operation); let started = false;
    try {
      const latest = await api.settings();
      if (!current()) return;
      if (settingsChanged(base, latest, patch, kind === 'policy')) {
        loaded.accept(latest); setIntent(null); setReview({ kind, patch, base: latest });
        throw new UserFacingError(t('تغيّرت الإعدادات. راجع القيم الحالية قبل تطبيق التغيير.', 'The settings changed. Review the current values before applying this change.'));
      }
      const same = Object.keys(patch).filter((key) => key !== 'switch_reason').every((key) => {
        const actual = latest[key as keyof ProcSettings], desired = patch[key as keyof SettingsPatch];
        return settingEqual(key, actual, desired);
      });
      if (same) { loaded.accept(latest); clearKeys(patch); setIntent(null); setNotice(t('القيم الحالية مطبّقة بالفعل.', 'The current values are already set.')); return; }
      started = true; setIntent({ ...operation, phase: 'writing' });
      const result = await api.saveSettings(patch);
      if (current()) setIntent({ ...operation, phase: 'ack', result });
    } catch (error) {
      if (!current()) return;
      // A fresh-review refusal above already retired its operation. Do not turn it into an unknown write.
      if (!procPrivateValue<SettingsIntent | null>(INTENT_KEY)) throw error;
      const unknown = started && !knownSettingsRefusal(error);
      setIntent({ ...operation, phase: unknown ? 'unknown' : 'refused', error });
      if (procReadDenied(error)) loaded.retire(error);
      throw new UserFacingError(unknown
        ? t('لم تتأكد نتيجة التغيير. أغلق التأكيد ثم تحقّق من النتيجة في الصفحة. لن نعيد إرسال التغيير.', 'The result is unconfirmed. Close the confirmation, then check the result on this page. The change will not be sent again.')
        : failure(error));
    }
  };
  const prefixBlur = (key: PrefixKey) => {
    if (!data || blocked || !current() || !/^[A-Z]{1,6}$/.test(String(value(key)))) return;
    const patch = settingsPatch(data, { [key]: value(key) }, [key]);
    if (Object.keys(patch).length) void write(patch, 'prefix', data).catch(() => undefined);
  };
  const checkResult = async (adopt = false) => {
    if (!current() || checking.current) return;
    checking.current = true; setReading(true); const ticket = ++sequence.current;
    try {
      const latest = await api.settings();
      if (!current() || ticket !== sequence.current) return;
      loaded.accept(latest); setProblem(null);
      if (adopt) { if (intent) clearKeys(intent.patch); setIntent(null); setNotice(t('تستخدم الصفحة القيم الحالية.', 'The page now uses the current values.')); }
      else if (intent?.phase === 'unknown') setIntent({ ...intent, checked: latest });
      else setIntent(null);
    } catch (error) { if (current()) { if (procReadDenied(error)) loaded.retire(error); else setProblem((old) => ({ error, attempt: (old?.attempt ?? 0) + 1, retry: () => checkResult(adopt) })); } throw error; }
    finally { checking.current = false; setReading(false); }
  };
  const policy = data ? settingsPatch(data, draft, POLICY_KEYS) : {};
  const policyValid = POLICY_KEYS.every((key) => validPolicy(key, value(key)));
  const policyError = t('أدخل حداً غير سالب بمنزلتين عشريتين، وضريبة من 0 إلى 100 بمنزلتين كحد أقصى.', 'Enter a non-negative two-place limit, and a VAT rate from 0 to 100 with at most two decimal places.');
  const prepare = async (kind: 'policy' | 'switch') => {
    if (!data || !current() || blocked || checking.current) return;
    checking.current = true; setReading(true); const ticket = ++sequence.current;
    try {
      const latest = await api.settings(); if (!current() || ticket !== sequence.current) return;
      loaded.accept(latest); setProblem(null);
      setReview({ kind, base: latest, patch: kind === 'policy' ? settingsPatch(latest, draft, POLICY_KEYS) : { enabled: !latest.enabled, ...(latest.enabled ? { switch_reason: reason } : {}) } });
    } catch (error) { if (current()) { if (procReadDenied(error)) loaded.retire(error); else setProblem((old) => ({ error, attempt: (old?.attempt ?? 0) + 1, retry: () => prepare(kind) })); } throw error; }
    finally { checking.current = false; setReading(false); }
  };
  const consequence = review && Object.entries(review.patch).filter(([key]) => key !== 'switch_reason').map(([key, next]) => `${label(key)}: ${settingValue(review.base[key as keyof ProcSettings], isAr, key)} ${changeArrow(isAr)} ${settingValue(next, isAr, key)}.`).join(' ');
  return <div className="proc-std" dir={dir} aria-label={t('الإعدادات', 'Settings')}>
    <PageTop title={t('إعدادات المشتريات', 'Procurement settings')} phone={phone}
      help={{topic:t('إعدادات المشتريات', 'Procurement settings'),content:<p>{t('تُحفظ البادئات عند مغادرة خاناتها. تُراجع قواعد الاعتماد والضريبة والتشغيل قبل تطبيقها.', 'Prefixes save when you leave their fields. Approval rules, VAT and the system switch are reviewed before applying.')}</p>}} />
    {!procSettingsMayWrite() || loaded.blocked ? <NoAccessState /> : !data ? loaded.error
      ? <FailedState message={failure(loaded.error)} attempt={loaded.attempt} onRetry={loaded.reload} /> : <LoadingShapes variant="form" /> : <div className="proc-std-stack">
      <div className="proc-std-row"><Button tone="quiet" icon={<RefreshCw />} busy={loaded.loading || reading} disabled={writing} onClick={() => checkResult()}>{t('تحديث', 'Refresh')}</Button>
        <span role="status">{notice}</span></div>
      {problem && <FailureBanner message={failure(problem.error)} attempt={problem.attempt} onClose={() => setProblem(null)} onRetry={problem.retry} />}
      {!!loaded.error && <FailedState message={failure(loaded.error)} attempt={loaded.attempt} onRetry={loaded.reload} />}
      {intent?.phase === 'refused' && <FailureBanner message={failure(intent.error)} attempt={1} onClose={() => setIntent(null)} onRetry={() => checkResult()} retryLabel={t('إعادة قراءة الإعدادات', 'Reload settings')} />}
      {intent?.phase === 'unknown' && <Card title={t('نتيجة التغيير غير مؤكدة', 'The change result is unconfirmed')}>
        <p>{t('تحقّق من القيم الحالية. لا تؤكد القراءة من نفّذ التغيير، ولن نعيد إرساله.', 'Check the current values. A read does not identify who made this change, and it will not be sent again.')}</p>
        <Button tone="secondary" busy={reading} onClick={() => checkResult()}>{t('تحقّق من النتيجة', 'Check result')}</Button>
        {intent.checked && <><p>{t('استخدام القيم الحالية يستبدل القيم المنتظرة لهذه الخانات فقط، دون تأكيد حفظ المحاولة السابقة.', 'Using current values replaces the pending values for these fields, without confirming the previous attempt.')}</p>
          {Object.keys(intent.patch).filter((key) => key !== 'switch_reason').map((key) => <p key={key}>{label(key)}: <bdi>{settingValue(intent.checked?.[key as keyof ProcSettings], isAr, key)}</bdi></p>)}
          <Button tone="secondary" busy={reading} onClick={() => checkResult(true)}>{t('استخدام القيم الحالية', 'Use current values')}</Button></>}
      </Card>}
      <Card title={t('أرقام المستندات', 'Document numbering')}>
        <p>{t('تُستخدم البادئات للمستندات الجديدة؛ لا تتغير الأرقام الصادرة.', 'Prefixes apply to new documents; existing document numbers stay the same.')}</p>
        <FormRow>{PREFIX_KEYS.slice(0, 2).map((key) => <TextField key={key} label={prefixLabel[key]} value={String(value(key))} dir="ltr" maxLength={6} disabled={writing}
          validate={(raw) => /^[A-Z]{1,6}$/.test(raw) ? undefined : t('اكتب من حرف إلى 6 أحرف لاتينية كبيرة.', 'Use one to six capital Latin letters.')}
          onChange={(raw) => update(key, raw.toUpperCase())} onBlur={() => prefixBlur(key)} />)}</FormRow>
        <FormRow>{PREFIX_KEYS.slice(2).map((key) => <TextField key={key} label={prefixLabel[key]} value={String(value(key))} dir="ltr" maxLength={6} disabled={writing}
          validate={(raw) => /^[A-Z]{1,6}$/.test(raw) ? undefined : t('اكتب من حرف إلى 6 أحرف لاتينية كبيرة.', 'Use one to six capital Latin letters.')}
          onChange={(raw) => update(key, raw.toUpperCase())} onBlur={() => prefixBlur(key)} />)}</FormRow>
        <p className="proc-std-quiet">{t('مثال:', 'Example:')} <Code>{`${value('order_prefix')}-${new Date().getFullYear()}-0001`}</Code></p>
      </Card>
      <Card title={t('المراجعة القانونية والضريبة', 'Legal review and VAT')}>
        <Note>{data.standard_terms ? t(`شروط الشراء القياسية المعتمدة حالياً: النسخة ${data.standard_terms.version}.`, `Approved standard purchase terms now: version ${data.standard_terms.version}.`)
          : t('لا توجد شروط شراء قياسية معتمدة؛ لا يُعفى أي أمر.', 'There are no approved standard purchase terms; no order is exempt.')}</Note>
        <ProcMoneyField label={t('حد الإعفاء شامل الضريبة (ريال)', 'Exemption limit, total with VAT (SAR)')} value={String(value('legal_exemption_limit'))} disabled={writing}
          hint={t('الحد الفارغ يرسل كل أمر للمراجعة القانونية. الإعفاء للنسخة الحالية من الشروط القياسية فقط.', 'An empty limit sends every order to Legal. Exemption requires the current standard terms version.')}
          validate={(raw) => validPolicy('legal_exemption_limit', raw) ? undefined : policyError} onChange={(raw) => update('legal_exemption_limit', raw)} />
        <Tick label={t('الترسية على عرض وحيد تحتاج سبباً', 'An award on a single quote needs a reason')} checked={value('single_source_reason_required') === true} disabled={writing}
          onChange={(next) => update('single_source_reason_required', next)} />
        <TextField label={t('الضريبة المعتادة %', 'Usual VAT %')} value={String(value('default_vat_rate'))} dir="ltr" inputMode="decimal" disabled={writing}
          validate={(raw) => validPolicy('default_vat_rate', raw) ? undefined : policyError} onChange={(raw) => update('default_vat_rate', latinDigits(raw))} />
        <Button tone="secondary" busy={reading} result={policySaved ? 'saved' : undefined} onResultEnd={() => setPolicySaved(false)} disabledReason={blocked ? t('تحقّق من التغيير السابق أولاً.', 'Check the previous change first.') : !policyValid ? policyError : !Object.keys(policy).length ? t('لم تتغير قواعد المراجعة أو الضريبة.', 'The review rules and VAT are unchanged.') : undefined}
          onClick={() => prepare('policy')}>{t('مراجعة تغيير القواعد', 'Review rule changes')}</Button>
      </Card>
      <Card title={t('تشغيل المشتريات', 'Procurement on or off')}>
        <p>{data.enabled ? t('المشتريات تعمل.', 'Procurement is on.') : t('المشتريات متوقفة.', 'Procurement is off.')}
          {data.switch && <> · {personName(data.switch.changed_by, isAr)} · <When value={data.switch.changed_at} />{data.switch.reason ? ` · ${data.switch.reason}` : ''}</>}</p>
        <Note>{t('أثناء الإيقاف لا تُقبل تغييرات المشتريات، وتُسجّل إدارة الأملاك والمالية العمل الخارجي مع تاريخه.', 'While off, Procurement takes no changes; Property management and Finance record outside work with its date.')}</Note>
        {data.enabled && <TextField label={t('سبب الإيقاف', 'Why it is switched off')} value={reason} maxLength={500} disabled={writing} onChange={setReason} />}
        <Button tone="secondary" busy={reading} disabledReason={blocked ? t('تحقّق من التغيير السابق أولاً.', 'Check the previous change first.') : data.enabled && !reason.trim() ? t('اكتب سبب الإيقاف للمتابعة.', 'Write why it is switched off to go on.') : undefined}
          onClick={() => prepare('switch')}>{data.enabled ? t('إيقاف المشتريات', 'Switch Procurement off') : t('تشغيل المشتريات', 'Switch Procurement on')}</Button>
      </Card>
      <Card title={t('سجل الإعدادات', 'Settings history')}>
        {!data.history.length ? <p>{t('لا تغييرات بعد.', 'No changes yet.')}</p> : <ul className="proc-std-lines">{data.history.map((entry, index) => <li key={index}>
          <When value={entry.at} /> · {personName(entry.by, isAr)} · {word(HISTORY_ACTION, entry.action, isAr)}
          {Object.entries(entry.details ?? {}).map(([key, change]) => <span key={key}> · {label(key)}: <bdi>{settingValue((change as { from?: unknown })?.from, isAr, key)}</bdi> {changeArrow(isAr)} <bdi>{settingValue((change as { to?: unknown })?.to, isAr, key)}</bdi></span>)}{entry.reason ? ` · ${entry.reason}` : ''}
        </li>)}</ul>}
      </Card>
      <ConfirmAction open={!!review} onClose={() => setReview(null)} title={review?.kind === 'switch' ? review.patch.enabled ? t('تشغيل المشتريات', 'Switch Procurement on') : t('إيقاف المشتريات', 'Switch Procurement off') : t('تطبيق تغيير القواعد', 'Apply rule changes')}
        consequence={`${review?.kind === 'policy' ? review.base.standard_terms ? t(`الشروط القياسية الحالية: النسخة ${review.base.standard_terms.version}. `, `Current standard terms: version ${review.base.standard_terms.version}. `) : t('لا توجد شروط قياسية معتمدة. ', 'There are no approved standard terms. ') : ''}${consequence ?? ''} ${review?.kind === 'switch' ? t('يتغير استقبال المشتريات للتغييرات؛ تبقى المستندات والسجل محفوظة.', 'This changes whether Procurement accepts changes; documents and history remain.') : t('تُطبّق قواعد المراجعة والضريبة الجديدة على العمل اللاحق، ويُحفظ التغيير في السجل.', 'The new review rules and VAT apply to subsequent work, and the change is recorded in history.')}`}
        actionLabel={review?.kind === 'switch' ? review.patch.enabled ? t('تشغيل المشتريات', 'Switch Procurement on') : t('إيقاف المشتريات', 'Switch Procurement off') : t('تطبيق تغيير القواعد', 'Apply rule changes')}
        onConfirm={async () => { if (review) await write(review.patch, review.kind, review.base); }} />
    </div>}
  </div>;
}
