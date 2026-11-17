// HQ price list: every workspace, each AI feature within its workspace, and each separate product. All prices start empty.
// An item that feeds a company wallet service has its monthly price charged from each client's wallet; the rest are
// contract prices only.
import { Tags, Wallet } from 'lucide-react';
import { useState } from 'react';
import {
  firstOfNextMonth, firstOfNextYear, loadCatalogue, nextMonthStarts, riyadhToday, setPrice, type HqCatalogueItem, type HqSource, type Period,
} from '../../data/hq';
import { formatDay, formatSar, parseAmount, parseDay, useHqText } from '../../hqI18n';
import type { Language } from '../../i18n';
import { useCan } from './access';
import { Busy, Chip, Choices, Empty, Loaded, Notice, PageTitle, TextField, card, mainButton, outlineButton, quietButton, quietTextStyle, refusalMessage, useLoad } from './ui';

const periods: Period[] = ['year', 'month', 'once'];
const walletPeriods: Period[] = ['month'];
type Starts = 'today' | 'nextMonth' | 'nextYear' | 'other';

export default function PricesPage({ source }: { source: HqSource }) {
  const { t, language } = useHqText();
  const [state, reload, replace] = useLoad(() => loadCatalogue(source), [source]);
  const refresh = async () => replace(await loadCatalogue(source));
  return (
    <>
      <PageTitle title={t('pricesTitle')} hint={t('pricesHint')} />
      <p className="mt-2 text-base leading-7 text-brand-earth">{t('contractDefault')} {t('contractStarts')}</p>
      <div className="mt-6" aria-live="polite">
        <Loaded state={state} onRetry={reload}>
          {(items) => items.length === 0
            ? <Empty title={t('pricesNone')} hint={t('pricesNoneHint')} icon={<Tags aria-hidden="true" className="mx-auto text-brand-copper" size={24} strokeWidth={2} />} />
            : <Catalogue items={items} source={source} language={language} onChanged={refresh} />}
        </Loaded>
      </div>
    </>
  );
}

function Catalogue({ items, source, language, onChanged }: { items: HqCatalogueItem[]; source: HqSource; language: Language; onChanged: () => Promise<void> }) {
  const { t } = useHqText();
  const workspaces = items.filter((item) => item.kind === 'workspace');
  const features = items.filter((item) => item.kind === 'ai_feature');
  const products = items.filter((item) => item.kind === 'product');
  const orphans = features.filter((feature) => !workspaces.some((workspace) => workspace.item === feature.workspace));
  const row = (item: HqCatalogueItem, nested = false) => <PriceRow key={item.item} item={item} source={source} language={language} onChanged={onChanged} nested={nested} />;
  return (
    <div className="space-y-8">
      <section>
        <h2 className="mb-3 text-xl font-bold">{t('workspaces')}</h2>
        <div className="space-y-4">
          {workspaces.map((workspace) => {
            const own = features.filter((feature) => feature.workspace === workspace.item);
            return (
              <article key={workspace.item} className={card}>
                {row(workspace)}
                {own.length > 0 && (
                  <div className="border-t border-brand-earth/10 bg-brand-cream/60 px-4 pb-2 pt-3 sm:ps-10">
                    <p className="text-sm font-bold text-brand-earth">{t('aiFeaturesIn')}</p>
                    <ul>{own.map((feature) => <li key={feature.item} className="border-t border-brand-earth/10 first:border-t-0">{row(feature, true)}</li>)}</ul>
                  </div>
                )}
              </article>
            );
          })}
          {orphans.length > 0 && <article className={card}><ul>{orphans.map((feature) => <li key={feature.item} className="border-t border-brand-earth/10 first:border-t-0">{row(feature)}</li>)}</ul></article>}
        </div>
      </section>
      {products.length > 0 && (
        <section>
          <h2 className="mb-3 text-xl font-bold">{t('products')}</h2>
          {products.some((product) => product.walletService) && <p className="mb-3 text-base leading-7 text-brand-earth">{t('walletChargedHint')}</p>}
          <article className={card}><ul>{products.map((product) => <li key={product.item} className="border-t border-brand-earth/10 first:border-t-0">{row(product)}</li>)}</ul></article>
        </section>
      )}
    </div>
  );
}

