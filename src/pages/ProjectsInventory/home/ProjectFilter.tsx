import { SearchPicker } from '@/components/ui/standard/SearchPicker';
import type { StandardLanguage } from '@/components/ui/standard/language';
import type { ProjectView } from '@/lib/projects/projectView';
import { inventoryText } from './inventoryText';

/**
 * PARITY B7 / G4: the project filter, «جميع المشاريع» plus every project, as a search picker (P4.2) instead of the
 * browser dropdown. The current choice stays visible on the field (P4.5).
 */
export function ProjectFilter({ views, value, onChange, language }: {
  views: ProjectView[];
  value: string;
  onChange: (id: string) => void;
  language: StandardLanguage;
}) {
  const t = inventoryText(language);
  const options = [
    { value: '', label: t.allProjects },
    ...views.map((v) => ({ value: v.id, label: v.name ?? '—', keywords: [v.city, v.district].filter(Boolean).join(' ') })),
  ];
  const chosen = options.find((option) => option.value === value);
  return (
    <SearchPicker
      label={t.project}
      options={options}
      value={value}
      valueLabel={chosen?.label ?? t.allProjects}
      onChange={(next) => onChange(next)}
      recentKey="inventory-project-filter"
      searchPlaceholder={t.findProject}
    />
  );
}
