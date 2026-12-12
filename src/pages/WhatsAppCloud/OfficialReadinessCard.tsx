// Settings → WhatsApp → Official lines: is everything in place to switch official sign-up on?
// Reads GET /api/whatsapp/cloud-line?view=readiness. It names the settings to enter, never a value.
import { useCallback, useEffect, useState } from 'react';
import { ChevronDown, ChevronUp, Copy, RefreshCw, ShieldCheck } from 'lucide-react';
import { Button } from '@/components/ui/standard/Button';
import { StatusChip, type StatusTone } from '@/components/ui/standard/Chips';
import { HelpButton } from '@/components/ui/standard/HelpButton';
import { FailedState, LoadingShapes } from '@/components/ui/standard/States';
import { loadOfficialReadiness } from '@/lib/whatsappCloud/client';
import type { Readiness, ReadinessItem, ReadinessState } from '@/lib/whatsappCloud/readiness';
import { lineColors } from '@/pages/Settings/components/WhatsAppLineControls';
import '@/pages/Settings/components/whatsappLines.css';

type T = (en: string, ar: string) => string;

const CHIP: Record<ReadinessState, { tone: StatusTone; en: string; ar: string }> = {
  ready: { tone: 'success', en: 'Ready', ar: 'جاهز' },
  missing: { tone: 'danger', en: 'Missing', ar: 'ناقص' },
  failed: { tone: 'danger', en: 'Not working', ar: 'لا يعمل' },
  waiting: { tone: 'sand', en: 'Waiting', ar: 'بالانتظار' },
};

