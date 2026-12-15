import { useEffect, useRef, useState } from 'react';
import { Button } from '@/components/ui/standard/Button';
import { StatusChip } from '@/components/ui/standard/Chips';
import { DataList, type DataColumn, type DataRowAction } from '@/components/ui/standard/DataList';
import { FailureBanner } from '@/components/ui/standard/FailureBanner';
import { TextField } from '@/components/ui/standard/Field';
import { formatFull } from '@/components/ui/standard/dates';
import { latinDigits, money, number } from '@/components/ui/standard/format';
import { icons } from '@/components/ui/standard/icons';
import type { StandardLanguage } from '@/components/ui/standard/language';
import { Num } from '@/components/ui/standard/Num';
import { useNarrowScreen } from '@/components/ui/standard/responsive';
import { activeOffer, activeReservation, inventoryTotals, isOpenForSale, linkedId, STATUS_OPTIONS } from '@/lib/inventory/commercial';
import { inventoryAction, useInventoryState } from '@/lib/inventory/client';
import type { ProjectView } from '@/lib/projects/projectView';
import { unitRecordTitle } from '@/lib/projects/unitTitle';
import { UnitName } from '@/components/projects/UnitName';
import type { AppRecord } from '@/types';
import { inventoryText, timeLeft } from './inventoryText';
import type { InventoryNav } from './types';
import { useReturnFocus } from './returnFocus';

type Totals = ReturnType<typeof inventoryTotals>;
type StatusKey = 'available' | 'under_offer' | 'requested_reservation' | 'reserved' | 'sold' | 'blocked' | 'leased' | 'under_repair' | 'not_usable';

interface AttentionItem {
  id: string;
  kind: 'reservation' | 'offer';
  unitId: string;
  unitName: string;
  projectName: string | null;
  at: number | null;
  raw: string;
}

interface ComparisonRow {
  id: string;
  name: string;
  totals: Totals;
  progress: number;
  [key: string]: unknown;
}

const statusLabel = (value: string, language: StandardLanguage) => {
  const option = STATUS_OPTIONS.find((o) => o.value === value);
  return option ? (language === 'ar' ? option.label_ar : option.label_en) : value;
};

/** B6.3 in Riyadh time (rule 4); a value that is not a date is shown as it is stored, never hidden. */
function when(raw: unknown, now: number, language: StandardLanguage): { at: number | null; text: string } {
  const at = Date.parse(String(raw ?? ''));
  if (!Number.isFinite(at)) return { at: null, text: raw == null || raw === '' ? '—' : latinDigits(String(raw)) };
  return { at, text: formatFull(new Date(at), new Date(now), language) };
}

/**
 * The home «نظرة عامة» (L6). From the top: what needs follow-up now (reservations ending within 3 days, soonest
 * first, then offers awaiting a response; each row opens its unit), the four unit counters that open their filtered
 * list (L6.2, L3.1), the sellable value and its note, the project comparison (L1 table / cards), and the discount
 * threshold for those who set prices. Each follow-up row's «فتح الوحدة» is secondary (UI-SI-15: a row action is not
 * the screen's main button); the discount «حفظ» is the main button for those who set prices, and a viewer has none
 * (PARITY G10, as the clients list without create).
 */