function PriceRow({ item, source, language, onChanged, nested }: {
  item: HqCatalogueItem; source: HqSource; language: Language; onChanged: () => Promise<void>; nested: boolean;
}) {
  const { t } = useHqText();
  const canManage = useCan('hq.prices.manage');
  const [editing, setEditing] = useState(false);
  const [saved, setSaved] = useState(false);
  const name = language === 'ar' ? item.nameAr : item.nameEn;
  const wallet = Boolean(item.walletService);
  return (
    <div className={nested ? 'py-3' : 'p-4'}>
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div className="min-w-0">
          <p className={`${nested ? 'text-base' : 'text-lg'} font-bold leading-7`}>{name}</p>
          <div className="mt-1 flex flex-wrap gap-2">
            <Chip>{t(`sale.${item.sale}` as const)}</Chip>
            {wallet && <Chip><Wallet aria-hidden="true" className="text-brand-copper" size={16} strokeWidth={2} />{t('walletChip')}</Chip>}
          </div>
        </div>
        <div className="flex flex-wrap items-center gap-x-6 gap-y-2">
          <dl className="flex flex-wrap gap-x-6 gap-y-1 text-base">
            {(wallet ? walletPeriods : periods).map((period) => (
              <div key={period} className="flex gap-2">
                <dt className="text-brand-earth">{t(`period.${period}`)}:</dt>
                <dd>{item.prices[period] === null || item.prices[period] === undefined ? <span style={quietTextStyle}>{t(wallet ? 'walletNotSet' : 'notSet')}</span> : <strong><bdi>{formatSar(item.prices[period], language)}</bdi></strong>}</dd>
              </div>
            ))}
          </dl>
          {canManage && !editing && <button type="button" className={outlineButton} onClick={() => { setEditing(true); setSaved(false); }}>{t('editPrice')}</button>}
        </div>
      </div>
      {item.upcoming.length > 0 && (
        <ul className="mt-2 space-y-1 text-sm leading-6" style={quietTextStyle}>
          {item.upcoming.map((next) => (
            <li key={`${next.period}-${next.from}`}>
              {t('upcoming')}: {t(`period.${next.period}`)} {next.amountSar === null ? t('notSet') : <bdi>{formatSar(next.amountSar, language)}</bdi>} {t('fromDate')} <bdi>{formatDay(next.from, language)}</bdi>
            </li>
          ))}
        </ul>
      )}
      {saved && !editing && <div className="mt-3"><Notice tone="success">{t('priceSaved')}</Notice></div>}
      {editing && wallet && <WalletPriceForm item={item} source={source} language={language} onCancel={() => setEditing(false)} onSaved={async () => { await onChanged(); setEditing(false); setSaved(true); }} />}
      {editing && !wallet && <PriceForm item={item} source={source} language={language} onCancel={() => setEditing(false)} onSaved={async () => { await onChanged(); setEditing(false); setSaved(true); }} />}
    </div>
  );
}

function PriceForm({ item, source, language, onCancel, onSaved }: {
  item: HqCatalogueItem; source: HqSource; language: Language; onCancel: () => void; onSaved: () => Promise<void>;
}) {
  const { t } = useHqText();
  const [period, setPeriod] = useState<Period>('year');
  const [otherDay, setOtherDay] = useState('');
  const [amount, setAmount] = useState(item.prices.year === null || item.prices.year === undefined ? '' : String(item.prices.year));
  const [starts, setStarts] = useState<Starts>('today');
  const [note, setNote] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const id = `price-${item.item}`;
  const parsed = parseAmount(amount);
  const today = riyadhToday();
  const fromDay = starts === 'today' ? today : starts === 'nextMonth' ? firstOfNextMonth() : starts === 'nextYear' ? firstOfNextYear() : parseDay(otherDay, today);
  const hasPrice = item.prices[period] !== null && item.prices[period] !== undefined || item.upcoming.some((next) => next.period === period && next.amountSar !== null);
  const nothingToSave = parsed === null && !hasPrice;

  function choosePeriod(next: Period) {
    setPeriod(next);
    setAmount(item.prices[next] === null || item.prices[next] === undefined ? '' : String(item.prices[next]));
  }

  async function submit() {
    if (parsed === undefined) { setError(t('amountInvalid')); return; }
    if (!fromDay) { setError(t('dayInvalid')); return; }
    if (nothingToSave) return;
    setBusy(true);
    setError(null);
    try {
      await setPrice(source, item.item, period, parsed, fromDay, note.trim() || null);
      await onSaved();
    } catch (cause) {
      setError(refusalMessage(cause, language));
    } finally {
      setBusy(false);
    }
  }

  return (
    <form className="mt-4 space-y-4 rounded-xl border border-brand-earth/20 bg-brand-cream p-4" onSubmit={(event) => { event.preventDefault(); void submit(); }}>
      <Choices label={t('priceFor')} value={period} onChange={choosePeriod} disabled={busy} options={periods.map((value) => ({ value, label: t(`period.${value}`) }))} />
      <div className="max-w-sm">
        <TextField id={`${id}-amount`} label={t('amountLabel')} hint={hasPrice ? t('amountHint') : undefined} value={amount} onChange={(value) => { setAmount(value); setError(null); }} latinDigits inputMode="decimal" dir="ltr" disabled={busy} invalid={parsed === undefined || Boolean(error)} />
      </div>
      <Choices label={t('startsLabel')} value={starts} onChange={(value) => setStarts(value as Starts)} disabled={busy} options={[
        { value: 'today', label: `${t('startsToday')} (${formatDay(riyadhToday(), language)})` },
        { value: 'nextMonth', label: `${t('startsNextMonth')} (${formatDay(firstOfNextMonth(), language)})` },
        { value: 'nextYear', label: `${t('startsNextYear')} (${formatDay(firstOfNextYear(), language)})` },
        { value: 'other', label: t('startsOther') },
      ]} />
      {starts === 'other' && (
        <div className="max-w-sm">
          <TextField id={`${id}-day`} label={t('dayLabel')} value={otherDay} onChange={(value) => { setOtherDay(value); setError(null); }} latinDigits dir="ltr" inputMode="text" disabled={busy} invalid={Boolean(otherDay) && !fromDay} />
          {fromDay && <p className="mt-2 text-base font-bold">{t('dayChosen')}: <bdi>{formatDay(fromDay, language)}</bdi></p>}
        </div>
      )}
      <TextField id={`${id}-note`} label={t('noteLabel')} value={note} onChange={setNote} disabled={busy} />
      {error && <Notice tone="danger">{error}</Notice>}
      <div className="flex flex-wrap gap-2">
        <button type="submit" className={mainButton} disabled={busy || nothingToSave}><Busy busy={busy}>{busy ? t('saving') : t(parsed === null && hasPrice ? 'clearPrice' : 'savePrice')}</Busy></button>
        <button type="button" className={quietButton} disabled={busy} onClick={onCancel}>{t('cancel')}</button>
      </div>
      {nothingToSave && <p className="text-base text-brand-earth">{t('amountFirst')}</p>}
    </form>
  );
}

