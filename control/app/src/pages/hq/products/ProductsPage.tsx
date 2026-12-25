// Products at a glance, in one table: status, the two plans, discussions, what is new for the reader, and the last change.
import { useState, type ReactNode } from 'react';
import { Building2, Calculator, Handshake, KeyRound, Layers, Megaphone, Package, type LucideIcon } from 'lucide-react';
import { PageTop } from '@/components/ui/standard/PageTop';
import { StatusChip } from '@/components/ui/standard/Chips';
import { useNarrowScreen } from '@/components/ui/standard/responsive';
import { MANAGE, type PlanType, type ProductRow } from '../../../data/products';
import { PageState, stepTone, useArea, useMay, useOne, useWords, whenWords } from './parts';
import { ProductForm } from './forms';
import { changeWords, docWords, goalsWords, healthWords, lateGoalsWords, nameOf, newMessagesWords, planStateWords, stepWords } from './words';
import { EmptyState } from '@/components/ui/standard/States';
import { HqLink, type HqRoute } from '../routes';

export default function ProductsPage() {
  const { navigate } = useArea();
  const { t } = useWords();
  const may = useMay();
  const phone = useNarrowScreen();
  const [away, setAway] = useState(false);
  const [state, reload] = useOne<ProductRow[]>('products', { archived: away });
  const [adding, setAdding] = useState(false);
  const top = <PageTop title={t('المنتجات', 'Products')} phone={phone}
    help={{ topic: t('المنتجات', 'Products'), content: t('كل منتج نبنيه، وتحته منتجاته الفرعية. الحالة هي أبعد مرحلة وصل إليها هدف ما زلنا نعمل عليه، وسطر المنتج يشمل منتجاته الفرعية. والخطتان هما خطتا المنتج نفسه، فإن لم توجدا ظهر عدد أهدافه التي اعتُمدت خطتها. والرسائل الجديدة هي التي لم تقرأها بعد.', 'Every product we build, with its subproducts under it. The status is the furthest step reached by a goal we are still working on. A product’s row includes its subproducts; its two plans are its own, and without them you see how many of its goals have an agreed plan. New messages are those you have not read.') }}
    primary={may(MANAGE) ? { label: t('منتج جديد', 'New product'), onClick: () => setAdding(true) } : undefined}
    menu={[{ key: 'away', label: away ? t('إخفاء المنتجات المؤرشفة', 'Hide products put away') : t('إظهار المنتجات المؤرشفة', 'Show products put away'), onClick: () => setAway(!away) }]} />;
  const rows = state.kind === 'ready' ? state.data : [];
  const tops = rows.filter((p) => !p.parentId);
  return (
    <div className="mx-auto flex w-full max-w-[1500px] flex-col gap-4">
      {top}
      {state.kind !== 'ready' ? <PageState state={state} onRetry={reload} variant="cards" /> : tops.length === 0 ? (
        <EmptyState message={t('لا توجد منتجات بعد', 'No products yet')} action={may(MANAGE) ? { label: t('منتج جديد', 'New product'), onClick: () => setAdding(true) } : undefined} />
      ) : (
        <ProductTable rows={rows} />
      )}
      {adding && <ProductForm onClose={() => setAdding(false)} onSaved={(product) => navigate({ name: 'product', id: product.id })} />}
    </div>
  );
}

/** One table for everything: a product's row, then its subproducts under it. Too narrow for columns, each row is a card. */
function ProductTable({ rows }: { rows: ProductRow[] }) {
  const { t } = useWords();
  return (
    <div className="pr-glance">
      <div className="pr-glance__table" role="table" aria-label={t('المنتجات', 'Products')}>
        <div role="rowgroup" className="pr-glance__head">
          <div role="row" className="pr-glance__row">
            {[t('المنتج', 'Product'), t('الحالة', 'Status'), t('خطة العمل', 'Business plan'), t('الخطة التقنية', 'Technical plan'), t('النقاشات', 'Discussions'), t('إشارات إليك', 'Mentions you'), t('آخر تحديث', 'Last update')]
              .map((label) => <span key={label} role="columnheader">{label}</span>)}
          </div>
        </div>
        {awayLast(rows.filter((p) => !p.parentId)).map((product) => (
          <div key={product.id} role="rowgroup" className="pr-glance__group">
            <GlanceRow product={product} />
            {awayLast(rows.filter((p) => p.parentId === product.id)).map((part) => <GlanceRow key={part.id} product={part} />)}
          </div>
        ))}
      </div>
    </div>
  );
}

