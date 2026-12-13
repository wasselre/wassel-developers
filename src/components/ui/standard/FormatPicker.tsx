/**
 * Choosing a size shows it (Saad, 13 Dec 2026): each choice is a small phone with the picture in its real shape, so
 * «4:5» and «9:16» need no explaining. The parts the platform's own buttons cover are marked, and words stay out of them.
 *
 * It holds no list of its own: a page passes the app's placements or the Designer's sizes, turned into choices by
 * placementSizes or designerSizes (src/pages/Marketing/lib/sizeChoices.ts).
 */
import { useId, useState } from 'react';
import { Check } from 'lucide-react';
import { Num } from './Num';
import { standardDirection, useStandardLanguage } from './language';
import { PlatformMark, type PlatformKey } from './PlatformMark';
import './tokens.css';
import './FormatPicker.css';

export interface FormatOption {
  value: string;
  /** «موجز»، «ستوري»، «ريلز». */
  label: string;
  /** «4:5», «9:16»: drawn in that shape and written under the name. */
  aspect: string;
  /** Where it is seen: in the feed, filling the screen, or filling it with the Reels buttons. */
  place: 'feed' | 'story' | 'reel';
  platform?: PlatformKey;
  /** «1080 × 1350». */
  pixels?: string;
  /** The covered parts at the top and the bottom, as shares of the picture's height. */
  covered?: { top: number; bottom: number };
  /** Greyed, with this reason under the choices. */
  disabledReason?: string;
}

interface Shared {
  label: string;
  options: readonly FormatOption[];
  /** Refuses to take off the last choice, and says this instead. */
  keepOne?: string;
  disabled?: boolean;
  hideLabel?: boolean;
}
export type FormatPickerProps = Shared & (
  | { multiple: true; value: readonly string[]; onChange: (value: string[]) => void }
  | { multiple?: false; value: string; onChange: (value: string) => void }
);

const COVERED = {
  ar: 'الأجزاء المظللة تغطيها أزرار المنصة. أبقِ الكلام خارجها.',
  en: 'The platform’s buttons cover the shaded parts. Keep words out of them.',
} as const;
const share = (value: number) => `${Math.round(value * 1000) / 10}%`;

export function FormatPicker(props: FormatPickerProps) {
  const { label, options, keepOne, disabled = false, hideLabel = false } = props;
  const language = useStandardLanguage();
  const id = useId();
  const [refused, setRefused] = useState(false);
  const chosen = props.multiple ? props.value : [props.value];
  const choose = (value: string) => {
    setRefused(false);
    if (!props.multiple) { props.onChange(value); return; }
    if (!props.value.includes(value)) { props.onChange([...props.value, value]); return; }
    if (keepOne && props.value.length === 1) { setRefused(true); return; }
    props.onChange(props.value.filter((other) => other !== value));
  };
  const reasons = [...new Set(options.flatMap((option) => (option.disabledReason ? [option.disabledReason] : [])))];
  const covered = options.some((option) => option.covered);
  return (
    <div className="standard-formats" dir={standardDirection(language)}>
      {!hideLabel && <span className="standard-formats__label" id={`${id}-label`}>{label}</span>}
      <div className="standard-formats__choices" data-few={options.length <= 4 || undefined} role="group" {...(hideLabel ? { 'aria-label': label } : { 'aria-labelledby': `${id}-label` })}>
        {options.map((option) => {
          const on = chosen.includes(option.value);
          const [w = 1, h = 1] = option.aspect.split(':').map(Number);
          return (
            <button key={option.value} type="button" className="standard-formats__choice" data-format={option.value} aria-pressed={on}
              disabled={disabled || Boolean(option.disabledReason)} aria-describedby={option.disabledReason ? `${id}-why` : option.covered ? `${id}-covered` : undefined}
              onClick={() => choose(option.value)}>
              <span className="standard-formats__phone" data-place={option.place} aria-hidden="true">
                <span className="standard-formats__screen">
                  <span className="standard-formats__line standard-formats__line--who" />
                  <span className="standard-formats__picture" style={{ aspectRatio: `${w} / ${h}` }}>
                    {option.covered && (
                      <>
                        <span className="standard-formats__covered" style={{ insetBlockStart: 0, height: share(option.covered.top) }} />
                        <span className="standard-formats__covered" style={{ insetBlockEnd: 0, height: share(option.covered.bottom) }} />
                      </>
                    )}
                    {option.place === 'reel' && <span className="standard-formats__buttons"><i /><i /><i /></span>}
                  </span>
                  <span className="standard-formats__line" />
                  <span className="standard-formats__line standard-formats__line--short" />
                </span>
              </span>
              <span className="standard-formats__text">
                <span className="standard-formats__name">
                  {option.platform && <PlatformMark platform={option.platform} size={24} named />}
                  <span>{option.label}</span>
                </span>
                <span className="standard-formats__size"><Num>{option.aspect}</Num></span>
                {option.pixels && <span className="standard-formats__size"><Num>{option.pixels}</Num></span>}
              </span>
              {on && <span className="standard-formats__tick" aria-hidden="true"><Check /></span>}
            </button>
          );
        })}
      </div>
      {covered && <p className="standard-formats__note" id={`${id}-covered`}><span className="standard-formats__swatch" aria-hidden="true" />{COVERED[language]}</p>}
      {reasons.length > 0 && <p className="standard-formats__note" id={`${id}-why`}>{reasons.join(' ')}</p>}
      <p className="standard-formats__note" role="status" hidden={!refused}>{refused ? keepOne : ''}</p>
    </div>
  );
}
