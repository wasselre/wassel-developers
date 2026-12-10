import type { ReactNode } from 'react';
import { useAppStore } from '@/stores/appStore';
import { HelpButton } from '@/components/ui/standard/HelpButton';
import type { GrantScope, WorkspaceConfig, SaveAction } from '@/lib/access/types';

export const useIsAr = () => useAppStore((s) => s.language === 'ar');

/** Pick the Arabic or English variant of a bilingual row. */
export const nameOf = (isAr: boolean, row: { name_en: string; name_ar: string } | undefined) =>
  row ? (isAr ? row.name_ar || row.name_en : row.name_en || row.name_ar) : '';

export interface SectionProps {
  config: WorkspaceConfig;
  save: (action: SaveAction, payload: Record<string, unknown>) => Promise<boolean>;
  busy: boolean;
}

/** `hintInHelp` puts an explanation behind an ⓘ beside the title (P13.S7.1); leave it off for a hint that is a rule or warning (P13.S7.4). */
export function Panel({ title, hint, hintInHelp = false, actions, children }: { title: string; hint?: string; hintInHelp?: boolean; actions?: ReactNode; children: ReactNode }) {
  return (
    <section className="bg-white border border-sand/60 rounded-2xl p-5 mb-5">
      <div className="flex flex-wrap items-start justify-between gap-3 mb-4">
        <div className="min-w-0">
          <div className="flex items-center gap-2"><h3 className="text-xl font-bold text-chocolate">{title}</h3>{hint && hintInHelp && <HelpButton topic={title}><p>{hint}</p></HelpButton>}</div>
          {hint && !hintInHelp && <p className="text-lg text-(--standard-earth) mt-1 leading-relaxed">{hint}</p>}
        </div>
        {actions && <div className="flex flex-wrap gap-2 shrink-0 max-w-full">{actions}</div>}
      </div>
      {children}
    </section>
  );
}

export function Button({ children, onClick, disabled, tone = 'primary', type = 'button', label, id }: {
  children: ReactNode; onClick?: () => void; disabled?: boolean; tone?: 'primary' | 'secondary' | 'danger'; type?: 'button' | 'submit'; label?: string;
  /** Lets a page give focus back to this button (after a confirmation, say). */
  id?: string;
}) {
  const tones = {
    // Panel saves are outlined: a settings page has many panels, and none of them is the page's one main action (P1.2).
    primary: 'bg-white border border-[rgba(107,66,38,0.30)] text-[#6B4226] font-bold hover:bg-[#F8F5E9]',
    secondary: 'bg-white border border-sand text-charcoal hover:bg-sand/20',
    danger: 'bg-white border border-(--standard-danger-surface) text-(--standard-danger) hover:bg-(--standard-danger-surface)',
  };
  return (
    <button type={type} id={id} aria-label={label} onClick={onClick} disabled={disabled}
      className={`inline-flex items-center justify-center gap-1.5 px-3 py-2 min-h-[44px] min-w-[44px] md:min-h-[40px] md:min-w-0 rounded-xl text-base font-bold transition disabled:opacity-50 ${tones[tone]}`}>
      {children}
    </button>
  );
}

export const inputClass = 'w-full border border-sand rounded-xl px-3 py-2 text-base bg-white focus:outline-none focus:ring-2 focus:ring-copper';

export function Field({ label, children }: { label: string; children: ReactNode }) {
  return (
    <label className="grid gap-1.5 text-base font-bold text-(--standard-earth)">
      {label}
      {children}
    </label>
  );
}

const SCOPES: GrantScope[] = ['own', 'team', 'all'];
export const scopeLabel = (isAr: boolean, s: GrantScope) =>
  ({ own: isAr ? 'الخاص' : 'Own', team: isAr ? 'الفريق' : 'Team', all: isAr ? 'الكل' : 'All' })[s];

/** Own / Team / All picker. Options above `max` are disabled (grant only what you hold). */
export function ScopePicker({ value, onChange, max = 'all', disabled, label }: {
  value: GrantScope; onChange: (s: GrantScope) => void; max?: GrantScope | 'none'; disabled?: boolean; label: string;
}) {
  const isAr = useIsAr();
  const limit = max === 'none' ? 0 : SCOPES.indexOf(max) + 1;
  return (
    <div role="radiogroup" aria-label={label} className="inline-flex border border-sand rounded-lg overflow-hidden">
      {SCOPES.map((s, i) => {
        const on = value === s;
        return (
          <button key={s} type="button" role="radio" aria-checked={on} disabled={disabled || i >= limit}
            onClick={() => onChange(s)}
            className={`px-2.5 py-1 text-base border-s border-sand first:border-s-0 disabled:opacity-35 ${on ? 'bg-chocolate text-white font-bold' : 'bg-white text-(--standard-earth)'}`}>
            {scopeLabel(isAr, s)}
          </button>
        );
      })}
    </div>
  );
}

export function Empty({ children }: { children: ReactNode }) {
  return <p className="text-sm text-(--standard-earth) py-6 text-center">{children}</p>;
}
