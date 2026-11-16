// Settings → WhatsApp → Official lines: is everything in place to switch official sign-up on?
// Reads GET /api/whatsapp/cloud-line?view=readiness. It names the settings to enter, never a value.
import { useCallback, useEffect, useState } from 'react';
import { RefreshCw } from 'lucide-react';
import { Button } from '@/components/ui/standard/Button';
import { StatusChip, type StatusTone } from '@/components/ui/standard/Chips';
import { FailedState, LoadingShapes } from '@/components/ui/standard/States';
import { loadOfficialReadiness } from '@/lib/whatsappCloud/client';
import type { Readiness, ReadinessItem, ReadinessState } from '@/lib/whatsappCloud/readiness';
import { LineNotice, LinePanel, lineColors } from '@/pages/Settings/components/WhatsAppLineControls';

type T = (en: string, ar: string) => string;

const CHIP: Record<ReadinessState, { tone: StatusTone; en: string; ar: string }> = {
  ready: { tone: 'success', en: 'Ready', ar: 'جاهز' },
  missing: { tone: 'danger', en: 'Missing', ar: 'ناقص' },
  failed: { tone: 'danger', en: 'Not working', ar: 'لا يعمل' },
  waiting: { tone: 'sand', en: 'Waiting', ar: 'بالانتظار' },
};

function title(item: ReadinessItem, t: T): string {
  switch (item.key) {
    case 'secrets': return t('The three secrets on this deployment', 'الأسرار الثلاثة في هذا النشر');
    case 'settings': return t("Meta's public ids and the exchange service address", 'معرّفات ميتا العامة وعنوان خدمة التبادل');
    case 'exchange': return t('Exchange service on Wassel control', 'خدمة التبادل في مركز تحكم وصل');
    case 'webhook': return t("Meta's webhook check", 'فحص ميتا لعنوان استقبال الرسائل');
    case 'migrations': return t('Sign-up database changes', 'تحديثات قاعدة البيانات للتسجيل');
    case 'switches': return t('Sign-up switch', 'مفتاح التسجيل');
  }
}

function line(item: ReadinessItem, t: T): string {
  const detail = item.detail ?? {};
  switch (item.key) {
    case 'secrets':
      return item.state === 'ready' ? t('All three are entered. Their values are never shown here.', 'الثلاثة مُدخلة. لا تظهر قيمها هنا أبداً.')
        : t('Enter the missing ones in this deployment’s settings, then check again.', 'أدخل الناقص منها في إعدادات هذا النشر ثم أعد الفحص.');
    case 'settings':
      return item.state === 'ready' ? t('All are set.', 'كلها مضبوطة.') : t('Set the missing ones in this deployment’s settings.', 'اضبط الناقص منها في إعدادات هذا النشر.');
    case 'exchange':
      if (item.state === 'ready') return t('Reachable, accepts this company’s key, and the exchange is on.', 'تردّ، وتقبل مفتاح هذه الشركة، والتبادل مفعّل فيها.');
      if (item.state === 'waiting') return t('Reachable and accepts this company’s key; its exchange switch is still off.', 'تردّ وتقبل مفتاح هذه الشركة، ومفتاح التبادل فيها ما زال مطفأ.');
      if (detail.reason === 'key_refused') return t('It answered but refused this company: the signing key does not match, or the company is not registered with its address.', 'ردّت ورفضت هذه الشركة: مفتاح التوقيع غير مطابق، أو الشركة غير مسجلة بعنوانها.');
      if (detail.reason === 'unreachable') return t('It does not answer. It may not be deployed yet.', 'لا تردّ. ربما لم تُنشر بعد.');
      return detail.reachable ? t('It answers, but these are not entered there yet:', 'تردّ، لكن هذه غير مُدخلة فيها بعد:') : t('This deployment is missing:', 'ينقص هذا النشر:');
    case 'webhook':
      if (item.state === 'ready') return t('This deployment answers Meta’s check with its verify token.', 'يجيب هذا النشر فحص ميتا برمز التحقق الخاص به.');
      if (item.state === 'missing') return t('Missing before Meta can check:', 'ينقص قبل أن تفحص ميتا:');
      if (detail.inbound_on === false) return t('Receiving on official lines is switched off.', 'الاستقبال على الخطوط الرسمية مطفأ.');
      if (detail.callback_fits === false) return t('This deployment’s address is too long for Meta (200 characters at most).', 'عنوان هذا النشر أطول مما تقبله ميتا (200 حرف على الأكثر).');
      return t('The check did not answer as Meta expects.', 'لم يجب الفحص كما تتوقع ميتا.');
    case 'migrations': {
      const files = Array.isArray(detail.files) ? detail.files as Array<{ applied: boolean | null }> : [];
      const applied = files.filter((file) => file.applied === true).length;
      if (item.state === 'ready') return t(`Both are applied (${applied} of ${files.length}).`, `طُبّق التحديثان (${applied} من ${files.length}).`);
      if (item.state === 'missing') return t(`Applied ${applied} of ${files.length}. Apply the rest through the release process.`, `طُبّق ${applied} من ${files.length}. طبّق الباقي عبر الإصدار.`);
      return t('Could not be confirmed: reading the database record needs the Company health permission.', 'تعذّر التأكد: قراءة سجل قاعدة البيانات تحتاج صلاحية حالة النظام.');
    }
    case 'switches':
      return item.state === 'ready' ? t('Official sign-up is on.', 'التسجيل الرسمي مفعّل.')
        : t('Off. It is switched on last, after everything above is ready and Meta has approved the app.', 'مطفأ. يُفعَّل أخيراً، بعد جاهزية كل ما سبق وموافقة ميتا على التطبيق.');
  }
}

