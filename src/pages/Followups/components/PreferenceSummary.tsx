import { withRiyal } from '@/components/ui/standard/format';
import { useEffect, useMemo, useRef, useState } from 'react';
import { SlidersHorizontal, Sparkles, Lock, Check, ChevronDown, ChevronUp, Wand2, AlertTriangle, MapPin, ListChecks, Settings2 } from 'lucide-react';
import { Button } from '@/components/ui/standard/Button';
import { TextField } from '@/components/ui/standard/Field';
import { Num } from '@/components/ui/standard/Num';
import { FuChoice, fuNumber } from '../standard';
import { useAppStore } from '@/stores/appStore';
import DynamicField from '@/pages/Records/components/DynamicField';
import PreferenceProfileBar from '@/components/PreferenceProfileBar';
import { readPrefsFromText } from '@/lib/clientPrefs/fromText';
import { ADVANCED_PREF_SLUGS, BASIC_PREF_SLUGS, EDITABLE_PREF_SLUGS, GEO_PREF_SLUGS } from '@/lib/clientPrefs/prefSlugs';
import { usePreferencesAutosave, type PrefSaveState } from '../hooks/usePreferencesAutosave';
import type { ExtractionInput, FieldMeta } from '@/lib/salesProcess/qualificationDraft';
import type { ModelField } from '@/types';
import { RIYADH_ZONES, readRiyadhZone, setRiyadhZone, type RiyadhZone } from '@/lib/clientPrefs/riyadhZones';
import { zoneLabel } from '@/lib/market/zones';
import { bookingSingleOptions, bookingSinglePreference, bookingSingleValue } from '@/lib/clientPrefs/bookingSimpleFields';

interface PreferenceSummaryProps {
  /** Booking calls use four Riyadh areas; the full location editor stays in Advanced. */
  simpleRiyadh?: boolean;
  readOnly?: boolean;
  clientId: string | null;
  /** Opens the full client record in a modal (which has an "open full page" button). */
  onEditFull: () => void;
  /**
   * Controlled mode: when BOTH `draft` and `onFieldChange` are supplied, the
   * preference edit buffer is owned by the parent (the Follow-up Workspace lifts
   * it so the Sales Assistant side panel can read the same unsaved draft). When
   * omitted, the component keeps its own internal buffer (standalone behavior).
   */
  draft?: Record<string, unknown>;
  onFieldChange?: (slug: string, value: unknown) => void;
  /** Per-field provenance from the qualification draft (controlled mode). An
   *  AI-filled field is outlined and tagged «filled by AI — review» until the rep
   *  edits or accepts it (both stamp rep_edited). */
  meta?: Record<string, FieldMeta>;
  /** Apply the rep's free-text note (read by AI) to the draft — the Workspace
   *  passes the qualification session's `applyRepText`. Absent ⇒ the free-text
   *  box writes the values straight into the panel's own buffer. */
  onApplyRepText?: (extraction: ExtractionInput) => void;
  /** The page's own autosave state. When given, the PAGE saves the draft (one
   *  saver per page — the inline panel and the floating pop-up edit the same
   *  draft) and this panel only shows the state; absent ⇒ the panel saves. */
  saveState?: PrefSaveState;
}

// Field sections live in @/lib/clientPrefs/prefSlugs (shared
// with the page-level autosave and the floating preferences pop-up).
const GEO_SLUGS = GEO_PREF_SLUGS;
const BASIC_SLUGS = BASIC_PREF_SLUGS;
const ADVANCED_SLUGS = ADVANCED_PREF_SLUGS;
const PREF_SLUGS = EDITABLE_PREF_SLUGS;

/** The provenance key for a field: places live in `location_items`, not `location`. */
const metaKeyOf = (slug: string) => (slug === 'location' ? 'location_items' : slug);
const isAiMeta = (m: FieldMeta | undefined) => m?.provenance === 'ai_filled' || m?.provenance === 'ai_changed';

