import { useState, type CSSProperties, type KeyboardEvent, type ReactNode } from 'react';
import { number } from './format';
import { Num } from './Num';
import { standardDirection, useStandardLanguage } from './language';
import './tokens.css';
import './Charts.css';

/**
 * The shared chart set (PM Dashboard, owner 8 Dec 2026; design standard L6.3: charts only where the person's job is to
 * read them). Four small pieces in the Wassel colours (B1) with no chart library:
 *   ColumnChart  columns over categories (months), one or more series, stacked
 *   LineChart    one value over categories (a rate over months), gaps where nothing is known
 *   BarList      ranked horizontal bars (vacancy by building, late rent by age)
 *   StackedBar   one bar split into parts (occupied / vacant / unknown)
 * Every chart is a <figure> named by `label`. The drawing is hidden from screen readers and the same numbers are given
 * as a table they read (A2), so nothing is only in a colour or a hover. Columns and lines also show one period's
 * values in a line above the drawing (the latest by default); a tap, a hover or the arrow keys pick another period. Time runs in the reading direction: right to
 * left in Arabic (A3). Units go in the label («المحصّل (ريال)», P13.S3.3), never after each value.
 */
export type ChartTone = 'earth' | 'sand' | 'success' | 'danger' | 'quiet' | 'shade';

export interface ChartSeries { key: string; label: string; tone: ChartTone }

export interface ChartCategory {
  key: string;
  /** Short label under the column («ديس»). */
  label: string;
  /** The full label for the table and the hover title («ديسمبر 2026»); defaults to `label`. */
  fullLabel?: string;
}

type Format = (value: number) => string;
const plain: Format = (value) => number(value, 1);

function Legend({ series }: { series: readonly ChartSeries[] }) {
  if (series.length < 2) return null;
  return <ul className="standard-chart__legend" aria-hidden="true">
    {series.map((item) => <li key={item.key}><span className="standard-chart__swatch" data-tone={item.tone} />{item.label}</li>)}
  </ul>;
}

function Caption({ label, help }: { label: string; help?: ReactNode }) {
  return <figcaption className="standard-chart__caption"><span className="standard-chart__title">{label}</span>{help}</figcaption>;
}

/** The numbers behind a chart, read by screen readers in place of the drawing. A table ignores a 1 px width, so the
 * hidden box is a div around it; otherwise its width would widen a phone page sideways. */
function DataTable({ label, head, rows }: { label: string; head: readonly string[]; rows: readonly (readonly ReactNode[])[] }) {
  return <div className="standard-visually-hidden"><table>
    <caption>{label}</caption>
    <thead><tr>{head.map((cell) => <th key={cell} scope="col">{cell}</th>)}</tr></thead>
    <tbody>{rows.map((row, index) => <tr key={index}>{row.map((cell, column) => column === 0 ? <th key={column} scope="row">{cell}</th> : <td key={column}>{cell}</td>)}</tr>)}</tbody>
  </table></div>;
}

/** Which period the readout line shows: the latest until the person taps, hovers or moves with the arrow keys. */
function useReadout(count: number, rtl: boolean) {
  const [picked, setPicked] = useState<number | null>(null);
  const index = picked === null || picked >= count ? count - 1 : picked;
  const onKeyDown = (event: KeyboardEvent<HTMLElement>) => {
    // Time runs in the reading direction, so the later period is to the left in Arabic.
    const later = rtl ? 'ArrowLeft' : 'ArrowRight', earlier = rtl ? 'ArrowRight' : 'ArrowLeft';
    const next = event.key === later || event.key === 'ArrowUp' ? index + 1 : event.key === earlier || event.key === 'ArrowDown' ? index - 1
      : event.key === 'Home' ? 0 : event.key === 'End' ? count - 1 : null;
    if (next === null) return;
    event.preventDefault();
    setPicked(Math.min(Math.max(next, 0), count - 1));
  };
  return { index, pick: setPicked, onKeyDown };
}

