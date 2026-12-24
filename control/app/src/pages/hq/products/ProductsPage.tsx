// Products at a glance: each product and its parts, how many of its goals are live, and what is late. The rest is inside each one.
import { useState } from 'react';
import { Building2, Calculator, Handshake, KeyRound, Layers, Megaphone, Package, type LucideIcon } from 'lucide-react';
import { PageTop } from '@/components/ui/standard/PageTop';
import { StatusChip } from '@/components/ui/standard/Chips';
import { useNarrowScreen } from '@/components/ui/standard/responsive';
import { MANAGE, STEPS, type ProductRow } from '../../../data/products';
import { PageState, useArea, useMay, useOne, useWords } from './parts';
import { ProductForm } from './forms';
import { goalsWords, lateGoalsWords, nameOf } from './words';
import { EmptyState } from '@/components/ui/standard/States';
import { HqLink } from '../routes';

export default function ProductsPage() {
  const { navigate } = useArea();
  const { t } = useWords();
  const may = useMay();
  const phone = useNarrowScreen();
  const [away, setAway] = useState(false);
  const [state, reload] = useOne<ProductRow[]>('products', { archived: away });
  const [adding, setAdding] = useState(false);
  const top = <PageTop title={t('المنتجات', 'Products')} phone={phone}
    help={{ topic: t('المنتجات', 'Products'), content: t('كل منتج نبنيه وأجزاؤه. لكل منتج مدير يقرر ما نبنيه ولماذا، ومسؤول تقني يقرر كيف نبنيه. ومسؤولا الجزء هما مسؤولا المنتج الذي يتبعه، ما لم يُحدد غيرهما.', 'Every product we build and its parts. Each has a product manager who decides what and why, and a technical lead who decides how. A part follows the product above it unless someone else is chosen.') }}
    primary={may(MANAGE) ? { label: t('منتج جديد', 'New product'), onClick: () => setAdding(true) } : undefined}
    menu={[{ key: 'away', label: away ? t('إخفاء المنتجات المؤرشفة', 'Hide products put away') : t('إظهار المنتجات المؤرشفة', 'Show products put away'), onClick: () => setAway(!away) }]} />;
  const rows = state.kind === 'ready' ? state.data : [];
  const tops = awayLast(rows.filter((p) => !p.parentId));
  return (
    <div className="mx-auto flex w-full max-w-[1500px] flex-col gap-4">
      {top}
      {state.kind !== 'ready' ? <PageState state={state} onRetry={reload} variant="cards" /> : tops.length === 0 ? (
        <EmptyState message={t('لا توجد منتجات بعد', 'No products yet')} action={may(MANAGE) ? { label: t('منتج جديد', 'New product'), onClick: () => setAdding(true) } : undefined} />
      ) : (
        <div className="flex flex-col gap-3">
          {tops.map((product) => <ProductBand key={product.id} product={product} parts={awayLast(rows.filter((p) => p.parentId === product.id))} />)}
        </div>
      )}
      {adding && <ProductForm onClose={() => setAdding(false)} onSaved={(product) => navigate({ name: 'product', id: product.id })} />}
    </div>
  );
}

/** A product and its parts in one band: the product opens from the coloured side, each part from its own name. */
function ProductBand({ product, parts }: { product: ProductRow; parts: ProductRow[] }) {
  const { navigate } = useArea();
  const { t, language } = useWords();
  const Icon = iconOf(product.nameEn);
  const all = [product, ...parts];
  const total = all.reduce((sum, row) => sum + goalsOf(row), 0);
  const live = all.reduce((sum, row) => sum + (row.steps.live ?? 0), 0);
  const name = nameOf(product, language);
  return (
    <section className={`pr-band ${parts.length ? '' : 'pr-band--whole'} ${product.archivedAt ? 'pr-band--away' : ''}`} aria-labelledby={`product-${product.id}`}>
      <HqLink to={{ name: 'product', id: product.id }} navigate={navigate} className="pr-band__side">
        <span className="pr-band__icon" aria-hidden="true"><Icon size={22} /></span>
        <span className="pr-band__words">
          <h2 id={`product-${product.id}`} className="pr-band__name"><bdi>{name}</bdi></h2>
          <span className="pr-band__note">
            <span>{product.archivedAt ? t('مؤرشف', 'Put away') : goalsWords(total, language)}{!product.archivedAt && live > 0 && t(total === 1 ? ' · أُطلق' : ` · أُطلق منها ${live}`, ` · ${live} live`)}</span>
            <Late count={product.late} />
          </span>
          {live > 0 && <span className="pr-band__track" aria-hidden="true"><span style={{ width: `${(live / total) * 100}%` }} /></span>}
        </span>
      </HqLink>
      {parts.length > 0 && (
        <ul className="pr-band__parts" aria-label={t(`أجزاء ${name}`, `Parts of ${name}`)} style={{ ['--pr-across' as string]: across(parts.length) }}>
          {parts.map((part) => (
            <li key={part.id}>
              <HqLink to={{ name: 'product', id: part.id }} navigate={navigate} className={`pr-part ${part.archivedAt ? 'pr-part--away' : ''}`}>
                <span className="pr-part__name"><bdi>{nameOf(part, language)}</bdi></span>
                {part.late > 0 ? <Late count={part.late} /> : (part.archivedAt || goalsOf(part) > 0) && <span className="pr-part__note">{part.archivedAt ? t('مؤرشف', 'Put away') : goalsWords(goalsOf(part), language)}</span>}
              </HqLink>
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}

function Late({ count }: { count: number }) {
  const { language } = useWords();
  return count > 0 ? <StatusChip tone="danger">{lateGoalsWords(count, language)}</StatusChip> : null;
}

const awayLast = (rows: ProductRow[]) => [...rows].sort((a, b) => Number(Boolean(a.archivedAt)) - Number(Boolean(b.archivedAt)));
const goalsOf = (row: ProductRow) => STEPS.reduce((sum, step) => sum + (row.steps[step] ?? 0), 0);
/** How many parts stand side by side on a computer, so that the rows fill the band. */
const across = (n: number) => (n === 2 || n === 4 ? 2 : Math.min(n, 3));
const ICONS: [RegExp, LucideIcon][] = [[/market/i, Megaphone], [/sales/i, Handshake], [/property/i, KeyRound], [/project|inventory/i, Building2], [/platform/i, Layers], [/account|financ/i, Calculator]];
const iconOf = (name: string): LucideIcon => ICONS.find(([word]) => word.test(name))?.[1] ?? Package;
