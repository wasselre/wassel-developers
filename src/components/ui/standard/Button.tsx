import { forwardRef, useEffect, useId, useLayoutEffect, useRef, useState, type ButtonHTMLAttributes, type MouseEvent, type MouseEventHandler, type ReactNode, type RefObject } from 'react';
import { Check } from 'lucide-react';
import { standardDirection, standardText, useStandardLanguage } from './language';
import { useOptionalUndo } from './UndoProvider';
import './tokens.css';
import './Button.css';

export type ButtonTone = 'main' | 'secondary' | 'quiet' | 'danger';

/** The fixed phone bottom bar's height without a reason line (Frame.css `.standard-frame__phone-action`). */
const PHONE_ACTION_HEIGHT = 72;
const PHONE_ACTION_EXTRA = '--standard-phone-action-extra';
const growingBars = new Map<Element, number>();

function publishPhoneActionExtra() {
  if (typeof document === 'undefined') return;
  const extra = Math.max(0, ...growingBars.values());
  if (extra > 0) document.documentElement.style.setProperty(PHONE_ACTION_EXTRA, `${extra}px`);
  else document.documentElement.style.removeProperty(PHONE_ACTION_EXTRA);
}

/**
 * The fixed phone bottom bar grows when a button in it needs more room: a disabled button's reason sits above it, or a
 * long label wraps onto a second line (Frame.css, TaskPage.css). This publishes how much it grew as
 * --standard-phone-action-extra on the document, which the frame's bottom padding, the undo bar and a screen's own
 * spacer before the bar add, so nothing hides under it. Each button reports for itself, so one leaving the bar never
 * clears what another still needs.
 */
function usePhoneActionGrowth(wrap: RefObject<HTMLElement>, reason: string | undefined) {
  useLayoutEffect(() => {
    const self = wrap.current;
    const bar = typeof self?.closest === 'function' ? self.closest('.standard-frame__phone-action') : null;
    if (!self || !bar) return;
    const measure = () => {
      growingBars.set(self, Math.ceil(bar.getBoundingClientRect().height) - PHONE_ACTION_HEIGHT);
      publishPhoneActionExtra();
    };
    measure();
    const observer = typeof ResizeObserver === 'undefined' ? null : new ResizeObserver(measure);
    observer?.observe(bar);
    return () => {
      observer?.disconnect();
      growingBars.delete(self);
      publishPhoneActionExtra();
    };
  }, [reason, wrap]);
}

export interface ButtonProps extends ButtonHTMLAttributes<HTMLButtonElement> {
  tone?: ButtonTone;
  busy?: boolean;
  disabledReason?: string;
  icon?: ReactNode;
  fullWidth?: boolean;
  /**
   * Its icon alone, where a row has no room for its words (useFitSteps): the words stay its name for a screen reader
   * and, unless `title` says more, its tooltip. It is the same button, so focus stays on it. Needs `icon`.
   */
  compact?: boolean;
  result?: 'saved';
  savable?: boolean;
  onResultEnd?: () => void;
}

