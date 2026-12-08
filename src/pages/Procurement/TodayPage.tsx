/**
 * Procurement → «اليوم»: what waits for the signed-in person (app_proc_today), each line a way into its section.
 * Counts come from the database; nothing here adds them up.
 *
 * On the design standard (L6): the page title, then the notices, then the counters as rows that each open their
 * section (L6.2), the ones waiting on the person's decision or held first (L6.1), then the orders not issued yet and
 * the person's own requests. The five states are ScreenState's (S1–S3); access is the route guard's (S4).
 */
import { Link } from 'react-router-dom';
import { Button } from '@/components/ui/standard/Button';
import { Num } from '@/components/ui/standard/Num';
import { PageTop } from '@/components/ui/standard/PageTop';
import { EmptyState, ScreenState, type ScreenStatus } from '@/components/ui/standard/States';
import { backIcon, icons } from '@/components/ui/standard/icons';
import { useNarrowScreen } from '@/components/ui/standard/responsive';
import { BLOCKERS, REQUEST_STAGE, supplierName, word } from '@/lib/procurement/labels';
import { Card, Chip, Code, LoadFailure, Note, OffNote, useProcData, useProcWords } from './standardParts';

type Tile = { n: number; ar: string; en: string; to: string; waiting?: boolean };

/** A counter row: what it counts, the number, and the way into its section (L6.2, A2: a real link). */
function TileLink({ tile }: { tile: Tile }) {
  const { t, dir } = useProcWords();
  // Forward is the other way from back: ← in right-to-left, → in left-to-right (B5.4).
  const Forward = backIcon(dir === 'rtl' ? 'ltr' : 'rtl');
  return <Link className={`proc-std-tile${tile.waiting ? ' proc-std-tile--waiting' : ''}`} to={`/procurement/${tile.to}`}>
    <span className="proc-std-tile__label">{t(tile.ar, tile.en)}</span>
    <Chip tone={tile.waiting ? 'sand' : 'quiet'}><Num>{tile.n}</Num></Chip>
    <span className="proc-std-tile__go" aria-hidden="true"><Forward /></span>
  </Link>;
}

