// B23, Meta option (b): campaigns on the client's own Meta account. Meta charges the client's card for the spend;
// Wassel's wallet is charged only Wassel's fee (while `metaClientFeeEnabled` is on). Kept apart from the
// Wassel-paid statement above, so card-paid spend never enters Wassel's totals (BW-4).
import { useCallback, useEffect, useRef, useState } from 'react';
import { supabase } from '@/lib/supabase';
import { HelpButton } from '@/components/ui/standard/HelpButton';
import { FailedState } from '@/components/ui/standard/States';
import { Money } from './SpendPage';
import './spend.css';

export interface ClientOwnedRow {
  campaign_ref: string;
  external_campaign_id: string;
  card_spend: number | string;
  fee_charged: number | string;
  fee_not_charged: number | string;
  fee_owed_back: number | string;
  fee_not_chargeable: number | string;
  estimate: boolean;
  estimate_only: boolean;
  impressions: number | string;
  clicks: number | string;
}

/** Function not installed (migration not applied) or no access: nothing to show. Any other failure throws (UI-13). */
const NOT_SHOWN = new Set(['PGRST202', '42883', '42501']);
export async function readClientOwnedSpend(from: string, to: string): Promise<ClientOwnedRow[]> {
  if (!supabase) return [];
  const { data, error } = await supabase.rpc('app_ad_client_fee_statement', { p_from: from, p_to: to });
  if (error) {
    if (NOT_SHOWN.has(String((error as { code?: unknown }).code ?? ''))) return [];
    throw new Error('client_owned_spend_unavailable');
  }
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
  const [failed, setFailed] = useState(0);
  const ticket = useRef(0);
  const load = useCallback(async () => {
    if (!range) return;
    const mine = ++ticket.current;
    try {
      const result = await read(range.from, range.to);
      if (ticket.current === mine) { setRows(result); setFailed(0); }
    } catch (cause) {
      if (ticket.current === mine) setFailed(count => count + 1);
      throw cause;
    }
  }, [range?.from, range?.to, read]);
  useEffect(() => { void load().catch(() => undefined); }, [load]);
  if (failed) {
    return <section className="spend-card" aria-labelledby="client-owned-title">
      <h2 id="client-owned-title">{text('حملات على حساب ميتا الخاص بك', 'Campaigns on your own Meta account')}</h2>
      <div><FailedState attempt={failed} onRetry={load}
        message={text('تعذر تحميل حملات حسابك في ميتا. لم يتغير شيء؛ أعد المحاولة.', 'The campaigns on your own Meta account could not be loaded. Nothing changed; try again.')} /></div>
    </section>;
  }
  if (!rows.length) return null;
  const notCharged = sum(rows, 'fee_not_charged');
  const owedBack = sum(rows, 'fee_owed_back');
  const estimate = rows.some(row => row.estimate);
  const estimateOnly = rows.every(row => row.estimate_only);
  const notChargeable = sum(rows, 'fee_not_chargeable');
  const columns = [text('الحملة', 'Campaign'), text('الإنفاق على حساب ميتا (تُحاسَب عليه بطاقتك)', 'Spend on your Meta account (billed to your card)'), text('خُصم من المحفظة', 'Charged from wallet'),
    text('لم يُخصم بعد', 'Not yet charged'), text('مستحق لك', 'Owed back to you')];

  return <section className="spend-card" aria-labelledby="client-owned-title">
    <div className="spend-title">
      <h2 id="client-owned-title">{text('حملات على حساب ميتا الخاص بك', 'Campaigns on your own Meta account')}</h2>
      <HelpButton topic={text('حملات على حساب ميتا الخاص بك', 'Campaigns on your own Meta account')}>
        <p>{text('تحاسبك ميتا على الإنفاق على بطاقتك مباشرة، ولا يدخل في إجمالي وصل. تخصم وصل من محفظتك رسوم خدمتها فقط.', 'Meta charges the spend to your card directly, and it is not part of Wassel\'s totals. Wassel charges your wallet only its service fee.')}</p>
      </HelpButton>
    </div>
    <dl className="spend-facts spend-facts--pair">
      <div><dt>{text('الإنفاق على حساب ميتا (تُحاسَب عليه بطاقتك)', 'Spend on your Meta account (billed to your card)')}</dt><dd className="spend-big"><Money value={sum(rows, 'card_spend')} ar={ar} /></dd></div>
      <div><dt>{estimate ? text('رسوم وصل (تقدير)', 'Wassel fee (estimate)') : text('رسوم وصل المخصومة من المحفظة', 'Wassel fee charged from wallet')}</dt><dd className="spend-big"><Money value={sum(rows, 'fee_charged')} ar={ar} /></dd></div>
    </dl>
    {estimate && <p className="spend-quiet">{estimateOnly
      ? text('المحفظة في وضع التجربة، فهذه الرسوم تقدير ولم يُخصم منها شيء.', 'The wallet is in trial mode, so this fee is an estimate and nothing was charged.')
      : text('بعض هذه الرسوم من أيام كانت فيها المحفظة في وضع التجربة، فهي تقدير لم يُخصم.', 'Part of this fee is from days when the wallet was in trial mode; that part is an estimate and was not charged.')}</p>}
    {(notCharged > 0 || owedBack > 0 || notChargeable > 0) && <div className="spend-owed">
      {notCharged > 0 && <p><span className="font-bold">{text('رسوم وصل لم تُخصم بعد: ', 'Wassel fee not yet charged: ')}<Money value={notCharged} ar={ar} /></span> {text('— تُخصم تلقائياً بعد شحن المحفظة.', '— charged automatically after the wallet is topped up.')}</p>}
      {owedBack > 0 && <p><span className="font-bold">{text('مستحق لك بعد أن خفّضت ميتا الإنفاق: ', 'Owed back to you after Meta lowered the spend: ')}<Money value={owedBack} ar={ar} /></span> {text('— يُعاد إلى محفظتك تلقائياً.', '— returned to your wallet automatically.')}</p>}
      {notChargeable > 0 && <p><span className="font-bold">{text('رسوم لن تُخصم: ', 'Fee that will not be charged: ')}<Money value={notChargeable} ar={ar} /></span> {text('— الحملة لم تعد ضمن رسوم وصل (صارت مدفوعة من وصل أو تغيّر الحساب أو العملة).', '— the campaign is no longer under Wassel\'s fee (now paid by Wassel, or the account or currency changed).')}</p>}
    </div>}
    <div className="spend-statement spend-statement--own"><div className="spend-table">
      <table>
        <thead><tr>{columns.map(label => <th key={label} scope="col">{label}</th>)}</tr></thead>
        <tbody>{rows.map(row => <tr key={row.external_campaign_id}>
          <th scope="row"><bdi>{row.campaign_ref}</bdi></th>
          <td><Money value={row.card_spend} ar={ar} /></td>
          <td><Money value={row.fee_charged} ar={ar} /></td>
          <td><Money value={row.fee_not_charged} ar={ar} /></td>
          <td><Money value={row.fee_owed_back} ar={ar} /></td>
        </tr>)}</tbody>
      </table>
    </div>
    <div className="spend-cards">{rows.map(row => <article key={row.external_campaign_id} className="spend-row">
      <h3><bdi>{row.campaign_ref}</bdi></h3>
      <dl className="spend-facts">
        <div><dt>{columns[1]}</dt><dd><Money value={row.card_spend} ar={ar} /></dd></div>
        <div><dt>{columns[2]}</dt><dd><Money value={row.fee_charged} ar={ar} /></dd></div>
        {Number(row.fee_not_charged) > 0 && <div><dt>{columns[3]}</dt><dd><Money value={row.fee_not_charged} ar={ar} /></dd></div>}
        {Number(row.fee_owed_back) > 0 && <div><dt>{columns[4]}</dt><dd><Money value={row.fee_owed_back} ar={ar} /></dd></div>}
      </dl>
    </article>)}</div></div>
  </section>;
}
