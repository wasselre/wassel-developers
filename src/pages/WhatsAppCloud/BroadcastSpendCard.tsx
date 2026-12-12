// Settings → WhatsApp → Broadcasts: the messages Meta priced this month, and the way to Meta's own billing page.
// Route 3 (the default): the client's card pays Meta directly. Wassel holds and charges nothing for a broadcast,
// so this card only counts what Meta reported and opens Meta's page in a new tab.
import { useEffect, useState } from 'react';
import { ExternalLink } from 'lucide-react';
import { HelpButton } from '@/components/ui/standard/HelpButton';
import { KeyFigures, type KeyFigureItem } from '@/components/ui/standard/KeyFigure';
import { standardLinkClassName } from '@/components/ui/standard/Link';
import { FailedState, LoadingShapes } from '@/components/ui/standard/States';
import { cloudDatabase } from '@/lib/whatsappCloud/client';
import type { OfficialLine } from '@/lib/whatsappCloud/data';
import { count } from './format';
import './BroadcastsPage.css';

/** The company's official-line totals from app_whatsapp_broadcast_spend_month (Sales broadcasts.view or .send). */
export interface SpendMonth {
  month: string;
  paid: { marketing: number; utility: number; authentication: number; other: number };
  paid_total: number;
  free_total: number;
  unknown_total: number;
}
export type LoadSpend = (month: string) => Promise<SpendMonth>;

const MONTHS_AR = ['يناير', 'فبراير', 'مارس', 'أبريل', 'مايو', 'يونيو', 'يوليو', 'أغسطس', 'سبتمبر', 'أكتوبر', 'نوفمبر', 'ديسمبر'];
const MONTHS_EN = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December'];

/** Meta's WhatsApp price list (docs/whatsapp/providers/meta-whatsapp.md sources). */
export const META_PRICING_URL = 'https://developers.facebook.com/documentation/business-messaging/whatsapp/pricing';

/** This month in Riyadh, as the usage is counted. */
export function riyadhMonth(now = new Date()): string {
  const [year, month] = new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Riyadh', year: 'numeric', month: '2-digit' }).format(now).split('-');
  return `${year}-${month}-01`;
}

/**
 * Meta's Billing & payments page for one WhatsApp account, where the client adds or changes its card.
 * The same billing_hub path the Meta ads overview uses (docs/marketing/platforms/meta.md 9.5); the path
 * and the asset_id parameter come from vendor help pages, NOT CONFIRMED in Meta's developer docs.
 */
export function metaWhatsAppBillingUrl(wabaId: string | null | undefined): string | null {
  return wabaId && /^[0-9]{5,30}$/.test(wabaId) ? `https://business.facebook.com/billing_hub/payment_settings/?asset_id=${wabaId}` : null;
}

const loadSpend: LoadSpend = async (month) => {
  const database = cloudDatabase();
  if (!database) throw new Error('not configured');
  const { data, error } = await database.rpc('app_whatsapp_broadcast_spend_month', { p_month: month });
  if (error) throw error;
  return data as SpendMonth;
};