/** For holders of Technical whatsapp.official.connect; the server checks the same key. */
export default function OfficialReadinessCard({ ar, load = loadOfficialReadiness }: { ar: boolean; load?: () => Promise<Readiness> }) {
  const t: T = (en, arText) => (ar ? arText : en);
  const [readiness, setReadiness] = useState<Readiness | null>(null);
  const [failures, setFailures] = useState(0);
  const [busy, setBusy] = useState(false);

  const check = useCallback(async () => {
    setBusy(true);
    try { setReadiness(await load()); setFailures(0); }
    catch (error) { setFailures((n) => n + 1); throw error; }
    finally { setBusy(false); }
  }, [load]);
  useEffect(() => { void check().catch(() => undefined); }, [check]);

  const remaining = readiness ? readiness.items.filter((item) => item.key !== 'switches' && item.state !== 'ready').length : 0;
  const summary = !readiness ? '' : readiness.signup_on ? t('Official sign-up is on.', 'التسجيل الرسمي مفعّل.')
    : readiness.ready_to_switch_on ? t('Everything is in place. Sign-up can be switched on once Meta approves.', 'كل شيء جاهز. يمكن تفعيل التسجيل بعد موافقة ميتا.')
      : t(`${remaining} ${remaining === 1 ? 'item remains' : 'items remain'} before sign-up can be switched on.`, `${remaining === 1 ? 'بقي بند واحد' : remaining === 2 ? 'بقي بندان' : `بقيت ${remaining} بنود`} قبل تفعيل التسجيل.`);

  return <LinePanel title={t('Ready for official sign-up?', 'جاهزية التسجيل الرسمي')}
    hint={t('Checks what approval day needs. Setting names are shown so they can be entered; their values never are.', 'يفحص ما يحتاجه يوم الموافقة. تظهر أسماء الإعدادات لإدخالها، ولا تظهر قيمها أبداً.')}>
    {!readiness && failures === 0 && <LoadingShapes variant="list" rows={3} label={t('Checking readiness', 'جارٍ فحص الجاهزية')} />}
    {!readiness && failures > 0 && <FailedState attempt={failures} onRetry={check}
      message={t('The check could not run. Nothing was changed. Try again.', 'تعذّر الفحص. لم يتغيّر شيء. أعد المحاولة.')} />}
    {readiness && <div className="space-y-4">
      {failures > 0 && <LineNotice tone="error" role="alert">{t('Checking again did not work. The result below is from the earlier check.', 'لم تنجح إعادة الفحص. النتيجة أدناه من الفحص السابق.')}</LineNotice>}
      <p className="text-lg font-bold" style={{ color: lineColors.shade }} role="status">{summary}</p>
      <ul className="divide-y rounded-2xl border" style={{ borderColor: lineColors.border }}>
        {readiness.items.map((item) => {
          const chip = CHIP[item.state];
          return <li key={item.key} className="readiness-item min-w-0 p-4" style={{ borderColor: 'rgba(107,66,38,0.10)' }}>
            <div className="flex flex-wrap items-center justify-between gap-2">
              <h4 className="min-w-0 text-base font-bold" style={{ color: lineColors.shade }}>{title(item, t)}</h4>
              <StatusChip tone={chip.tone}>{ar ? chip.ar : chip.en}</StatusChip>
            </div>
            <p className="mt-1 text-base leading-7" style={{ color: lineColors.earth }}>{line(item, t)}</p>
            {!!item.missing?.length && <ul className="mt-2 flex flex-wrap gap-2" aria-label={t('Settings to enter', 'إعدادات للإدخال')}>
              {item.missing.map((name) => <li key={name} className="max-w-full rounded-xl px-3 py-1 text-base [overflow-wrap:anywhere]" style={{ background: lineColors.sand, color: lineColors.shade }}><bdi dir="ltr">{name}</bdi></li>)}
            </ul>}
          </li>;
        })}
      </ul>
      <Button tone="secondary" busy={busy} icon={<RefreshCw size={20} aria-hidden="true" />} onClick={() => void check().catch(() => undefined)}>{t('Check again', 'إعادة الفحص')}</Button>
    </div>}
  </LinePanel>;
}