/** Provenance tag next to a field label. Returns null for saved/untouched. */
function ProvenanceBadge({ meta, isAr, onAccept }: { meta: FieldMeta | undefined; isAr: boolean; onAccept: () => void }) {
  if (!meta || meta.provenance === 'saved') return null;
  if (meta.provenance === 'rep_edited') {
    return <span className="fu-meta fu-row" title={isAr ? 'عدّلته يدويًا' : 'You edited this'}><Lock aria-hidden="true" className="fu-small-icon" />{isAr ? 'عدّلته يدويًا' : 'You edited this'}</span>;
  }
  const label = meta.provenance === 'ai_changed'
    ? (isAr ? 'غيّره الذكاء الاصطناعي — راجعه' : 'Changed by AI — review')
    : (isAr ? 'عبّأه الذكاء الاصطناعي — راجعه' : 'Filled by AI — review');
  return (
    <span className="fu-row">
      <span className="fu-meta fu-row" title={meta.aiQuote ?? undefined}><Sparkles aria-hidden="true" className="fu-small-icon" /> {label}</span>
      <Button tone="secondary" icon={<Check aria-hidden="true" />} title={isAr ? 'القيمة صحيحة' : 'The value is right'} onClick={onAccept}>
        {isAr ? 'صحيح' : 'OK'}
      </Button>
    </span>
  );
}

function SectionTitle({ icon, children }: { icon: React.ReactNode; children: React.ReactNode }) {
  return <h3 className="fu-row"><span className="fu-icon" aria-hidden="true">{icon}</span>{children}</h3>;
}

