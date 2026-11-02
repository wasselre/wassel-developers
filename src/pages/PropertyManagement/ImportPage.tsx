/**
 * Property management → «الاستيراد»: a portfolio from a CSV file (units, owners, tenants,
 * leases). The database previews every row first and writes nothing; a file with an error
 * applies nothing; a repeated file adds nothing twice; an import is undone only while
 * nothing it made has changed since (app_pm_import_*).
 */
import { useContext, useState } from 'react';
import { FileUp, Undo2 } from 'lucide-react';
import { STATUS, word } from '@/lib/propertyManagement/labels';
import { PmApiContext, type Row } from '@/lib/propertyManagement/api';
import { IMPORT_COLUMNS, parseCsv } from '@/lib/propertyManagement/csv';
import { Heading, Loading, Pill, Refusal, Section, text, useAct, useIsAr, usePmLoad, useT } from './parts';

export default function ImportPage() {
  const isAr = useIsAr();
  const t = useT();
  const api = useContext(PmApiContext);
  const list = usePmLoad((a) => a.imports(), []);
  const [preview, setPreview] = useState<Row | null>(null);
  const { busy, error, act } = useAct();
  const onFile = (file: File) => act(async () => {
    const rows = parseCsv(await file.text());
    setPreview(await api.importPreview(file.name, rows));
  }, list.reload);
  return <section className="space-y-4" aria-label={t('الاستيراد', 'Import')}>
    <Heading eyebrow={t('إدارة الأملاك', 'PROPERTY MANAGEMENT')} title={t('استيراد محفظة', 'Import a portfolio')}
      text={t('تُعرض كل الصفوف أولاً ولا يُكتب شيء حتى توافق. الملف المكرر لا يضيف شيئاً مرتين.', 'Every row is shown first and nothing is written until you apply it. A repeated file adds nothing twice.')}
      onReload={() => void list.reload()} loading={list.loading}>
      <label className="app-secondary cursor-pointer"><FileUp size={14} />{t('ملف CSV', 'CSV file')}
        <input type="file" accept=".csv,text/csv" className="hidden" onChange={(e) => { const f = e.target.files?.[0]; if (f) void onFile(f); e.target.value = ''; }} /></label>
    </Heading>
    <p className="text-xs text-charcoal/60">{t('الأعمدة', 'Columns')}: <code className="break-all">{IMPORT_COLUMNS.join(', ')}</code></p>
    <Refusal text={error} />
    {preview && <Section title={`${text(preview.source_name ?? '')} · ${t('معاينة', 'Preview')}`} actions={<span className="flex gap-2">
      <Pill tone={Number(preview.errors) > 0 ? 'bad' : 'good'} text={t(`أخطاء ${String(preview.errors)}`, `${String(preview.errors)} with errors`)} />
      <Pill tone="warn" text={t(`تنبيهات ${String(preview.warnings)}`, `${String(preview.warnings)} with warnings`)} />
      <button type="button" className="app-secondary" disabled={busy || Number(preview.errors) > 0} onClick={() => void act(async () => { await api.importApply(String(preview.id)); setPreview(null); }, list.reload)}>{t('تطبيق', 'Apply')}</button>
    </span>}>
      <div className="max-h-96 overflow-auto"><table className="w-full text-xs"><thead><tr><th className="text-start">#</th><th className="text-start">{t('الوحدة', 'Unit')}</th><th className="text-start">{t('المالك', 'Owner')}</th>
        <th className="text-start">{t('العقد', 'Lease')}</th><th className="text-start">{t('ملاحظات', 'Notes')}</th></tr></thead>
        <tbody>{((preview.rows as Row[]) ?? []).map((r) => <tr key={String(r.index)} className={(r.errors as string[]).length ? 'bg-red-50' : ''}>
          <td>{String(r.index)}</td>
          <td>{text((r.unit as Row | null)?.label)} <small>{(r.unit as Row | null)?.action === 'existing' ? t('(موجودة)', '(exists)') : t('(جديدة)', '(new)')}</small></td>
          <td>{r.owner ? `${text((r.owner as Row).name)} ${String((r.owner as Row).share)}%` : '—'}</td>
          <td>{r.lease ? `${text((r.lease as Row).starts_on)} → ${text((r.lease as Row).ends_on)} · ${text((r.lease as Row).state)}` : '—'}</td>
          <td className="text-red-700">{(r.errors as string[]).join(', ')} <span className="text-amber-700">{(r.warnings as string[]).join(', ')}</span></td>
        </tr>)}</tbody></table></div>
    </Section>}
    <Section title={t('الاستيرادات السابقة', 'Earlier imports')}>
      {!list.data && <Loading />}
      <ul className="space-y-1 text-xs">{list.data?.map((i) => <li key={String(i.id)} className="flex flex-wrap items-center gap-2">
        <strong>{text(i.source_name)}</strong> {String(i.row_count)} {t('صف', 'rows')} <Pill text={word(STATUS, String(i.status), isAr)} />
        {i.result ? <span className="text-charcoal/60">{JSON.stringify(i.result)}</span> : null}
        <span className="text-charcoal/50">{new Date(String(i.created_at)).toLocaleString(isAr ? 'ar-SA-u-nu-latn' : 'en-GB', { timeZone: 'Asia/Riyadh' })}</span>
        {i.status === 'applied' && <button type="button" className="app-secondary" disabled={busy} onClick={() => void act(() => api.importRevert(String(i.id)), list.reload)}><Undo2 size={13} />{t('تراجع', 'Undo')}</button>}
      </li>)}</ul>
    </Section>
  </section>;
}
