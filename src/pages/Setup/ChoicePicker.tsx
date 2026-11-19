import { useState } from 'react';
import { ChoiceButtons } from '@/components/ui/standard/ChoiceButtons';
import { SearchPicker } from '@/components/ui/standard/SearchPicker';
import { recentChoices } from '@/lib/setup/choices';

export interface SetupChoice { id: string; label: string }

export default function ChoicePicker({ label, value, choices, onChange, searchLabel, disabled = false }: {
  label: string; value: string; choices: SetupChoice[]; onChange: (id: string) => void; searchLabel: string; disabled?: boolean;
}) {
  const [recent, setRecent] = useState<string[]>(value ? [value] : []);
  const choose = (id: string) => { onChange(id); setRecent((current) => [id, ...current.filter((previous) => previous !== id)]); };
  if (choices.length <= 7) return <ChoiceButtons label={label} value={value} onChange={choose}
    options={choices.map((choice) => ({ value: choice.id, label: choice.label, disabled }))} />;
  return <SearchPicker label={label} value={value} valueLabel={choices.find((choice) => choice.id === value)?.label}
    options={recentChoices(choices, recent).map((choice) => ({ value: choice.id, label: choice.label }))}
    searchPlaceholder={searchLabel} onChange={choose} disabled={disabled} noRecent />;
}
