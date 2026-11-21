import { Button, type ButtonProps } from '@/components/ui/standard/Button';
import './inventoryControls.css';
import { Children, createContext, isValidElement, useContext, useEffect, useId, useRef, useState, type ReactNode } from 'react';
import { StandardForm, useStandardForm, type StandardFormHandle } from '@/components/ui/standard/Field';
import { DatePicker } from '@/components/ui/standard/DatePicker';
import { DateTimePicker } from '@/components/ui/standard/DateTimePicker';
import { useStandardLanguage } from '@/components/ui/standard/language';
import { SelectField, type SelectFieldOption } from '@/components/ui/standard/SelectField';

interface ValueEvent { target: { value: string }; currentTarget: { value: string } }
interface Props {
  label?: string; 'aria-label'?: string; title?: string; className?: string;
  value: string | number | null | undefined; disabled?: boolean; children: ReactNode; name?: string; required?: boolean;
  onChange: (event: ValueEvent) => void;
}
const textOf = (node: ReactNode): string => Children.toArray(node).map((child) =>
  typeof child === 'string' || typeof child === 'number' ? String(child)
    : isValidElement<{ children?: ReactNode }>(child) ? textOf(child.props.children) : '').join('');
/** Preserve each inventory filter's values and handlers; the standard owns choices, search, focus and layout. */
export function InventorySelect({ label, 'aria-label': named, title, value, disabled, children, onChange, name, required }: Props) {
  const language = useStandardLanguage();
  const caption = label ?? named ?? title ?? '', validation = useInventoryRequired(caption, String(value ?? ''), required, disabled);
  const options: SelectFieldOption[] = [];
  const collect = (nodes: ReactNode, group?: string, inheritedDisabled = false) => Children.forEach(nodes, (node) => {
    if (!isValidElement<{ value?: string | number; label?: string; disabled?: boolean; children?: ReactNode }>(node)) return;
    if (node.type === 'option') options.push({ value: String(node.props.value ?? textOf(node.props.children)), label: textOf(node.props.children), group, disabled: inheritedDisabled || node.props.disabled });
    else collect(node.props.children, node.type === 'optgroup' ? node.props.label : group, inheritedDisabled || Boolean(node.type === 'optgroup' && node.props.disabled));
  });
  collect(children);
  const selected = String(value ?? '');
  if (/^[0-9a-f]{8}-[0-9a-f-]{27}$/i.test(selected) && !options.some((option) => option.value === selected)) options.push({ value: selected, label: language === 'ar' ? 'الاختيار الحالي غير متاح' : 'Current selection unavailable', disabled: true });
  return <div ref={validation.ref}><SelectField label={caption} value={value} disabled={disabled} options={options}
    onChange={(next) => { validation.clear(); onChange({ target: { value: next }, currentTarget: { value: next } }); }} />
    {name && <input type="hidden" name={name} value={value ?? ''} disabled={disabled} />}
    {validation.error && <p role="alert" className="inventory-control-error">{validation.error}</p>}</div>;
}

const InventoryFormContext = createContext<StandardFormHandle | null>(null);
/** Shared form validation includes the custom choice/date controls and focuses the first invalid control. */
export function InventoryForm({ onSubmit, children, className, form: given }: { onSubmit: (values: FormData) => void; children: ReactNode; className?: string; form?: StandardFormHandle }) {
  const own = useStandardForm(), form = given ?? own, wrapper = useRef<HTMLDivElement>(null);
  return <InventoryFormContext.Provider value={form}><div ref={wrapper}><StandardForm form={form} className={className}
    onSubmit={() => { const element = wrapper.current?.querySelector('form'); if (element) onSubmit(new FormData(element)); }}>{children}</StandardForm></div></InventoryFormContext.Provider>;
}
function useInventoryRequired(label: string, value: string, required?: boolean, disabled?: boolean) {
  const form = useContext(InventoryFormContext), id = useId(), ref = useRef<HTMLDivElement>(null), ar = useStandardLanguage() === 'ar';
  const [error, setError] = useState<string>();
  const latest = useRef({ label, value, required, disabled, ar }); latest.current = { label, value, required, disabled, ar };
  useEffect(() => form?.context.register(id, {
    check: () => { const f = latest.current, message = f.required && !f.disabled && !f.value.trim() ? (f.ar ? `اختر ${f.label}.` : `Choose ${f.label}.`) : undefined; setError(message); return message; },
    focus: () => ref.current?.querySelector<HTMLElement>('button:not(:disabled),input:not([type=hidden])')?.focus(),
  }), [form, id]);
  return { ref, error, clear: () => setError(undefined) };
}
export function InventoryDateField({ label, name, value, onChange, required, disabled, withTime = false }: {
  label: string; name: string; value: string; onChange: (value: string) => void; required?: boolean; disabled?: boolean; withTime?: boolean;
}) {
  const validation = useInventoryRequired(label, value, required, disabled);
  const update = (next: string) => { validation.clear(); onChange(next); };
  return <div ref={validation.ref}>{withTime ? <DateTimePicker label={label} value={value} onChange={update} disabled={disabled}
    from="00:00" to="23:59" step={1} allowPast optional={!required} />
    : <DatePicker label={label} value={value} onChange={update} disabled={disabled} allowPast past={false} optional={!required} />}
    <input type="hidden" name={name} value={value} disabled={disabled} />
    {validation.error && <p role="alert" className="inventory-control-error">{validation.error}</p>}</div>;
}

/** Original actions and form submission stay intact; the shared button owns focus, targets and typography. */
export function InventoryButton({ className = '', tone, ...props }: ButtonProps) {
  return <Button {...props} type={props.type ?? 'submit'} tone={tone ?? (className.includes('bg-copper') ? 'main' : 'secondary')} fullWidth={props.fullWidth ?? className.includes('w-full')} />;
}

/** Map the existing Projects button variants to the shared kit without forwarding obsolete visual overrides. */
export function InventoryLegacyButton({ variant = 'primary', ...props }: ButtonProps & { variant?: 'primary' | 'secondary' | 'danger' | 'ghost' }) {
  return <InventoryButton {...props} tone={props.tone ?? ({ primary: 'main', secondary: 'secondary', danger: 'danger', ghost: 'quiet' } as const)[variant]} />;
}