/** The plot as a keyboard stop: a slider over the periods whose value is the readout, so a screen reader hears the
 * same line a sighted person reads. The drawing inside stays hidden from screen readers. */
function plotProps(label: string, count: number, index: number, text: string, onKeyDown: (event: KeyboardEvent<HTMLElement>) => void) {
  return count > 0 ? { tabIndex: 0, role: 'slider', 'aria-label': label, 'aria-valuemin': 1, 'aria-valuemax': count, 'aria-valuenow': index + 1, 'aria-valuetext': text, onKeyDown } as const : {};
}

function Readout({ text }: { text: ReactNode }) {
  return <p className="standard-chart__readout" aria-hidden="true">{text}</p>;
}

/** A round top for the scale: 1, 2, 2.5 or 5 times a power of ten, at least the largest value. */
export function chartScaleTop(largest: number): number {
  if (!Number.isFinite(largest) || largest <= 0) return 1;
  const power = 10 ** Math.floor(Math.log10(largest));
  const step = [1, 2, 2.5, 5, 10].find((candidate) => candidate * power >= largest) ?? 10;
  return step * power;
}

export interface ColumnChartProps {
  label: string;
  categories: readonly ChartCategory[];
  series: readonly ChartSeries[];
  /** values[categoryKey][seriesKey]; a missing value counts as 0. */
  values: Readonly<Record<string, Readonly<Record<string, number>>>>;
  format?: Format;
  /** An ⓘ or a short note beside the chart's title. */
  help?: ReactNode;
  /** Height of the drawing in px (default 140). */
  height?: number;
}

/** Columns over categories; several series stack in each column, in the order given (first at the bottom). */
export function ColumnChart({ label, categories, series, values, format = plain, help, height = 140 }: ColumnChartProps) {
  const language = useStandardLanguage();
  const totals = categories.map((category) => series.reduce((sum, item) => sum + Math.max(0, values[category.key]?.[item.key] ?? 0), 0));
  const top = chartScaleTop(Math.max(0, ...totals));
  const style = { '--standard-chart-height': `${height}px` } as CSSProperties;
  const rtl = standardDirection(language) === 'rtl';
  const readout = useReadout(categories.length, rtl);
  const describe = (category: ChartCategory) => `${category.fullLabel ?? category.label}: ${series.map((item) => `${series.length > 1 ? item.label + ' ' : ''}${format(values[category.key]?.[item.key] ?? 0)}`).join(' · ')}`;
  const current = categories[readout.index];
  return <figure className="standard-chart standard-chart--columns" aria-label={label} dir={rtl ? 'rtl' : 'ltr'}>
    <Caption label={label} help={help} />
    {current && <Readout text={<Num>{describe(current)}</Num>} />}
    <div className="standard-chart__plot" style={style} {...plotProps(label, categories.length, readout.index, current ? describe(current) : '', readout.onKeyDown)}>
      <span className="standard-chart__scale standard-chart__scale--top" aria-hidden="true"><Num>{format(top)}</Num></span>
      <div className="standard-chart__columns" data-count={categories.length}>
        {categories.map((category, index) => {
          return <div key={category.key} className="standard-chart__column">
            <div className="standard-chart__stack" aria-hidden="true" data-selected={index === readout.index ? '' : undefined}
              onPointerEnter={() => readout.pick(index)} onClick={() => readout.pick(index)}>
              {series.map((item) => {
                const value = Math.max(0, values[category.key]?.[item.key] ?? 0);
                return value > 0 ? <span key={item.key} className="standard-chart__segment" data-tone={item.tone} style={{ height: `${(value / top) * 100}%` }} /> : null;
              })}
            </div>
            <span className="standard-chart__tick" data-index={index} aria-hidden="true">{category.label}</span>
          </div>;
        })}
      </div>
    </div>
    <Legend series={series} />
    <DataTable label={label} head={[language === 'ar' ? 'الفترة' : 'Period', ...series.map((item) => item.label)]}
      rows={categories.map((category) => [category.fullLabel ?? category.label, ...series.map((item) => format(values[category.key]?.[item.key] ?? 0))])} />
  </figure>;
}

