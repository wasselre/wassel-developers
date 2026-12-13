import { useState } from 'react';
import { useAppStore } from '@/stores/appStore';
import { TextField } from '@/components/ui/standard/Field';
import { SearchPicker, type SearchOption } from '@/components/ui/standard/SearchPicker';
import { latinDigits, riyalAffix, riyalFirst } from '@/components/ui/standard/format';
import type { ModelField } from '@/types';
import '../records.css';

export interface RangeValue {
  min?: number;
  max?: number;
}

interface RangeFieldProps {
  field: ModelField;
  value: unknown;
  onChange: (value: RangeValue | undefined) => void;
}

function toRange(value: unknown): RangeValue {
  if (!value || typeof value !== 'object') return {};
  const v = value as Partial<RangeValue>;
  return {
    min: typeof v.min === 'number' ? v.min : undefined,
    max: typeof v.max === 'number' ? v.max : undefined,
  };
}

/**
 * A number with thousands separators. Latin digits (0-9) and the comma separator in both languages (B6.1).
 * `isAr` is kept for the callers (Excel export, Chats, the Builder) that pass it.
 */
export function formatNumberWithCommas(n: number | undefined, isAr: boolean): string {
  if (n === undefined || Number.isNaN(n)) return '';
  return n.toLocaleString(isAr ? 'ar-SA-u-nu-latn' : 'en-US');
}

/**
 * Parse user-entered text to a number. Strips any non-digit / non-decimal /
 * non-minus characters (covers ASCII commas, Arabic thousands separator U+066C,
 * Arabic comma U+060C, spaces, etc.). Also normalizes Arabic-Indic digits
 * (U+0660–0669) and Eastern Arabic-Indic digits (U+06F0–06F9) back to ASCII so the user can
 * paste either form.
 */
export function parseFormattedNumber(raw: string): number | undefined {
  if (!raw) return undefined;
  // Arabic-Indic and Eastern Arabic-Indic digits to 0-9, and the Arabic decimal mark «٫» to a point.
  let s = latinDigits(raw).replace(/\u066B/g, '.');
  s = s.replace(/[^0-9.\-]/g, '');
  if (s === '' || s === '-' || s === '.' || s === '-.') return undefined;
  const n = Number(s);
  return Number.isFinite(n) ? n : undefined;
}

export default function RangeField({ field, value, onChange }: RangeFieldProps) {
  const { language } = useAppStore();
  const isAr = language === 'ar';

  const current = toRange(value);
  const unit = isAr ? field.range_unit_ar : field.range_unit_en;

  const [minDraft, setMinDraft] = useState<string | null>(null);
  const [maxDraft, setMaxDraft] = useState<string | null>(null);

  const update = (patch: Partial<RangeValue>) => {
    const next: RangeValue = { ...current, ...patch };
    if (next.min === undefined && next.max === undefined) {
      onChange(undefined);
    } else {
      onChange(next);
    }
  };

  const minDisplay = minDraft !== null ? minDraft : formatNumberWithCommas(current.min, isAr);
  const maxDisplay = maxDraft !== null ? maxDraft : formatNumberWithCommas(current.max, isAr);

  const affix = unit === 'SAR' || unit === 'ر.س' ? riyalAffix(isAr ? 'ar' : 'en') : { suffix: unit || undefined };

  const label = isAr ? field.label_ar : field.label_en;
  // UI-REC-1: short words inside the boxes; the field's own title is above them, and the group carries it for
  // screen readers.
  const minLabel = isAr ? 'من' : 'Min';
  const maxLabel = isAr ? 'إلى' : 'Max';

  // When the field carries an option list, min/max are two pickers instead of free number boxes. Option values are
  // numeric strings, so the stored value stays {min,max} numeric — every downstream reader (v_* views, sort/search,
  // PDF/Excel, analytics) is unaffected.
  const options = field.options ?? [];
  if (options.length > 0) {
    const renderPicker = (which: 'min' | 'max') => {
      const cur = which === 'min' ? current.min : current.max;
      const curStr = cur !== undefined ? String(cur) : '';
      const known = options.some((o) => o.value === curStr);
      const choices: SearchOption[] = [
        { value: NONE, label: isAr ? 'بلا حد' : 'No limit' },
        // Keep a legacy stored value that isn't on the current ladder selectable.
        ...(curStr !== '' && !known ? [{ value: curStr, label: riyalFirst(`${formatNumberWithCommas(cur, isAr)}${unit ? ` ${unit}` : ''}`) }] : []),
        ...options.map((o) => ({ value: o.value, label: riyalFirst(`${(isAr ? o.label_ar : o.label_en) || o.value}${unit ? ` ${unit}` : ''}`) })),
      ];
      return (
        <SearchPicker
          label={which === 'min' ? minLabel : maxLabel}
          options={choices}
          value={curStr}
          onChange={(raw) => {
            const num = raw === NONE ? undefined : parseFormattedNumber(raw);
            update(which === 'min' ? { min: num } : { max: num });
          }}
          recentKey={`record-range-${field.id}`}
        />
      );
    };
    return (
      <div className="records-range" role="group" aria-label={label}>
        {renderPicker('min')}
        <span className="records-range__dash" aria-hidden="true">—</span>
        {renderPicker('max')}
      </div>
    );
  }

  return (
    <div className="records-range" role="group" aria-label={label}>
      <TextField
        label={minLabel}
        value={minDisplay}
        inputMode="decimal"
        dir="ltr"
        {...affix}
        onChange={(next) => {
          setMinDraft(next);
          update({ min: parseFormattedNumber(next) });
        }}
        onBlur={() => setMinDraft(null)}
      />
      <span className="records-range__dash" aria-hidden="true">—</span>
      <TextField
        label={maxLabel}
        value={maxDisplay}
        inputMode="decimal"
        dir="ltr"
        {...affix}
        onChange={(next) => {
          setMaxDraft(next);
          update({ max: parseFormattedNumber(next) });
        }}
        onBlur={() => setMaxDraft(null)}
      />
    </div>
  );
}

/** The «بلا حد» choice of an option ladder; saved as no bound. */
const NONE = '__none';

/** Format a range value for a read-only display (table cell, PDF, etc.). */
export function formatRangeValue(field: ModelField, value: unknown, isAr: boolean): string {
  const r = toRange(value);
  if (r.min === undefined && r.max === undefined) return '';
  const unit = isAr ? field.range_unit_ar : field.range_unit_en;
  const fmt = (n: number) => formatNumberWithCommas(n, isAr);
  const tail = unit ? ` ${unit}` : '';
  if (r.min !== undefined && r.max !== undefined) return `${fmt(r.min)} – ${fmt(r.max)}${tail}`;
  if (r.min !== undefined) return `≥ ${fmt(r.min)}${tail}`;
  if (r.max !== undefined) return `≤ ${fmt(r.max)}${tail}`;
  return '';
}