function GlanceRow({ product }: { product: ProductRow }) {
  const { navigate } = useArea();
  const { t, language } = useWords();
  const Icon = iconOf(product.nameEn);
  const { glance } = product;
  const name = nameOf(product, language);
  const none = <span aria-hidden="true">—</span>;
  const cell = (label: string, body: ReactNode, empty = false) => <span role="cell" className={`pr-glance__cell ${empty ? 'pr-glance__cell--empty' : ''}`}><span className="pr-glance__label">{label}</span>{body}</span>;
  // Without a plan of its own: how many goals under it have an agreed one.
  const goalPlans = (of?: { agreed: number; waiting: number; of: number }) => (of?.agreed ? t(`معتمدة في ${of.agreed} من ${goalsOf(of.of)}`, `Agreed for ${of.agreed} of ${goalsWords(of.of, 'en')}`)
    : of?.waiting ? t('لم تُعتمد بعد', 'Not agreed') : t('لا توجد', 'None'));
  const mention: HqRoute = glance?.mentions === 1 && glance.mention?.discussionId ? { name: 'discussion', id: glance.mention.discussionId, message: glance.mention.messageId ?? undefined }
    : glance?.mentions === 1 && glance.mention?.docId ? { name: 'doc', id: glance.mention.docId } : { name: 'turn' };
  const plan = (type: PlanType) => {
    const it = glance?.plans[type];
    return cell(t(...docWords[type]), it
      ? <HqLink to={{ name: 'doc', id: it.id }} navigate={navigate} className="pr-glance__link" label={`${t(...docWords[type])}: ${name}${t('، ', ', ')}${t(...planStateWords[it.state])}`}><StatusChip tone={it.state === 'agreed' ? 'success' : 'sand'}>{t(...planStateWords[it.state])}</StatusChip></HqLink>
      : <span className="pr-glance__none">{glance ? goalPlans(glance.planned?.[type]) : none}</span>);
  };
  return (
    <div role="row" className={`pr-glance__row ${product.parentId ? 'pr-glance__row--part' : 'pr-glance__row--product'} ${product.archivedAt ? 'pr-glance__row--away' : ''}`}>
      <span role="cell" className="pr-glance__name">
        {!product.parentId && <span className="pr-glance__icon" aria-hidden="true"><Icon size={20} /></span>}
        <HqLink to={{ name: 'product', id: product.id }} navigate={navigate} className="pr-glance__open"><bdi>{name}</bdi></HqLink>
        {product.archivedAt && <span className="pr-glance__none">{t('مؤرشف', 'Put away')}</span>}
      </span>
      <span role="cell" className="pr-glance__cell pr-glance__status">
        {!glance ? none : glance.status === 'none' ? <span className="pr-glance__none">{t('بلا أهداف', 'No goals yet')}</span>
          : <StatusChip tone={glance.status === 'paused' ? 'quiet' : stepTone(glance.status)}>{t(...(glance.status === 'paused' ? healthWords.paused : stepWords[glance.status]))}</StatusChip>}
        {!!glance?.live && glance.status !== 'live' && <span className="pr-glance__none">{t(liveAr(glance.live), `${goalsWords(glance.live, 'en')} live`)}</span>}
        {!!glance?.stuck && <StatusChip tone="danger">{t('متوقف', 'Stuck')}</StatusChip>}
        {!!glance?.late && <StatusChip tone="danger">{lateGoalsWords(glance.late, language)}</StatusChip>}
      </span>
      {plan('business')}
      {plan('technical')}
      {cell(t('النقاشات', 'Discussions'), glance && glance.talks > 0
        ? <HqLink to={{ name: 'product', id: product.id, tab: 'discussions' }} navigate={navigate} className="pr-glance__link" label={`${t('النقاشات', 'Discussions')}: ${name}${t('، ', ', ')}${glance.talks}${glance.unread ? `${t('، ', ', ')}${newMessagesWords(glance.unread, language)}` : ''}`}>
          <strong>{glance.talks}</strong>{glance.unread > 0 && <StatusChip tone="sand">{newMessagesWords(glance.unread, language)}</StatusChip>}</HqLink>
        : <span className="pr-glance__none">{glance ? 0 : none}</span>)}
      {cell(t('إشارات إليك', 'Mentions you'), glance && glance.mentions > 0
        ? <HqLink to={mention} navigate={navigate} className="pr-glance__link" label={`${t('إشارات إليك', 'Mentions you')}: ${name}${t('، ', ', ')}${glance.mentions}`}><StatusChip tone="sand">{String(glance.mentions)}</StatusChip></HqLink>
        : <span className="pr-glance__none">{glance ? 0 : none}</span>, !glance?.mentions)}
      {cell(t('آخر تحديث', 'Last update'), glance?.last
        ? <span className="pr-glance__when"><span>{whenWords(glance.last.at, language, new Date(), true)}</span><small>{t(...changeWords[glance.last.what])}</small></span>
        : none)}
    </div>
  );
}

/** «من 3 أهداف»: the counted word after a preposition. */
const goalsOf = (n: number) => (n === 1 ? 'هدف واحد' : n === 2 ? 'هدفين' : goalsWords(n, 'ar'));
/** The goals already out, beside a status that is about the rest. */
const liveAr = (n: number) => (n === 1 ? 'أُطلق هدف' : n === 2 ? 'أُطلق هدفان' : `${n <= 10 ? 'أُطلقت' : 'أُطلق'} ${goalsWords(n, 'ar')}`);
const awayLast = (rows: ProductRow[]) => [...rows].sort((a, b) => Number(Boolean(a.archivedAt)) - Number(Boolean(b.archivedAt)));
const ICONS: [RegExp, LucideIcon][] = [[/market/i, Megaphone], [/sales/i, Handshake], [/property/i, KeyRound], [/project|inventory/i, Building2], [/platform/i, Layers], [/account|financ/i, Calculator]];
const iconOf = (name: string): LucideIcon => ICONS.find(([word]) => word.test(name))?.[1] ?? Package;
