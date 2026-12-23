// Products: every product with its parts, where each stands now, who leads it, and how many goals are at each step.
import { useState } from 'react';
import { PageTop } from '@/components/ui/standard/PageTop';
import { StatusChip } from '@/components/ui/standard/Chips';
import { useNarrowScreen } from '@/components/ui/standard/responsive';
import { MANAGE, STEPS, type ProductRow } from '../../../data/products';
import { Card, PageState, Row, Rows, useArea, useMay, useOne, useWords } from './parts';
import { ProductForm } from './forms';
import { goalsWords, nameOf, stepWords } from './words';
import type { HqRoute } from '../routes';

export default function ProductsPage() {
  const { navigate } = useArea();
  const { t, language } = useWords();
  const may = useMay();
  const phone = useNarrowScreen();
  const [away, setAway] = useState(false);
  const [state, reload] = useOne<ProductRow[]>('products', { archived: away });
  const [adding, setAdding] = useState(false);
  const top = <PageTop title={t('المنتجات', 'Products')} phone={phone}
    help={{ topic: t('المنتجات', 'Products'), content: t('كل منتج نبنيه وأجزاؤه. لكل منتج مدير يقرر ما نبنيه ولماذا، ومسؤول تقني يقرر كيف نبنيه. ومسؤولا الجزء هما مسؤولا المنتج الذي يتبعه، ما لم يُحدد غيرهما.', 'Every product we build and its parts. Each has a product manager who decides what and why, and a technical lead who decides how. A part follows the product above it unless someone else is chosen.') }}
    primary={may(MANAGE) ? { label: t('منتج جديد', 'New product'), onClick: () => setAdding(true) } : undefined}
    menu={[{ key: 'away', label: away ? t('إخفاء المنتجات المؤرشفة', 'Hide products put away') : t('إظهار المنتجات المؤرشفة', 'Show products put away'), onClick: () => setAway(!away) }]} />;
  const open = (id: string): HqRoute => ({ name: 'product', id });
  return (
    <div className="mx-auto flex w-full max-w-[1500px] flex-col gap-4">
      {top}
      {state.kind !== 'ready' ? <PageState state={state} onRetry={reload} variant="cards" /> : (
        <div className="grid items-start gap-4 lg:grid-cols-2">
          {state.data.filter((p) => !p.parentId).map((product) => {
            const parts = state.data.filter((p) => p.parentId === product.id);
            return (
              <Card key={product.id} title={nameOf(product, language)} actions={product.archivedAt ? <StatusChip>{t('مؤرشف', 'Put away')}</StatusChip> : undefined}>
                <Rows label={nameOf(product, language)}>
                  <li><ProductLine product={product} to={open(product.id)} whole /></li>
                  {parts.map((part) => <li key={part.id}><ProductLine product={part} to={open(part.id)} /></li>)}
                </Rows>
              </Card>
            );
          })}
        </div>
      )}
      {adding && <ProductForm onClose={() => setAdding(false)} onSaved={(product) => navigate({ name: 'product', id: product.id })} />}
    </div>
  );
}

function ProductLine({ product, to, whole }: { product: ProductRow; to: HqRoute; whole?: boolean }) {
  const { t, language } = useWords();
  const total = STEPS.reduce((sum, step) => sum + (product.steps[step] ?? 0), 0);
  const steps = STEPS.filter((step) => product.steps[step]).map((step) => `${t(...stepWords[step])}\u00a0${product.steps[step]}`).join(' · ');
  const people = product.manager?.id && product.manager.id === product.lead?.id ? product.manager.name : [product.manager?.name, product.lead?.name].filter(Boolean).join(t('، ', ', '));
  return (
    <Row to={to} title={whole ? t('المنتج كاملاً', 'The whole product') : <bdi>{nameOf(product, language)}</bdi>}
      note={<>{product.now && <span className="line-clamp-2" dir="auto">{product.now}</span>}<span className="block">{[people || t('بلا مسؤول بعد', 'No lead yet'), total ? steps : goalsWords(0, language)].join(' · ')}</span></>}
      end={<>{product.late > 0 && <StatusChip tone="danger">{t(`أهداف متأخرة: ${product.late}`, `${product.late} late`)}</StatusChip>}{product.waiting > 0 && <StatusChip tone="sand">{t(`أهداف تنتظر غيرها: ${product.waiting}`, `${product.waiting} waiting`)}</StatusChip>}</>} />
  );
}