export default function TodayPage() {
  const { t, isAr, dir } = useProcWords();
  const narrow = useNarrowScreen();
  const loaded = useProcData((api) => api.today(), []);
  const data = loaded.data;
  const all: Tile[] = data ? [
    { n: data.to_approve.requests, ar: 'طلبات بانتظار اعتمادك', en: 'Requests waiting for your approval', to: 'approvals', waiting: true },
    { n: data.to_approve.awards, ar: 'ترسيات بانتظار اعتمادك', en: 'Awards waiting for your approval', to: 'approvals', waiting: true },
    { n: data.to_approve.variations, ar: 'تغييرات مسعّرة بانتظار اعتمادك', en: 'Priced changes waiting for your approval', to: 'approvals', waiting: true },
    { n: data.incoming_repairs, ar: 'صيانة على حساب الشركة من إدارة الأملاك', en: 'Company-paid repairs from Property management', to: 'requests', waiting: true },
    { n: data.repair_updates_waiting, ar: 'تحديثات لم تصل لإدارة الأملاك', en: 'Updates Property management has not had yet', to: 'requests', waiting: true },
    { n: data.ready_to_package, ar: 'طلبات معتمدة بانتظار حزمة', en: 'Approved requests waiting for a package', to: 'packages' },
    { n: data.deliveries_open, ar: 'أوامر صادرة بانتظار الاستلام', en: 'Issued orders waiting for delivery', to: 'orders' },
    { n: data.held_lines, ar: 'كميات محجوزة في الاستلام', en: 'Quantities held at receiving', to: 'orders', waiting: true },
    { n: data.draft_receipts, ar: 'استلامات مسودة لم تُعتمد', en: 'Draft receipts not finalised', to: 'orders' },
  ].filter((x) => x.n > 0) : [];
  // L6.1: what waits on the person's decision, or is held, comes first; the order within each part stays.
  const tiles = [...all.filter((x) => x.waiting), ...all.filter((x) => !x.waiting)];
  const mine = data ? Object.entries(data.my_requests).filter(([, n]) => (n ?? 0) > 0) : [];
  const nothing = Boolean(data) && tiles.length === 0 && data!.orders_waiting.length === 0 && mine.length === 0;
  const status: ScreenStatus = !data ? (loaded.error ? 'failed' : 'loading') : 'ready';
  const Forward = backIcon(dir === 'rtl' ? 'ltr' : 'rtl');

  return <div className="proc-std" dir={dir} aria-label={t('اليوم', 'Today')}>
    <PageTop title={t('اليوم', 'Today')} help={{topic:t('اليوم', 'Today'),content:<p>{t('ما ينتظرك في المشتريات.', 'What waits for you in Procurement.')}</p>}} phone={narrow} />
    <ScreenState status={status}
      loading={{ variant: 'cards', label: t('جارٍ تحميل ما ينتظرك', 'Loading what waits for you') }}
      failed={{ message: loaded.error || t('لم نتمكن من تحميل ما ينتظرك. لم يتغير شيء. اضغط «إعادة المحاولة».', 'We could not load what waits for you. Nothing changed. Press “Try again”.'), onRetry: loaded.retry, attempt: loaded.attempt }}>
      {data && <div className="proc-std-stack">
        <div className="proc-std-row">
          <Button tone="quiet" icon={<icons.retry />} busy={loaded.loading} onClick={() => void loaded.reload()}>{t('تحديث', 'Refresh')}</Button>
        </div>
        <LoadFailure loaded={loaded} />
        <OffNote on={data.workspaces.procurement} />
        {!data.workspaces.finance && <Note tone="warn">{t('المالية متوقفة أو لم تُجهَّز بعد: يُسجّل زميل لديه صلاحية إصدار الأوامر إثبات التمويل مع تاريخه.', 'Finance is off or not set up yet: a colleague with order-issue permission records dated funding evidence.')}</Note>}
        {!data.workspaces.legal && <Note tone="warn">{t('الشؤون القانونية متوقفة أو لم تُجهَّز بعد: يُسجّل زميل لديه صلاحية إصدار الأوامر إثبات الإجازة مع تاريخه.', 'Legal is off or not set up yet: a colleague with order-issue permission records dated clearance evidence.')}</Note>}
        {/* S1/W6: what will appear here; there is no first action to offer from an empty home. */}
        {nothing && <EmptyState icon={icons.done} message={t('لا شيء ينتظرك الآن. سيظهر هنا ما يحتاج إلى اعتمادك أو استلامك.', 'Nothing waits for you now. What needs your approval or your receipt will appear here.')} />}
        {tiles.length > 0 && <ul className="proc-std-tiles proc-std-tiles--grid" aria-label={t('ما ينتظرك', 'What waits for you')}>
          {tiles.map((x) => <li key={x.en}><TileLink tile={x} /></li>)}
        </ul>}
        {data.orders_waiting.length > 0 && <Card id="proc-today-orders" title={t('أوامر لم تصدر بعد', 'Orders not issued yet')}>
          <ul className="proc-std-tiles">{data.orders_waiting.map((o) => <li key={o.id}>
            {/* PR-BW-6: each row opens its own order (OrdersPage reads proc-open-x-order). */}
            <Link className="proc-std-tile proc-std-tile--order" to={`/procurement/orders?proc-open-x-order=${encodeURIComponent(o.id)}`}>
              <span className="proc-std-tile__label">
                {/* PR-UI-3: the line follows the page's direction; only the code inside it is kept left to right. */}
                <span><Code className="proc-std-strong">{o.number}</Code></span>
                <span>{supplierName(o.supplier, isAr)} · <Code>{`v${o.version}`}</Code></span>
                {o.blockers.length > 0 && <span className="proc-std-row">{o.blockers.map((b) => <Chip key={b} tone="sand">{word(BLOCKERS, b, isAr)}</Chip>)}</span>}
              </span>
              <span className="proc-std-tile__go" aria-hidden="true"><Forward /></span>
            </Link>
          </li>)}</ul>
        </Card>}
        {mine.length > 0 && <Card id="proc-today-mine" title={t('طلباتي', 'My requests')}>
          <div className="proc-std-row">{mine.map(([stage, n]) => <Chip key={stage} tone="sand">{word(REQUEST_STAGE, stage, isAr)}: <Num>{n}</Num></Chip>)}</div>
        </Card>}
      </div>}
    </ScreenState>
  </div>;
}
