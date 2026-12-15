import { useEffect, useRef, type ReactNode } from 'react';
import { Button } from '@/components/ui/standard/Button';
import { StatusChip } from '@/components/ui/standard/Chips';
import { formatDate } from '@/components/ui/standard/dates';
import { latinDigits, number } from '@/components/ui/standard/format';
import { backIcon, icons } from '@/components/ui/standard/icons';
import { standardDirection, type StandardLanguage } from '@/components/ui/standard/language';
import { Num } from '@/components/ui/standard/Num';
import { Tabs } from '@/components/ui/standard/Tabs';
import { inventoryTotals, STATUS_OPTIONS } from '@/lib/inventory/commercial';
import { fieldByCandidates, optionsFor, type ProjectView } from '@/lib/projects/projectView';
import { useSignedImage } from '@/lib/projects/useSignedImage';
import { FilesTab } from '@/pages/Projects/components/ProjectExtraTabs';
import UnitsInventory from '@/pages/Projects/components/UnitsInventory';
import PaymentPlansTabPane from '@/pages/Records/components/PaymentPlansTabPane';
import type { AppModel, AppRecord } from '@/types';
import { useHas } from '@/lib/access/useAccess';
import { BuildingsPanel } from '../reader/BuildingsPanel';
import { ProjectPlansPanel } from '../reader/ProjectPlansPanel';
import { TypePlansPanel } from '../reader/TypePlansPanel';
import { ProjectMarketingTab } from '../marketing/ProjectMarketingTab';
import { ProjectReader } from '../reader/ProjectReader';
import { readerText } from '../reader/readerText';
import { inventoryText } from './inventoryText';
import type { InventoryNav } from './types';

export type ProjectTab = 'overview' | 'units' | 'files' | 'reader' | 'marketing';
const PROJECT_TABS: ProjectTab[] = ['overview', 'units', 'files', 'reader', 'marketing'];

/** The project's picture, or a building drawn on sand when it has none (no gradient, B1.8). */
export function ProjectImage({ view }: { view: ProjectView }) {
  const image = useSignedImage(view.imageRef);
  return image
    ? <img src={image} alt={view.name ?? ''} className="inventory-image" />
    : <div className="inventory-image inventory-image--empty"><icons.projects aria-hidden="true" /></div>;
}

/** A stored date (handover) in B6.3 form; a value that is not a date is shown as stored. */
function dateText(raw: unknown, language: StandardLanguage) {
  if (raw == null || raw === '') return '—';
  const text = latinDigits(String(raw));
  if (!/^\d{4}-\d{2}-\d{2}/.test(text)) return text;
  try {
    return formatDate(text.slice(0, 10), new Date(), language);
  } catch {
    return text;
  }
}

/**
 * A project's page inside the projects section (PARITY E): back to the list, «تعديل المشروع» (the state's one main
 * button), the name, and its three tabs kept in `?tab=`: the overview (licence card, picture, description, facts,
 * amenities, location link, the inventory summary whose rows open the filtered units, payment plans), its units and
 * its files. The licence card, payment plans, units and files are the shared pieces, unchanged.
 */
