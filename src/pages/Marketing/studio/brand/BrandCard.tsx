/**
 * One card of the brand board: it reads calmly, and «تعديل» opens its own fields in place (owner UI rule 10). The fields
 * write straight to the page's one draft, so closing a card keeps what was typed; a card whose words are not saved yet
 * says so once its fields are closed.
 */
import { useEffect, useRef, type ReactNode } from 'react';
import { Check, Pencil } from 'lucide-react';
import { Button } from '@/components/ui/standard/Button';
import { StatusChip } from '@/components/ui/standard/Chips';
import type { BrandSettings } from '@/lib/studioWriter/core';
import { useStudio } from '../../StudioWorkspace';
import { StudioCard } from '../pieces';

export type BrandPart = 'logo' | 'colors' | 'type' | 'company' | 'rules' | 'goals' | 'ctas';

/** What every card needs: the draft, how to change it, and whether this person may. */
export interface BrandPartProps {
  b: BrandSettings;
  set: (patch: Partial<BrandSettings>) => void;
  canEdit: boolean;
  /** This card differs from what is saved. */
  changed: boolean;
}
/** A card whose fields open in place. */
export interface BrandEditProps extends BrandPartProps {
  editing: boolean;
  onEdit: (open: boolean) => void;
}

export function BrandCard({ title, icon, help, changed, canEdit, editing, onEdit, foot, className = '', children }: {
  title: string;
  icon: ReactNode;
  help?: ReactNode;
  changed: boolean;
  /** With `onEdit`, offers the card's own «تعديل» / «إنهاء». */
  canEdit?: boolean;
  editing?: boolean;
  onEdit?: (open: boolean) => void;
  foot?: ReactNode;
  className?: string;
  children: ReactNode;
}) {
  const s = useStudio();
  const unsaved = changed && <StatusChip tone="sand">{s.text('لم يُحفظ بعد', 'Not saved yet')}</StatusChip>;
  const word = editing ? s.text('إنهاء', 'Done') : s.text('تعديل', 'Edit');
  return (
    <StudioCard className={`br-card ${className}`.trim()} title={title} icon={icon} help={help ? { topic: title, text: help } : undefined} foot={foot}
      tools={onEdit
        ? canEdit && <Button tone="secondary" icon={editing ? <Check /> : <Pencil />} aria-expanded={Boolean(editing)} aria-label={`${word}: ${title}`} onClick={() => onEdit(!editing)}>{word}</Button>
        : unsaved}>
      {/* Only a closed card needs the words, and on their own line: the head and the box being typed in never move. */}
      {onEdit && !editing && unsaved && <div className="br-unsaved">{unsaved}</div>}
      {children}
    </StudioCard>
  );
}

/** Puts the cursor in the first box of a row that was just added, so adding and typing are one move. */
export function useNewRowFocus(count: number) {
  const list = useRef<HTMLDivElement>(null), added = useRef(false);
  useEffect(() => {
    if (!added.current) return;
    added.current = false;
    const rows = list.current?.querySelectorAll('.br-row');
    rows?.[rows.length - 1]?.querySelector<HTMLInputElement>('.standard-field__input')?.focus();
  }, [count]);
  return { list, willAdd: () => { added.current = true; } };
}