export default function BroadcastSpendCard({ ar, lines, load = loadSpend, now }: {
  ar: boolean; lines: OfficialLine[]; load?: LoadSpend; now?: Date;
}) {
  const t = (en: string, arText: string) => (ar ? arText : en);
  const month = riyadhMonth(now);
  const [spend, setSpend] = useState<SpendMonth | null>(null);
  const [failures, setFailures] = useState(0);
  const [attempt, setAttempt] = useState(0);

  useEffect(() => {
    let alive = true;
    load(month).then((next) => { if (alive) { setSpend(next); setFailures(0); } }, () => { if (alive) setFailures((n) => n + 1); });
    return () => { alive = false; };
  }, [load, month, attempt]);

  const monthName = (ar ? MONTHS_AR : MONTHS_EN)[Number(month.slice(5, 7)) - 1];
  const accounts = [...new Map(lines.filter((line) => metaWhatsAppBillingUrl(line.waba_id)).map((line) => [line.waba_id, line])).values()];
  const title = t(`Paid messages at Meta · ${monthName}`, `الرسائل المدفوعة لدى ميتا · ${monthName}`);
  const num = (value: number | undefined) => count(Number(value ?? 0), ar);

  // P13.S3: the counts a person reads, as key-figure boxes. Only what Meta reported: Wassel has no amount for a
  // card-paid message, so the last box says where the cost is instead of inventing one (P13.S3.5).
  const figures: KeyFigureItem[] = spend ? [
    { key: 'marketing', label: t('Marketing', 'تسويقية'), value: num(spend.paid.marketing), hint: t('Broadcasts, offers', 'الجماعية والعروض') },
    { key: 'utility', label: t('Utility', 'خدمية'), value: num(spend.paid.utility), hint: t('Reminders', 'التذكيرات') },
    { key: 'authentication', label: t('Authentication', 'تحقق'), value: num(spend.paid.authentication),
      hint: spend.paid.other > 0 ? t(`Other paid: ${num(spend.paid.other)}`, `مدفوعة أخرى: ${num(spend.paid.other)}`) : t('Sign-in codes', 'رموز الدخول') },
    { key: 'paid', label: t('All paid', 'كل المدفوعة'), value: num(spend.paid_total), hint: t('Cost at Meta', 'التكلفة لدى ميتا') },
  ] : [];

  return <section className="broadcasts-card" aria-label={title}>
    <div className="broadcasts-card__head">
      <h3 className="broadcasts-card__title">{title}
        <HelpButton topic={title}>
          <p>{t('Meta charges your card directly for each paid message. Wassel holds no amount and charges nothing for broadcasts.',
            'تخصم ميتا من بطاقتك مباشرة عن كل رسالة مدفوعة. لا تحجز وصل أي مبلغ ولا تخصم شيئاً عن الرسائل الجماعية.')}</p>
          <p>{t('Counted from what Meta reports for each message. The amount is on Meta’s invoice, in Meta’s currency.', 'محسوبة مما تبلغ به ميتا عن كل رسالة. المبلغ في فاتورة ميتا وبعملتها.')}</p>
        </HelpButton>
      </h3>
      {accounts.length > 0 && <div className="broadcasts-card__actions">{accounts.map((line) => (
        <a key={line.waba_id} href={metaWhatsAppBillingUrl(line.waba_id) ?? undefined} target="_blank" rel="noopener noreferrer"
          className={standardLinkClassName('spend-meta-link', true)}>
          <ExternalLink size={20} aria-hidden="true" />
          {accounts.length === 1 ? t('Card and invoices at Meta', 'البطاقة والفواتير لدى ميتا') : t(`Card and invoices at Meta: ${line.verified_name ?? line.session_name}`, `البطاقة والفواتير لدى ميتا: ${line.verified_name ?? line.session_name}`)}
          <span className="sr-only">{t('(opens Meta in a new tab)', '(تفتح ميتا في نافذة جديدة)')}</span>
        </a>
      ))}</div>}
    </div>
    {!spend && failures === 0 && <LoadingShapes variant="cards" rows={1} label={t('Loading this month’s messages', 'جارٍ تحميل رسائل هذا الشهر')} />}
    {!spend && failures > 0 && <FailedState attempt={failures} onRetry={() => setAttempt((value) => value + 1)}
      message={t('This month’s messages could not be loaded. Nothing changed. Try again.', 'تعذّر تحميل رسائل هذا الشهر. لم يتغيّر شيء. أعد المحاولة.')} />}
    {spend && <>
      <KeyFigures label={title} items={figures} />
      <p className="broadcasts-quiet broadcasts-spend__note">
        {t('Free, not charged (customer replies and service messages):', 'مجانية لا تُحسب (ردود العملاء ورسائل الخدمة):')} <bdi>{num(spend.free_total)}</bdi>
        {spend.unknown_total > 0 && <> · {t('Not yet priced by Meta:', 'لم تسعّرها ميتا بعد:')} <bdi>{num(spend.unknown_total)}</bdi></>}
      </p>
    </>}
    {accounts.length === 0 && <p className="broadcasts-quiet broadcasts-spend__note">{t('Meta’s billing page appears here once an official line is added.', 'تظهر هنا صفحة الفوترة لدى ميتا بعد إضافة خط رسمي.')}</p>}
  </section>;
}
