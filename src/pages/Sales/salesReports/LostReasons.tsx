import type { ReactNode } from 'react';
import { ArrowDown, ArrowUp } from 'lucide-react';
import { StatusChip } from '@/components/ui/standard/Chips';
import { Num } from '@/components/ui/standard/Num';
import type { AppRecord } from '@/types';

/** One reason's losses in the period, and in the period before (null when no period is chosen). */
export type LostReason = { key: string; rows: AppRecord[]; previous: AppRecord[] | null };
const UNKNOWN = '__unknown';

/**
 * What the card says first: the reason with the most losses, or all of them when they are equal. «غير مسجل» is never
 * one of them; `withoutReason` is how many have none, only when they are more than the top reason.
 */
export function lostHighlights(reasons: LostReason[]) {
  const total = reasons.reduce((sum, reason) => sum + reason.rows.length, 0);
  const known = reasons.filter((reason) => reason.key !== UNKNOWN && reason.rows.length > 0);
  const most = Math.max(0, ...known.map((reason) => reason.rows.length));
  const unknown = reasons.find((reason) => reason.key === UNKNOWN)?.rows.length ?? 0;
  return { total, most, top: known.filter((reason) => reason.rows.length === most), withoutReason: unknown > most ? unknown : 0 };
}

function clientsAr(n: number): string {
  if (n === 1) return 'عميل واحد';
  if (n === 2) return 'عميلين';
  const last = n % 100;
  return `${n} ${last >= 3 && last <= 10 ? 'عملاء' : last >= 11 ? 'عميلاً' : 'عميل'}`;
}

/** The main thing in one line, for example «السعر هو السبب الأول: 3 من 7 عملاء، وكان 0 قبلها». */
export function lostSentence(reasons: LostReason[], nameOf: (key: string) => string, isAr: boolean): string {
  const { total, most, top, withoutReason } = lostHighlights(reasons);
  const missing = withoutReason > 0 && (isAr
    ? `بلا سبب مسجل: ${withoutReason} من ${clientsAr(total)}.`
    : `No reason recorded for ${withoutReason} of ${total} ${total === 1 ? 'client' : 'clients'}.`);
  if (!top.length) return missing || '';
  const names = top.map((reason) => nameOf(reason.key));
  const of = isAr ? `من ${clientsAr(total)}` : `of ${total} ${total === 1 ? 'client' : 'clients'}`;
  let main: string;
  if (top.length === 1) {
    const before = top[0]!.previous?.length;
    const change = before === undefined ? ''
      : before === most ? (isAr ? '، كما كان قبلها' : ', same as before')
        : isAr ? `، وكان ${before} قبلها` : `, ${before < most ? 'up' : 'down'} from ${before}`;
    main = isAr ? `${names[0]} هو السبب الأول: ${most} ${of}${change}` : `${names[0]} is the top reason: ${most} ${of}${change}`;
  } else if (top.length === 2) {
    main = isAr ? `${names.join(' و')} هما السببان الأولان: ${most} لكل منهما ${of}` : `${names.join(' and ')} are the top reasons: ${most} each, ${of}`;
  } else {
    main = isAr ? `${top.length} أسباب متساوية في المقدمة: ${most} لكل منها ${of}` : `${top.length} reasons are level at the top: ${most} each, ${of}`;
  }
  return missing ? `${main}. ${missing}` : main;
}

/** More losses than before is worse (red, up), fewer is better (green, down). The arrow and number say it without colour. */
function Change({ now, before, isAr }: { now: number; before: number; isAr: boolean }) {
  const by = now - before;
  if (by === 0) return <span className="sr-std__same" aria-label={isAr ? 'دون تغيير' : 'No change'}>—</span>;
  const words = isAr ? (by > 0 ? `أكثر بـ${by}` : `أقل بـ${-by}`) : `${Math.abs(by)} ${by > 0 ? 'more' : 'fewer'}`;
  return (
    <StatusChip tone={by > 0 ? 'danger' : 'success'}>
      <span className="sr-std__change" role="img" aria-label={words}>
        {by > 0 ? <ArrowUp aria-hidden="true" /> : <ArrowDown aria-hidden="true" />}
        <Num>{by > 0 ? `+${by}` : `−${-by}`}</Num>
      </span>
    </StatusChip>
  );
}

/** «أسباب الفرص الخاسرة»: the top reason said and marked, each reason with its share and, for a period, its change. */
export function LostReasons({ reasons, nameOf, isAr, number, empty, note }: {
  reasons: LostReason[];
  nameOf: (key: string) => string;
  isAr: boolean;
  /** A figure that opens the records behind it. */
  number: (rows: AppRecord[], title: string) => ReactNode;
  /** Said when nobody was lost. */
  empty: string;
  /** How the losses are dated, under the main line. */
  note: ReactNode;
}) {
  const t = (ar: string, en: string) => (isAr ? ar : en);
  const { total, top } = lostHighlights(reasons);
  const compared = reasons.some((reason) => reason.previous !== null);
  const sentence = lostSentence(reasons, nameOf, isAr);
  return (
    <>
      {sentence ? <p className="sr-std__lead" data-lost-lead="">{sentence}</p> : <p className="sr-std__meta">{empty}</p>}
      <p className="sr-std__meta">{note}</p>
      {reasons.length > 0 && (
        <table className="sr-std__compare">
          <thead>
            <tr>
              <th scope="col">{t('السبب', 'Reason')}</th>
              <th scope="col">{compared ? t('هذه الفترة', 'This period') : t('العملاء', 'Clients')}</th>
              {compared && <><th scope="col">{t('قبلها', 'Before')}</th><th scope="col">{t('التغيّر', 'Change')}</th></>}
            </tr>
          </thead>
          <tbody>
            {reasons.map((reason) => {
              const name = nameOf(reason.key);
              return (
                <tr key={reason.key} data-top={top.includes(reason) ? '' : undefined}>
                  <th scope="row">
                    <span>{name}</span>
                    <span className="sr-std__share" aria-hidden="true"><span style={{ inlineSize: `${total ? (100 * reason.rows.length) / total : 0}%` }} /></span>
                  </th>
                  <td>{number(reason.rows, name)}</td>
                  {reason.previous && (
                    <>
                      <td>{number(reason.previous, `${name} · ${t('الفترة السابقة', 'previous period')}`)}</td>
                      <td><Change now={reason.rows.length} before={reason.previous.length} isAr={isAr} /></td>
                    </>
                  )}
                </tr>
              );
            })}
          </tbody>
        </table>
      )}
    </>
  );
}
