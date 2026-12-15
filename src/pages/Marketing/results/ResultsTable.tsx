/**
 * One results table: every line of a group with its funnel, its money and its return. An unknown is said as unknown
 * and greyed, never as zero (P13.S3.5). Shared by the Results page, a report's issue and the project's Marketing tab.
 */
import { DataList, type DataColumn } from '@/components/ui/standard/DataList';
import { costWords, num, roasWords, spendWords, valueWords, type ResultsGroup, type ResultsLine } from '@/lib/marketingResults';
import { lineLabel } from './labels';
import type { Lang } from './shared';

type Row = ResultsLine & { id: string; [key: string]: unknown };

export function ResultsTable({ rows, group, currency, lang, money = true, keepPlace, all = false }: {
  rows: ResultsLine[]; group: ResultsGroup; currency: string | null; lang: Lang; money?: boolean; keepPlace?: string;
  /** Every row at once (a printed issue), instead of the first page and «عرض المزيد». */
  all?: boolean;
}) {
  const ar = lang === 'ar';
  const quiet = (text: string, known: boolean) => (known ? text : <span className="mr-unknown">{text}</span>);
  // Where spend is incomplete a cost or return cannot be worked out: «—» in the cell, said once above the table (rule 16).
  const incomplete = (r: ResultsLine) => r.spend_status === 'partial' || r.spend_status === 'unknown';
  const dash = <span className="mr-unknown">—</span>;
  const anyIncomplete = money && rows.some(incomplete);
  const groupName: Record<ResultsGroup, string> = {
    campaign: ar ? 'الحملة' : 'Campaign', source: ar ? 'المصدر' : 'Source', project: ar ? 'المشروع' : 'Project', month: ar ? 'الشهر' : 'Month',
  };
  const columns: DataColumn<Row>[] = [
    { key: 'label', label: groupName[group], kind: 'text', primary: true, phone: 'title', value: (r) => lineLabel(r, group, lang) },
    { key: 'interested', label: ar ? 'مهتمون جدد' : 'Interested', kind: 'number', phone: 'number', value: (r) => r.interested },
    { key: 'visits', label: ar ? 'زيارات' : 'Visits', kind: 'number', phone: 'fact', value: (r) => r.visits },
    { key: 'bookings', label: ar ? 'حجوزات' : 'Reservations', kind: 'number', phone: 'fact', value: (r) => r.bookings,
      render: (r) => r.cancelled ? <>{num(r.bookings)} <span className="mr-quiet">{ar ? `(أُلغي ${num(r.cancelled)})` : `(${num(r.cancelled)} cancelled)`}</span></> : num(r.bookings) },
    { key: 'sales', label: ar ? 'مبيعات' : 'Sales', kind: 'number', phone: 'fact', value: (r) => r.sales },
  ];
  if (money) columns.push(
    { key: 'value', label: ar ? 'قيمة المبيعات' : 'Sales value', kind: 'text', phone: 'fact', value: (r) => r.sales_value ?? -1,
      render: (r) => quiet(valueWords(r, currency, lang), r.value_status === 'known' || r.sales === 0) },
    { key: 'spend', label: ar ? 'الإنفاق' : 'Spend', kind: 'text', phone: 'fact', value: (r) => r.spend ?? -1,
      render: (r) => quiet(spendWords(r, currency, lang), r.spend_status === 'known' || r.spend_status === 'none') },
    { key: 'roas', label: ar ? 'العائد' : 'Return', kind: 'text', phone: 'chip', value: (r) => r.roas ?? -1,
      render: (r) => (r.roas === null && incomplete(r) ? dash : quiet(roasWords(r, lang), r.roas !== null)) },
    // The two costs share one column, a line each, so every column fits the page at 1366 (UI-02).
    { key: 'cost', label: ar ? 'تكلفة الحجز / البيع' : 'Cost: reservation / sale', kind: 'text', phone: false, value: (r) => r.cost_per_booking ?? -1,
      render: (r) => (r.cost_per_booking === null && r.cost_per_sale === null && incomplete(r) ? dash : <span className="mr-cost">
        <span>{quiet(costWords(r.cost_per_booking, r, r.bookings, currency, lang), r.cost_per_booking !== null)}</span>
        <span>{quiet(costWords(r.cost_per_sale, r, r.sales, currency, lang), r.cost_per_sale !== null)}</span></span>) },
  );
  return <>
    <p className="mr-quiet">{ar ? 'الحجوزات هي الموقّعة، والعائد قيمة المبيعات لكل ريال أُنفق.' : 'Reservations are signed ones; return is sales value for each riyal spent.'}</p>
    {anyIncomplete && <p className="mr-quiet">{ar ? '«—» في التكلفة والعائد: الإنفاق غير مكتمل، فلا يُحسبان.' : '«—» in cost and return: spend is incomplete, so they are not worked out.'}</p>}
    <div className="mr-table"><DataList<Row> rows={rows.map((r) => ({ ...r, id: r.key }))} columns={columns} keepPlace={keepPlace} autoMore={false}
      pageSize={all ? Math.max(rows.length, 1) : undefined}
      empty={{ text: ar ? 'لا نتائج في هذه الفترة.' : 'No results in this period.' }} /></div>
  </>;
}
