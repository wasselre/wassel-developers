/**
 * Change 14: the supplier bill's split across units and each owner's share, shown before saving. The database works
 * it out with the same split the save uses (app_pm_bill_split_preview) and writes nothing; this only shows it.
 */
import { useEffect, useState } from 'react';
import type { Row } from '@/lib/propertyManagement/api';
import { sar } from '@/lib/commerce/format';
import { plainAmount } from './amount';
import { DataList } from '@/components/ui/standard/DataList';
import { ScreenState } from '@/components/ui/standard/States';
import { usePmLoad } from '../parts';
import { PmCard, usePmText } from '../standardPm';
import { repairsApi } from './repairsApi';

export interface SplitInput { amount: string; bill_date: string; basis: string; units: string[]; borne_by: 'owner' | 'office' }
type Part = { id: string; label: string; area: unknown; amount: unknown; share: number | null; owners: Row[] } & Record<string, unknown>;

const noOwner = (reason: unknown) => String(reason instanceof Error ? reason.message : reason).startsWith('no_owner_on_date');

export function BillSplitPreview({ input, ready, unitLabel }: { input: SplitInput; ready: boolean; unitLabel?: (id: string) => string }) {
  const { t, isAr } = usePmText(), wanted = ready ? JSON.stringify(input) : '', [key, setKey] = useState(wanted);
  // Waits a moment after typing so each keystroke is not a read.
  useEffect(() => { const timer = setTimeout(() => setKey(wanted), 400); return () => clearTimeout(timer); }, [wanted]);
  // A unit with no owner on the bill date is a refusal, not a failure: find which units (one quiet read each) and say
  // what to do, with no retry that could not succeed.
  const read = usePmLoad(async (api) => {
    if (!key) return null;
    const asked = JSON.parse(key) as SplitInput, preview = repairsApi(api).billSplitPreview;
    try { return await preview(asked as unknown as Row); }
    catch (reason) {
      if (!noOwner(reason)) throw reason;
      const missing: string[] = [];
      for (const unit of asked.units) { try { await preview({ ...asked, basis: 'unit', units: [unit] } as unknown as Row); } catch (each) { if (noOwner(each)) missing.push(unit); else throw each; } }
      return { refused: missing } as Row;
    }
  }, [key]);
  const refused = ((read.data as Row | null)?.refused ?? null) as string[] | null;
  const parts: Part[] = ((read.data?.parts ?? []) as Row[]).map((p, i) => ({ id: String(p.pm_unit_id ?? i), label: (p.pm_unit_id && unitLabel ? unitLabel(String(p.pm_unit_id)) : '') || String(p.label ?? '—'), area: p.area, amount: p.amount, share: Number(p.denominator) ? Math.round(Number(p.weight) / Number(p.denominator) * 1000) / 10 : null, owners: (p.owners ?? []) as Row[] }));
  // Sums in halalas so a split that matches the amount is never shown as off by a rounding error.
  const total = parts.reduce((sum, p) => sum + Math.round(Number(p.amount ?? 0) * 100), 0) / 100, entered = Number(input.amount ?? 0), matches = Math.round(total * 100) === Math.round(entered * 100);
  const stale = key !== wanted;
  return <PmCard title={t('التوزيع قبل الحفظ', 'The split before saving')}>
    {!ready ? <p className="pm-standard__note">{t('اكتب المبلغ والتاريخ واختر الوحدات ليظهر التوزيع وحصة كل مالك.', 'Write the amount and date and choose the units to see the split and each owner’s share.')}</p>
      : refused && !stale ? <p className="pm-standard__note" role="status">{t('لا مالك مسجّل في تاريخ الفاتورة لـ', 'No owner is recorded on the bill date for')} <bdi>{(refused.length ? refused : input.units).map((id) => unitLabel?.(id) || '—').join('، ')}</bdi>. {t('سجّل المالك في «العقارات»، أو غيّر تاريخ الفاتورة، أو اجعلها على المكتب.', 'Record the owner in Properties, change the bill date, or put the bill on the office.')}</p>
      : <ScreenState status={read.error ? 'failed' : !read.data || stale ? 'loading' : 'ready'} loading={{ variant: 'list' }} failed={{ message: read.error, onRetry: read.retry }}>
        <DataList<Part> rows={parts} empty={{ text: t('لا وحدات في التوزيع.', 'No units in the split.') }} columns={[
          { key: 'label', label: t('الوحدة', 'Unit'), kind: 'text', primary: true, phone: 'title' },
          ...(input.basis === 'shares' ? [{ key: 'area', label: t('المساحة', 'Area'), kind: 'number' as const, phone: 'fact' as const }] : []),
          { key: 'share', label: t('النسبة', 'Share'), kind: 'number', phone: 'fact', render: (p) => p.share === null ? '—' : <bdi>{`${p.share}%`}</bdi> },
          { key: 'amount', label: t('حصة الوحدة (ريال)', 'Unit’s share (SAR)'), kind: 'money', phone: 'number', render: (p) => <bdi>{plainAmount(p.amount) ?? '—'}</bdi> },
          { key: 'owners', label: input.borne_by === 'office' ? t('يتحملها', 'Borne by') : t('حصة كل مالك', 'Each owner’s share'), kind: 'text', phone: 'fact',
            value: (p) => input.borne_by === 'office' ? t('المكتب', 'The office') : p.owners.length ? p.owners.map((o) => `${String(o.name ?? '—')} ${Number(o.total_share) ? Math.round(Number(o.share) / Number(o.total_share) * 1000) / 10 : 0}% · ${sar(o.amount, isAr)}`).join('، ') : t('لا مالك مسجّل في تاريخ الفاتورة', 'No owner on record at the bill date') },
        ]} />
        {parts.length > 0 && <p className="pm-repairs__question" role="status">{t('مجموع التوزيع', 'Total of the split')}: <bdi>{sar(total, isAr)}</bdi> · {matches ? t('يطابق مبلغ الفاتورة', 'matches the bill amount') : t(`لا يطابق مبلغ الفاتورة ${sar(entered, true)}`, `does not match the bill amount ${sar(entered, false)}`)}</p>}
        <p className="pm-standard__note">{input.borne_by === 'office'
          ? t('مصروف على المكتب: لا يدخل في كشوف الملاك.', 'An office expense: it does not enter the owners’ statements.')
          : t('هذا ما سيُحسب عند الحفظ، وفق الملكية في تاريخ الفاتورة.', 'This is what the save will record, by the ownership at the bill date.')}</p>
      </ScreenState>}
  </PmCard>;
}
