/**
 * Procurement → «الإعدادات»: the Legal exemption limit (empty: every order goes to Legal, ruling
 * 12), whether a single-source award needs a reason, numbering, the usual VAT rate, and the switch
 * that turns Procurement off or on. Every change is kept in the history below.
 *
 * On the design standard (L7): the page title, the settings in groups with the line of what each changes under its
 * name (L7.2), standard boxes with real labels (P7.7), one main button «حفظ الإعدادات» that shows «تم الحفظ» on
 * itself (P5.1), in the title row on a computer and fixed at the bottom on a phone (L4.3, P1.2), a refusal as a banner with «إعادة المحاولة» (P5.3), and the
 * five states (ScreenState).
 */
import { useContext, useEffect, useState } from 'react';
import { Button } from '@/components/ui/standard/Button';
import { FormRow, TextField, Tick } from '@/components/ui/standard/Field';
import { PageTop } from '@/components/ui/standard/PageTop';
import { ScreenState, type ScreenStatus } from '@/components/ui/standard/States';
import { icons } from '@/components/ui/standard/icons';
import { useNarrowScreen } from '@/components/ui/standard/responsive';
import { ProcApiContext } from '@/lib/procurement/api';
import { HISTORY_ACTION, SETTING_WORDS, changeArrow, personName, word } from '@/lib/procurement/labels';
import {
  ActionFailure, Card, Code, LoadFailure, Note, PhoneBottom, When, asciiNumber, procMoney, useProcAction, useProcData, useProcWords,
} from './standardParts';

/** A setting's old or new value in words: never raw JSON (R17-U-11). */
function settingValue(v: unknown, isAr: boolean, key = ''): string {
  if (v === null || v === undefined || v === '') return isAr ? 'فارغ' : 'empty';
  // PR-UI-4: an amount reads «50,000 ريال» (B6.2).
  if (key === 'legal_exemption_limit') return procMoney(v, isAr ? 'ar' : 'en');
  if (typeof v === 'boolean') return v ? (isAr ? 'نعم' : 'yes') : (isAr ? 'لا' : 'no');
  if (typeof v === 'object') return Object.entries(v as Record<string, unknown>).map(([k, x]) => `${k}: ${String(x)}`).join('، ');
  return String(v);
}

/**
 * PR-UI-4: the stored limit ("50000.00") shown with thousands separators and no empty halalas ("50,000"); the save
 * reads it back through asciiNumber, which drops the separators, so the same number is sent.
 */
function limitText(value: string | null): string {
  if (value === null || value === '') return '';
  const n = Number(value);
  return Number.isFinite(n) ? new Intl.NumberFormat('en-US', { maximumFractionDigits: 2 }).format(n) : value;
}

type Prefix = 'order_prefix' | 'request_prefix' | 'package_prefix' | 'receipt_prefix';
const PREFIXES: Prefix[] = ['order_prefix', 'request_prefix', 'package_prefix', 'receipt_prefix'];

