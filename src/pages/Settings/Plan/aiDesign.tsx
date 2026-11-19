/** Shared design controls for the app-owned AI settings chrome; billing/print data stays with its pages. */
import { Children, isValidElement, type ReactNode } from 'react';
import { Button as StandardButton, type ButtonProps } from '@/components/ui/standard/Button';
import { ChoiceButtons } from '@/components/ui/standard/ChoiceButtons';
import { SearchPicker } from '@/components/ui/standard/SearchPicker';
import { FailureBanner } from '@/components/ui/standard/FailureBanner';
import { NoAccessState } from '@/components/ui/standard/States';
import { UserFacingError } from '@/components/ui/standard/UserFacingError';
export function Button({ label, tone = 'secondary', children, icon: suppliedIcon, ...props }: Omit<ButtonProps, 'tone'> & { label?: string; tone?: 'primary' | 'secondary' | 'danger' | 'quiet' }) {
  const content = Children.toArray(children), first = content[0];
  const childIcon = isValidElement<{ size?: number }>(first) && typeof first.props.size === 'number' ? first : undefined;
  return <StandardButton {...props} icon={suppliedIcon ?? childIcon} tone={tone === 'primary' ? 'main' : tone} aria-label={label}>{childIcon ? content.slice(1) : children}</StandardButton>;
}
export function AiPicker({ label, value, options, onChange }: { label: string; value: string; options: Array<{ value: string; label: string; keywords?: string }>; onChange: (value: string) => void }) {
  return options.length <= 7 ? <ChoiceButtons label={label} value={value} options={options} onChange={onChange} />
    : <SearchPicker label={label} value={value} options={options} onChange={onChange} noRecent />;
}
export function ReadFailure({ message, retry, dismiss, retryLabel, children }: { message: string; retry: () => Promise<unknown>; dismiss?: () => void; retryLabel?: string; children?: ReactNode }) {
  if (/^(You do not have permission|لا تملك صلاحية)/.test(message)) return <NoAccessState message={message} />;
  const onRetry = async () => { if (await retry() === false) throw new UserFacingError(message); };
  return <div className="mb-4">{dismiss ? <FailureBanner message={message} attempt={1} onClose={dismiss} onRetry={onRetry} retryLabel={retryLabel} />
    : <FailureBanner placement="in-place" message={message} attempt={1} onRetry={onRetry} retryLabel={retryLabel} />}{children}</div>;
}
