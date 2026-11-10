/**
 * Procurement → «اليوم»: what waits for the signed-in person (app_proc_today), each line a way
 * into its section. Counts come from the database; nothing here adds them up.
 */
import { useNavigate } from 'react-router-dom';
import { BLOCKERS, REQUEST_STAGE, supplierName, word } from '@/lib/procurement/labels';
import { Empty, Heading, Loading, Note, OffBanner, Pill, Refusal, Section, useIsAr, useProcLoad, useT } from './parts';

export default function TodayPage() {
  const t = useT();
  const isAr = useIsAr();
  const navigate = useNavigate();
  const { data, error, loading, reload } = useProcLoad((api) => api.today(), []);
  type Tile = { n: number; ar: string; en: string; to: string; tone?: 'warn' | 'info' };
  const tiles: Tile[] = data ? ([
    { n: data.to_approve.requests, ar: 'طلبات بانتظار اعتمادك', en: 'Requests waiting for your approval', to: 'approvals', tone: 'warn' },
    { n: data.to_approve.awards, ar: 'ترسيات بانتظار اعتمادك', en: 'Awards waiting for your approval', to: 'approvals', tone: 'warn' },
    { n: data.to_approve.variations, ar: 'تغييرات مسعّرة بانتظار اعتمادك', en: 'Priced changes waiting for your approval', to: 'approvals', tone: 'warn' },
    { n: data.incoming_repairs, ar: 'صيانة على حساب الشركة من إدارة الأملاك', en: 'Company-paid repairs from Property management', to: 'requests', tone: 'warn' },
    { n: data.repair_updates_waiting, ar: 'تحديثات لم تصل لإدارة الأملاك', en: 'Updates Property management has not had yet', to: 'requests', tone: 'warn' },
    { n: data.ready_to_package, ar: 'طلبات معتمدة بانتظار حزمة', en: 'Approved requests waiting for a package', to: 'packages' },
    { n: data.deliveries_open, ar: 'أوامر صادرة بانتظار الاستلام', en: 'Issued orders waiting for delivery', to: 'orders' },
    { n: data.held_lines, ar: 'كميات محجوزة في الاستلام', en: 'Quantities held at receiving', to: 'orders', tone: 'warn' },
    { n: data.draft_receipts, ar: 'استلامات مسودة لم تُعتمد', en: 'Draft receipts not finalised', to: 'orders' },
  ] as Tile[]).filter((x) => x.n > 0) : [];
  const mine = data ? Object.entries(data.my_requests).filter(([, n]) => (n ?? 0) > 0) : [];
  return <section className="space-y-4" aria-label={t('اليوم', 'Today')}>
    <Heading title={t('اليوم', 'Today')} text={t('ما ينتظرك في المشتريات.', 'What waits for you in Procurement.')} onReload={() => void reload()} loading={loading} />
    <Refusal text={error} />
    {!data && !error && <Loading />}
    {data && <>
      <OffBanner on={data.workspaces.procurement} />
      {!data.workspaces.finance && <Note tone="warn">{t('المالية متوقفة أو لم تُجهَّز بعد: يُسجّل زميل لديه صلاحية إصدار الأوامر إثبات التمويل مع تاريخه.', 'Finance is off or not set up yet: a colleague with order-issue permission records dated funding evidence.')}</Note>}
      {!data.workspaces.legal && <Note tone="warn">{t('الشؤون القانونية متوقفة أو لم تُجهَّز بعد: يُسجّل زميل لديه صلاحية إصدار الأوامر إثبات الإجازة مع تاريخه.', 'Legal is off or not set up yet: a colleague with order-issue permission records dated clearance evidence.')}</Note>}
      {tiles.length === 0 && data.orders_waiting.length === 0 && mine.length === 0 && <Empty text={t('لا شيء ينتظرك الآن.', 'Nothing waits for you now.')} />}
      {tiles.length > 0 && <ul className="grid gap-2 sm:grid-cols-2 lg:grid-cols-3">{tiles.map((x) => <li key={x.en}>
        <button type="button" className="flex w-full items-center justify-between gap-3 rounded-xl border border-[#e3ccb866] bg-white p-3 text-start text-sm" onClick={() => navigate(`/procurement/${x.to}`)}>
          <span>{isAr ? x.ar : x.en}</span><Pill tone={x.tone ?? 'info'} text={String(x.n)} />
        </button></li>)}</ul>}
      {data.orders_waiting.length > 0 && <Section title={t('أوامر لم تصدر بعد', 'Orders not issued yet')}>
        <ul className="space-y-2 text-sm">{data.orders_waiting.map((o) => <li key={o.id} className="flex flex-wrap items-center gap-2">
          <button type="button" className="font-semibold text-[#6B4226] underline" onClick={() => navigate('/procurement/orders')}>{o.number}</button>
          <span className="text-xs">{supplierName(o.supplier, isAr)} · v{o.version}</span>
          {o.blockers.map((b) => <Pill key={b} tone={b === 'awaiting_file' ? 'info' : 'warn'} text={word(BLOCKERS, b, isAr)} />)}
        </li>)}</ul>
      </Section>}
      {mine.length > 0 && <Section title={t('طلباتي', 'My requests')}>
        <div className="flex flex-wrap gap-2">{mine.map(([stage, n]) => <Pill key={stage} tone="info" text={`${word(REQUEST_STAGE, stage, isAr)}: ${n}`} />)}</div>
      </Section>}
    </>}
  </section>;
}
