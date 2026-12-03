import { useStandardLanguage } from '@/components/ui/standard/language';
/** Thin legacy-call adapters. UI and choice/date/focus behavior live in the shared standard kit. */
import { Children, cloneElement, isValidElement, useId, type ReactNode, type ReactElement, type InputHTMLAttributes, type TextareaHTMLAttributes, type ChangeEvent } from 'react';
import { SelectField, type SelectFieldOption } from '@/components/ui/standard/SelectField';
import { TextField, Tick, type TextFieldProps } from '@/components/ui/standard/Field';
import { TimePicker } from '@/components/ui/standard/TimePicker';
import { DatePicker } from '@/components/ui/standard/DatePicker';
import { DateTimePicker } from '@/components/ui/standard/DateTimePicker';
import { PageTop } from '@/components/ui/standard/PageTop';
import { useNarrowScreen } from '@/components/ui/standard/responsive';
import { Button, type ButtonProps } from '@/components/ui/standard/Button';
import type { TimeSlot } from '@/components/ui/standard/TimeChoices';
import './standardControls.css';
import '@/components/ui/standard/Frame.css';

/** Desktop saves stay at the form's end. The phone reuses the standard single-action bar and spacer. */
export function MarketingSaveBar({ children }: { children: ReactNode }) {
  const phone = useNarrowScreen(), list = Children.toArray(children);
  const isMain = (node: ReactNode) => isValidElement<ButtonProps>(node) && (node.props.tone === 'main' || /(?:^|\s)primary(?:\s|$)/.test(node.props.className ?? ''));
  const main = list.find(isMain);
  if (!phone || !isValidElement<ButtonProps>(main)) return <div className="marketing-savebar">{children}</div>;
  return <><div className="marketing-savebar">{list.filter((node) => node !== main)}</div>
    <div aria-hidden style={{ height: 'calc(72px + var(--standard-phone-action-extra, 0px))' }} />
    <div className="standard-frame__bottom"><div className="standard-frame__phone-action">{cloneElement(main, { fullWidth: true })}</div></div></>;
}