export default function SettingsPage() {
  const { t, isAr, dir } = useProcWords();
  const narrow = useNarrowScreen();
  const api = useContext(ProcApiContext);
  const loaded = useProcData((a) => a.settings(), []);
  const data = loaded.data;
  const [f, setF] = useState({ legal_exemption_limit: '', single_source_reason_required: true, default_vat_rate: '15', order_prefix: 'PO', request_prefix: 'PR', package_prefix: 'RFQ', receipt_prefix: 'GRN' });
  const [switchReason, setSwitchReason] = useState('');
  const [saved, setSaved] = useState(false);
  const action = useProcAction();
  useEffect(() => {
    if (data) setF({ legal_exemption_limit: limitText(data.legal_exemption_limit), single_source_reason_required: data.single_source_reason_required, default_vat_rate: data.default_vat_rate,
      order_prefix: data.order_prefix, request_prefix: data.request_prefix, package_prefix: data.package_prefix, receipt_prefix: data.receipt_prefix });
  }, [data]);
  const status: ScreenStatus = !data ? (loaded.error ? 'failed' : 'loading') : 'ready';
  const save = () => {
    setSaved(false);
    return action.run('save', async () => {
      await api.saveSettings({ ...f, legal_exemption_limit: asciiNumber(f.legal_exemption_limit), default_vat_rate: asciiNumber(f.default_vat_rate) });
      setSaved(true);
    }, loaded.reload);
  };
  const prefixLabel: Record<Prefix, string> = {
    order_prefix: t('بادئة أوامر الشراء', 'Order prefix'), request_prefix: t('بادئة الطلبات', 'Request prefix'),
    package_prefix: t('بادئة الحزم', 'Package prefix'), receipt_prefix: t('بادئة الاستلام', 'Receipt prefix'),
  };
  const saveButton = <Button type="submit" form="proc-settings-form" icon={<icons.check />} fullWidth={narrow} busy={action.busy === 'save'}
    disabled={action.busy !== null && action.busy !== 'save'} result={saved ? 'saved' : undefined} onResultEnd={() => setSaved(false)}>{t('حفظ الإعدادات', 'Save the settings')}</Button>;

  return <div className="proc-std" dir={dir} aria-label={t('الإعدادات', 'Settings')}>
    <PageTop title={t('إعدادات المشتريات', 'Procurement settings')} phone={narrow} action={data ? saveButton : undefined}
      subtitle={t('تُحفظ كل تغييرات الإعدادات في السجل أسفل الصفحة.', 'Every change to these settings is kept in the history below.')} />
    <ScreenState status={status}
      loading={{ variant: 'form', label: t('جارٍ تحميل الإعدادات', 'Loading the settings') }}
      failed={{ message: loaded.error || t('لم نتمكن من تحميل الإعدادات. لم يتغير شيء. اضغط «إعادة المحاولة».', 'We could not load the settings. Nothing changed. Press “Try again”.'), onRetry: loaded.retry, attempt: loaded.attempt }}>
      {data && <div className="proc-std-stack">
        <div className="proc-std-row">
          <Button tone="quiet" icon={<icons.retry />} busy={loaded.loading} onClick={() => void loaded.reload()}>{t('تحديث', 'Refresh')}</Button>
        </div>
        <LoadFailure loaded={loaded} />
        <ActionFailure action={action} />
        <form id="proc-settings-form" className="proc-std-stack" noValidate onSubmit={(e) => { e.preventDefault(); void save(); }}>
          <Card id="proc-settings-legal" title={t('الإعفاء من المراجعة القانونية', 'Exemption from legal review')}>
            <Note>{data.standard_terms
              ? t(`شروط الشراء القياسية المعتمدة حالياً: النسخة ${data.standard_terms.version}.`, `Approved standard purchase terms now: version ${data.standard_terms.version}.`)
              : t('لا توجد لدى الشؤون القانونية شروط شراء قياسية معتمدة بعد، فلا يُعفى أي أمر.', 'Legal has no approved standard purchase terms yet, so no order is exempt.')}</Note>
            <TextField label={t('حد الإعفاء شامل الضريبة (ريال)', 'Exemption limit, total with VAT (SAR)')} value={f.legal_exemption_limit} inputMode="decimal" dir="ltr"
              suffix={t('ريال', 'SAR')}
              onChange={(v) => setF({ ...f, legal_exemption_limit: v })}
              hint={f.legal_exemption_limit.trim()
                ? t(`الأمر على الشروط القياسية الحالية وإجماليه حتى ${procMoney(asciiNumber(f.legal_exemption_limit), 'ar')} يُعفى تلقائياً؛ غيره يذهب للشؤون القانونية.`, `An order on the current standard terms with a total up to ${procMoney(asciiNumber(f.legal_exemption_limit), 'en')} is exempt automatically; any other goes to Legal.`)
                : t('الحد فارغ: كل أمر يذهب للشؤون القانونية.', 'The limit is empty: every order goes to Legal.')} />
          </Card>
          <Card id="proc-settings-numbers" title={t('العروض والأرقام', 'Quotes and numbering')}>
            <div className="proc-std-choice">
              <Tick label={t('الترسية على عرض وحيد تحتاج سبباً', 'An award on a single quote needs a reason')} checked={f.single_source_reason_required}
                onChange={(v) => setF({ ...f, single_source_reason_required: v })} />
              <p className="proc-std-quiet">{t('عند التوصية بمورد له العرض الوحيد، يُكتب لماذا لم يُطلب غيره.', 'When the recommended supplier has the only quote, the recommender writes why no other was sought.')}</p>
            </div>
            <TextField label={t('الضريبة المعتادة %', 'Usual VAT %')} value={f.default_vat_rate} inputMode="decimal" dir="ltr"
              hint={t('نسبة ضريبة القيمة المضافة المعتادة في المشتريات.', 'The VAT rate Procurement usually works with.')}
              onChange={(v) => setF({ ...f, default_vat_rate: v })} />
            <FormRow>
              {PREFIXES.slice(0, 2).map((k) => <TextField key={k} label={prefixLabel[k]} value={f[k]} dir="ltr" maxLength={6} onChange={(v) => setF({ ...f, [k]: v.toUpperCase() })} />)}
            </FormRow>
            <FormRow>
              {PREFIXES.slice(2).map((k) => <TextField key={k} label={prefixLabel[k]} value={f[k]} dir="ltr" maxLength={6} onChange={(v) => setF({ ...f, [k]: v.toUpperCase() })} />)}
            </FormRow>
            <p className="proc-std-quiet">{t('مثال:', 'Example:')} <Code>{`${f.order_prefix}-2026-0001`}</Code></p>
          </Card>
        </form>
        <Card id="proc-settings-switch" title={t('تشغيل المشتريات', 'Procurement on or off')}>
          <p>{data.enabled ? t('المشتريات تعمل.', 'Procurement is on.') : t('المشتريات متوقفة.', 'Procurement is off.')}
            {data.switch && <> · {personName(data.switch.changed_by, isAr)} · <When value={data.switch.changed_at} />{data.switch.reason ? ` · ${data.switch.reason}` : ''}</>}</p>
          <Note>{t('أثناء الإيقاف لا تُقبل تغييرات في المشتريات، وتُسجّل إدارة الأملاك والمالية ما يتم خارج التطبيق مع تاريخه.', 'While off, Procurement takes no changes, and Property management and Finance record what happens outside the app, with its date.')}</Note>
          {data.enabled
            ? <div className="proc-std-stack">
              <TextField label={t('سبب الإيقاف', 'Why it is switched off')} value={switchReason} maxLength={500} onChange={setSwitchReason} />
              <div className="proc-std-row">
                <Button tone="secondary" busy={action.busy === 'switch'} disabled={action.busy !== null && action.busy !== 'switch'}
                  disabledReason={switchReason.trim() ? undefined : t('اكتب سبب الإيقاف للمتابعة.', 'Write why it is switched off to go on.')}
                  onClick={() => action.run('switch', () => api.saveSettings({ enabled: false, switch_reason: switchReason }), loaded.reload)}>{t('إيقاف المشتريات', 'Switch Procurement off')}</Button>
              </div>
            </div>
            : <div className="proc-std-row">
              <Button tone="secondary" busy={action.busy === 'switch'} disabled={action.busy !== null && action.busy !== 'switch'}
                onClick={() => action.run('switch', () => api.saveSettings({ enabled: true }), loaded.reload)}>{t('تشغيل المشتريات', 'Switch Procurement on')}</Button>
            </div>}
        </Card>
        <Card id="proc-settings-history" title={t('سجل الإعدادات', 'Settings history')}>
          {data.history.length === 0 && <p className="proc-std-quiet">{t('لا تغييرات بعد. يظهر هنا كل تغيير في الإعدادات ومن غيّره.', 'No changes yet. Every change to the settings, and who made it, appears here.')}</p>}
          {data.history.length > 0 && <ul className="proc-std-lines">{data.history.map((h, i) => <li key={i}>
            <When value={h.at} /> · {personName(h.by, isAr)} · {word(HISTORY_ACTION, h.action, isAr)}
            {Object.entries(h.details ?? {}).map(([k, v]) => <span key={k}> · {word(SETTING_WORDS, k, isAr)}: <bdi>{settingValue((v as { from?: unknown })?.from, isAr, k)}</bdi> {changeArrow(isAr)} <bdi>{settingValue((v as { to?: unknown })?.to, isAr, k)}</bdi></span>)}{h.reason ? ` · ${h.reason}` : ''}
          </li>)}</ul>}
        </Card>
        {narrow && <PhoneBottom>{saveButton}</PhoneBottom>}
      </div>}
    </ScreenState>
  </div>;
}
