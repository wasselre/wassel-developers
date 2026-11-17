import { useId, useRef, useState } from 'react';
import { Lock, Sparkles } from 'lucide-react';
import { useTranslation } from 'react-i18next';
import { Button } from '@/components/ui/standard/Button';
import { StatusChip } from '@/components/ui/standard/Chips';
import { useAiFieldMarks, type AiFieldMark } from '../../lib/useAiFieldMarks';
import { useAppStore } from '@/stores/appStore';
import { useRecordDraft } from '@/hooks/useRecordDraft';
import DynamicField from '@/pages/Records/components/DynamicField';
import DynamicCell from '@/pages/Records/components/DynamicCell';
import PreferenceProfileBar from '@/components/PreferenceProfileBar';
import { preferencesDirty, saveClientPreferences } from '@/lib/clients/preferences';
import type { AppModel, AppRecord, ModelField } from '@/types';
import { PREFERENCE_EDIT_SLUGS, isDerivedReadOnly, allFields } from '../../lib/clientView';
import { ResultNote, TabCard, useResultLine, when } from './tabParts';

interface PreferencesTabProps {
  client: AppRecord;
  clientsModel: AppModel;
  isAr: boolean;
  canEdit: boolean;
}

/** «عبّأه الذكاء الاصطناعي» next to a field label; the title carries the source, time and the customer's words. */
function AiFieldBadge({ mark, isAr }: { mark: AiFieldMark | undefined; isAr: boolean }) {
  const { t } = useTranslation();
  if (!mark) return null;
  const language = isAr ? 'ar' : 'en';
  const label = mark.places != null
    ? t('clients.ai_mark.places', { n: mark.places })
    : mark.current ? t('clients.ai_mark.filled') : t('clients.ai_mark.changed_since');
  const at = when(mark.at, language);
  const tip = [t(mark.source === 'call' ? 'chats.ai_changes.from_call' : 'chats.ai_changes.from_chat'), at, mark.quote ? `«${mark.quote}»` : null].filter(Boolean).join(' · ');
  return (
    <span title={tip} className="client-tab__ai-mark">
      <StatusChip tone={mark.current ? 'sand' : 'quiet'}>
        <Sparkles aria-hidden="true" /> {label}{at ? ` · ${at}` : ''}
      </StatusChip>
    </span>
  );
}

const FULL_WIDTH_TYPES = new Set(['textarea', 'notes', 'location', 'lookup', 'unit_picker', 'multiselect']);

/**
 * Editable client preferences. Reuses the generic DynamicField (schema-bound
 * pickers) and the versioned saveRecord path (optimistic concurrency,
 * pending-sync queue). The projects / units / listings a client is considering
 * are NOT edited here — they live in Client Options.
 *
 * Derived/trigger-maintained fields are NEVER rendered here — guarded twice:
 * the slug list excludes them, and `isDerivedReadOnly` is asserted defensively.
 */
