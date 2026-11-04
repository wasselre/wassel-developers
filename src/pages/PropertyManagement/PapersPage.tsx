/**
 * Property management → «الأوراق» (docs/library.md): every paper on a property row the person
 * can see — leases, deeds, inspections, repairs, receipts and statements — in one list, newest
 * first. Opened by pm.papers.view; each row still follows the rule of the screen that shows it
 * (app_pm_papers). Portals keep their own "My files".
 */
import { useCallback, useEffect, useMemo, useState } from 'react';
import { ExternalLink } from 'lucide-react';
import { signViewUrl } from '@/lib/files/client';
import { fetchPmPapers, reachLabel, refusalText, type PmPaper } from '@/lib/files/reach';
import { Empty, Heading, Loading, Pill, Refusal, Section, useIsAr, useT } from './parts';

const ENTITY: Record<string, { ar: string; en: string }> = {
  unit: { ar: 'وحدة', en: 'Unit' },
  building: { ar: 'مبنى', en: 'Building' },
  party: { ar: 'شخص', en: 'Person' },
  agreement: { ar: 'اتفاقية', en: 'Agreement' },
  lease: { ar: 'عقد إيجار', en: 'Lease' },
  application: { ar: 'طلب إيجار', en: 'Application' },
  inspection: { ar: 'معاينة', en: 'Inspection' },
  request: { ar: 'صيانة', en: 'Repair' },
  quote: { ar: 'عرض سعر', en: 'Quote' },
  receipt: { ar: 'إيصال', en: 'Receipt' },
  deposit: { ar: 'تأمين', en: 'Deposit' },
  bill: { ar: 'فاتورة', en: 'Bill' },
  statement: { ar: 'كشف حساب', en: 'Statement' },
  settlement: { ar: 'تسوية', en: 'Settlement' },
};

export default function PapersPage() {
  const isAr = useIsAr();
  const t = useT();
  const [data, setData] = useState<PmPaper[] | null>(null);
  const [error, setError] = useState('');
  const [loading, setLoading] = useState(false);
  const [kind, setKind] = useState('');
  const [q, setQ] = useState('');
  const [openError, setOpenError] = useState('');

  const reload = useCallback(async () => {
    setLoading(true);
    try { setData(await fetchPmPapers()); setError(''); } catch (e) { setError(refusalText(e)); } finally { setLoading(false); }
  }, []);
  useEffect(() => { void reload(); }, [reload]);

  const kinds = useMemo(() => [...new Set((data ?? []).map((p) => p.entity))], [data]);
  const shown = useMemo(() => {
    const needle = q.trim().toLowerCase();
    return (data ?? []).filter((p) => (!kind || p.entity === kind)
      && (!needle || `${p.name} ${p.label ?? ''}`.toLowerCase().includes(needle)));
  }, [data, kind, q]);

  const open = async (id: string) => {
    setOpenError('');
    try {
      const { url } = await signViewUrl(id);
      window.open(url, '_blank', 'noopener');
    } catch (e) {
      setOpenError(refusalText(e));
    }
  };

  return <section className="space-y-4" aria-label={t('الأوراق', 'Papers')}>
    <Heading eyebrow={t('إدارة الأملاك', 'PROPERTY MANAGEMENT')} title={t('الأوراق', 'Papers')}
      text={t('عقود الإيجار والصكوك والمعاينات والصيانة والإيصالات والكشوف من كل ما تراه، الأحدث أولاً.',
        'Leases, deeds, inspections, repairs, receipts and statements from every row you can see, newest first.')}
      onReload={() => void reload()} loading={loading} />
    <Refusal text={error || openError} />
    {!data && !error && <Loading />}
    {data && <Section title={t(`${shown.length} ورقة`, `${shown.length} papers`)} actions={
      <div className="flex flex-wrap items-center gap-2">
        <input className="form-input text-xs" value={q} onChange={(e) => setQ(e.target.value)}
          placeholder={t('ابحث بالاسم أو الوحدة', 'Search by name or unit')} aria-label={t('بحث', 'Search')} />
        <select className="form-input text-xs" value={kind} onChange={(e) => setKind(e.target.value)} aria-label={t('النوع', 'Kind')}>
          <option value="">{t('الكل', 'All')}</option>
          {kinds.map((k) => <option key={k} value={k}>{isAr ? ENTITY[k]?.ar ?? k : ENTITY[k]?.en ?? k}</option>)}
        </select>
      </div>}>
      {shown.length === 0 && <Empty text={data.length === 0 ? t('لا توجد أوراق بعد.', 'No papers yet.') : t('لا شيء يطابق البحث.', 'Nothing matches.')} />}
      <ul className="divide-y divide-[#e3ccb855] text-xs">
        {shown.map((p) => <li key={`${p.entity}:${p.entity_id}:${p.file_id}`} className="flex flex-wrap items-center gap-2 py-2">
          <button type="button" className="min-w-0 flex-1 text-start" onClick={() => void open(p.file_id)}>
            <span className="flex items-center gap-1 font-semibold" dir="auto">{p.name}<ExternalLink size={11} aria-hidden /></span>
            <span className="text-charcoal/60" dir="auto">{isAr ? ENTITY[p.entity]?.ar ?? p.entity : ENTITY[p.entity]?.en ?? p.entity}{p.label ? ` · ${p.label}` : ''}</span>
          </button>
          <Pill tone={p.reach === 'named' ? 'bad' : p.reach === 'staff' ? 'quiet' : 'good'} text={reachLabel(p.reach, isAr)} />
          <span className="text-charcoal/50">{new Date(p.added_at).toLocaleDateString(isAr ? 'ar-SA' : 'en-GB', { timeZone: 'Asia/Riyadh' })}</span>
        </li>)}
      </ul>
    </Section>}
  </section>;
}