export function InventoryOverview({ views, units, offers, reservations, projectId, canSetDiscount, nav, focusName, onFocused, language }: {
  views: ProjectView[];
  units: AppRecord[];
  offers: AppRecord[];
  reservations: AppRecord[];
  projectId: string;
  canSetDiscount: boolean;
  nav: InventoryNav;
  focusName?: string | null;
  onFocused?: () => void;
  language: StandardLanguage;
}) {
  const root = useRef<HTMLDivElement>(null);
  useReturnFocus(root, focusName, onFocused);
  const t = inventoryText(language);
  const narrow = useNarrowScreen();
  const backend = useInventoryState();
  const serverNow = backend.serverTime ? Date.parse(backend.serverTime) : Date.now();
  const projectUnits = (id: string) => units.filter((u) => linkedId(u.data.project_id) === id);
  const selectedUnits = projectId ? projectUnits(projectId) : units;
  const totals = inventoryTotals(selectedUnits);
  const unitById = new Map(units.map((u) => [u.id, u]));
  const projectName = (unit: AppRecord | undefined) => views.find((v) => v.id === linkedId(unit?.data.project_id))?.name ?? null;

  const item = (r: AppRecord, kind: AttentionItem['kind']): AttentionItem => {
    const unitId = linkedId(r.data.unit_id) ?? '';
    const unit = unitById.get(unitId);
    const moment = when(r.data.expires_at ?? r.data.valid_until, serverNow, language);
    return {
      id: r.id,
      kind,
      unitId,
      unitName: unit ? latinDigits(unitRecordTitle(units, unit, language === 'ar')) : '—',
      projectName: projectName(unit),
      at: moment.at,
      raw: moment.text,
    };
  };
  const soonest = (a: AttentionItem, b: AttentionItem) => (a.at ?? Infinity) - (b.at ?? Infinity);
  // The old page's two lists, with the same rules (PARITY C7, C8).
  const expiring = reservations
    .filter((r) => activeReservation(r, serverNow)
      && Date.parse(String(r.data.expires_at)) < serverNow + 3 * 86400000
      && selectedUnits.some((u) => u.id === linkedId(r.data.unit_id)))
    .map((r) => item(r, 'reservation'))
    .sort(soonest);
  const waiting = offers
    .filter((r) => activeOffer(r, serverNow)
      && selectedUnits.some((u) => u.id === linkedId(r.data.unit_id) && isOpenForSale(u))
      && r.data.offer_status === 'sent')
    .map((r) => item(r, 'offer'))
    .sort(soonest);

  const attentionGroup = (id: string, title: string, items: AttentionItem[]) => (
    <div className="inventory-group" aria-labelledby={id}>
      <h3 id={id} className="inventory-group__title">{title} <Num className="inventory-count-badge">{items.length}</Num></h3>
      {items.length === 0
        ? <p className="inventory-muted">{t.noRecords}</p>
        : (
          <ul className="inventory-attention">
            {items.map((entry) => (
              <li key={entry.id} className="inventory-attention__row">
                <div className="inventory-attention__text">
                  <span className="inventory-attention__unit"><UnitName text={entry.unitName} /></span>
                  {entry.projectName && <span className="inventory-attention__project">{entry.projectName}</span>}
                  <span className="inventory-attention__when">
                    {entry.kind === 'reservation' ? t.expiresAt : t.validUntil} <Num>{entry.raw}</Num>
                  </span>
                  {entry.kind === 'reservation' && entry.at !== null && (
                    <StatusChip tone="sand"><Num>{t.endsIn(timeLeft(entry.at - serverNow, language))}</Num></StatusChip>
                  )}
                </div>
                <Button
                  tone="secondary"
                  aria-label={t.openUnitOf(entry.unitName)}
                  onClick={() => nav.openUnit(entry.unitId)}
                >
                  {t.openUnit}
                </Button>
              </li>
            ))}
          </ul>
        )}
    </div>
  );

  // G1: four counters; the total heads them and the sellable value sits under them, both still opening their list.
  const counters: Array<{ key: string; label: string; value: number; status: string }> = [
    { key: 'open', label: t.openForSale, value: totals.open, status: 'open' },
    // One name per status: the counters use the same words as the table and the units list.
    { key: 'reserved', label: statusLabel('reserved', language), value: totals.reserved, status: 'reserved' },
    { key: 'sold', label: statusLabel('sold', language), value: totals.sold, status: 'sold' },
    { key: 'blocked', label: statusLabel('blocked', language), value: totals.blocked, status: 'blocked' },
  ];

  const rows: ComparisonRow[] = views
    .filter((v) => !projectId || v.id === projectId)
    .map((v) => {
      const unitTotals = inventoryTotals(projectUnits(v.id));
      return {
        id: v.id,
        name: v.name ?? '—',
        totals: unitTotals,
        progress: unitTotals.total ? Math.round((unitTotals.sold / unitTotals.total) * 100) : 0,
      };
    });
  // On a computer every count is a button to that project's units, as the old table's cells; a phone card is one open
  // button, so its counts are facts and «الوحدات» is the card's action.
  const countCell = (row: ComparisonRow, value: number, status: string, label: string) => (narrow
    ? <Num>{number(value)}</Num>
    : (
      <button type="button" className="inventory-count-button" aria-label={`${label}: ${value}`} onClick={() => nav.jump('units', status, row.id)}>
        <Num>{number(value)}</Num>
      </button>
    ));
  const columns: DataColumn<ComparisonRow>[] = [
    { key: 'name', label: t.project, kind: 'text', primary: true, phone: 'title', render: (row) => <span>{row.name}</span> },
    {
      key: 'total',
      label: t.total,
      kind: 'number',
      phone: 'number',
      value: (row) => row.totals.total,
      render: (row) => (narrow
        ? <Num>{t.unitsCount(row.totals.total)}</Num>
        : countCell(row, row.totals.total, '', t.unitsOf(row.name))),
    },
    // The statuses the property side sets (leased, under repair, not fit for use) take a column only when a project
    // shown has such a unit, so the comparison keeps its room at 1366.
    ...STATUS_OPTIONS.filter((s) => !['leased', 'under_repair', 'not_usable'].includes(s.value)
      || rows.some((row) => row.totals[s.value as StatusKey] > 0)).map((s): DataColumn<ComparisonRow> => ({
      key: s.value,
      label: statusLabel(s.value, language),
      kind: 'number',
      phone: ['available', 'reserved', 'sold'].includes(s.value) ? 'fact' : false,
      value: (row) => row.totals[s.value as StatusKey],
      // BW-INV-2: a phone card has no progress column, so its «مباعة» fact carries the sales progress.
      render: (row) => (narrow && s.value === 'sold'
        ? <Num>{`${number(row.totals.sold)} (${row.progress}%)`}</Num>
        : countCell(row, row.totals[s.value as StatusKey], s.value, t.statusOf(statusLabel(s.value, language), row.name))),
    })),
    // BW-INV-2: a phone card shows the blocked units too, in words with their number (its three facts are taken).
    ...(narrow ? [{
      key: 'blocked-chip',
      label: statusLabel('blocked', language),
      kind: 'status' as const,
      phone: 'chip' as const,
      value: (row: ComparisonRow) => row.totals.blocked,
      render: (row: ComparisonRow) => <StatusChip tone="quiet"><Num>{`${statusLabel('blocked', language)} ${number(row.totals.blocked)}`}</Num></StatusChip>,
    }] : []),
    // G2: the percentage stays, the bar does not (L6.3).
    { key: 'progress', label: t.salesProgress, kind: 'number', phone: false, value: (row) => row.progress, render: (row) => <Num>{`${row.progress}%`}</Num> },
  ];
  const rowActions = (row: ComparisonRow): DataRowAction[] => (narrow
    ? [{ key: 'units', label: t.unitsOf(row.name), text: t.projectUnits, icon: <icons.projects />, onClick: () => nav.jump('units', '', row.id) }]
    : []);

  return (
    <div ref={root} className="inventory-overview">
      <section className="inventory-panel" aria-labelledby="inventory-attention-title">
        <h2 id="inventory-attention-title">{t.attention} <Num className="inventory-count-badge">{expiring.length + waiting.length}</Num></h2>
        {attentionGroup('inventory-expiring-title', t.expiring, expiring)}
        {attentionGroup('inventory-offers-title', t.offers, waiting)}
      </section>

      <section className="inventory-units-summary" aria-labelledby="inventory-units-title">
        <div className="inventory-section-head">
          <h2 id="inventory-units-title">
            {t.unitsHeading} <Num className="inventory-count-badge" aria-label={`${t.totalUnits}: ${totals.total}`}>{totals.total}</Num>
          </h2>
          <Button tone="quiet" onClick={() => nav.jump('units', '')}>{t.allUnits}</Button>
        </div>
        <div className="inventory-counters" role="group" aria-label={t.counters}>
          {counters.map((counter) => (
            <button key={counter.key} type="button" className="inventory-counter" onClick={() => nav.jump('units', counter.status)}>
              <Num className="inventory-counter__number">{number(counter.value)}</Num>
              <span className="inventory-counter__label">{counter.label}</span>
            </button>
          ))}
        </div>
        <button type="button" className="inventory-value" onClick={() => nav.jump('units', 'open')}>
          <span className="inventory-value__label">{t.sellableValue}</span>
          <Num className="inventory-value__amount">{money(totals.sellableValue, language)}</Num>
        </button>
        <p className="inventory-muted">
          {t.valueNote}
          {totals.missingPrices > 0 && <> <Num>{t.missingPrices(totals.missingPrices)}</Num></>}
          {totals.unknown > 0 && <> <Num>{t.unknownStatus(totals.unknown)}</Num></>}
        </p>
      </section>

      <section className="inventory-section inventory-comparison" aria-labelledby="inventory-comparison-title">
        <h2 id="inventory-comparison-title">{t.comparison}</h2>
        <DataList
          rows={rows}
          columns={columns}
          onOpen={(row) => nav.openProject(row.id)}
          rowActions={rowActions}
          empty={{ text: t.noProjects }}
        />
      </section>

      {canSetDiscount && <DiscountForm language={language} />}
    </div>
  );
}

