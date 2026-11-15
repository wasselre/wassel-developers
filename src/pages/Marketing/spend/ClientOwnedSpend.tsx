// B23, Meta option (b): campaigns on the client's own Meta account. Meta charges the client's card for the spend;
// Wassel's wallet is charged only Wassel's fee (while `metaClientFeeEnabled` is on). Kept apart from the
// Wassel-paid statement above, so card-paid spend never enters Wassel's totals (BW-4).
import { useEffect, useRef, useState } from 'react';
import { supabase } from '@/lib/supabase';
import { Money } from './SpendPage';

export interface ClientOwnedRow {
  campaign_ref: string;
  external_campaign_id: string;
  card_spend: number | string;
  fee_charged: number | string;
  fee_not_charged: number | string;
  fee_owed_back: number | string;
  estimate: boolean;
  impressions: number | string;
  clicks: number | string;
}

/** Missing function (migration not applied) or no rows: the section is not shown. */
export async function readClientOwnedSpend(from: string, to: string): Promise<ClientOwnedRow[]> {
  if (!supabase) return [];
  const { data, error } = await supabase.rpc('app_ad_client_fee_statement', { p_from: from, p_to: to });
  if (error) return [];
  return (data ?? []) as ClientOwnedRow[];
}

const sum = (rows: ClientOwnedRow[], key: keyof ClientOwnedRow) => rows.reduce((total, row) => total + Number(row[key] ?? 0), 0);

export default function ClientOwnedSpend({ range, ar, read = readClientOwnedSpend }: {
  range: { from: string; to: string } | null;
  ar: boolean;
  read?: (from: string, to: string) => Promise<ClientOwnedRow[]>;
}) {
  const text = (arabic: string, english: string) => (ar ? arabic : english);
  const [rows, setRows] = useState<ClientOwnedRow[]>([]);
  const ticket = useRef(0);
  useEffect(() => {
    if (!range) return;
    const mine = ++ticket.current;
    read(range.from, range.to).then(result => { if (ticket.current === mine) setRows(result); }).catch(() => { if (ticket.current === mine) setRows([]); });
  }, [range?.from, range?.to]);
  if (!rows.length) return null;
  const notCharged = sum(rows, 'fee_not_charged');
  const owedBack = sum(rows, 'fee_owed_back');
  const estimate = rows.some(row => row.estimate);
  const columns = [text('الحملة', 'Campaign'), text('دُفع لميتا على بطاقتك', 'Paid to Meta on your card'), text('خُصم من المحفظة', 'Charged from wallet'),
    text('لم يُخصم بعد', 'Not yet charged'), text('مستحق لك', 'Owed back to you')];

  return <section className="rounded-2xl border border-[rgba(107,66,38,0.14)] bg-white p-4 md:p-6" aria-labelledby="client-owned-title">
    <h2 id="client-owned-title" className="text-xl font-bold text-[#302820]">{text('حملات على حساب ميتا الخاص بك', 'Campaigns on your own Meta account')}</h2>
    <p className="mt-2 text-base leading-7 text-[#6B4226]">{text('تحاسبك ميتا على الإنفاق على بطاقتك مباشرة، ولا يدخل في إجمالي وصل. تخصم وصل من محفظتك رسوم خدمتها فقط.', 'Meta charges the spend to your card directly, and it is not part of Wassel\'s totals. Wassel charges your wallet only its service fee.')}</p>
    <dl className="mt-4 grid gap-4 sm:grid-cols-2">
      <div className="rounded-2xl border border-[rgba(107,66,38,0.14)] p-4"><dt className="text-base text-[#6B4226]">{text('دُفع لميتا على بطاقتك', 'Paid to Meta on your card')}</dt><dd className="mt-2 text-xl font-extrabold text-[#302820]"><Money value={sum(rows, 'card_spend')} ar={ar} /></dd></div>
      <div className="rounded-2xl border border-[rgba(107,66,38,0.14)] p-4"><dt className="text-base text-[#6B4226]">{estimate ? text('رسوم وصل (تقدير)', 'Wassel fee (estimate)') : text('رسوم وصل المخصومة من المحفظة', 'Wassel fee charged from wallet')}</dt><dd className="mt-2 text-xl font-extrabold text-[#302820]"><Money value={sum(rows, 'fee_charged')} ar={ar} /></dd></div>
    </dl>
    {estimate && <p className="mt-3 text-base text-[#6B4226]">{text('المحفظة في وضع التجربة، فهذه الرسوم تقدير ولم يُخصم منها شيء.', 'The wallet is in trial mode, so this fee is an estimate and nothing was charged.')}</p>}
    {notCharged > 0 && <p className="mt-3 text-base font-bold text-[#8E2F22]">{text('رسوم وصل لم تُخصم بعد: ', 'Wassel fee not yet charged: ')}<Money value={notCharged} ar={ar} /> {text('— تُخصم بعد شحن المحفظة.', '— charged after the wallet is topped up.')}</p>}
    {owedBack > 0 && <p className="mt-3 text-base font-bold text-[#2F5634]">{text('مستحق لك بعد أن خفّضت ميتا الإنفاق: ', 'Owed back to you after Meta lowered the spend: ')}<Money value={owedBack} ar={ar} /></p>}
    <div className="mt-4 hidden overflow-x-auto md:block">
      <table className="w-full min-w-[800px] border-collapse text-start">
        <thead><tr className="bg-[#E8D9C0]">{columns.map(label => <th key={label} className="p-4 text-start text-base text-[#302820]" scope="col">{label}</th>)}</tr></thead>
        <tbody>{rows.map(row => <tr key={row.external_campaign_id} className="border-t border-[rgba(107,66,38,0.10)]">
          <th className="p-4 text-start text-base text-[#302820]" scope="row"><bdi>{row.campaign_ref}</bdi></th>
          <td className="p-4 text-base text-[#302820]"><Money value={row.card_spend} ar={ar} /></td>
          <td className="p-4 text-base text-[#302820]"><Money value={row.fee_charged} ar={ar} /></td>
          <td className="p-4 text-base text-[#302820]"><Money value={row.fee_not_charged} ar={ar} /></td>
          <td className="p-4 text-base text-[#302820]"><Money value={row.fee_owed_back} ar={ar} /></td>
        </tr>)}</tbody>
      </table>
    </div>
    <div className="mt-4 space-y-4 md:hidden">{rows.map(row => <article key={row.external_campaign_id} className="rounded-2xl border border-[rgba(107,66,38,0.14)] p-4">
      <h3 className="text-lg font-bold text-[#302820]"><bdi>{row.campaign_ref}</bdi></h3>
      <dl className="mt-3 space-y-2 text-base">
        <div><dt className="text-[#6B4226]">{columns[1]}</dt><dd className="font-bold text-[#302820]"><Money value={row.card_spend} ar={ar} /></dd></div>
        <div><dt className="text-[#6B4226]">{columns[2]}</dt><dd className="font-bold text-[#302820]"><Money value={row.fee_charged} ar={ar} /></dd></div>
        {Number(row.fee_not_charged) > 0 && <div><dt className="text-[#6B4226]">{columns[3]}</dt><dd className="font-bold text-[#302820]"><Money value={row.fee_not_charged} ar={ar} /></dd></div>}
        {Number(row.fee_owed_back) > 0 && <div><dt className="text-[#6B4226]">{columns[4]}</dt><dd className="font-bold text-[#302820]"><Money value={row.fee_owed_back} ar={ar} /></dd></div>}
      </dl>
    </article>)}</div>
  </section>;
}