export interface MarketingValueEvent { target: { value: string } }
const eventFor = (value: string): MarketingValueEvent => ({ target: { value } });
function textOf(node: ReactNode): string {
  if (typeof node === 'string' || typeof node === 'number') return String(node);
  if (Array.isArray(node)) return node.map(textOf).join('');
  return isValidElement<{ children?: ReactNode }>(node) ? textOf(node.props.children) : '';
}
function optionsOf(nodes: ReactNode, group?: string, parentDisabled = false): SelectFieldOption[] {
  const out: SelectFieldOption[] = [];
  Children.forEach(nodes, (node) => {
    if (!isValidElement<{ value?: string | number; label?: string; disabled?: boolean; children?: ReactNode }>(node)) return;
    if (node.type === 'option') { const label = textOf(node.props.children); out.push({ value: String(node.props.value ?? label), label, group, disabled: parentDisabled || node.props.disabled }); }
    else out.push(...optionsOf(node.props.children, node.type === 'optgroup' ? node.props.label : group, parentDisabled || Boolean(node.type === 'optgroup' && node.props.disabled)));
  });
  return out;
}
export function MarketingSelect({ label, value, children, onChange, disabled, hideLabel = false, id }: {
  id?: string; label: ReactNode; value: string | number | null | undefined; children: ReactNode; onChange: (event: MarketingValueEvent) => void; disabled?: boolean; hideLabel?: boolean;
}) {
  return <div id={id}><SelectField label={textOf(label)} value={value} options={optionsOf(children)} onChange={(next) => onChange(eventFor(next))} disabled={disabled} hideLabel={hideLabel} /></div>;
}
const MINUTES: TimeSlot[] = Array.from({ length: 1440 }, (_, minute) => ({ time: `${String(Math.floor(minute / 60)).padStart(2, '0')}:${String(minute % 60).padStart(2, '0')}` }));
type LegacyInput = InputHTMLAttributes<HTMLInputElement>;
type LegacyText = TextareaHTMLAttributes<HTMLTextAreaElement>;
/** Native text and number change callbacks receive the shared field's real input event, preserving numeric constraints. */
export function MarketingFieldControl({ label: labelNode, child, hint, error }: { label: ReactNode; child: ReactElement; hint?: string; error?: string }) {
  const label = textOf(labelNode);
  const generatedId = useId(), ar = useStandardLanguage() === 'ar';
  const props = child.props as LegacyInput & { children?: ReactNode };
  const value = props.value == null ? '' : String(props.value);
  hint ??= props.title;
  if (child.type === 'select') return <div className="marketing-field-support"><MarketingSelect label={label} value={value} disabled={props.disabled} onChange={props.onChange as unknown as (event: MarketingValueEvent) => void}>{props.children}</MarketingSelect>{hint && <p>{hint}</p>}{error && <p className="marketing-field-support__error" role="alert">{error}</p>}</div>;
  if (props.type === 'date' || props.type === 'datetime-local') {
    const update = (next: string) => (props.onChange as unknown as (event: MarketingValueEvent) => void)?.(eventFor(next));
    return <div className="marketing-field-support">{props.type === 'date'
      ? <DatePicker label={label} value={value} onChange={update} allowPast past={false} disabled={props.disabled} min={props.min == null ? undefined : String(props.min)} max={props.max == null ? undefined : String(props.max)} clearable={!props.required} />
      : <DateTimePicker label={label} value={value} onChange={update} allowPast disabled={props.disabled} min={props.min == null ? undefined : String(props.min)} max={props.max == null ? undefined : String(props.max)} from="00:00" to="23:59" step={1} slots={MINUTES} clearable={!props.required} />}
      {hint && <p>{hint}</p>}{error && <p className="marketing-field-support__error" role="alert">{error}</p>}</div>;
  }
  if (props.type === 'time') return <div className="marketing-field-support"><TimePicker label={label} value={value} onChange={(next) => { if (next !== value.slice(0, 5)) (props.onChange as unknown as (event: MarketingValueEvent) => void)?.(eventFor(next)); }} from={String(props.min ?? '00:00')} to={String(props.max ?? '23:59')} step={1} slots={MINUTES} allowPast disabled={props.disabled} />{!props.required && value && <Button tone="quiet" disabled={props.disabled} onClick={() => (props.onChange as unknown as (event: MarketingValueEvent) => void)?.(eventFor(''))}>{ar ? 'استخدام الوقت الافتراضي' : 'Use the default time'}</Button>}{hint && <p>{hint}</p>}{error && <p className="marketing-field-support__error" role="alert">{error}</p>}</div>;
  if (props.type === 'checkbox') return <Tick className="marketing-standard-tick" label={label} description={hint} checked={Boolean(props.checked)} disabled={props.disabled} onChange={(checked) => { (props.onChange as unknown as (event: { target: { checked: boolean } }) => void)?.({ target: { checked } }); }} />;
  const allowed = ['text', 'email', 'search', 'tel', 'password', 'url', 'number'];
  if (!['', 'text', ...allowed].includes(props.type ?? '')) {
    // Specialized company colour/range/file controls keep their exact native input and event contract.
    const id = props.id ?? generatedId;
    return <div className="marketing-field-support"><label htmlFor={id}>{label}</label>{cloneElement(child as ReactElement<{ id?: string }>, { id })}{hint && <p>{hint}</p>}{error && <p className="marketing-field-support__error" role="alert">{error}</p>}</div>;
  }
  const type = allowed.includes(props.type ?? '') ? props.type as TextFieldProps['type'] : 'text';
  const textarea = child.type === 'textarea';
  return <TextField id={props.id} name={props.name} label={label} value={value} type={type} textarea={textarea} rows={textarea ? (child.props as LegacyText).rows : undefined}
    hint={hint} error={error} disabled={props.disabled} required={props.required} readOnly={props.readOnly} maxLength={props.maxLength} inputMode={props.inputMode} min={props.min} max={props.max} step={props.step}
    dir={props.dir === 'ltr' || props.dir === 'rtl' || props.dir === 'auto' ? props.dir : undefined} placeholder={props.placeholder} autoComplete={props.autoComplete}
    autoFocus={props.autoFocus} onBlur={(event) => { (props.onBlur as unknown as (value: typeof event) => void)?.(event); }} onFocus={(event) => { (props.onFocus as unknown as (value: typeof event) => void)?.(event); }} onKeyDown={(event) => { (props.onKeyDown as unknown as (value: typeof event) => void)?.(event); }}
    onChange={(_next, event) => { if (event) { if (textarea) (child.props as LegacyText).onChange?.(event as ChangeEvent<HTMLTextAreaElement>); else props.onChange?.(event as ChangeEvent<HTMLInputElement>); } }} />;
}
export function MarketingButton({ children, tone: suppliedTone, className = '', icon: suppliedIcon, ...props }: ButtonProps) {
  const content = Children.toArray(children).map((child) => isValidElement<{ size?: number }>(child) && typeof child.props.size === 'number' ? cloneElement(child, { size: 20 }) : child), first = content[0];
  const childIcon = isValidElement<{ size?: number }>(first) && typeof first.props.size === 'number' ? first : undefined;
  const tone = suppliedTone ?? (/(?:^|\s)primary(?:\s|$)/.test(className) ? 'main' : /(?:^|\s)danger(?:\s|$)/.test(className) ? 'danger' : 'secondary');
  const icon = suppliedIcon ?? childIcon, body = childIcon ? content.slice(1) : content;
  const iconOnly = Boolean(icon) && body.length === 0;
  const kept = className.split(/\s+/).filter((name) => !['app-btn', 'primary', 'danger', 'icon', 'mw-icon-btn'].includes(name)).join(' ');
  return <Button {...props} tone={tone} className={`${kept}${iconOnly ? ' standard-button--icon' : ''}`.trim()} icon={icon}
    aria-label={props['aria-label'] ?? (iconOnly ? props.title : undefined)}>{body}</Button>;
}

