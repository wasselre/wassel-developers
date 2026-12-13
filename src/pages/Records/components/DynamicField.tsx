import { useId, useMemo, useState, type ReactNode } from 'react';
import { useTranslation } from 'react-i18next';
import { v4 as uuid } from 'uuid';
import { useAppStore } from '@/stores/appStore';
import { ExternalLink, Fingerprint, Calculator, X, Plus } from 'lucide-react';
import MultiSelect from './MultiSelect';
import LookupCombobox from './LookupCombobox';
import { lookupFilterPredicate, lookupFilterDefaults } from '@/lib/lookupFilter';
import LocationCascadeField from './LocationCascadeField';
import ClientLocationField from './ClientLocationField';
import UnitPickerField from './UnitPickerField';
import { ProjectUnitsPickerField, BROWSER_UNIT_PICKER_MODELS } from './ProjectUnitsPicker';
import DynamicCell from './DynamicCell';
import NotesField from './NotesField';
import ScrapedExtrasField from './ScrapedExtrasField';
import RangeField from './RangeField';
import TableField from './TableField';
import TemplateVariablesField from './TemplateVariablesField';
import TemplatesPickerModal from './TemplatesPickerModal';
import GenerationsGallery, { GENERATION_STATUS_LABELS, GenerationStatusBadge } from './GenerationsGallery';
import { filterEligibleAssignees } from '@/lib/assigneeEligibility';
import { resolveMirror } from '@/lib/mirrorResolver';
import { shortenGoogleMapsUrl } from '@/lib/urlUtils';
import { evaluateFormulaInModel, formatFormulaValue, isFormulaErrorValue } from '@/lib/formulaEngine';
import { slugifyOptionLabel, findExistingOption, uniqueOptionValue } from '@/lib/optionSlug';
import { labelTranslatorOn, translateLabel } from '@/lib/translateLabel';
import { isTranslatableField } from '@/lib/valueTranslation/config';
import LocalizedTextInput from './LocalizedTextInput';
import {
  ImageFieldInput,
  MultiImageFieldInput,
  FileFieldInput,
  MultiFileFieldInput,
} from './DriveFieldInputs';
import { VideoFieldInput, MultiVideoFieldInput } from './VideoField';
import AttachmentFieldInput from './AttachmentFieldInput';
import FieldConstraintControl from '@/components/matching/FieldConstraintControl';
import { CONSTRAINT_BY_SLUG, type RequirementConstraints } from '@/lib/matching/constraints';
import type { AttachmentRef, FieldOption, ModelField } from '@/types';
import { componentsWithCounts } from '@/lib/projects/unitComponentCounts';
import { useDisplayFieldPending } from '@/lib/recordHydration';
import { IconButton, Button } from '@/components/ui/standard/Button';
import { ChoiceButtons } from '@/components/ui/standard/ChoiceButtons';
import { DatePicker } from '@/components/ui/standard/DatePicker';
import { DateTimePicker } from '@/components/ui/standard/DateTimePicker';
import { PhoneField, Switch, TextField } from '@/components/ui/standard/Field';
import { SearchPicker, type SearchOption } from '@/components/ui/standard/SearchPicker';
import { riyalFirst, riyalAffix, latinDigits } from '@/components/ui/standard/format';
import '../records.css';

// Rotating palette used when the user inline-creates a new dropdown /
// multiselect option from the record form. Matches the palette the Builder's
// OptionsEditor uses when adding options manually.
// The standard's named colours (B1) — no Tailwind defaults.
const INLINE_OPTION_COLORS = [
  '#B8734F', '#6B4226', '#2F5634', '#8E2F22', '#302820', '#8A7A6C',
];

interface DynamicFieldProps {
  hideMatchingConstraints?: boolean;
  field: ModelField;
  value: unknown;
  onChange: (value: unknown) => void;
  recordData?: Record<string, unknown>;
  /**
   * When true, render only the input (no label, no placeholder, no required asterisk).
   * Used in table-like renderers (e.g. the research comparison table) where the
   * column header already carries the field title and repeating it per row is noise.
   */
  compact?: boolean;
  /**
   * Shown beside the field's title (e.g. an «عبّأه الذكاء الاصطناعي» mark). The field draws its title once, itself,
   * so a page using this must not draw its own title too (owner, 2026-11-17: titles were repeated).
   */
  labelAside?: ReactNode;
  /**
   * Used by the Drive-backed field types (image / multi_image / file / multi_file
   * / attachment) to tag any new file uploaded through the field with the owning
   * record. Without these, uploads still work but the file lands in the user's
   * Drive untethered to any record. Optional everywhere — bulk-edit & table
   * inline-edit callers don't carry these, and that's fine.
   */
  modelId?: string;
  recordId?: string;
  /**
   * Sibling-field writer. Lets a field renderer write OTHER keys on the same
   * record (not just its own value). Used by the clients `location` field to
   * persist `location_items` (district + geo-element preferences) alongside the
   * base cascade. Surfaces that render the clients location section as a unified
   * box must thread this; everywhere else it's optional and unused.
   */
  onPatch?: (patch: Record<string, unknown>) => void;
  /**
   * RV-5 / RV-6: whether this box may add a new choice to the field for everyone. True by default, compact
   * included (QuickVisit, bulk edit, the finder and other screens keep it, as on main); the records table's inline
   * cells pass false, since inline editing only picks from the existing choices.
   */
  allowCreateOption?: boolean;
}