export const Button = forwardRef<HTMLButtonElement, ButtonProps>(function Button({
  tone = 'main',
  busy = false,
  disabledReason,
  icon,
  fullWidth = false,
  compact: compactAsked = false,
  result,
  savable = false,
  onResultEnd,
  type = 'button',
  disabled = false,
  children,
  className = '',
  onClick,
  'aria-describedby': describedBy,
  title,
  ...props
}, ref) {
  const reasonId = useId();
  const reason = disabledReason?.trim();
  const wrapRef = useRef<HTMLSpanElement>(null);
  usePhoneActionGrowth(wrapRef, reason);
  const language = useStandardLanguage();
  const text = standardText[language];
  const direction = standardDirection(language);
  const undo = useOptionalUndo();
  const [localAnnouncement, setLocalAnnouncement] = useState<{ id: number; text: string } | null>(null);
  const [manualResult, setManualResult] = useState(false);
  const [automaticBusy, setAutomaticBusy] = useState(false);
  const [automaticResult, setAutomaticResult] = useState(false);
  const automaticLock = useRef(false);
  const mounted = useRef(true);
  const nextAnnouncement = useRef(0);
  const resultEnd = useRef(onResultEnd);
  resultEnd.current = onResultEnd;
  const isBusy = busy || automaticBusy;
  const showResult = manualResult || automaticResult;
  const isDisabled = disabled || Boolean(reason);
  const isBlocked = isDisabled || isBusy || showResult;
  const reservesResult = savable || result === 'saved';
  const compact = compactAsked && Boolean(icon);
  const classes = [
    'standard-button',
    `standard-button--${tone}`,
    fullWidth && 'standard-button--full',
    compact && 'standard-icon-button standard-button--compact',
    isBusy && 'standard-button--busy',
    className,
  ].filter(Boolean).join(' ');

  useEffect(() => {
    mounted.current = true;
    return () => {
      mounted.current = false;
      automaticLock.current = false;
    };
  }, []);

  useEffect(() => {
    if (result !== 'saved') {
      setManualResult(false);
      return;
    }
    setManualResult(true);
    const timer = window.setTimeout(() => {
      setManualResult(false);
      resultEnd.current?.();
    }, 2000);
    return () => window.clearTimeout(timer);
  }, [result]);

  useEffect(() => {
    if (!showResult) return;
    if (undo) undo.announce(text.saved);
    else setLocalAnnouncement({ id: ++nextAnnouncement.current, text: text.saved });
  }, [showResult, text.saved, undo]);

  const handleClick: MouseEventHandler<HTMLButtonElement> = (event) => {
    if (isBlocked || automaticLock.current) {
      event.preventDefault();
      return;
    }
    const pending = (onClick as ((event: MouseEvent<HTMLButtonElement>) => unknown) | undefined)?.(event);
    if (!pending || (typeof pending !== 'object' && typeof pending !== 'function')
      || typeof (pending as PromiseLike<void>).then !== 'function') return;
    automaticLock.current = true;
    setAutomaticBusy(true);
    Promise.resolve(pending).then(() => {
      if (!mounted.current) return;
      setAutomaticBusy(false);
      if (!savable) {
        automaticLock.current = false;
        return;
      }
      setAutomaticResult(true);
      const timer = window.setTimeout(() => {
        if (!mounted.current) return;
        automaticLock.current = false;
        setAutomaticResult(false);
      }, 2000);
      return timer;
    }, () => {
      if (!mounted.current) return;
      automaticLock.current = false;
      setAutomaticBusy(false);
    });
  };

  return (
    <span ref={wrapRef} className={`standard-button-wrap${fullWidth ? ' standard-button-wrap--full' : ''}`} dir={direction}>
      <button
        {...props}
        ref={ref}
        type={type}
        title={title ?? (compact && typeof children === 'string' ? children : undefined)}
        className={classes}
        disabled={isDisabled}
        aria-disabled={isBlocked || undefined}
        aria-busy={isBusy || undefined}
        aria-describedby={[describedBy, reason && reasonId].filter(Boolean).join(' ') || undefined}
        data-tone={tone}
        data-result={showResult ? 'saved' : undefined}
        onClick={handleClick}
      >
        <span className="standard-button__content" aria-hidden={showResult || undefined}>
          {icon && <span className="standard-button__icon" aria-hidden="true">{icon}</span>}
          <span className={compact ? 'standard-visually-hidden' : undefined}>{children}</span>
        </span>
        {reservesResult && (
          <span className="standard-button__result" aria-hidden={!showResult}>
            <Check aria-hidden="true" />
            <span>{text.saved}</span>
          </span>
        )}
        {isBusy && <span className="standard-button__spinner" aria-hidden="true" />}
      </button>
      {reason && <span id={reasonId} className="standard-button__reason">{reason}</span>}
      {!undo && (
        <div className="standard-live-region" role="status" aria-live="polite" aria-atomic="true">
          {localAnnouncement && <span key={localAnnouncement.id}>{localAnnouncement.text}</span>}
        </div>
      )}
    </span>
  );
});

export interface IconButtonProps extends Omit<ButtonHTMLAttributes<HTMLButtonElement>, 'children'> {
  label: string;
  icon: ReactNode;
  tone?: 'quiet' | 'danger';
}

export function IconButton({
  label,
  icon,
  tone = 'quiet',
  type = 'button',
  className = '',
  ...props
}: IconButtonProps) {
  const language = useStandardLanguage();
  return (
    <button
      {...props}
      dir={standardDirection(language)}
      type={type}
      aria-label={label}
      className={`standard-button standard-button--${tone} standard-icon-button ${className}`.trim()}
      data-tone={tone}
    >
      <span className="standard-button__icon" aria-hidden="true">{icon}</span>
    </button>
  );
}
