// What comes after a contact (owner, 27 Dec 2026): another visit, which joins that day's «الزيارات»; a follow-up with its
// day and who does it, which shows in «المتابعات»; or nothing, which
// takes the company out of both. One set of fields for the contact window and for changing
// the step on its own; the database applies the same rules (control migration 20261227100000).
import { useEffect } from 'react';
import { TextField } from '@/components/ui/standard/Field';
import { SelectField } from '@/components/ui/standard/SelectField';
import { DatePicker } from '@/components/ui/standard/DatePicker';
import { PLAN_DAYS, VISITS, VISITS_PLAN_ALL, addDays, type NextInput, type SalesProspect, type SalesTeammate } from '../../../data/sales';
import { useCan } from '../access';
import { Choices, personLabel, useSalesWords } from './salesUi';

export type NextKind = 'visit' | 'follow' | 'none';
export type NextDraft = { kind: NextKind | ''; step: string; on: string; by: string };

/** The company's step as it stands, to change it. */
export const currentNext = (prospect: SalesProspect): NextDraft => ({
  kind: prospect.nextStep || prospect.nextStepOn ? (prospect.nextStepKind === 'visit' ? 'visit' : 'follow') : '',
  step: prospect.nextStepKind === 'visit' ? '' : prospect.nextStep ?? '', on: prospect.nextStepOn ?? '', by: prospect.nextStepBy ?? '',
});

type Problem = { field: 'next-kind' | 'next-step' | 'next-on'; text: 'chooseNext' | 'writeNext' | 'chooseDay' };
export function nextProblem(draft: NextDraft, earliest: { visit: string; follow: string }): Problem | null {
  if (!draft.kind) return { field: 'next-kind', text: 'chooseNext' };
  if (draft.kind === 'none') return null;
  if (draft.kind === 'follow' && !draft.step.trim()) return { field: 'next-step', text: 'writeNext' };
  if (!draft.on || draft.on < earliest[draft.kind]) return { field: 'next-on', text: 'chooseDay' };
  return null;
}

export function nextInput(draft: NextDraft): NextInput {
  const by = draft.by || null;
  if (draft.kind === 'visit') return { kind: 'visit', on: draft.on, by };
  if (draft.kind === 'follow') return { kind: 'follow', step: draft.step.trim(), on: draft.on, by };
  return { kind: 'none' };
}

/** Brings the person to the first thing left to fill. */
export function goToField(id: string) {
  const box = typeof document === 'undefined' ? null : document.getElementById(id);
  box?.scrollIntoView?.({ block: 'center' });
  (box?.querySelector('button, textarea, input') as HTMLElement | null)?.focus();
}

export function NextFields({ draft, onChange, team, tried, earliest, today }: {
  draft: NextDraft; onChange: (draft: NextDraft) => void; team: SalesTeammate[]; tried: boolean;
  earliest: { visit: string; follow: string }; today: string;
}) {
  const { w } = useSalesWords();
  const own = useCan(VISITS);
  const others = useCan(VISITS_PLAN_ALL);
  const kinds: NextKind[] = [...(own || others ? ['visit' as const] : []), 'follow', 'none'];
  const me = team[0]?.id;
  const people = (kind: NextKind | '') => team.filter((person) => (kind === 'visit' ? person.visits && (person.id === me ? own : others) : person.follows));
  const eligible = people(draft.kind);
  // The person kept while they may do it; else the caller, else the first who may.
  const byFor = (kind: NextKind, by: string) => {
    const list = people(kind);
    return list.some((person) => person.id === by) ? by : list[0]?.id ?? '';
  };
  // Whatever chose the kind, someone who may do it is named.
  const by = draft.kind === 'visit' || draft.kind === 'follow' ? byFor(draft.kind, draft.by) : draft.by;
  useEffect(() => { if (by !== draft.by) onChange({ ...draft, by }); }); // eslint-disable-line react-hooks/exhaustive-deps
  const problem = tried ? nextProblem(draft, earliest) : null;
  const options = eligible.map((person) => ({ value: person.id, label: person.id === me ? w.me : personLabel(person, w.noName) }));
  const who = draft.kind === 'visit' ? w.whoVisits : w.nextWho;
  const pick = (by: string) => onChange({ ...draft, by });
  return (
    <div className="flex flex-col gap-4">
      <div className="flex flex-col gap-1">
        <Choices id="next-kind" label={w.nextAsk} value={draft.kind} required options={kinds.map((kind) => ({ value: kind, label: w.nextKinds[kind] }))}
          onChange={(value) => onChange({ ...draft, kind: value as NextKind })}
          error={problem?.field === 'next-kind' ? w[problem.text] : undefined} />
        {draft.kind && <p className="m-0 text-sm text-brand-earth">{w.nextGoes[draft.kind]}</p>}
      </div>
      {draft.kind === 'follow' && (
        <div id="next-step">
          <TextField label={w.nextWhat} value={draft.step} onChange={(step) => onChange({ ...draft, step })} required placeholder={w.stepExample} />
          {/* The field shows its own error only once left; a refused save says it at once. */}
          {problem?.field === 'next-step' && <p className="m-0 mt-1 text-sm font-bold text-[#8E2F22]" role="alert">{w[problem.text]}</p>}
        </div>
      )}
      {(draft.kind === 'follow' || draft.kind === 'visit') && (
        <div id="next-on">
          <DatePicker label={w.nextWhen} value={draft.on} onChange={(on) => onChange({ ...draft, on })} min={earliest[draft.kind]}
            max={draft.kind === 'visit' ? addDays(today, PLAN_DAYS) : undefined} />
          {problem?.field === 'next-on' && <p className="m-0 mt-1 text-sm font-bold text-[#8E2F22]" role="alert">{w[problem.text]}</p>}
        </div>
      )}
      {(draft.kind === 'follow' || draft.kind === 'visit') && options.length > 1 && (options.length <= 4
        ? <Choices label={who} value={by} onChange={pick} options={options} />
        : <SelectField label={who} value={by} onChange={pick} options={options} />)}
      {/* Nobody to choose from, but it is not the caller: say whose it will be. */}
      {(draft.kind === 'follow' || draft.kind === 'visit') && options.length === 1 && options[0]!.value !== me && (
        <p className="m-0 text-base text-brand-earth"><bdi>{draft.kind === 'visit' ? w.visitsBy(options[0]!.label) : w.followedBy(options[0]!.label)}</bdi></p>
      )}
    </div>
  );
}
