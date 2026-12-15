/**
 * «الاستهلاك والتكلفة» (study https://claude.ai/artifact/LybGj53kY5XXXxzPtQVuS5; docs/whatsapp/workspace.md "Usage
 * and costs"): the lines in use (seats), the month's paid Meta messages with an estimate at Meta's list rate, and each
 * line's messages by category or its cloud-phone data. Read only; opens with whatsapp.usage.view.
 */
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { DataList, type DataRow } from '@/components/ui/standard/DataList';
import { HelpButton } from '@/components/ui/standard/HelpButton';
import { KeyFigures, type KeyFigureItem } from '@/components/ui/standard/KeyFigure';
import { MonthPicker } from '@/components/ui/standard/MonthPicker';
import { StatusChip } from '@/components/ui/standard/Chips';
import { FailedState, LoadingShapes } from '@/components/ui/standard/States';
import { useNarrowScreen } from '@/components/ui/standard/responsive';
import { sar } from '@/lib/commerce/format';
import { phoneText } from '@/lib/whatsappLineOrders/format';
import { loadUsage, type UsageLine, type UsageOverview } from '@/lib/whatsappCloud/usage';
import { count } from '@/pages/WhatsAppCloud/format';

type Row = UsageLine & DataRow;
const thisMonth = (now = new Date()) => `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, '0')}`;

