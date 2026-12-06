// A value the person cannot change (a number from Meta, an account id): a muted box with a lock, never an editable
// text box, with an optional copy button. 21st.dev had no read-only-with-copy field, so this is our own, in B1 colours.
import { useEffect, useId, useState } from 'react';
import { Copy, Lock } from 'lucide-react';
import { IconButton } from '@/components/ui/standard/Button';
import '@/components/ui/standard/tokens.css';
import './waui.css';

export function ReadOnlyValue({ label, value, ar, copy = false, dir = 'ltr', hint }: {
  label: string; value: string; ar: boolean; copy?: boolean; dir?: 'ltr' | 'rtl' | 'auto'; hint?: string;
}) {
  const id = useId();
  const [copied, setCopied] = useState(false);
  useEffect(() => {
    if (!copied) return;
    const timer = window.setTimeout(() => setCopied(false), 2000);
    return () => window.clearTimeout(timer);
  }, [copied]);
  const shown = value || (ar ? 'غير متوفر بعد' : 'Not available yet');
  return (
    <div className="wa-readonly">
      <label htmlFor={id} className="wa-readonly__label">{label}</label>
      <div className="wa-readonly__box">
        <Lock className="wa-readonly__lock" aria-hidden="true" />
        <input id={id} className="wa-readonly__input" readOnly value={shown} dir={value ? dir : 'auto'} aria-describedby={hint ? `${id}-hint` : undefined} />
        {copy && value && (copied
          ? <span className="wa-readonly__copied" role="status">{ar ? 'نُسخ' : 'Copied'}</span>
          : <IconButton label={ar ? `نسخ ${label}` : `Copy ${label}`} icon={<Copy />} onClick={() => { void navigator.clipboard?.writeText(value).then(() => setCopied(true), () => undefined); }} />)}
      </div>
      {hint && <p id={`${id}-hint`} className="wa-readonly__hint">{hint}</p>}
    </div>
  );
}
