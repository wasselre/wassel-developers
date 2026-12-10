import type { CSSProperties, ReactNode } from 'react';
import { HelpButton } from '@/components/ui/standard/HelpButton';

export const lineColors = {
  cream: '#F8F5E9', white: '#FFFFFF', shade: '#302820', earth: '#6B4226', sand: '#E8D9C0',
  copper: '#B8734F', danger: '#8E2F22', dangerBg: '#F6DED8', success: '#2F5634', successBg: '#E2ECDF',
  border: 'rgba(107,66,38,0.24)',
} as const;

/** `hintInHelp` puts an explanation behind an ⓘ beside the title (P13.S7.1); leave it off for a hint that is a rule or warning (P13.S7.4). */
export function LinePanel({ title, hint, hintInHelp = false, children }: { title: string; hint?: string; hintInHelp?: boolean; children: ReactNode }) {
  return <section className="mb-5 min-w-0 rounded-2xl border bg-white p-4 sm:p-5" style={{ borderColor: lineColors.border }}>
    <div className="mb-4 min-w-0">
      <div className="flex items-center gap-2"><h3 className="text-xl font-bold" style={{ color: lineColors.shade }}>{title}</h3>{hint && hintInHelp && <HelpButton topic={title}><p>{hint}</p></HelpButton>}</div>
      {hint && !hintInHelp && <p className="mt-2 text-base leading-7" style={{ color: lineColors.earth }}>{hint}</p>}
    </div>
    {children}
  </section>;
}

export function LineButton({ children, onClick, disabled = false, tone = 'secondary', type = 'button', label, expanded, controls }: {
  children: ReactNode; onClick?: () => void; disabled?: boolean; tone?: 'primary' | 'secondary' | 'danger' | 'quiet'; type?: 'button' | 'submit'; label?: string;
  /** For a button that shows or hides a region: aria-expanded and aria-controls. */
  expanded?: boolean; controls?: string;
}) {
  const style: CSSProperties = tone === 'primary'
    ? { background: lineColors.earth, color: lineColors.cream, borderColor: lineColors.earth }
    : tone === 'danger'
      ? { background: lineColors.danger, color: lineColors.white, borderColor: lineColors.danger }
      : { background: tone === 'quiet' ? 'transparent' : lineColors.white, color: lineColors.earth, borderColor: tone === 'quiet' ? 'transparent' : lineColors.border };
  return <button type={type} aria-label={label} aria-expanded={expanded} aria-controls={controls} onClick={onClick} disabled={disabled}
    className="inline-flex min-h-11 min-w-11 items-center justify-center gap-2 rounded-xl border px-4 py-2 text-base font-bold focus-visible:outline-2 focus-visible:outline-offset-2 disabled:opacity-50"
    style={style}>{children}</button>;
}

export const lineInputClass = 'min-h-14 w-full rounded-xl border bg-white px-3 py-2 text-base focus:outline-2 focus:outline-offset-1';
export const lineInputStyle: CSSProperties = { borderColor: lineColors.border, color: lineColors.shade };

export function LineField({ label, children }: { label: string; children: ReactNode }) {
  return <label className="grid gap-2 text-base font-bold" style={{ color: lineColors.earth }}><span>{label}</span>{children}</label>;
}

export function LineNotice({ children, tone = 'neutral', role = 'status' }: { children: ReactNode; tone?: 'neutral' | 'error' | 'success'; role?: 'status' | 'alert' }) {
  const style = tone === 'error' ? { background: lineColors.dangerBg, color: lineColors.danger }
    : tone === 'success' ? { background: lineColors.successBg, color: lineColors.success }
      : { background: lineColors.sand, color: lineColors.shade };
  return <p role={role} className="rounded-xl p-3 text-base leading-7 break-words" style={style}>{children}</p>;
}
