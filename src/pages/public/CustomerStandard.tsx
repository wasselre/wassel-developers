import { cloneElement, type ReactElement, useState, useCallback } from 'react';
import { useNarrowScreen } from '@/components/ui/standard/responsive';
import { Button, type ButtonProps } from '@/components/ui/standard/Button';
import '@/components/ui/standard/Frame.css';
import { createPortal } from 'react-dom';
import { Overlay, useOverlayContext } from '@/components/ui/standard/Overlay';
import { SelectField, type SelectFieldOption } from '@/components/ui/standard/SelectField';
import { Children, isValidElement, useEffect, useLayoutEffect, useMemo, useRef, type CSSProperties, type ReactNode } from 'react';
import { companyThemeVars, type PublicCompanyProfile } from '@/lib/companyProfile/format';
import './customerStandard.css';

/** Public controls use the company's existing colours; the signed-in Wassel palette stays outside. */
export function customerStandardStyle(company: PublicCompanyProfile): CSSProperties {
  return { ...companyThemeVars(company),
    '--standard-earth': 'var(--color-chocolate)', '--standard-copper': 'var(--color-copper)',
    '--standard-shade': 'var(--color-charcoal)', '--standard-sand': 'var(--color-sand)',
    '--standard-cream': 'var(--color-cream)', '--standard-quiet': 'var(--color-charcoal)',
    '--standard-border-14': 'var(--color-sand)', '--standard-border-20': 'var(--color-sand)',
    '--standard-border-30': 'var(--color-sand)', '--standard-divider-10': 'var(--color-sand)',
  } as CSSProperties;
}

/** Shared dialogs portal to body. Apply the same company tokens there, then restore the previous page on exit. */
export function useCustomerTheme(company: PublicCompanyProfile) {
  const values = customerStandardStyle(company), key = JSON.stringify(values);
  useLayoutEffect(() => {
    const style = document.documentElement.style;
    const previous = Object.keys(values).map((name) => ({ name, value: style.getPropertyValue(name), priority: style.getPropertyPriority(name) }));
    for (const [name, value] of Object.entries(values)) style.setProperty(name, String(value));
    return () => { for (const entry of previous) { if (entry.value) style.setProperty(entry.name, entry.value, entry.priority); else style.removeProperty(entry.name); } };
  }, [key]);
}

/** A public response may only update the mounted secret-link scope which requested it. No token or guest draft is stored. */
export function useCustomerFence(scope: string) {
  const mounted = useRef(true), current = useRef(scope); current.current = scope;
  useEffect(() => { mounted.current = true; return () => { mounted.current = false; }; }, []);
  return useMemo(() => () => mounted.current && current.current === scope, [scope]);
}
export const customerReadFailure = (ar: boolean) => ar ? 'تعذّرت قراءة الصفحة. حاول مرة أخرى.' : 'The page could not be read. Try again.';
export const customerActionFailure = (ar: boolean) => ar ? 'لم يكتمل الإجراء. بياناتك ما زالت هنا؛ حاول مرة أخرى.' : 'The action did not finish. Your entries are still here; try again.';

interface CustomerValueEvent { target: { value: string }; currentTarget: { value: string } }
/** Existing public filters retain their values/handlers; short choices and long searches use the same shared control. */
export function CustomerSelect({ label, 'aria-label': named, value, disabled, onChange, children }: {
  label?: string; 'aria-label'?: string; value: string | number; disabled?: boolean; className?: string;
  onChange: (event: CustomerValueEvent) => void; children: ReactNode;
}) {
  const text = (node: ReactNode): string => Children.toArray(node).map((child) => typeof child === 'string' || typeof child === 'number' ? String(child) : isValidElement<{ children?: ReactNode }>(child) ? text(child.props.children) : '').join('');
  const options: SelectFieldOption[] = [];
  const collect = (nodes: ReactNode, group?: string) => Children.forEach(nodes, (node) => {
    if (!isValidElement<{ value?: unknown; children?: ReactNode; label?: string; disabled?: boolean }>(node)) return;
    if (node.type === 'option') options.push({ value: node.props.value == null ? text(node.props.children) : String(node.props.value), label: text(node.props.children), disabled: node.props.disabled, group });
    else collect(node.props.children, node.type === 'optgroup' ? node.props.label : group);
  }); collect(children);
  return <SelectField label={label ?? named ?? ''} value={value} disabled={disabled} options={options} onChange={(value) => onChange({ target: { value }, currentTarget: { value } })} />;
}

function CustomerModalBody({ children, footer, busy }: { children: ReactNode; footer?: ReactNode; busy: boolean }) {
  const overlay = useOverlayContext();
  return <><fieldset className="customer-standard customer-modal-content" disabled={busy}>{children}</fieldset>
    {footer && overlay?.actionsElement && !overlay.activeLayerId && createPortal(<div className="customer-standard customer-modal-actions">{footer}</div>, overlay.actionsElement)}</>;
}
export function CustomerModal({ title, children, footer, busy = false, onClose, wide = false }: { title: string; children: ReactNode; footer?: ReactNode; busy?: boolean; onClose: () => void; wide?: boolean }) {
  return <Overlay open title={title} onClose={onClose} size={wide ? 'wide' : 'default'} phonePresentation="sheet" closeBlocked={busy}>
    <CustomerModalBody busy={busy} footer={footer}>{children}</CustomerModalBody>
  </Overlay>;
}

/** Single scoped request lock; leaving the secret-link scope makes late completions inert. */
export function useCustomerTask(scope: string) {
  const current = useCustomerFence(scope), lock = useRef(false), [busy, setBusy] = useState(false);
  const begin = useCallback(() => { if (!current() || lock.current) return false; lock.current = true; setBusy(true); return true; }, [current]);
  const finish = () => { lock.current = false; if (current()) setBusy(false); };
  return { current, begin, finish, busy };
}
/** Customer chrome keeps company tokens while sharing the same responsive action bar. */
export function CustomerSaveBar({ primary, children }: { primary: ReactElement<ButtonProps>; children?: ReactNode }) {
  const phone = useNarrowScreen();
  return phone ? <>{children}<div aria-hidden style={{ height: 'calc(72px + var(--standard-phone-action-extra, 0px))' }} />
    <div className="standard-frame__bottom"><div className="standard-frame__phone-action">{cloneElement(primary, { fullWidth: true })}</div></div></>
    : <div className="customer-controls">{children}{primary}</div>;
}
export function CustomerButton({ className = '', tone, ...props }: ButtonProps) {
  return <Button {...props} tone={tone ?? (className.includes('bg-copper') ? 'main' : 'secondary')} fullWidth={props.fullWidth ?? className.includes('w-full')} />;
}