/** True when a URL points at a playable audio file (used to render a player). */
function isAudioUrl(url: string): boolean {
  const audioExt = /\.(wav|mp3|m4a|aac|ogg|oga|opus|webm|flac)(\?|#|$)/i;
  try {
    return audioExt.test(new URL(url, 'https://_').pathname);
  } catch {
    return audioExt.test(url);
  }
}

export default function DynamicField({
  field, value, onChange, recordData, compact, labelAside, modelId, recordId, onPatch, hideMatchingConstraints = false, allowCreateOption,
}: DynamicFieldProps) {
  const { t } = useTranslation();
  // Narrow selectors — DynamicField renders once per form field; a whole-store
  // subscription re-rendered every field on every store write. (2026-08 perf
  // audit, Symptom B1.)
  const language = useAppStore((s) => s.language);
  const models = useAppStore((s) => s.models);
  const records = useAppStore((s) => s.records);
  const saveModel = useAppStore((s) => s.saveModel);
  const isAr = language === 'ar';

  /**
   * Inline-create a new dropdown / multiselect option for this field. Appends
   * a fresh `FieldOption` to the field inside its parent model's schema,
   * persists via `saveModel`, and returns the new option's `value` so the
   * picker can select it. `section_selector` fields are intentionally not
   * wired to this path because their options carry section-id semantics.
   */
  const createOptionOnField = (label: string): string => {
    const owningModel = models.find((m) =>
      m.schema.sections.some((s) => s.fields.some((f) => f.id === field.id)),
    );
    if (!owningModel) return '';
    const existing = field.options ?? [];

    // Dedupe: if an option with this label (or matching slug) already exists,
    // return its value instead of creating a duplicate. Prevents the UUID-
    // drift bug where re-typing "الرياض" produced a new UUID each time and
    // broke filters that referenced the older one.
    const existingMatch = findExistingOption(existing, label);
    if (existingMatch) return existingMatch.value;

    // Stable, deterministic value from the label so re-creates produce the
    // same value. Append a numeric suffix on the rare case where two
    // distinct labels slugify to the same string (e.g. "الرياض!" and
    // "الرياض?" both → "الرياض").
    const usedValues = new Set(existing.map((o) => o.value));
    const value = uniqueOptionValue(slugifyOptionLabel(label), usedValues);

    const newOption: FieldOption = {
      id: uuid(),
      label_ar: label,
      label_en: label,
      value,
      color: INLINE_OPTION_COLORS[existing.length % INLINE_OPTION_COLORS.length],
    };
    const updatedModel = {
      ...owningModel,
      schema: {
        ...owningModel.schema,
        sections: owningModel.schema.sections.map((sec) => ({
          ...sec,
          fields: sec.fields.map((f) =>
            f.id === field.id ? { ...f, options: [...existing, newOption] } : f,
          ),
        })),
      },
    };
    saveModel(updatedModel);

    // The option is created with the typed label on BOTH language sides so the
    // save is never blocked on a network call. Backfill the other language
    // asynchronously — this was the source of every Arabic-in-English dropdown
    // gap in production (the Builder auto-translates; this inline path didn't).
    // The `value` slug is deliberately left alone: dedupe on re-create depends
    // on it staying derived from the typed label. With no translator it stays
    // that way, listed in Settings → Translations as needing a translation.
    if (!labelTranslatorOn()) return newOption.value;
    void translateLabel(label, 'option')
      .then((tr) => {
        const st = useAppStore.getState();
        const owning = st.models.find((m) => m.id === owningModel.id);
        if (!owning) return;
        let patched = false;
        const next = {
          ...owning,
          schema: {
            ...owning.schema,
            sections: owning.schema.sections.map((sec) => ({
              ...sec,
              fields: sec.fields.map((f) => {
                if (f.id !== field.id || !f.options) return f;
                return {
                  ...f,
                  options: f.options.map((o) => {
                    // Only patch if the option still carries the raw typed pair —
                    // if the user already edited either label in the Builder,
                    // their edit wins.
                    if (o.id !== newOption.id || o.label_ar !== label || o.label_en !== label) return o;
                    patched = true;
                    return { ...o, label_ar: tr.label_ar, label_en: tr.label_en };
                  }),
                };
              }),
            })),
          },
        };
        if (patched) st.saveModel(next);
      })
      .catch((err: unknown) => {
        // Translation failed (network / provider outage). The option keeps the
        // typed label on both sides — visible in Settings → Translations as
        // "needs translation", never silently lost. Log loudly per CLAUDE.md.
        console.error('[DynamicField] inline option auto-translate failed:', err);
      });

    return newOption.value;
  };
  const label = isAr ? field.label_ar : field.label_en;
  // In compact mode the column header already shows the field title — strip
  // placeholders so empty cells don't echo the same label on every row.
  const placeholder = compact ? '' : label;
  const canCreateOption = allowCreateOption ?? true;
  const labelId = useLabelId();

  // Bilingual W3b: existing translatable fields on saved records edit through
  // the ONE-input contract (translation shown in the user's language; edits
  // route as translation corrections or source edits by BASIS — see
  // LocalizedTextInput). New records / non-translatable fields keep the plain
  // inputs.
  const useLocalizedEditing = Boolean(recordId) && isTranslatableField(field);

  // A display-only key the login read leaves out (clients' notes, call
  // transcripts — lib/recordHydration.ts): never offer an editor seeded with
  // "nothing" before the stored value is in. (Saves stay safe regardless: the
  // server keeps what a save leaves out and only adds to clients' notes.)
  const displayPending = useDisplayFieldPending(field.name, modelId, recordId);

  /** Pieces that draw their own label (the standard boxes and pickers); the rest get the label above them. */
  // P4.1: up to seven choices without groups are buttons, all visible; more, or grouped, use the search picker.
  const shortChoices = (field.options?.length ?? 0) > 0 && (field.options?.length ?? 0) <= 7 && !(field.option_groups?.length);
  const ownLabel = !displayPending && STANDARD_LABELLED.has(field.type)
    && !(useLocalizedEditing && (field.type === 'text' || field.type === 'textarea'))
    && !(field.type === 'dropdown' && shortChoices);
  const required = !!field.required;

  const renderInput = (): ReactNode => {
    if (displayPending) {
      return (
        <div className="records-readonly records-readonly--quiet" role="status" aria-busy="true">
          {isAr ? 'جارٍ التحميل…' : 'Loading…'}
        </div>
      );
    }
    switch (field.type) {
      case 'text':
        if (useLocalizedEditing) {
          return (
            <LocalizedTextInput
              recordId={recordId!}
              fieldName={field.name}
              value={(value as string) ?? ''}
              onChange={onChange}
              placeholder={placeholder}
            />
          );
        }
        return (
          <TextField
            label={label}
            value={typeof value === 'string' ? value : value == null ? '' : String(value)}
            onChange={(next) => onChange(next)}
            required={required}
          />
        );

      case 'textarea':
        if (useLocalizedEditing) {
          return (
            <LocalizedTextInput
              recordId={recordId!}
              fieldName={field.name}
              value={(value as string) ?? ''}
              onChange={onChange}
              multiline
              placeholder={placeholder}
            />
          );
        }
        return (
          <TextField
            label={label}
            value={typeof value === 'string' ? value : value == null ? '' : String(value)}
            onChange={(next) => onChange(next)}
            textarea
            rows={3}
            required={required}
          />
        );

      case 'notes':
        // scraped_extras is a structured {raw_label, details} array (the extracted
        // details catch-all), not comment entries — render its own read-only grid.
        if (field.name === 'scraped_extras') return <ScrapedExtrasField value={value} />;
        return <NotesField value={value} onChange={onChange} />;

      case 'range':
        return <RangeField field={field} value={value} onChange={onChange} />;

      case 'table':
        if (field.name === 'unit_component_counts' && models.some(model => model.id === modelId && model.name === 'units')) {
          const componentField = models.find(model => model.id === modelId)?.schema.sections
            .flatMap(section => section.fields).find(item => item.name === 'unit_components');
          const currentField = { ...field, table_columns: field.table_columns?.map(column =>
            column.name === 'component' ? { ...column, options: componentField?.options ?? column.options } : column) };
          return <div className="records-field__support">
            <TableField field={currentField} value={value} onChange={next => {
              onChange(next);
              onPatch?.({ unit_components: componentsWithCounts(recordData?.unit_components, next) });
            }}/>
            <p className="records-note">{isAr
              ? 'أدخل الكميات المعروفة فقط كأعداد صحيحة أكبر من صفر. تُضاف المكونات المعدودة إلى مكونات الوحدة. غرف النوم والحمامات لها حقول عدد مستقلة.'
              : 'Enter known quantities as positive whole numbers. Counted components also appear in Unit Components. Bedrooms and bathrooms have their own count fields.'}</p>
          </div>;
        }
        return <TableField field={field} value={value} onChange={onChange} />;

      case 'number':
        return <NumberBox label={label} value={value} onChange={onChange} required={required} />;

      case 'email':
        return (
          <TextField
            label={label}
            type="email"
            dir="ltr"
            autoComplete="email"
            value={typeof value === 'string' ? value : ''}
            onChange={(next) => onChange(next)}
            required={required}
          />
        );

      case 'phone':
        return (
          <PhoneField
            label={label}
            value={typeof value === 'string' ? value : ''}
            onChange={(next) => onChange(next)}
            defaultCountry={field.default_country_code || undefined}
            required={required}
          />
        );

      case 'date':
        return (
          <DatePicker
            label={label}
            value={typeof value === 'string' ? value : ''}
            onChange={(next) => onChange(next)}
            allowPast
            clearable
          />
        );

      case 'datetime':
        return (
          <DateTimePicker
            label={label}
            // RV-4: a date-only value is that day at 00:00, so it shows instead of looking empty.
            value={typeof value === 'string' ? (/^\d{4}-\d{2}-\d{2}$/.test(value) ? `${value}T00:00` : value) : ''}
            onChange={(next) => onChange(next)}
            allowPast
            clearable
            from="00:00"
            to="23:45"
            step={15}
            confirmLabel={isAr ? `تأكيد ${label}` : `Confirm ${label}`}
          />
        );

      case 'currency':
        // BW-3: the money box reads Arabic-Indic digits and «٫» like every number box; the stored value stays a
        // number. Not the standard MoneyField (wave rule 5: it has an open issue).
        return <NumberBox label={label} value={value} onChange={onChange} required={required} {...riyalAffix(isAr ? 'ar' : 'en')} />;

      case 'url': {
        const urlVal = typeof value === 'string' ? value : '';
        // Render an inline audio player when the URL points at an audio file
        // (e.g. a Hatif call recording `.wav`) or the field is clearly a
        // recording/voice field. The URL itself stays stored + editable above
        // the player — we only ADD the player, never replace the link.
        const showAudio =
          !!urlVal && (isAudioUrl(urlVal) || /record|recording|audio|voice/i.test(field.name));
        return (
          <div>
            <TextField
              label={label}
              type="url"
              dir="ltr"
              value={urlVal}
              onChange={(next, event) => {
                // A whole-value paste or a typed full Maps link collapses to its short ?q=lat,lng form; any other
                // URL is kept as typed. A partial edit is shortened when the box is left.
                const native = event?.nativeEvent as InputEvent | undefined;
                if (native?.inputType === 'insertFromPaste') {
                  const shortened = shortenGoogleMapsUrl(next);
                  onChange(shortened);
                  return;
                }
                onChange(next);
              }}
              onBlur={() => {
                // Collapse a long Google Maps link into its short ?q=lat,lng
                // form once the user leaves the field. No-op for any other URL.
                const shortened = shortenGoogleMapsUrl(urlVal);
                if (shortened !== urlVal) onChange(shortened);
              }}
              required={required}
              suffix={urlVal ? (
                <a
                  href={normalizeLinkHref(urlVal)}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="records-link"
                  aria-label={t('fields.multi_link.open')}
                  title={t('fields.multi_link.open')}
                >
                  <ExternalLink aria-hidden="true" />
                </a>
              ) : undefined}
            />
            {showAudio && (
              <audio controls preload="none" src={urlVal} className="records-audio mt-2" dir="ltr" aria-label={label} />
            )}
          </div>
        );
      }

      case 'multi_link': {
        const links = Array.isArray(value)
          ? value.filter((v): v is string => typeof v === 'string')
          : [];
        return <MultiLinkFieldInput value={links} onChange={(v) => onChange(v)} isAr={isAr} />;
      }

      case 'checkbox':
        return (
          <Switch
            label={label}
            description={value ? (isAr ? 'نعم' : 'Yes') : (isAr ? 'لا' : 'No')}
            checked={!!value}
            onChange={(next) => onChange(next)}
          />
        );

      case 'dropdown': {
        const current = typeof value === 'string' ? value : '';
        if (shortChoices) {
          return (
            <ShortChoices
              label={label}
              options={(field.options ?? []).map((o) => ({ value: o.value, label: (isAr ? o.label_ar : o.label_en) || o.value }))}
              value={current}
              onChange={(next) => onChange(next)}
              onCreate={canCreateOption ? createOptionOnField : undefined}
            />
          );
        }
        // More than seven, or grouped: the search picker (P4.2), which can also take a new option.
        const groupLabel = (groupId: string | undefined) => {
          const group = groupId ? field.option_groups?.find((g) => g.id === groupId) : undefined;
          return group ? (isAr ? group.label_ar : group.label_en) : undefined;
        };
        const options: SearchOption[] = (field.options ?? []).map((o) => ({
          value: o.value,
          label: (isAr ? o.label_ar : o.label_en) || o.value,
          description: groupLabel(o.group_id),
          keywords: `${o.label_ar} ${o.label_en} ${o.value}`,
        }));
        return (
          <SearchPicker
            label={label}
            options={options}
            value={current}
            valueLabel={current && !options.some((o) => o.value === current) ? current : undefined}
            onChange={(next) => onChange(next)}
            recentKey={`record-field-${field.id}`}
            searchPlaceholder={isAr ? `ابحث في ${label}` : `Search ${label}`}
            onCreate={canCreateOption ? (typed) => {
              const created = createOptionOnField(typed);
              if (!created) throw new Error(isAr ? 'تعذّر إضافة الخيار' : 'Could not add the option');
              return { value: created, label: typed };
            } : undefined}
          />
        );
      }

      case 'multiselect': {
        const chosen = Array.isArray(value) ? (value as string[]) : [];
        if (shortChoices) {
          return (
            <ShortChoices
              multiple
              label={label}
              options={(field.options ?? []).map((o) => ({ value: o.value, label: (isAr ? o.label_ar : o.label_en) || o.value }))}
              value={chosen}
              onChange={(next) => onChange(next)}
              onCreate={canCreateOption ? createOptionOnField : undefined}
            />
          );
        }
        // More than seven, or grouped: the standard has no multi-choice search picker yet, so the record
        // multi-select stays (it can also take a new option).
        return (
          <MultiSelect
            options={field.options ?? []}
            groups={field.option_groups}
            value={chosen}
            onChange={onChange}
            placeholder={placeholder}
            onCreateOption={canCreateOption ? createOptionOnField : undefined}
          />
        );
      }

      case 'section_selector': {
        const options = field.options ?? [];
        const chosen = Array.isArray(value) ? (value as string[]) : [];
        // Up to seven sections are buttons (P4.1); more, or grouped, keep the multi-select.
        if (options.length > 0 && options.length <= 7 && !(field.option_groups?.length)) {
          return (
            <ChoiceButtons
              multiple
              label={label}
              options={options.map((o) => ({ value: o.value, label: (isAr ? o.label_ar : o.label_en) || o.value }))}
              value={chosen}
              onChange={(next) => onChange(next)}
            />
          );
        }
        return (
          <MultiSelect
            options={options}
            groups={field.option_groups}
            value={chosen}
            onChange={onChange}
            placeholder={placeholder}
          />
        );
      }

      case 'lookup':
        if (!field.lookup_model_id || !field.lookup_display_field) {
          return <div className="records-readonly records-readonly--quiet">{isAr ? 'لم يتم إعداد الربط' : 'Lookup not configured'}</div>;
        }
        return (
          <LookupCombobox
            lookupModelId={field.lookup_model_id}
            lookupDisplayField={field.lookup_display_field}
            isMulti={field.is_multi}
            maxRecords={field.lookup_max_records}
            candidatePredicate={lookupFilterPredicate(field)}
            createDefaults={lookupFilterDefaults(field)}
            value={value as string | string[] | undefined}
            onChange={onChange}
          />
        );

      case 'location': {
        // The clients location section is unified: cascade capped at city + the
        // district/geo-element preference chips (location_items), all in one box.
        // Needs `onPatch` to write the sibling `location_items` key — surfaces that
        // don't thread it fall back to the plain cascade.
        const owner = modelId ? models.find((m) => m.id === modelId) : undefined;
        // Imported schema defaults can reference source-company geography. Only
        // offer defaults that resolve in this installation; stored choices remain.
        const locationField = owner?.name === 'clients' ? {
          ...field,
          location_default: Object.fromEntries(Object.entries(field.location_default ?? {}).filter(([key, id]) => {
            const level = field.location_levels?.find((item) => item.key === key);
            return level && (records[level.model_id] ?? []).some((record) => record.id === id);
          })),
        } : field;
        if (owner?.name === 'clients' && onPatch) {
          return (
            <ClientLocationField
              field={locationField}
              value={value}
              onChange={onChange}
              itemsValue={recordData?.location_items}
              onPatch={onPatch}
              isAr={isAr}
            />
          );
        }
        return <LocationCascadeField field={locationField} value={value} onChange={onChange} />;
      }

      case 'unit_picker': {
        // Appointments / visits choose project + units in the chat's Projects &
        // Units browser; it writes the sibling project field too, so it needs
        // `onPatch` — surfaces that don't thread it keep the plain picker.
        const owner = modelId ? models.find((m) => m.id === modelId) : undefined;
        if (owner && BROWSER_UNIT_PICKER_MODELS.has(owner.name) && onPatch) {
          return <ProjectUnitsPickerField owner={owner} field={field} value={value} recordData={recordData} onPatch={onPatch} />;
        }
        return <UnitPickerField field={field} value={value} onChange={onChange} recordData={recordData} />;
      }

      case 'mirror': {
        const res = resolveMirror(field, recordData ?? null, records, models);
        if (res.status === 'sibling_not_selected') {
          return <div className="records-readonly records-readonly--quiet" aria-labelledby={labelId}>—</div>;
        }
        if (res.status === 'target_record_missing') {
          return <div className="records-readonly records-readonly--quiet">{t('fields.mirror_deleted_record')}</div>;
        }
        if (res.status !== 'ok' || !res.targetField) {
          return <div className="records-readonly records-readonly--quiet">{t('fields.mirror_not_configured')}</div>;
        }
        if (Array.isArray(res.value)) {
          const items = res.value as unknown[];
          if (items.length === 0) {
            return <div className="records-readonly records-readonly--quiet">—</div>;
          }
          return (
            <div className="records-readonly">
              {items.map((v, i) => (
                <DynamicCell
                  key={i}
                  field={res.targetField!}
                  value={v}
                  allRecords={records}
                  recordData={res.targetRecord?.data}
                  recordId={res.targetRecord?.id}
                />
              ))}
            </div>
          );
        }
        return (
          <div className="records-readonly">
            <DynamicCell
              field={res.targetField}
              value={res.value}
              allRecords={records}
              recordData={res.targetRecord?.data}
              recordId={res.targetRecord?.id}
            />
          </div>
        );
      }

      case 'auto_id': {
        const str = typeof value === 'string' && value ? value : null;
        return (
          <div className={`records-readonly${str ? '' : ' records-readonly--quiet'}`} dir="ltr">
            <Fingerprint aria-hidden="true" />
            {str ? <bdi className="font-bold">{str}</bdi> : <span>{t('fields.auto_id.unassigned')}</span>}
          </div>
        );
      }

      case 'formula': {
        // Live-compute against the current form data, running the full
        // dependency graph so formulas that reference other formulas resolve
        // correctly (not stale snapshots from recordData). On save, the same
        // engine runs in the store and the result is snapshotted into record.data.
        const ownerModel = models.find((m) =>
          m.schema.sections.some((s) => s.fields.some((f) => f.id === field.id)),
        );
        const live = ownerModel
          ? evaluateFormulaInModel(field, ownerModel, recordData ?? {})
          : null;
        const isError = isFormulaErrorValue(live);
        // Latin digits in both languages (B6.1).
        const locale = isAr ? 'ar-SA-u-nu-latn' : 'en-SA';
        const display = live === null || live === undefined
          ? '—'
          : typeof live === 'boolean'
            ? (live ? (isAr ? 'نعم' : 'true') : (isAr ? 'لا' : 'false'))
            : isError
              ? String(live)
              : riyalFirst(formatFormulaValue(live, field, locale));
        return (
          <div className={`records-readonly${isError ? ' records-readonly--error' : ''}`}>
            <Calculator aria-hidden="true" />
            <bdi dir="ltr">{display}</bdi>
          </div>
        );
      }

      case 'image':
        return (
          <ImageFieldInput
            value={typeof value === 'string' ? value : ''}
            acceptMime={field.image_accept ?? 'image/*'}
            maxSizeMb={field.image_max_size_mb ?? 25}
            defaultFolderId={field.attachment_default_folder_id ?? null}
            modelId={modelId ?? null}
            recordId={recordId ?? null}
            onChange={(v) => onChange(v)}
            isAr={isAr}
          />
        );

      case 'multi_image': {
        const list = Array.isArray(value)
          ? value.filter((v): v is string => typeof v === 'string')
          : [];
        return (
          <MultiImageFieldInput
            value={list}
            acceptMime={field.image_accept ?? 'image/*'}
            maxSizeMb={field.image_max_size_mb ?? 25}
            maxItems={field.attachment_max_items}
            defaultFolderId={field.attachment_default_folder_id ?? null}
            modelId={modelId ?? null}
            recordId={recordId ?? null}
            onChange={(v) => onChange(v)}
            isAr={isAr}
          />
        );
      }

      case 'video':
        return (
          <VideoFieldInput
            value={typeof value === 'string' ? value : ''}
            acceptMime={field.image_accept ?? 'video/*'}
            maxSizeMb={field.image_max_size_mb ?? 200}
            defaultFolderId={field.attachment_default_folder_id ?? null}
            modelId={modelId ?? null}
            recordId={recordId ?? null}
            onChange={(v) => onChange(v)}
            isAr={isAr}
          />
        );

      case 'multi_video': {
        const list = Array.isArray(value)
          ? value.filter((v): v is string => typeof v === 'string')
          : [];
        return (
          <MultiVideoFieldInput
            value={list}
            acceptMime={field.image_accept ?? 'video/*'}
            maxSizeMb={field.image_max_size_mb ?? 200}
            maxItems={field.attachment_max_items}
            defaultFolderId={field.attachment_default_folder_id ?? null}
            modelId={modelId ?? null}
            recordId={recordId ?? null}
            onChange={(v) => onChange(v)}
            isAr={isAr}
          />
        );
      }

      case 'file':
        return (
          <FileFieldInput
            value={typeof value === 'string' ? value : ''}
            acceptMime={field.image_accept}
            maxSizeMb={field.image_max_size_mb ?? 500}
            defaultFolderId={field.attachment_default_folder_id ?? null}
            modelId={modelId ?? null}
            recordId={recordId ?? null}
            onChange={(v) => onChange(v)}
            isAr={isAr}
          />
        );

      case 'multi_file': {
        const list = Array.isArray(value)
          ? value.filter((v): v is string => typeof v === 'string')
          : [];
        return (
          <MultiFileFieldInput
            value={list}
            acceptMime={field.image_accept}
            maxSizeMb={field.image_max_size_mb ?? 500}
            maxItems={field.attachment_max_items}
            defaultFolderId={field.attachment_default_folder_id ?? null}
            modelId={modelId ?? null}
            recordId={recordId ?? null}
            onChange={(v) => onChange(v)}
            isAr={isAr}
          />
        );
      }

      case 'attachment': {
        // Tolerant parse — legacy/empty/malformed values become an empty list.
        const refs: AttachmentRef[] = Array.isArray(value)
          ? value.filter(
              (r): r is AttachmentRef =>
                !!r && typeof r === 'object' && 'type' in r && 'id' in r &&
                (r.type === 'file' || r.type === 'folder') && typeof r.id === 'string',
            )
          : [];
        return (
          <AttachmentFieldInput
            value={refs}
            onChange={(v) => onChange(v)}
            isAr={isAr}
            defaultFolderId={field.attachment_default_folder_id ?? null}
            maxItems={field.attachment_max_items}
            modelId={modelId ?? null}
            recordId={recordId ?? null}
          />
        );
      }

      case 'template_variables': {
        const owningModel = models.find((m) =>
          m.schema.sections.some((s) => s.fields.some((f) => f.id === field.id)),
        );
        if (!owningModel) {
          return (
            <div className="records-readonly records-readonly--quiet">
              {isAr ? 'تعذّر تحديد النموذج' : 'Owning model unresolved'}
            </div>
          );
        }
        const safeValue = (value && typeof value === 'object' && !Array.isArray(value))
          ? (value as Record<string, Record<string, { source: 'manual' | 'mirror'; value: string | number; mirror_field?: string }>>)
          : {};
        return (
          <TemplateVariablesField
            model={owningModel}
            recordData={recordData ?? {}}
            value={safeValue}
            onChange={onChange}
          />
        );
      }

      case 'templates_picker': {
        // Pull the per-template generation map (written by the
        // marketing/generate orchestrator) so each chip can show its
        // own status badge inline. Replaces the old single-status
        // dropdown that was meaningless once one record could trigger
        // N templates with independent outcomes.
        const generations = (recordData?.generations && typeof recordData.generations === 'object' && !Array.isArray(recordData.generations))
          ? (recordData.generations as Record<string, unknown>)
          : {};
        return (
          <TemplatesPickerInput
            value={Array.isArray(value) ? (value as string[]) : []}
            generations={generations}
            onChange={onChange}
            isAr={isAr}
          />
        );
      }

      case 'generations_gallery': {
        const generations = (recordData?.generations && typeof recordData.generations === 'object' && !Array.isArray(recordData.generations))
          ? (recordData.generations as Record<string, unknown>)
          : {};
        const templateIds = Array.isArray(recordData?.templates) ? (recordData?.templates as string[]) : [];
        return (
          <GenerationsGallery
            templateIds={templateIds}
            generations={generations}
            isAr={isAr}
          />
        );
      }

      case 'assignee': {
        const { users: allUsers } = useAppStore.getState();
        const eligibleUsers = filterEligibleAssignees(field, allUsers);
        const options: SearchOption[] = [
          { value: NO_ASSIGNEE, label: isAr ? 'بدون مسؤول' : 'No one' },
          ...eligibleUsers.map((u) => ({
            value: u.id,
            label: (isAr ? u.name_ar : u.name_en) || u.email,
            description: u.email,
            keywords: `${u.name_ar} ${u.name_en} ${u.email}`,
          })),
        ];
        const current = typeof value === 'string' && value ? value : '';
        return (
          <div>
            <SearchPicker
              label={label}
              options={options}
              value={current}
              onChange={(next) => onChange(next === NO_ASSIGNEE ? undefined : next)}
              recentKey={`record-assignee-${field.id}`}
              placeholder={isAr ? 'اختر مستخدماً' : 'Select user'}
              searchPlaceholder={isAr ? 'اسم الزميل أو بريده' : 'Name or email'}
            />
            {eligibleUsers.length === 0 && <p className="records-note mt-1">{isAr ? 'لا يوجد أعضاء' : 'No members'}</p>}
          </div>
        );
      }

      case 'whatsapp_history':
      case 'call_history':
        // Display-only derived field types. The full panel lives in
        // SectionBlock (which has access to recordId / model phones); inside
        // DynamicField — which is also reused in compact / mirrored / table
        // contexts — they collapse to a quiet dash. SectionBlock short-circuits
        // before reaching here on the main form path.
        return <span className="records-hint">—</span>;

      default:
        return (
          <TextField
            label={label}
            value={typeof value === 'string' ? value : value == null ? '' : String(value)}
            onChange={(next) => onChange(next)}
          />
        );
    }
  };

  // Per-field MATCH-STRICTNESS band, attached to the clients preference fields
  // (budget, area, bedrooms, unit type, amenities, …). Rendered HERE so the band
  // is captured wherever preferences are registered — the client profile form,
  // the follow-up workspace, and the finder edit panels all render these fields
  // through DynamicField with onPatch. Persisted as a sibling `preference_constraints`
  // object on the client record (saved with data, like `location_items`), so it
  // travels with the client and the finder reads it as the default. Gated exactly
  // like the ClientLocationField special-case: clients model + onPatch present
  // (bulk-edit / table inline-edit don't thread onPatch, so no band there).
  const cField = CONSTRAINT_BY_SLUG[field.name];
  const cOwner = modelId ? models.find((m) => m.id === modelId) : undefined;
  const constraintControl = !hideMatchingConstraints && cField && cOwner?.name === 'clients' && onPatch ? (
    <FieldConstraintControl
      field={cField}
      constraints={(recordData?.preference_constraints ?? {}) as RequirementConstraints}
      onChange={(next) => onPatch({ preference_constraints: next })}
      isAr={isAr}
    />
  ) : null;

  if (compact) {
    return <div className="records-field records-field--compact" data-field-type={field.type}>{renderInput()}{constraintControl}</div>;
  }

  return (
    <div className="records-field" data-field-type={field.type}>
      {!ownLabel && (
        <span id={labelId} className="records-label">
          {label}
          {required && <span className="records-label__required" aria-hidden="true"> *</span>}
          {labelAside}
        </span>
      )}
      {ownLabel && labelAside ? <div className="records-label-aside">{labelAside}</div> : null}
      {renderInput()}
      {constraintControl}
    </div>
  );
}

type ShortChoicesProps = {
  label: string;
  options: Array<{ value: string; label: string }>;
  /** Leave out where only existing choices may be picked (RV-5). */
  onCreate?: (label: string) => string;
} & (
  | { multiple?: false; value: string; onChange: (value: string) => void }
  | { multiple: true; value: string[]; onChange: (value: string[]) => void }
);

/**
 * Up to seven choices as buttons (P4.1), plus a quiet «إضافة خيار» that opens a small box to add a choice to the
 * field for everyone (createOptionOnField) and select it — the inline create the old dropdown had.
 */
function ShortChoices(props: ShortChoicesProps) {
  const isAr = useAppStore((s) => s.language === 'ar');
  const [adding, setAdding] = useState(false);
  const [typed, setTyped] = useState('');
  const [problem, setProblem] = useState<string>();
  const add = () => {
    const name = typed.trim();
    if (!name) { setProblem(isAr ? 'اكتب اسم الخيار' : 'Type the choice'); return; }
    if (!props.onCreate) return;
    const created = props.onCreate(name);
    if (!created) { setProblem(isAr ? 'لم يُضف الخيار. أعد المحاولة.' : 'The choice was not added. Try again.'); return; }
    if (props.multiple) props.onChange(props.value.includes(created) ? props.value : [...props.value, created]);
    else props.onChange(created);
    setTyped('');
    setProblem(undefined);
    setAdding(false);
  };
  return (
    <div className="records-field__support" style={{ marginBlockStart: 0 }}>
      {props.multiple
        ? <ChoiceButtons multiple label={props.label} options={props.options} value={props.value} onChange={props.onChange} />
        : <ChoiceButtons label={props.label} options={props.options} value={props.value} onChange={props.onChange} />}
      {!props.onCreate ? null : adding ? (
        <div
          className="records-add-choice"
          onKeyDown={(event) => {
            // Enter in the box adds, as «إضافة» does (it never submits the record form).
            if (event.key === 'Enter' && (event.target as HTMLElement).tagName === 'INPUT') { event.preventDefault(); add(); }
          }}
        >
          <TextField
            label={isAr ? `خيار جديد في «${props.label}»` : `New choice in “${props.label}”`}
            inputRef={(node) => { if (node && document.activeElement !== node && !node.dataset.focused) { node.dataset.focused = '1'; node.focus(); } }}
            value={typed}
            onChange={(next) => { setTyped(next); setProblem(undefined); }}
            error={problem}
            hint={isAr ? 'يُضاف الخيار إلى هذا الحقل لكل السجلات.' : 'The choice is added to this field for every record.'}
          />
          <div className="records-tools">
            <Button tone="secondary" type="button" onClick={add}>{isAr ? 'إضافة' : 'Add'}</Button>
            <Button tone="quiet" type="button" onClick={() => { setAdding(false); setTyped(''); setProblem(undefined); }}>{isAr ? 'إلغاء' : 'Cancel'}</Button>
          </div>
        </div>
      ) : (
        <div>
          <Button tone="quiet" type="button" icon={<Plus />} onClick={() => setAdding(true)}>{isAr ? 'إضافة خيار' : 'Add a choice'}</Button>
        </div>
      )}
    </div>
  );
}

/** Stands for "no assignee" in the picker (SearchPicker values are strings); saved as no value. */
const NO_ASSIGNEE = '__no_assignee';

/** Field types drawn by a standard piece that carries its own label (TextField, PhoneField, pickers, Switch). */
const STANDARD_LABELLED = new Set<string>([
  'text', 'textarea', 'number', 'currency', 'email', 'phone', 'date', 'datetime', 'url', 'checkbox', 'dropdown',
  'assignee', 'default', 'section_mirror',
]);

/**
 * Reads a typed number: Arabic-Indic digits and «٫» are accepted, thousands separators and spaces dropped (lesson 5).
 * Returns undefined for an empty or unreadable box.
 */
export function parseTypedNumber(raw: string): number | undefined {
  const text = latinDigits(raw)
    .replace(/٫/g, '.')
    .replace(/[٬,\s ]/g, '');
  if (text === '' || text === '-' || text === '.' || text === '-.') return undefined;
  if (!/^-?\d*\.?\d*$/.test(text)) return undefined;
  const n = Number(text);
  return Number.isFinite(n) ? n : undefined;
}

/** A number box on the standard TextField: keeps what is typed while typing, saves the number. */
function NumberBox({ label, value, onChange, required, suffix }: {
  label: string;
  value: unknown;
  onChange: (value: unknown) => void;
  required: boolean;
  suffix?: string;
}) {
  const language = useAppStore((s) => s.language);
  const isAr = language === 'ar';
  // RV-4: a number kept as text ('1250') is shown too, as the old box did.
  const stored = typeof value === 'number' && Number.isFinite(value) ? value
    : typeof value === 'string' && value.trim() !== '' && Number.isFinite(Number(value)) ? Number(value) : undefined;
  const [draft, setDraft] = useState<string | null>(null);
  const shown = draft ?? (stored === undefined ? '' : String(stored));
  return (
    <TextField
      label={label}
      value={shown}
      inputMode="decimal"
      dir="ltr"
      required={required}
      suffix={suffix}
      onChange={(next) => {
        setDraft(next);
        onChange(parseTypedNumber(next));
      }}
      onBlur={() => setDraft(null)}
      validate={(text) => (text.trim() && parseTypedNumber(text) === undefined
        ? (isAr ? 'اكتب رقماً، مثل 1250 أو 12.5' : 'Enter a number, such as 1250 or 12.5')
        : undefined)}
    />
  );
}

// Keeps the picker's id stable for the label above a non-standard piece.
function useLabelId() {
  return useId();
}

// `ImageFieldInput` and `MultiImageFieldInput` used to live inline here as
// thin wrappers over the legacy `marketing-assets` Storage bucket. They
// were rewritten on top of the Files System (wassel-files bucket + files
// table) so uploads land in the user's Drive (/files) and can be tagged
// to the owning record. New implementations live in `./DriveFieldInputs.tsx`
// next to the file/multi_file/attachment inputs.

// Prefix a bare host with https:// so the open-affordance always points at an
// absolute URL (mirrors DynamicCell's url-cell normalization).
function normalizeLinkHref(raw: string): string {
  return /^https?:\/\//i.test(raw) ? raw : `https://${raw}`;
}

interface MultiLinkFieldInputProps {
  value: string[];
  onChange: (value: string[]) => void;
  isAr: boolean;
}

/**
 * Editable list of links for a `multi_link` field. Each row is an editable
 * URL input with an open-in-new-tab affordance and a remove button; an "Add
 * link" button appends a fresh empty row. Stored value is `string[]`.
 */
function MultiLinkFieldInput({ value, onChange, isAr }: MultiLinkFieldInputProps) {
  const { t } = useTranslation();

  const updateAt = (i: number, v: string) => {
    const next = value.slice();
    next[i] = v;
    onChange(next);
  };
  const removeAt = (i: number) => {
    const next = value.slice();
    next.splice(i, 1);
    onChange(next);
  };

  return (
    <div className="records-links">
      {value.length === 0 && (
        <p className="records-note">{t('fields.multi_link.empty')}</p>
      )}
      {value.map((link, i) => (
        <div key={i} className="records-links__row">
          <TextField
            label={`${isAr ? 'زر' : 'Button'} ${i + 1}`}
            type="url"
            dir="ltr"
            value={link}
            onChange={(next) => updateAt(i, next)}
            onBlur={() => {
              const shortened = shortenGoogleMapsUrl(link);
              if (shortened !== link) updateAt(i, shortened);
            }}
          />
          {link.trim() && (
            <a
              href={normalizeLinkHref(link)}
              target="_blank"
              rel="noopener noreferrer"
              className="records-link"
              title={t('fields.multi_link.open')}
              aria-label={t('fields.multi_link.open')}
            >
              <ExternalLink aria-hidden="true" />
            </a>
          )}
          <IconButton label={t('fields.multi_link.remove')} icon={<X />} onClick={() => removeAt(i)} />
        </div>
      ))}
      <div>
        <Button tone="quiet" type="button" icon={<Plus />} onClick={() => onChange([...value, ''])}>
          {t('fields.multi_link.add')}
        </Button>
      </div>
    </div>
  );
}

interface TemplatesPickerInputProps {
  value: string[];
  /** Per-template generation map keyed by template id. Each entry's
   *  `.status` drives the status badge on that template's chip. */
  generations: Record<string, unknown>;
  onChange: (value: unknown) => void;
  isAr: boolean;
}

/**
 * Renders the trigger button + selected-template chips for a
 * `templates_picker` field. Clicking opens the card-grid modal.
 *
 * Stored value: `string[]` of template IDs. The marketing-operations
 * orchestrator iterates this list and runs the three-phase generation
 * once per id.
 */
function TemplatesPickerInput({ value, generations, onChange, isAr }: TemplatesPickerInputProps) {
  const { models, records } = useAppStore();
  const [modalOpen, setModalOpen] = useState(false);

  const designTemplates = useMemo(() => {
    const dt = models.find((m) => m.name === 'design_templates');
    if (!dt) return [];
    return records[dt.id] ?? [];
  }, [models, records]);

  const selected = value
    .map((id) => {
      const r = designTemplates.find((rec) => rec.id === id);
      if (!r) return null;
      const data = r.data as Record<string, unknown>;
      return {
        id,
        name: typeof data.name === 'string' ? data.name : id,
        referenceImage: typeof data.reference_image === 'string' ? data.reference_image : '',
      };
    })
    .filter((x): x is { id: string; name: string; referenceImage: string } => x !== null);

  const removeOne = (id: string) => {
    onChange(value.filter((x) => x !== id));
  };

  return (
    <>
      <div className="records-field__support">
        <div className="records-tools">
          <span className="records-note">
            {value.length === 0
              ? (isAr ? 'لم تُختر قوالب بعد' : 'No templates picked yet')
              : isAr
                ? `${value.length} قالب مختار`
                : `${value.length} template${value.length === 1 ? '' : 's'} selected`}
          </span>
          <Button tone="secondary" type="button" onClick={() => setModalOpen(true)}>
            {value.length === 0 ? (isAr ? 'اختيار القوالب' : 'Pick templates') : (isAr ? 'تعديل القوالب' : 'Edit templates')}
          </Button>
        </div>
        {selected.length > 0 && (
          <div className="records-cards">
            {selected.map((s) => {
              const slot = (generations[s.id] && typeof generations[s.id] === 'object' && !Array.isArray(generations[s.id]))
                ? (generations[s.id] as { status?: string })
                : null;
              const status = slot?.status ?? 'pending';
              const statusInfo = GENERATION_STATUS_LABELS[status] ?? GENERATION_STATUS_LABELS.pending!;
              return (
                <div key={s.id} className="records-card records-card--media">
                  <div className="records-card__thumb records-card__thumb--wide">
                    {s.referenceImage ? (
                      <img src={s.referenceImage} alt="" loading="lazy" />
                    ) : null}
                  </div>
                  <div className="records-card__body">
                    <div className="records-card__label truncate">{s.name}</div>
                    <GenerationStatusBadge tone={statusInfo.tone} label={isAr ? statusInfo.ar : statusInfo.en} compact />
                    <div className="records-card__actions">
                      <IconButton label={isAr ? `إزالة ${s.name}` : `Remove ${s.name}`} icon={<X />} onClick={() => removeOne(s.id)} />
                    </div>
                  </div>
                </div>
              );
            })}
          </div>
        )}
      </div>
      {modalOpen && (
        <TemplatesPickerModal
          selectedIds={value}
          onSave={(ids) => onChange(ids)}
          onClose={() => setModalOpen(false)}
        />
      )}
    </>
  );
}