/** PARITY C11: the discount approval threshold, saved through the inventory action with P5.1 feedback on the button. */
function DiscountForm({ language }: { language: StandardLanguage }) {
  const t = inventoryText(language);
  const backend = useInventoryState();
  const [value, setValue] = useState(String(backend.discountLimit));
  const [error, setError] = useState<string | undefined>();
  const [busy, setBusy] = useState(false);
  const [saved, setSaved] = useState(false);
  const [failures, setFailures] = useState(0);
  const [closed, setClosed] = useState(0);
  useEffect(() => { setValue(String(backend.discountLimit)); }, [backend.discountLimit]);
  const invalid = (raw: string) => {
    const text = latinDigits(raw).trim();
    const n = Number(text);
    return !text || !/^\d+(\.\d)?$/.test(text) || n < 0 || n > 100 ? t.discountInvalid : undefined;
  };
  const save = async () => {
    if (busy) return;
    const problem = invalid(value);
    setError(problem);
    if (problem) throw new Error(problem);
    setBusy(true);
    try {
      await inventoryAction('settings', undefined, undefined, { discount_limit: Number(latinDigits(value).trim()) });
      setClosed(failures);
      setSaved(true);
    } catch (reason) {
      console.error('[inventory] the discount threshold was not saved', reason);
      setFailures((n) => n + 1);
      throw reason;
    } finally {
      setBusy(false);
    }
  };
  return (
    <section className="inventory-panel" aria-labelledby="inventory-discount-title">
      <h2 id="inventory-discount-title">{t.discount}</h2>
      {failures > closed && (
        <FailureBanner message={t.discountFailed} attempt={failures} onRetry={save} onClose={() => setClosed(failures)} />
      )}
      <form
        className="inventory-discount"
        noValidate
        onSubmit={(event) => {
          event.preventDefault();
          void save().catch(() => undefined);
        }}
      >
        <div className="inventory-discount__field">
          <TextField
            name="limit"
            label={t.discountLabel}
            value={value}
            onChange={(next) => { setValue(next); setSaved(false); if (error) setError(invalid(next)); }}
            onBlur={() => setError(invalid(value))}
            error={error}
            hint={t.discountHint}
            inputMode="decimal"
            dir="ltr"
            required
          />
        </div>
        <Button
          type="submit"
          tone="main"
          busy={busy}
          disabled={!backend.ready}
          disabledReason={!backend.ready ? t.discountWaiting : undefined}
          result={saved ? 'saved' : undefined}
          onResultEnd={() => setSaved(false)}
        >
          {t.save}
        </Button>
      </form>
    </section>
  );
}