export default function PreferencesTab({ client, clientsModel, isAr, canEdit }: PreferencesTabProps) {
  const L = (ar: string, en: string) => (isAr ? ar : en);
  const saveRecord = useAppStore((s) => s.saveRecord);
  const records = useAppStore((s) => s.records);
  const aiMarks = useAiFieldMarks(client.id, client.data, client.version);
  const result = useResultLine();
  const idBase = useId();

  const { draft, patchDraft, setDraft } = useRecordDraft(client);
  const [saving, setSaving] = useState(false);
  const [saved, setSaved] = useState(false);

  // Version snapshot for optimistic concurrency (mirrors RecordFormPage / PreferenceSummary).
  const versionRef = useRef<{ id: string; version: number | null } | null>(null);
  if (versionRef.current?.id !== client.id) {
    versionRef.current = { id: client.id, version: client.version ?? null };
  }

  const fields: ModelField[] = PREFERENCE_EDIT_SLUGS
    .filter((slug) => !isDerivedReadOnly(slug)) // defensive: never edit a derived field
    .map((slug) => allFields(clientsModel).find((f) => f.name === slug))
    .filter((f): f is ModelField => !!f);

  // The detailed location preferences (clients.data.location_items) and the
  // per-field strictness bands (preference_constraints) live INSIDE other fields
  // (ClientLocationField / the band control, both rendered by DynamicField and
  // written via the onPatch sibling-writer below). The shared helper carries them
  // alongside the field patch on the same versioned save.
  const slugs = fields.map((f) => f.name);
  const dirty = preferencesDirty(client.data, draft, slugs);

  const save = async () => {
    setSaving(true);
    result.clear();
    const res = await saveClientPreferences({
      client,
      draft,
      slugs,
      saveRecord,
      expectedVersion: versionRef.current?.version ?? null,
      isAr,
    });
    setSaving(false);
    // Adopt the bumped version so a second edit in the same mount doesn't self-conflict.
    if (res.ok && versionRef.current) versionRef.current = { id: client.id, version: res.nextVersion };
    if (res.ok && res.tone === 'success') setSaved(true);
    // P5.1: a save shows on the button; a queued save or a refusal is said in words next to it (W3, W4).
    else result.say(res.message, res.ok ? 'done' : 'failed');
  };

  // A profile switch/add/delete persists the client record itself; re-sync the
  // edit draft to the newly-active profile's flat values and adopt its version.
  const onProfileApplied = (flat: Record<string, unknown> | undefined, nextVersion: number | null) => {
    if (flat) setDraft((d) => ({ ...d, ...flat }));
    versionRef.current = { id: client.id, version: nextVersion };
  };

  if (fields.length === 0) {
    return <p className="client-tab__note">{L('لا توجد حقول تفضيلات في النموذج. يضيفها مسؤول النظام من إعدادات الحقول.', 'There are no preference fields on this model. An administrator adds them in the field settings.')}</p>;
  }

  return (
    <TabCard
      title={L('تفضيلات العميل', 'Client preferences')}
      titleId={`${idBase}-title`}
      actions={!canEdit ? <span className="client-tab__lock"><Lock aria-hidden="true" /> {L('عرض فقط', 'Read-only')}</span> : undefined}
    >
      <div data-foreign-part className="client-tab__foreign"><PreferenceProfileBar
        client={client}
        draft={draft}
        clientsModel={clientsModel}
        expectedVersion={versionRef.current?.version ?? null}
        isAr={isAr}
        disabled={!canEdit}
        onApplied={onProfileApplied}
      /></div>

      <div className="client-tab__fields">
        {fields.map((field) => {
          const labelId = `${idBase}-${field.id}`;
          // The editable field draws its own title once (owner, 2026-11-17: titles appeared twice); the read-only
          // view still needs one.
          return (
            <div key={field.id} role="group" aria-label={isAr ? field.label_ar : field.label_en} className={FULL_WIDTH_TYPES.has(field.type) ? 'client-tab__wide' : undefined}>
              {!canEdit && (
                <p id={labelId} className="client-tab__field-label">
                  {isAr ? field.label_ar : field.label_en}
                  <AiFieldBadge mark={aiMarks[field.name]} isAr={isAr} />
                </p>
              )}
              {canEdit ? (
                <div data-foreign-part className="client-tab__foreign"><DynamicField
                  labelAside={<AiFieldBadge mark={aiMarks[field.name]} isAr={isAr} />}
                  hideMatchingConstraints
                  field={field}
                  value={draft[field.name]}
                  onChange={(v) => { setSaved(false); patchDraft({ [field.name]: v }); }}
                  recordData={draft}
                  modelId={clientsModel.id}
                  recordId={client.id}
                  onPatch={(patch) => { setSaved(false); patchDraft(patch); }}
                /></div>
              ) : (
                <div className="client-tab__readonly" data-foreign-part>
                  <DynamicCell field={field} value={client.data[field.name]} allRecords={records} recordData={client.data} recordId={client.id} />
                </div>
              )}
            </div>
          );
        })}
      </div>

      <ResultNote line={result.line} onClose={result.clear} closeLabel={L('إخفاء', 'Hide')} />
      {canEdit && (
        <div className="client-tab__end">
          <Button
            busy={saving}
            savable
            result={saved && !dirty ? 'saved' : undefined}
            onResultEnd={() => setSaved(false)}
            disabled={!dirty && !saved}
            disabledReason={!dirty && !saved ? L('غيّر تفضيلاً أولاً حتى تحفظه.', 'Change a preference first to save it.') : undefined}
            onClick={() => void save()}
          >
            {L('حفظ التفضيلات', 'Save preferences')}
          </Button>
        </div>
      )}
    </TabCard>
  );
}