export interface LinePoint extends ChartCategory {
  /** null where nothing is known (no rent due that month): the line breaks there, never drops to a false zero. */
  value: number | null;
}

export interface LineChartProps {
  label: string;
  points: readonly LinePoint[];
  format?: Format;
  /** The scale's top; defaults to a round value over the largest point (100 for a rate). */
  max?: number;
  tone?: ChartTone;
  help?: ReactNode;
  height?: number;
}

/** One value over categories, drawn as a line with a dot on each known point. */
export function LineChart({ label, points, format = plain, max, tone = 'earth', help, height = 140 }: LineChartProps) {
  const language = useStandardLanguage();
  const rtl = standardDirection(language) === 'rtl';
  const known = points.map((point) => point.value).filter((value): value is number => value !== null && Number.isFinite(value));
  const top = max ?? chartScaleTop(Math.max(0, ...known));
  const count = Math.max(points.length, 1);
  // Each point sits over the middle of its category, as a column would.
  const x = (index: number) => { const middle = ((index + 0.5) / count) * 100; return rtl ? 100 - middle : middle; };
  const y = (value: number) => 100 - Math.min(Math.max(value / top, 0), 1) * 100;
  const runs: { index: number; value: number }[][] = [];
  points.forEach((point, index) => {
    if (point.value === null || !Number.isFinite(point.value)) { runs.push([]); return; }
    if (!runs.length) runs.push([]);
    runs[runs.length - 1]!.push({ index, value: point.value });
  });
  const style = { '--standard-chart-height': `${height}px` } as CSSProperties;
  const readout = useReadout(points.length, rtl);
  const current = points[readout.index];
  const describe = (point: LinePoint) => `${point.fullLabel ?? point.label}: ${point.value === null || !Number.isFinite(point.value) ? '—' : format(point.value)}`;
  return <figure className="standard-chart standard-chart--line" aria-label={label} dir={rtl ? 'rtl' : 'ltr'}>
    <Caption label={label} help={help} />
    {current && <Readout text={<Num>{describe(current)}</Num>} />}
    <div className="standard-chart__plot" style={style} {...plotProps(label, points.length, readout.index, current ? describe(current) : '', readout.onKeyDown)}>
      <span className="standard-chart__scale standard-chart__scale--top" aria-hidden="true"><Num>{format(top)}</Num></span>
      <div className="standard-chart__area" aria-hidden="true">
        <svg className="standard-chart__svg" viewBox="0 0 100 100" preserveAspectRatio="none" focusable="false">
          {runs.filter((run) => run.length > 1).map((run, index) => <polyline key={index} data-tone={tone} points={run.map((point) => `${x(point.index)},${y(point.value)}`).join(' ')} />)}
        </svg>
        {points.map((point, index) => point.value === null || !Number.isFinite(point.value) ? null
          : <span key={point.key} className="standard-chart__dot" data-tone={tone} data-selected={index === readout.index ? '' : undefined}
            style={{ insetInlineStart: `${((index + 0.5) / count) * 100}%`, top: `${y(point.value)}%` }} />)}
      </div>
      <div className="standard-chart__hit" aria-hidden="true">
        {points.map((point, index) => <span key={point.key} data-selected={index === readout.index ? '' : undefined} onPointerEnter={() => readout.pick(index)} onClick={() => readout.pick(index)} />)}
      </div>
      <div className="standard-chart__columns standard-chart__columns--ticks" data-count={points.length} aria-hidden="true">
        {points.map((point, index) => <div key={point.key} className="standard-chart__column"><span className="standard-chart__tick" data-index={index}>{point.label}</span></div>)}
      </div>
    </div>
    <DataTable label={label} head={[language === 'ar' ? 'الفترة' : 'Period', label]}
      rows={points.map((point) => [point.fullLabel ?? point.label, point.value === null ? '—' : format(point.value)])} />
  </figure>;
}

