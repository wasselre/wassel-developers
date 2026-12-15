import { useEffect, useState } from 'react';
import type { AppModel } from '@/types';
import { useFieldPermissionResolver } from '@/hooks/usePermission';
import { ChoiceButtons } from '@/components/ui/standard/ChoiceButtons';
import { SearchPicker } from '@/components/ui/standard/SearchPicker';
import { SelectField } from '@/components/ui/standard/SelectField';
import { useStandardLanguage } from '@/components/ui/standard/language';
import { HEARD_ABOUT_FIELD } from '@/lib/clientSource';
import { marketingResultsApi, type SourceCampaign, type SourceSettings } from '@/lib/marketingResults';

const TEXT = {
  ar: { optional: 'اختياري', required: 'مطلوب', clear: 'بلا إجابة', missing: 'اسأل العميل كيف عرف عنا واختر الإجابة.', campaign: 'أي حملة؟', noCampaign: 'لا أعرف' },
  en: { optional: 'Optional', required: 'Required', clear: 'No answer', missing: 'Ask the client how they heard about us and choose the answer.', campaign: 'Which campaign?', noCampaign: 'Not sure' },
} as const;
/** Up to seven choices are buttons; a company that added more answers gets the search picker (P4.1, P4.2). */
const MAX_BUTTONS = 7;
/** Answers that name a campaign: an exhibition, a billboard or an ad the company ran. */
const CAMPAIGN_ANSWERS = new Set(['exhibition', 'billboard', 'ad']);

/** The question's field, when the company has it and this person may fill it; undefined hides the question. */
export function useHeardAboutField(clientsModel: AppModel | null | undefined) {
  const permission = useFieldPermissionResolver(clientsModel?.id ?? '');
  const field = clientsModel?.schema.sections.flatMap((section) => section.fields).find((item) => item.name === HEARD_ABOUT_FIELD);
  return field?.options?.length && permission(field) === 'editable' ? field : undefined;
}

export interface SourceRule { required: boolean; askCampaign: boolean; campaigns: SourceCampaign[] }
const OFF: SourceRule = { required: false, askCampaign: false, campaigns: [] };
let ruleRead: Promise<SourceRule> | null = null;
/** Forget the company's rule, so the next form reads it again (after Sales settings change it). */
export const forgetSourceRule = () => { ruleRead = null; };
function readRule(): Promise<SourceRule> {
  ruleRead ??= marketingResultsApi.sourceSettings().then(async (s: SourceSettings) => ({
    required: s.required, askCampaign: s.ask_campaign,
    campaigns: s.ask_campaign ? await marketingResultsApi.sourceCampaigns().catch(() => []) : [],
  })).catch((error) => { console.error('[client source rule]', error); ruleRead = null; return OFF; });
  return ruleRead;
}
/**
 * The company's rule for «كيف عرفت عنا؟» (Sales settings, clients.source_rule): whether it is required and whether the
 * campaign is asked. Off until it is read, and off when it cannot be read: a form never blocks on a rule it does not know.
 */
export function useSourceRule(): SourceRule {
  const [rule, setRule] = useState<SourceRule>(OFF);
  // Read afresh each time a form opens, so a campaign made since the last form is offered (BW-11).
  useEffect(() => { let on = true; forgetSourceRule(); void readRule().then((r) => { if (on) setRule(r); }); return () => { on = false; }; }, []);
  return rule;
}
/** True when the answer is required and missing; the form refuses to save and the question says why. */
export const heardAboutMissing = (rule: SourceRule, field: unknown, value: string | null | undefined) => Boolean(rule.required && field && !value);
/** The campaign the client named, kept only for an answer that names one. */
export const campaignFor = (answer: string | null | undefined, campaign: string | null | undefined) => (answer && CAMPAIGN_ANSWERS.has(answer) && campaign ? campaign : null);
/** After the client is created: records the campaign they named as the client's first touch. Never blocks the save. */
export async function saveNamedCampaign(clientId: string | null | undefined, answer: string | null | undefined, campaign: string | null | undefined) {
  const id = campaignFor(answer, campaign);
  if (!clientId || !id) return;
  // A client saved while the connection was down reaches the database a little later: try again for about a minute
  // before giving up, so the named campaign is not lost with the first refusal (BW-11).
  for (let attempt = 1; ; attempt += 1) {
    try { await marketingResultsApi.setSourceCampaign(clientId, id); return; }
    catch (error) {
      if (attempt >= 6 || /source_campaign_late|campaign_not_found|permission_required/.test(String((error as Error)?.message ?? error))) {
        console.error('[client source campaign]', error); return;
      }
      await new Promise((resolve) => setTimeout(resolve, 10_000));
    }
  }
}

/**
 * «كيف عرفت عنا؟» on the three ways to add a client, kept apart from how the client was added. Optional unless the
 * company requires it in Sales settings: then it is marked required, the answer cannot be taken off, and `showError`
 * says what is missing. With «اسأل عن الحملة» on, an exhibition, billboard or ad answer also asks which campaign.
 */
export function HeardAboutQuestion({ clientsModel, value, onChange, disabled = false, campaign = '', onCampaign, projectId, showError = false, rule: given }: {
  clientsModel: AppModel | null | undefined; value: string; onChange: (value: string) => void; disabled?: boolean;
  campaign?: string; onCampaign?: (campaignId: string) => void; projectId?: string | null; showError?: boolean; rule?: SourceRule;
}) {
  const field = useHeardAboutField(clientsModel);
  const language = useStandardLanguage();
  const read = useSourceRule();
  const rule = given ?? read;
  if (!field) return null;
  const words = TEXT[language];
  const isAr = language === 'ar';
  const label = isAr ? field.label_ar : field.label_en;
  const options = (field.options ?? []).map((option) => ({ value: option.value, label: isAr ? option.label_ar : option.label_en, disabled }));
  const missing = showError && heardAboutMissing(rule, field, value);
  const campaigns = rule.campaigns.filter((c) => !projectId || !c.project_id || c.project_id === projectId);
  const askCampaign = rule.askCampaign && onCampaign && CAMPAIGN_ANSWERS.has(value) && campaigns.length > 0;
  // Marked as the form's other fields are: «*» when required (said aloud as «مطلوب»), «(اختياري)» when not.
  const mark = rule.required ? <span aria-label={words.required}> *</span> : <span className="text-sm text-charcoal/60">({words.optional})</span>;
  const question = options.length > MAX_BUTTONS
    ? <SearchPicker label={label} options={rule.required ? options : [{ value: '', label: words.clear }, ...options]} value={value} onChange={onChange}
      placeholder={rule.required ? words.required : words.optional} recentKey="client-heard-about" disabled={disabled} />
    : <div className="flex flex-col gap-2">
      <span className="text-base font-bold text-brand-shade">{label} {mark}</span>
      <ChoiceButtons label={label} options={options} value={value} onChange={(next) => onChange(next === value && !rule.required ? '' : next)} />
    </div>;
  return (
    <div className="standard-field flex flex-col gap-2" data-heard-about="" aria-invalid={missing || undefined}>
      {question}
      {missing && <p className="text-sm text-brand-danger" role="alert">{words.missing}</p>}
      {askCampaign && <SelectField label={words.campaign} value={campaign} onChange={(id) => onCampaign?.(id)} disabled={disabled}
        options={[{ value: '', label: words.noCampaign }, ...campaigns.map((c) => ({ value: c.id, label: c.name }))]} />}
    </div>
  );
}
