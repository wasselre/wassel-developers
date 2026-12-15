/**
 * One results table: every line of a group with its funnel, its money and its return. An unknown is said as unknown
 * and greyed, never as zero (P13.S3.5). Shared by the Results page, a report's issue and the project's Marketing tab.
 */
import { DataList, type DataColumn } from '@/components/ui/standard/DataList';
import { costWords, num, roasWords, spendWords, valueWords, type ResultsGroup, type ResultsLine } from '@/lib/marketingResults';
import { lineLabel } from './labels';
import type { Lang } from './shared';

type Row = ResultsLine & { id: string; [key: string]: unknown };

export function ResultsTable({ rows, group, currency, lang, money = true, keepPlace }: {
  rows: ResultsLine[]; group: ResultsGroup; currency: string | null; lang: Lang; money?: boolean; keepPlace?: string;
}) {
  const ar = lang === 'ar';
  const quiet = (text: string, known: boolean) => (known ? text : <span className="mr-unknown">{text}</span>);
  const groupName: Record<ResultsGroup, string> = {
    campaign: ar ? 'الحملة' : 'Campaign', source: ar ? 'المصدر' : 'Source', project: ar ? 'المشروع' : 'Project', month: ar ? 'الشهر' : 'Month',
  };
  const columns: DataColumn<Row>[] = [
    { key: 'label', label: groupName[group], kind: 'text', primary: true, phone: 'title', value: (r) => lineLabel(r, group, lang) },
    { key: 'interested', label: ar ? 'مهتمون جدد' : 'New interested', kind: 'number', phone: 'number', value: (r) => r.interested },
    { key: 'visits', label: ar ? 'زيارات' : 'Visits', kind: 'number', phone: 'fact', value: (r) => r.visits },
    { key: 'bookings', label: ar ? 'حجوزات موقّعة' : 'Signed reservations', kind: 'number', phone: 'fact', value: (r) => r.bookings,
      render: (r) => r.cancelled ? <>{num(r.bookings)} <span className="mr-quiet">{ar ? `(أُلغي ${num(r.cancelled)})` : `(${num(r.cancelled)} cancelled)`}</span></> : num(r.bookings) },
    { key: 'sales', label: ar ? 'مبيعات' : 'Sales', kind: 'number', phone: 'fact', value: (r) => r.sales },
  ];
  if (money) columns.push(
    { key: 'value', label: ar ? 'قيمة المبيعات' : 'Sales value', kind: 'text', phone: 'fact', value: (r) => r.sales_value ?? -1,
      render: (r) => quiet(valueWords(r, currency, lang), r.value_status === 'known' || r.sales === 0) },
    { key: 'spend', label: ar ? 'الإنفاق' : 'Spend', kind: 'text', phone: 'fact', value: (r) => r.spend ?? -1,
      render: (r) => quiet(spendWords(r, currency, lang), r.spend_status === 'known' || r.spend_status === 'none') },
    { key: 'cpb', label: ar ? 'تكلفة الحجز' : 'Cost per reservation', kind: 'text', phone: false, value: (r) => r.cost_per_booking ?? -1,
      render: (r) => quiet(costWords(r.cost_per_booking, r, r.bookings, currency, lang), r.cost_per_booking !== null) },
    { key: 'cps', label: ar ? 'تكلفة البيع' : 'Cost per sale', kind: 'text', phone: false, value: (r) => r.cost_per_sale ?? -1,
      render: (r) => quiet(costWords(r.cost_per_sale, r, r.sales, currency, lang), r.cost_per_sale !== null) },
    { key: 'roas', label: ar ? 'العائد على الإنفاق' : 'Return on spend', kind: 'text', phone: 'chip', value: (r) => r.roas ?? -1,
      render: (r) => quiet(roasWords(r, lang), r.roas !== null) },
  );
  return <DataList<Row> rows={rows.map((r) => ({ ...r, id: r.key }))} columns={columns} keepPlace={keepPlace} autoMore={false}
    empty={{ text: ar ? 'لا نتائج في هذه الفترة.' : 'No results in this period.' }} />;
}