export interface BarListItem {
  key: string;
  label: string;
  value: number;
  tone?: ChartTone;
  /** A short second fact after the value («3 عقود»). */
  hint?: ReactNode;
}

export interface BarListProps {
  label: string;
  items: readonly BarListItem[];
  format?: Format;
  /** The bar a value fills; defaults to the largest value. */
  max?: number;
  help?: ReactNode;
  /** Header of the value column in the screen-reader table (defaults to `label`). */
  valueLabel?: string;
}

/** Ranked horizontal bars: label, bar, value, one row each. */
export function BarList({ label, items, format = plain, max, help, valueLabel }: BarListProps) {
  const language = useStandardLanguage();
  const top = max ?? Math.max(0, ...items.map((item) => item.value));
  return <figure className="standard-chart standard-chart--bars" aria-label={label} dir={standardDirection(language)}>
    <Caption label={label} help={help} />
    <ul className="standard-chart__bar-list" aria-hidden="true">
      {items.map((item) => <li key={item.key} className="standard-chart__bar-row" title={`${item.label}: ${format(item.value)}`}>
        <span className="standard-chart__bar-label">{item.label}</span>
        <span className="standard-chart__bar-track"><span className="standard-chart__bar" data-tone={item.tone ?? 'earth'} style={{ width: `${top > 0 ? Math.min(item.value / top, 1) * 100 : 0}%` }} /></span>
        <span className="standard-chart__bar-value"><Num>{format(item.value)}</Num>{item.hint !== undefined && <span className="standard-chart__bar-hint"> · {item.hint}</span>}</span>
      </li>)}
    </ul>
    <DataTable label={label} head={[language === 'ar' ? 'البند' : 'Item', valueLabel ?? label]} rows={items.map((item) => [item.label, format(item.value)])} />
  </figure>;
}

export interface StackedBarPart { key: string; label: string; value: number; tone: ChartTone }

export interface StackedBarProps {
  label: string;
  parts: readonly StackedBarPart[];
  format?: Format;
  help?: ReactNode;
}

/** One bar split into its parts, with each part's value and share in the legend under it. */
export function StackedBar({ label, parts, format = plain, help }: StackedBarProps) {
  const language = useStandardLanguage();
  const total = parts.reduce((sum, part) => sum + Math.max(0, part.value), 0);
  const share = (value: number) => (total > 0 ? Math.round((value / total) * 100) : 0);
  return <figure className="standard-chart standard-chart--stacked" aria-label={label} dir={standardDirection(language)}>
    <Caption label={label} help={help} />
    <div className="standard-chart__stacked-bar" aria-hidden="true">
      {parts.map((part) => part.value > 0
        ? <span key={part.key} className="standard-chart__segment" data-tone={part.tone} style={{ width: `${(part.value / total) * 100}%` }} title={`${part.label}: ${format(part.value)}`} /> : null)}
    </div>
    <ul className="standard-chart__legend standard-chart__legend--values" aria-hidden="true">
      {parts.map((part) => <li key={part.key}><span className="standard-chart__swatch" data-tone={part.tone} />{part.label} <Num>{format(part.value)}</Num> <span className="standard-chart__share"><Num>{`${share(part.value)}%`}</Num></span></li>)}
    </ul>
    <DataTable label={label} head={[language === 'ar' ? 'الجزء' : 'Part', language === 'ar' ? 'العدد' : 'Count', language === 'ar' ? 'النسبة' : 'Share']}
      rows={parts.map((part) => [part.label, format(part.value), `${share(part.value)}%`])} />
  </figure>;
}