/** These legacy modal actions are zero-argument commands; navigation links stay links. */
export function standardMarketingFooter(node: ReactNode, busy: boolean, disabledReason: string): ReactNode {
  return Children.map(node, (child) => {
    if (!isValidElement<{ children?: ReactNode; className?: string; disabled?: boolean; type?: 'button' | 'submit'; form?: string; title?: string; 'aria-describedby'?: string; onClick?: () => void | Promise<void> }>(child)) return child;
    const props = child.props;
    if (child.type === 'button') {
      const main = /(?:^|\s)primary(?:\s|$)/.test(props.className ?? '');
      const tone = main ? 'main' : /(?:^|\s)danger(?:\s|$)/.test(props.className ?? '') ? 'danger' : 'secondary';
      // The footer is drawn outside the dialog's <form>, so a submit button reaches its form only through `form`.
      return <MarketingButton key={child.key} tone={tone} type={props.type ?? 'submit'} form={props.form} busy={busy && main} disabled={busy || props.disabled}
        aria-describedby={props['aria-describedby']} disabledReason={props.disabled && !busy && !props['aria-describedby'] ? props.title || disabledReason : undefined} onClick={props.onClick}>{props.children}</MarketingButton>;
    }
    return cloneElement(child, { children: standardMarketingFooter(props.children, busy, disabledReason) });
  });
}

/** App-owned page headings; the company's actual design/print content remains separate. */
export function MarketingPageTitle({ children }: { children: ReactNode }) {
  return <PageTop title={children} phone={useNarrowScreen()} />;
}

export function MarketingTick({ label, checked, onChange, disabled, value, name, id }: {
  label: ReactNode; checked?: boolean; disabled?: boolean; value?: string | number | readonly string[]; name?: string; id?: string;
  onChange?: (event: { target: { checked: boolean; value: string; name: string; id: string } }) => void;
}) {
  return <Tick className="marketing-standard-tick" id={id} label={label} checked={Boolean(checked)} disabled={disabled} onChange={(next) => onChange?.({ target: { checked: next, value: value == null ? '' : String(value), name: name ?? '', id: id ?? '' } })} />;
}