function title_(item: ReadinessItem, t: T): string {
  switch (item.key) {
    case 'secrets': return t('The three secrets in the site hosting settings (Vercel)', 'الأسرار الثلاثة في إعدادات استضافة الموقع (Vercel)');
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
        : t('Enter the missing ones in the site hosting settings (Vercel), then check again.', 'أدخل الناقص منها في إعدادات استضافة الموقع (Vercel) ثم أعد الفحص.');
    case 'settings':
      return item.state === 'ready' ? t('All are set.', 'كلها مضبوطة.') : t('Set the missing ones in the site hosting settings (Vercel).', 'اضبط الناقص منها في إعدادات استضافة الموقع (Vercel).');
    case 'exchange':
      if (item.state === 'ready') return t('Reachable, accepts this company’s key, and the exchange is on.', 'تردّ، وتقبل مفتاح هذه الشركة، والتبادل مفعّل فيها.');
      if (item.state === 'waiting' && detail.needs_settings) return t('Waiting: it can be checked once the settings above are entered.', 'بالانتظار: تُفحص بعد إدخال الإعدادات أعلاه.');
      if (item.state === 'waiting') return t('Reachable and accepts this company’s key; its exchange switch is still off in Wassel control (Supabase).', 'تردّ وتقبل مفتاح هذه الشركة، ومفتاح التبادل فيها ما زال مطفأ في مركز تحكم وصل (Supabase).');
      if (detail.reason === 'key_refused') return t('It answered but refused this company: the signing key does not match, or the company is not registered with its address.', 'ردّت ورفضت هذه الشركة: مفتاح التوقيع غير مطابق، أو الشركة غير مسجلة بعنوانها.');
      if (detail.reason === 'unreachable') return t('It does not answer. It may not be deployed yet.', 'لا تردّ. ربما لم تُنشر بعد.');
      return t('It answers, but these are not entered in Wassel control (Supabase) yet:', 'تردّ، لكن هذه غير مُدخلة في مركز تحكم وصل (Supabase) بعد:');
    case 'webhook':
      if (item.state === 'ready') return t('The site answers Meta’s check with its verify token.', 'يجيب الموقع فحص ميتا برمز التحقق الخاص به.');
      if (item.state === 'missing') return t('Missing in the site hosting settings (Vercel) before Meta can check:', 'ينقص في إعدادات استضافة الموقع (Vercel) قبل أن تفحص ميتا:');
      if (detail.inbound_on === false) return t('Receiving on official lines is switched off.', 'الاستقبال على الخطوط الرسمية مطفأ.');
      if (detail.callback_fits === false) return t('The site’s address is too long for Meta (200 characters at most).', 'عنوان الموقع أطول مما تقبله ميتا (200 حرف على الأكثر).');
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
  const [open, setOpen] = useState(false);

  const check = useCallback(async () => {
    setBusy(true);
    try { setReadiness(await load()); setFailures(0); }
    catch (error) { setFailures((n) => n + 1); throw error; }
    finally { setBusy(false); }
  }, [load]);
  useEffect(() => { void check().catch(() => undefined); }, [check]);

  // A row waiting only on settings named in another row is not a separate thing to do.
  const remaining = readiness ? readiness.items.filter((item) => item.key !== 'switches' && item.state !== 'ready' && !item.detail?.needs_settings).length : 0;
  const summary = !readiness ? '' : readiness.signup_on ? t('Official sign-up is on.', 'التسجيل الرسمي مفعّل.')
    : readiness.ready_to_switch_on ? t('Everything is in place. Sign-up can be switched on once Meta approves.', 'كل شيء جاهز. يمكن تفعيل التسجيل بعد موافقة ميتا.')
      : t(`${remaining} ${remaining === 1 ? 'item remains' : 'items remain'} before sign-up can be switched on.`, `${remaining === 1 ? 'بقي بند واحد' : remaining === 2 ? 'بقي بندان' : `بقيت ${remaining} بنود`} قبل تفعيل التسجيل.`);

  // One compact row (P13.S7.3): what remains stays visible in words (P13.S7.4); the list of checks opens on demand.
  const tone: StatusTone = !readiness ? 'quiet' : readiness.signup_on || readiness.ready_to_switch_on ? 'success' : 'sand';
  const chip = !readiness ? '' : readiness.signup_on ? t('On', 'مفعّل') : readiness.ready_to_switch_on ? t('Ready', 'جاهز') : t('Not ready', 'غير جاهز');
  const title = t('Sign-up readiness', 'جاهزية التسجيل');
  return <section className="wa-card" aria-label={title}>
    <div className="wa-card__head">
      <div className="wa-card__title"><ShieldCheck aria-hidden="true" /><h3>{title}</h3>
        <HelpButton topic={title}><p>{t('Checks what approval day needs. Setting names are shown so they can be entered; their values never are.', 'يفحص ما يحتاجه يوم الموافقة. تظهر أسماء الإعدادات لإدخالها، ولا تظهر قيمها أبداً.')}</p></HelpButton></div>
      {readiness && <StatusChip tone={tone}>{chip}</StatusChip>}
      {readiness && <div className="wa-card__tools">
        <Button tone="quiet" icon={open ? <ChevronUp /> : <ChevronDown />} aria-expanded={open} aria-controls="wa-ready-list" onClick={() => setOpen((v) => !v)}>{open ? t('Hide', 'إخفاء') : t('The checks', 'البنود')}</Button>
      </div>}
    </div>
    {!readiness && failures === 0 && <LoadingShapes variant="list" rows={2} label={t('Checking readiness', 'جارٍ فحص الجاهزية')} />}
    {!readiness && failures > 0 && <FailedState attempt={failures} onRetry={check}
      message={t('The check could not run. Nothing was changed. Try again.', 'تعذّر الفحص. لم يتغيّر شيء. أعد المحاولة.')} />}
    {readiness && failures > 0 && <p role="alert" className="wa-banner wa-banner--danger">{t('Checking again did not work. The result below is from the earlier check.', 'لم تنجح إعادة الفحص. النتيجة أدناه من الفحص السابق.')}</p>}
    {readiness && <p className="wa-card__line wa-card__line--warn" role="status">{summary}</p>}
    {readiness && open && <ul className="wa-ready__list" id="wa-ready-list">
      {readiness.items.map((item) => {
        const state = CHIP[item.state];
        return <li key={item.key} className="wa-ready__item readiness-item">
          <div className="wa-ready__item-head"><h4>{title_(item, t)}</h4><StatusChip tone={state.tone}>{ar ? state.ar : state.en}</StatusChip></div>
          <p>{line(item, t)}</p>
          {!!item.missing?.length && <ul className="wa-ready__names" aria-label={t('Settings to enter', 'إعدادات للإدخال')}>
            {item.missing.map((name) => <SettingName key={name} name={name} t={t} />)}
          </ul>}
        </li>;
      })}
    </ul>}
    {readiness && open && <div><Button tone="secondary" busy={busy} icon={<RefreshCw />} onClick={() => void check().catch(() => undefined)}>{t('Check again', 'إعادة الفحص')}</Button></div>}
  </section>;
}

/** A setting's name, broken only after an underscore, with a 44 px button that copies the name (never a value). */
function SettingName({ name, t }: { name: string; t: T }) {
  const [copied, setCopied] = useState(false);
  useEffect(() => {
    if (!copied) return;
    const timer = window.setTimeout(() => setCopied(false), 2000);
    return () => window.clearTimeout(timer);
  }, [copied]);
  const parts = name.split('_');
  const copy = () => {
    void navigator.clipboard?.writeText(name).then(() => setCopied(true), () => undefined);
  };
  return <li className="readiness-name flex max-w-full items-center gap-1 rounded-xl ps-3 text-base" style={{ background: lineColors.sand, color: lineColors.shade }}>
    <bdi dir="ltr" className="min-w-0 py-2">{parts.map((part, index) => <span key={index}>{part}{index < parts.length - 1 && <>_<wbr /></>}</span>)}</bdi>
    <button type="button" onClick={copy} aria-label={t(`Copy the setting name ${name}`, `نسخ اسم الإعداد ${name}`)}
      className="inline-flex min-h-11 min-w-11 shrink-0 items-center justify-center rounded-xl focus-visible:outline-2 focus-visible:outline-offset-2" style={{ color: lineColors.earth }}>
      {copied ? <span className="px-2 text-sm font-bold" role="status">{t('Copied', 'نُسخ')}</span> : <Copy size={20} aria-hidden="true" />}
    </button>
  </li>;
}