export function ProjectPage({ project, model, units, tab, onTab, onBack, backTo = 'projects', onEdit, editIsMain = true, tools, nav, language }: {
  project: ProjectView;
  model: AppModel | undefined;
  units: AppRecord[];
  tab: ProjectTab;
  onTab: (tab: ProjectTab) => void;
  onBack: () => void;
  /** Where back returns: the overview when the project was opened from its comparison. */
  backTo?: 'projects' | 'overview';
  onEdit?: () => void;
  /** False while the units tab's «إضافة وحدة» is the state's main button (P1.2). */
  editIsMain?: boolean;
  /** The page's refresh, in the same row as back and edit (UI-INV-03). */
  tools?: ReactNode;
  nav: InventoryNav;
  language: StandardLanguage;
}) {
  const t = inventoryText(language);
  const isAr = language === 'ar';
  // The reader tab is for people who may read files into units (inventory.reader); the database enforces it too.
  const canRead = useHas('inventory', 'inventory.reader');
  // Without the reader, its link opens the overview, never an empty tab (UI review r1, UI-11).
  // The Marketing tab (docs/marketing/results.md) is for the project's editors (projects.marketing_view) and for marketing
  // people (Marketing performance.project_tab_view); the database reader accepts the same two keys.
  const canMarketingHere = useHas('inventory', 'projects.marketing_view');
  const canMarketingThere = useHas('marketing', 'performance.project_tab_view');
  const canMarketing = canMarketingHere || canMarketingThere;
  const shownTab: ProjectTab = (tab === 'reader' && !canRead) || (tab === 'marketing' && !canMarketing) ? 'overview' : tab;
  // C2: the page's heading takes focus when a project opens.
  const heading = useRef<HTMLHeadingElement>(null);
  useEffect(() => { heading.current?.focus(); }, [project.id]);
  const Back = backIcon(standardDirection(language));
  const totals = inventoryTotals(units);
  const data = project.raw.data;
  const progress = Number(data.construction_progress);
  const facts: Array<[string, string]> = [
    [t.location, [project.city, project.district].filter(Boolean).join(' · ') || '—'],
    [t.construction, project.construction ? (isAr ? project.construction.label_ar : project.construction.label_en) : '—'],
    [t.progressPercent, data.construction_progress != null && Number.isFinite(progress) ? number(progress) : data.construction_progress == null ? '—' : latinDigits(String(data.construction_progress))],
    [t.expectedHandover, dateText(data.handover_date, language)],
  ];
  const amenities = optionsFor(fieldByCandidates(model, ['preferred_amenities', 'facilities']), data.preferred_amenities ?? data.facilities);

  const overview = (
    <div className="inventory-project-grid">
      <section className="inventory-panel" aria-label={project.name ?? t.projectTabs.overview}>
        <ProjectImage view={project} />
        <p className="inventory-paragraph">{String(data.description ?? data.project_description ?? '—')}</p>
        <dl className="inventory-facts">
          {facts.map(([label, value]) => (
            <div key={label} className="inventory-facts__row">
              <dt>{label}</dt>
              <dd><Num>{value}</Num></dd>
            </div>
          ))}
        </dl>
        {amenities.length > 0 && (
          <ul className="inventory-chips" aria-label={t.amenities}>
            {amenities.map((o) => <li key={o.value}><StatusChip tone="sand">{isAr ? o.label_ar : o.label_en}</StatusChip></li>)}
          </ul>
        )}
        {project.locationLink && (
          <a className="inventory-link" href={project.locationLink} target="_blank" rel="noreferrer">
            <icons.home aria-hidden="true" />
            <span>{t.openLocation}</span>
          </a>
        )}
      </section>
      <section className="inventory-panel" aria-labelledby="inventory-summary-title">
        <h3 id="inventory-summary-title">{t.summary}</h3>
        <ul className="inventory-summary">
          {STATUS_OPTIONS.map((s) => (
            <li key={s.value}>
              <button type="button" className="inventory-summary__row" onClick={() => nav.jump('units', s.value, project.id)}>
                <span>{isAr ? s.label_ar : s.label_en}</span>
                <Num className="inventory-summary__count">{number(totals[s.value as 'available'])}</Num>
              </button>
            </li>
          ))}
        </ul>
        <div className="inventory-legacy"><PaymentPlansTabPane projectId={project.id} /></div>
      </section>
      <BuildingsPanel projectId={project.id} language={language} />
      <ProjectPlansPanel projectId={project.id} language={language} />
      <TypePlansPanel projectId={project.id} projectModelId={project.raw.model_id} units={units} language={language} />
    </div>
  );

  return (
    <section className="inventory-section" aria-labelledby="inventory-project-title">
      <div className="inventory-project-head">
        <Button tone="quiet" icon={<Back />} onClick={onBack}>{backTo === 'overview' ? t.backOverview : t.back}</Button>
        <div className="inventory-project-head__tools">
          {tools}
          {onEdit && <Button tone={editIsMain && shownTab !== 'reader' ? 'main' : 'secondary'} onClick={onEdit}>{t.edit}</Button>}
        </div>
      </div>
      <h2 id="inventory-project-title" ref={heading} tabIndex={-1} className="inventory-project-title">{project.name}</h2>
      <Tabs
        label={t.projectSections}
        selectedKey={shownTab}
        onChange={(key) => onTab(key as ProjectTab)}
        items={PROJECT_TABS.filter((key) => (key !== 'reader' || canRead) && (key !== 'marketing' || canMarketing)).map((key) => ({
          key,
          label: key === 'reader' ? readerText(language).tab : t.projectTabs[key],
          content: key !== shownTab ? null
            : key === 'overview' ? overview
              : key === 'units'
                ? <div className="inventory-legacy"><UnitsInventory key={project.id} projectId={project.id} projectName={project.name} project={project} isAr={isAr} /></div>
                : key === 'reader'
                  ? <ProjectReader key={project.id} projectId={project.id} language={language} />
                  : key === 'marketing'
                    ? <ProjectMarketingTab key={project.id} projectId={project.id} language={language}
                      units={{ total: totals.total, available: totals.available, requested: totals.requested_reservation, open: totals.open }} />
                  : <div className="inventory-legacy"><FilesTab record={project.raw} isAr={isAr} /></div>,
        }))}
      />
    </section>
  );
}
