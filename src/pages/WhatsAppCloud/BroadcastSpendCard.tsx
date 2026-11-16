// Settings → WhatsApp → Broadcasts: what Meta will bill this month, and the way to Meta's own billing page.
// Route 3 (the default): the client's card pays Meta directly. Wassel holds and charges nothing for a
// broadcast, so this card only counts what Meta reported and opens Meta's page in a new tab.
import { useEffect, useState } from 'react';
import { ExternalLink } from 'lucide-react';
import { FailedState, LoadingShapes } from '@/components/ui/standard/States';
import { cloudDatabase } from '@/lib/whatsappCloud/client';
import type { OfficialLine } from '@/lib/whatsappCloud/data';
import { LineNotice, LinePanel, lineColors } from '@/pages/Settings/components/WhatsAppLineControls';
import { count } from './format';

export interface SpendLine {
  line: string; kind: 'wassel' | 'official'; label_ar?: string | null; label_en?: string | null;
  meta_marketing: number | null; meta_utility: number | null; meta_authentication: number | null; meta_service: number | null; billable_count: number | null;
}
export interface SpendMonth { month: string; lines: SpendLine[] }
export type LoadSpend = (month: string) => Promise<SpendMonth>;

const MONTHS_AR = ['يناير', 'فبراير', 'مارس', 'أبريل', 'مايو', 'يونيو', 'يوليو', 'أغسطس', 'سبتمبر', 'أكتوبر', 'نوفمبر', 'ديسمبر'];
const MONTHS_EN = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December'];

/** This month in Riyadh, as the usage table's days are. */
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
  const { data, error } = await database.rpc('app_whatsapp_usage_month', { p_month: month });
  if (error) throw error;
  return data as SpendMonth;
};

const sum = (lines: SpendLine[], key: keyof Pick<SpendLine, 'meta_marketing' | 'meta_utility' | 'meta_authentication' | 'meta_service' | 'billable_count'>) =>
  lines.reduce((total, line) => total + Number(line[key] ?? 0), 0);

/** `canSeeUse` is Technical whatsapp.usage.view, which app_whatsapp_usage_month also checks. */
export default function BroadcastSpendCard({ ar, lines, canSeeUse, load = loadSpend, now }: {
  ar: boolean; lines: OfficialLine[]; canSeeUse: boolean; load?: LoadSpend; now?: Date;
}) {
  const t = (en: string, arText: string) => (ar ? arText : en);
  const month = riyadhMonth(now);
  const [spend, setSpend] = useState<SpendMonth | null>(null);
  const [failures, setFailures] = useState(0);
  const [attempt, setAttempt] = useState(0);

  useEffect(() => {
    if (!canSeeUse) return;
    let alive = true;
    load(month).then((next) => { if (alive) { setSpend(next); setFailures(0); } }, () => { if (alive) setFailures((n) => n + 1); });
    return () => { alive = false; };
  }, [canSeeUse, load, month, attempt]);

  const official = (spend?.lines ?? []).filter((line) => line.kind === 'official');
  const monthName = (ar ? MONTHS_AR : MONTHS_EN)[Number(month.slice(5, 7)) - 1];
  const accounts = [...new Map(lines.filter((line) => metaWhatsAppBillingUrl(line.waba_id)).map((line) => [line.waba_id, line])).values()];

  return <LinePanel title={t(`Meta spend in ${monthName}`, `الإنفاق لدى ميتا في ${monthName}`)}
    hint={t('Meta charges your card directly for each paid message. Wassel holds no amount and charges nothing for broadcasts.',
      'تخصم ميتا من بطاقتك مباشرة عن كل رسالة مدفوعة. لا تحجز وصل أي مبلغ ولا تخصم شيئاً عن الرسائل الجماعية.')}>
    <div className="space-y-4">
      {!canSeeUse && <LineNotice>{t('The message counts need the WhatsApp usage permission. Your administrator can give it in Roles.', 'أعداد الرسائل تحتاج صلاحية عرض استهلاك واتساب، ويمنحها مسؤول النظام من الأدوار.')}</LineNotice>}
      {canSeeUse && !spend && failures === 0 && <LoadingShapes variant="list" rows={1} label={t('Loading this month’s messages', 'جارٍ تحميل رسائل هذا الشهر')} />}
      {canSeeUse && !spend && failures > 0 && <FailedState attempt={failures} onRetry={() => setAttempt((n) => n + 1)}
        message={t('This month’s messages could not be loaded. Nothing changed. Try again.', 'تعذّر تحميل رسائل هذا الشهر. لم يتغيّر شيء. أعد المحاولة.')} />}
      {canSeeUse && spend && <>
        <p className="text-xl font-bold" style={{ color: lineColors.shade }}>
          {t(`Paid messages: ${count(sum(official, 'billable_count'), false)}`, `الرسائل المدفوعة: `)}{ar && <bdi>{count(sum(official, 'billable_count'), true)}</bdi>}
        </p>
        <p className="text-base leading-7" style={{ color: lineColors.earth }}>{ar
          ? <>تسويقية <bdi>{count(sum(official, 'meta_marketing'), true)}</bdi> · خدمية <bdi>{count(sum(official, 'meta_utility'), true)}</bdi> · تحقق <bdi>{count(sum(official, 'meta_authentication'), true)}</bdi> · ردود <bdi>{count(sum(official, 'meta_service'), true)}</bdi></>
          : <>Marketing {count(sum(official, 'meta_marketing'), false)} · Utility {count(sum(official, 'meta_utility'), false)} · Authentication {count(sum(official, 'meta_authentication'), false)} · Replies {count(sum(official, 'meta_service'), false)}</>}</p>
        <p className="text-base leading-7" style={{ color: lineColors.earth }}>{t('Counted from what Meta reports for each message. The amount in riyals or dollars is on Meta’s invoice.', 'محسوبة مما تبلغ به ميتا عن كل رسالة. المبلغ بالريال أو الدولار في فاتورة ميتا.')}</p>
      </>}
      {accounts.length === 0
        ? <p className="text-base" style={{ color: lineColors.earth }}>{t('Meta’s billing page appears here once an official line is added.', 'تظهر هنا صفحة الفوترة لدى ميتا بعد إضافة خط رسمي.')}</p>
        : <div className="flex flex-wrap gap-2">{accounts.map((line) => (
          <a key={line.waba_id} href={metaWhatsAppBillingUrl(line.waba_id) ?? undefined} target="_blank" rel="noopener noreferrer"
            className="spend-meta-link inline-flex min-h-11 items-center gap-2 rounded-xl border bg-white px-4 py-2 text-base font-bold focus-visible:outline-2 focus-visible:outline-offset-2"
            style={{ borderColor: lineColors.border, color: lineColors.earth }}>
            <ExternalLink size={20} aria-hidden="true" />
            {accounts.length === 1 ? t('Card and invoices at Meta', 'البطاقة والفواتير لدى ميتا') : t(`Card and invoices at Meta: ${line.verified_name ?? line.session_name}`, `البطاقة والفواتير لدى ميتا: ${line.verified_name ?? line.session_name}`)}
            <span className="sr-only">{t('(opens Meta in a new tab)', '(تفتح ميتا في نافذة جديدة)')}</span>
          </a>
        ))}</div>}
    </div>
  </LinePanel>;
}