/** Inline-editable client preferences, saved automatically as the rep types. */
export default function PreferenceSummary({ clientId, onEditFull, draft: draftProp, onFieldChange, meta, onApplyRepText, saveState: saveStateProp, readOnly = false, simpleRiyadh = false }: PreferenceSummaryProps) {
  const { models, records, language } = useAppStore();
  const isAr = language === 'ar';
  const L = (ar: string, en: string) => (isAr ? ar : en);

  const clientsModel = models.find((m) => m.name === 'clients');
  const clientRec = clientsModel && clientId
    ? (records[clientsModel.id] ?? []).find((r) => r.id === clientId) ?? null
    : null;

  const allFields = clientsModel ? clientsModel.schema.sections.flatMap((s) => s.fields) : [];
  const fieldsOf = (slugs: readonly string[]): ModelField[] => slugs
    .map((slug) => allFields.find((f) => f.name === slug))
    .filter((f): f is ModelField => !!f);

  // Controlled when the parent owns the draft (Workspace lifts it so the
  // assistant panel reads the same unsaved edits). Otherwise keep an internal
  // buffer with the original seed-once-per-client behavior.
  const controlled = draftProp !== undefined && onFieldChange !== undefined;

  const [internalDraft, setInternalDraft] = useState<Record<string, unknown>>(() => ({ ...(clientRec?.data ?? {}) }));
  const seeded = useRef<string | null>(null);
  useEffect(() => {
    if (controlled) return; // parent owns seeding
    if (clientRec && seeded.current !== clientId) {
      seeded.current = clientId;
      setInternalDraft({ ...clientRec.data });
    }
  }, [clientId, clientRec, controlled]);

  const draft = controlled ? draftProp! : internalDraft;
  const draftRef = useRef(draft);
  draftRef.current = draft;

  const setField = (slug: string, value: unknown) =>
    controlled ? onFieldChange!(slug, value) : setInternalDraft((d) => ({ ...d, [slug]: value }));

  useEffect(() => {
    if (!simpleRiyadh || readOnly || !clientRec) return;
    // Remove the bounds no longer represented by the booking-call controls, so
    // autosave and matching agree with the visible one-value preferences.
    for (const slug of ['preferred_bedrooms', 'budget'] as const) {
      const current = draft[slug];
      const next = bookingSinglePreference(slug, current);
      if (next && JSON.stringify(current) !== JSON.stringify(next)) setField(slug, next);
    }
  }, [simpleRiyadh, readOnly, clientId, draft.preferred_bedrooms, draft.budget]);


  // ── Autosave: the page's saver when it has one, else our own ───────────────
  const own = usePreferencesAutosave(clientId, draft, saveStateProp === undefined);
  const saveState = saveStateProp ?? own.saveState;
  const dirty = own.dirty;

  // ── Free text → fields ─────────────────────────────────────────────────────
  const [freeText, setFreeText] = useState('');
  const [reading, setReading] = useState(false);
  const [readError, setReadError] = useState<string | null>(null);
  const [lastRead, setLastRead] = useState<{ fields: number; places: string[]; notPlaced: string[] } | null>(null);
  const [advancedOpen, setAdvancedOpen] = useState(false);

  const fillFromText = async () => {
    const text = freeText.trim();
    if (!text || reading) return;
    setReading(true);
    setReadError(null);
    try {
      const r = await readPrefsFromText(text, clientId);
      const suggestions: ExtractionInput['suggestions'] = { ...r.suggestions };
      if (r.location_items.length) suggestions.location_items = { value: r.location_items, quote: text, confidence: 90 };
      if (onApplyRepText) {
        onApplyRepText({ suggestions });
      } else {
        // No qualification session: write the values straight into the buffer.
        setInternalDraft((d) => {
          const next = { ...d };
          for (const [slug, s] of Object.entries(suggestions)) {
            if (slug === 'location_items') {
              const cur = Array.isArray(d.location_items) ? d.location_items : [];
              next.location_items = [...cur, ...(s.value as unknown[])];
            } else next[slug] = s.value;
          }
          return next;
        });
      }
      const n = Object.keys(r.suggestions).length + (r.location_items.length ? 1 : 0);
      setLastRead({ fields: n, places: r.understood_places, notPlaced: r.not_placed ?? [] });
      // Advanced fields the note filled must be visible to be reviewed.
      if (ADVANCED_SLUGS.some((s) => s in r.suggestions)) setAdvancedOpen(true);
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      console.error('[PreferenceSummary] free-text fill failed:', msg);
      setReadError(msg);
    } finally {
      setReading(false);
    }
  };

  const aiCount = useMemo(
    () => PREF_SLUGS.filter((s) => isAiMeta(meta?.[metaKeyOf(s)])).length,
    [meta],
  );

  if (!clientsModel || !clientId || !clientRec) return null;

  const notSet = L('غير محدد', 'Not set');
  const renderField = (field: ModelField) => {
    if (simpleRiyadh && (field.name === 'preferred_bedrooms' || field.name === 'budget')) {
      const slug = field.name;
      const current = bookingSingleValue(slug, draft[slug]);
      const title = slug === 'budget' ? L('الحد الأقصى للميزانية', 'Maximum budget') : L('عدد غرف النوم المطلوب', 'Desired bedrooms');
      const options = [{ value: '', label: notSet }, ...bookingSingleOptions(field, current).map((n) => ({
        value: String(n),
        label: slug === 'budget' ? withRiyal(fuNumber(n), isAr ? 'ar' : 'en') : fuNumber(n),
      }))];
      return <div key={field.id}>
        <FuChoice label={title} options={options} value={current === undefined ? '' : String(current)} disabled={readOnly}
          recentKey={`followup-pref-${slug}`} onChange={(value) => setField(slug, bookingSinglePreference(slug, value))} />
      </div>;
    }
    const fullWidth = field.type === 'location' || field.type === 'textarea' || field.name === 'preference_notes';
    const m = meta?.[metaKeyOf(field.name)];
    const ai = isAiMeta(m);
    // «OK» = the rep accepts the AI value: re-set it as their own (rep_edited).
    const accept = () => {
      const key = metaKeyOf(field.name);
      setField(key, draftRef.current[key]);
    };
    return (
      <div key={field.id} className={`${fullWidth ? 'fu-fields__wide ' : ''}${ai ? 'fu-field--review' : ''}`.trim() || undefined} data-ai-review={ai || undefined}>
        <div className="fu-field-label">
          <span>{isAr ? field.label_ar : field.label_en}</span>
          <ProvenanceBadge meta={m} isAr={isAr} onAccept={accept} />
        </div>
        <div data-shared-field>
        <DynamicField
          hideMatchingConstraints
          field={field}
          value={draft[field.name]}
          onChange={(v) => setField(field.name, simpleRiyadh && field.name === 'location' ? setRiyadhZone(v, readRiyadhZone(draft.location)) : v)}
          recordData={draft}
          compact
          modelId={clientsModel.id}
          recordId={clientId}
          onPatch={(patch) => Object.entries(patch).forEach(([k, v]) => setField(k, v))}
        /></div>
      </div>
    );
  };

  const geoFields = fieldsOf(GEO_SLUGS);
  const basicFields = fieldsOf(BASIC_SLUGS);
  const advancedFields = fieldsOf(simpleRiyadh ? [...GEO_SLUGS, ...ADVANCED_SLUGS] : ADVANCED_SLUGS);
  const advancedAi = ADVANCED_SLUGS.some((s) => isAiMeta(meta?.[s]));
  const saveLine = saveState === 'saving' ? L('جارٍ الحفظ…', 'Saving…')
    : saveState === 'saved' && !dirty ? L('حُفظ تلقائياً', 'Saved automatically')
      : saveState === 'queued' ? L('محفوظ محلياً — ينتظر المزامنة', 'Saved locally — awaiting sync')
        : saveState === 'error' ? L('لم يُحفظ: راجع الرسالة وعدّل الحقل ليُعاد الحفظ.', 'Not saved: check the message and edit a field to save again.')
          : '';

  return (
    <fieldset disabled={readOnly} className="fu-card fu-fieldset" aria-labelledby="followup-prefs-title">
      <div className="fu-card__head">
        <h2 id="followup-prefs-title" className="fu-card__title">{L('تفضيلات العميل', 'Preferences')}</h2>
        <div className="fu-card__actions">
          <span className={`fu-meta fu-row${saveState === 'error' ? ' fu-save--error' : ''}`} aria-live="polite" data-pref-save={saveState}>
            {saveState === 'saved' && !dirty && <Check aria-hidden="true" className="fu-small-icon" />}
            {saveState === 'error' && <AlertTriangle aria-hidden="true" className="fu-small-icon" />}
            {saveLine}
          </span>
          <Button tone="quiet" icon={<SlidersHorizontal aria-hidden="true" />} onClick={onEditFull}>
            {L('تعديل التفضيلات الكاملة', 'Edit Full Preferences')}
          </Button>
        </div>
      </div>
      {!simpleRiyadh && <PreferenceProfileBar
        disabled={readOnly}
        client={clientRec}
        draft={draft}
        clientsModel={clientsModel}
        expectedVersion={clientRec.version ?? null}
        isAr={isAr}
        onApplied={(flat) => {
          if (!flat) return;
          if (controlled) Object.entries(flat).forEach(([k, v]) => onFieldChange!(k, v));
          else setInternalDraft((d) => ({ ...d, ...flat }));
        }}
      />}

      {/* Free text → fields. The rep can type what the client said OR fill the
          fields below; whatever the AI fills is outlined for review. */}
      {!simpleRiyadh && <div className="fu-quote fu-stack" onKeyDown={(e) => {
        if (e.key === 'Enter' && !e.shiftKey && e.target instanceof HTMLTextAreaElement) { e.preventDefault(); void fillFromText(); }
      }}>
        <p className="fu-row fu-strong"><span className="fu-icon" aria-hidden="true"><Wand2 /></span>{L('اكتب طلب العميل بكلماتك — نعبّئ الحقول لك', "Type the client's request in your words — we fill the fields")}</p>
        <TextField
          label={L('طلب العميل', "The client's request")}
          textarea
          rows={2}
          maxLength={2000}
          value={freeText}
          onChange={setFreeText}
          hint={L('مثال: يبي فيلا 5 غرف شمال الرياض قريب من مترو، الميزانية بحدود 3 مليون، للسكن، جاهزة', 'e.g. wants a 5-bedroom villa in north Riyadh near a metro, budget around 3M, to live in, ready')}
        />
        <div>
          <Button tone="secondary" icon={<Wand2 aria-hidden="true" />} busy={reading}
            disabledReason={!freeText.trim() && !reading ? L('اكتب طلب العميل أولاً.', "Type the client's request first.") : undefined}
            onClick={() => void fillFromText()}>
            {L('عبّئ الحقول', 'Fill the fields')}
          </Button>
        </div>
        {reading && <p className="fu-hint" role="status">{L('نقرأ النص ونحدد الأماكن على الخريطة — قد يستغرق حتى 20 ثانية…', 'Reading the text and placing it on the map — this can take up to 20 seconds…')}</p>}
        {readError && <p className="fu-error" role="alert"><AlertTriangle aria-hidden="true" />{L('تعذّرت قراءة النص: ', 'Could not read the text: ')}{readError} {L('النص ما زال في المربع؛ أعد المحاولة أو عبّئ الحقول بنفسك.', 'The text is still in the box; try again or fill the fields yourself.')}</p>}
        {lastRead && !reading && !readError && (
          <p className="fu-hint" role="status">
            {lastRead.fields === 0
              ? L('لم نجد في النص تفضيلات نعبّئها.', 'Nothing in the text maps to a field.')
              : isAr ? <>عُبّئ <Num>{lastRead.fields}</Num> حقل — الحقول المحددة بإطار للمراجعة.</> : <><Num>{lastRead.fields}</Num> field(s) filled — the outlined fields are for you to review.</>}
            {lastRead.places.length > 0 && ` ${L('الأماكن:', 'Places:')} ${lastRead.places.join('، ')}`}
          </p>
        )}
        {lastRead && !reading && !readError && lastRead.notPlaced.length > 0 && (
          <p className="fu-warning">
            <AlertTriangle aria-hidden="true" />
            {L(`لم نستطع تحديده على الخريطة: ${lastRead.notPlaced.join('، ')} — أضفه من «إضافة عنصر» أو الخريطة.`, `Couldn't place on the map: ${lastRead.notPlaced.join(', ')} — add it with «Add element» or the map.`)}
          </p>
        )}
        {aiCount > 0 && (
          <p className="fu-text fu-strong fu-row">
            <Sparkles aria-hidden="true" className="fu-small-icon" /> {isAr ? <><Num>{aiCount}</Num> حقول عبّأها الذكاء الاصطناعي بانتظار مراجعتك</> : <><Num>{aiCount}</Num> AI-filled field(s) waiting for your review</>}
          </p>
        )}
      </div>}

      {/* 1. Geographic preferences */}
      {simpleRiyadh ? (
        <div className="fu-stack">
          <SectionTitle icon={<MapPin />}>{L('التفضيلات الجغرافية', 'Geographic preferences')}</SectionTitle>
          <FuChoice
            label={L('المنطقة في الرياض', 'Area in Riyadh')}
            options={[{ value: '', label: notSet }, ...RIYADH_ZONES.map((zone) => ({ value: zone, label: `${zoneLabel(zone, isAr)} ${L('الرياض', 'Riyadh')}` }))]}
            value={readRiyadhZone(draft.location)}
            disabled={readOnly}
            onChange={(value) => setField('location', setRiyadhZone(draft.location, value as RiyadhZone | ''))}
          />
        </div>
      ) : geoFields.length > 0 && (
        <div className="fu-stack">
          <SectionTitle icon={<MapPin />}>{L('التفضيلات الجغرافية', 'Geographic preferences')}</SectionTitle>
          <div className="fu-fields">{geoFields.map(renderField)}</div>
        </div>
      )}

      {/* 2. Basic preferences */}
      {basicFields.length > 0 && (
        <div className="fu-stack">
          <SectionTitle icon={<ListChecks />}>{L('التفضيلات الأساسية', 'Basic preferences')}</SectionTitle>
          <div className="fu-fields">{basicFields.map(renderField)}</div>
        </div>
      )}

      {/* 3. Advanced — collapsed */}
      {advancedFields.length > 0 && (
        <div className="fu-stack">
          <Button tone="secondary" fullWidth aria-expanded={advancedOpen} icon={<Settings2 aria-hidden="true" />} onClick={() => setAdvancedOpen((v) => !v)}>
            {L('متقدم', 'Advanced')}
            {advancedAi && !advancedOpen && <> · {L('فيه حقول للمراجعة', 'has fields to review')}</>}
            {' '}{advancedOpen ? <ChevronUp aria-hidden="true" className="fu-small-icon" /> : <ChevronDown aria-hidden="true" className="fu-small-icon" />}
          </Button>
          {advancedOpen && <div className="fu-fields">{advancedFields.map(renderField)}</div>}
        </div>
      )}
    </fieldset>
  );
}