export default function UsageSection({ ar }: { ar: boolean }) {
  const t = (en: string, arText: string) => (ar ? arText : en);
  const latest = thisMonth();
  const [month, setMonth] = useState(latest);
  const [data, setData] = useState<{ overview: UsageOverview; lines: Row[] } | null>(null);
  const [failures, setFailures] = useState(0);
  const asked = useRef(0);
  const phone = useNarrowScreen();

  const load = useCallback(async () => {
    const mine = ++asked.current;
    setData(null);
    try {
      const next = await loadUsage(month);
      if (mine !== asked.current) return;
      setData({ overview: next.overview, lines: next.lines.map((line) => ({ ...line, id: line.line })) });
      setFailures(0);
    } catch (error) {
      if (mine !== asked.current) return;
      console.error('[usage] load:', error);
      setFailures((value) => value + 1);
    }
  }, [month]);
  useEffect(() => { void load(); }, [load]);

  const num = (value: number | null | undefined) => count(Number(value ?? 0), ar);
  const name = (row: Row) => (ar ? row.label_ar : row.label_en) || row.label_ar || row.label_en || t('WhatsApp line', 'خط واتساب');
  const official = (row: Row) => row.kind === 'official';
  const overview = data?.overview;

  const figures: KeyFigureItem[] = useMemo(() => overview ? [
    // Short titles, so two tiles side by side on a 390 phone keep them whole (RV-1); the rest is in each hint.
    { key: 'employee', label: t('Employee lines', 'خطوط الموظفين'), value: num(overview.seats.employee),
      hint: t(`Today · ${num(overview.seats.employee_connected)} connected`, `اليوم · المتصل منها ${num(overview.seats.employee_connected)}`) },
    { key: 'official', label: t('Official numbers', 'الأرقام الرسمية'), value: num(overview.seats.official), hint: t('Today · on Meta', 'اليوم · لدى ميتا') },
    { key: 'paid', label: t('Paid messages', 'رسائل مدفوعة'), value: num(overview.paid_total),
      hint: t(`At Meta · free: ${num(overview.free_total)}`, `لدى ميتا · المجانية: ${num(overview.free_total)}`) },
    { key: 'estimate', label: t('Estimated cost', 'التكلفة التقديرية'), kind: 'text',
      value: overview.estimate_sar === null ? '—' : sar(overview.estimate_sar, ar),
      hint: overview.estimate_sar === null ? t('No list rate for every paid type yet', 'لا يوجد سعر معلن لكل الأنواع المدفوعة بعد') : t('At Meta list rate', 'بسعر ميتا المعلن') },
  // eslint-disable-next-line react-hooks/exhaustive-deps
  ] : [], [overview, ar]);

  const useText = (row: Row) => (official(row)
    ? t(`Paid messages: ${num(row.billable_count)}`, `رسائل مدفوعة: ${num(row.billable_count)}`)
    : t(`Data: ${Number(row.proxy_gb ?? 0).toFixed(1)} GB`, `بيانات: ${Number(row.proxy_gb ?? 0).toFixed(1)} جيجابايت`));
  const rate = (value: number | null) => (value === null ? '—' : sar(value, ar));
  return <div className="grid min-w-0 gap-6" dir={ar ? 'rtl' : 'ltr'} data-usage-section>
    <section className="settings-std__section" aria-labelledby="wa-usage-month">
      <div className="flex flex-wrap items-end justify-between gap-3">
        <h2 id="wa-usage-month" className="settings-std__title">{t('Use this month', 'الاستهلاك خلال الشهر')}
          <HelpButton topic={t('Use this month', 'الاستهلاك خلال الشهر')}>
            <p>{t('Seats are the lines the company holds today: each employee line, and each official number.', 'المقاعد هي الخطوط التي تملكها الشركة اليوم: كل خط موظف وكل رقم رسمي.')}</p>
            <p>{t('Meta charges the card in your Meta account directly for each paid message. The estimate counts each paid message once at the list rate recorded for its type; the amount you pay is on Meta’s invoice.',
              'تخصم ميتا من البطاقة في حسابك لديها مباشرة عن كل رسالة مدفوعة. التقدير يحسب كل رسالة مدفوعة مرة واحدة بالسعر المسجّل لنوعها، والمبلغ الذي تدفعه في فاتورة ميتا.')}</p>
            {overview && <p>{t('Rates per message: ', 'سعر الرسالة: ')}
              {t('marketing', 'تسويقية')} <bdi>{rate(overview.rates_sar.marketing)}</bdi> · {t('utility', 'خدمية')} <bdi>{rate(overview.rates_sar.utility)}</bdi> · {t('authentication', 'تحقق')} <bdi>{rate(overview.rates_sar.authentication)}</bdi></p>}
          </HelpButton>
        </h2>
        <MonthPicker label={t('Month', 'الشهر')} value={month} max={latest} onChange={setMonth} />
      </div>
      {!data && failures > 0 && <FailedState attempt={failures} onRetry={() => { void load(); }}
        message={t('The month’s use could not be loaded. Nothing changed. Try again.', 'تعذّر تحميل استهلاك الشهر. لم يتغيّر شيء. أعد المحاولة.')} />}
      {!data && failures === 0 && <LoadingShapes variant="cards" rows={1} delay={0} label={t('Loading the month’s use', 'جارٍ تحميل استهلاك الشهر')} />}
      {data && <KeyFigures label={t('Use this month', 'الاستهلاك خلال الشهر')} items={figures} />}
    </section>
    {data && <section className="settings-std__section" aria-labelledby="wa-usage-lines">
      <h2 id="wa-usage-lines" className="settings-std__title">{t('By line', 'حسب الخط')}</h2>
      <DataList<Row> rows={data.lines} total={data.lines.length} pageSize={50}
        empty={{ text: t('No use recorded this month.', 'لا استهلاك مسجّل في هذا الشهر.') }}
        columns={[
          { key: 'name', primary: true, kind: 'text', phone: 'title', label: t('Line', 'الخط'), value: name },
          { key: 'kind', kind: 'status', phone: 'chip', label: t('Type', 'النوع'), value: (row) => (official(row) ? 'official' : 'employee'),
            render: (row) => <StatusChip tone="quiet">{official(row) ? t('Official', 'رسمي') : t('Employee', 'موظف')}</StatusChip> },
          { key: 'number', kind: 'text', phone: 'fact', label: t('Number', 'الرقم'), value: (row) => row.phone ?? '—',
            render: (row) => (row.phone ? <bdi dir="ltr">{phoneText(row.phone)}</bdi> : '—') },
          // On a phone a line's card has one "Use" fact that fits its kind (m7): an employee line has no Meta messages
          // and an official number no cloud-phone data, so neither shows a row of dashes.
          ...(phone ? [{ key: 'use', kind: 'text' as const, phone: 'fact' as const, label: t("This month's use", 'استهلاك الشهر'), value: (row: Row) => (useText(row)),
            render: (row: Row) => <bdi>{useText(row)}</bdi> }] : []),
          { key: 'marketing', kind: 'number', phone: false, label: t('Marketing', 'تسويقية'), value: (row) => (official(row) ? Number(row.meta_marketing ?? 0) : null),
            render: (row) => (official(row) ? num(row.meta_marketing) : '—') },
          { key: 'utility', kind: 'number', phone: false, label: t('Utility', 'خدمية'), value: (row) => (official(row) ? Number(row.meta_utility ?? 0) : null),
            render: (row) => (official(row) ? num(row.meta_utility) : '—') },
          { key: 'authentication', kind: 'number', phone: false, label: t('Authentication', 'تحقق'), value: (row) => (official(row) ? Number(row.meta_authentication ?? 0) : null),
            render: (row) => (official(row) ? num(row.meta_authentication) : '—') },
          { key: 'service', kind: 'number', phone: false, label: t('Replies', 'ردود'), value: (row) => (official(row) ? Number(row.meta_service ?? 0) : null),
            render: (row) => (official(row) ? num(row.meta_service) : '—') },
          { key: 'paid', kind: 'number', phone: false, label: t('Paid', 'مدفوعة'), value: (row) => (official(row) ? Number(row.billable_count ?? 0) : null),
            render: (row) => (official(row) ? num(row.billable_count) : '—') },
          { key: 'data', kind: 'text', phone: false, label: t('Cloud-phone data', 'بيانات الهاتف السحابي'), value: (row) => (official(row) ? '—' : `${Number(row.proxy_gb ?? 0).toFixed(1)} GB`),
            render: (row) => (official(row) ? '—' : <bdi>{t(`${Number(row.proxy_gb ?? 0).toFixed(1)} GB`, `${Number(row.proxy_gb ?? 0).toFixed(1)} جيجابايت`)}</bdi>) },
        ]} />
    </section>}
  </div>;
}
