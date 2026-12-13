/**
 * Marketing material with nothing to show: what is missing as the title, and what to do about it as a sentence under it.
 * The shared EmptyState holds one line, so this keeps its look and adds the second.
 */
import { Button } from '@/components/ui/standard/Button';
import { icons } from '@/components/ui/standard/icons';
import { standardDirection, useStandardLanguage } from '@/components/ui/standard/language';
import '@/components/ui/standard/States.css';
import './material.css';

export function MaterialEmpty({ title, body, action }: { title: string; body: string; action?: { label: string; onClick: () => void } }) {
  const language = useStandardLanguage();
  return (
    <div className="standard-state standard-state--empty" dir={standardDirection(language)}>
      <span className="standard-state__icon"><icons.empty /></span>
      <h2 className="standard-state__message">{title}</h2>
      <p className="standard-state__meta material-empty__body">{body}</p>
      {action && <Button onClick={action.onClick}>{action.label}</Button>}
    </div>
  );
}