/**
 * A wallet item: a monthly price only, starting on the 1st of one of the next twelve months (subscriptions renew on
 * the 1st), and never removed here, because each company would otherwise keep a price HQ no longer shows.
 */
function WalletPriceForm({ item, source, language, onCancel, onSaved }: {
  item: HqCatalogueItem; source: HqSource; language: Language; onCancel: () => void; onSaved: () => Promise<void>;
}) {
  const { t } = useHqText();
  const months = nextMonthStarts(12);
  const [more, setMore] = useState(false);
  const [amount, setAmount] = useState(item.prices.month === null || item.prices.month === undefined ? '' : String(item.prices.month));
  const [from, setFrom] = useState(months[0]!);
  const [note, setNote] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const id = `price-${item.item}`;
  const parsed = parseAmount(amount);

  async function submit() {
    if (parsed === undefined) { setError(t('amountInvalid')); return; }
    if (parsed === null) return;
    setBusy(true);
    setError(null);
    try {
      await setPrice(source, item.item, 'month', parsed, from, note.trim() || null);
      await onSaved();
    } catch (cause) {
      setError(refusalMessage(cause, language));
    } finally {
      setBusy(false);
    }
  }

  return (
    <form className="mt-4 space-y-4 rounded-xl border border-brand-earth/20 bg-brand-cream p-4" onSubmit={(event) => { event.preventDefault(); void submit(); }}>
      <p className="text-base font-bold">{t('priceFor')}: {t('period.month')}</p>
      <div className="max-w-sm">
        <TextField id={`${id}-amount`} label={t('amountLabel')} value={amount} onChange={(value) => { setAmount(value); setError(null); }} latinDigits inputMode="decimal" dir="ltr" disabled={busy} invalid={parsed === undefined || Boolean(error)} />
      </div>
      <div>
        <Choices label={t('startsLabel')} value={from} onChange={(value: string) => {
          if (value === 'more') { setMore(true); return; }
          setFrom(value);
        }} disabled={busy} options={[
          ...months.slice(0, more ? 12 : 6).map((value) => ({ value, label: formatDay(value, language) })),
          ...(more ? [] : [{ value: 'more', label: t('anotherMonth') }]),
        ]} />
        <p className="mt-2 text-base text-brand-earth">{t('walletStartsHint')}</p>
      </div>
      <TextField id={`${id}-note`} label={t('noteLabel')} value={note} onChange={setNote} disabled={busy} />
      {error && <Notice tone="danger">{error}</Notice>}
      <div className="flex flex-wrap gap-2">
        <button type="submit" className={mainButton} disabled={busy || parsed === null}><Busy busy={busy}>{busy ? t('saving') : t('savePrice')}</Busy></button>
        <button type="button" className={quietButton} disabled={busy} onClick={onCancel}>{t('cancel')}</button>
      </div>
      {parsed === null && <p className="text-base text-brand-earth">{t('amountFirst')}</p>}
    </form>
  );
}
