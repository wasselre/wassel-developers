import { money } from '@/components/ui/standard/format';

type Unit = Record<string, unknown> | null | undefined;
const known = (value: unknown) => value != null && value !== '' && Number.isFinite(Number(value));
const day = (value: unknown) => String(value ?? '').slice(0, 10);

/** Whether the unit's asking rent is the one to start from: it is set, and no lease the person may see was approved after it
 * was set (RV-ASK-1: a lease approved later carries a newer agreed rent; one that merely starts later, or is not yet approved,
 * does not). An older server without last_approved_at falls back to the latest lease's start day (BW-3). */
function askingIsCurrent(unit: Unit): boolean {
  if (!known(unit?.asking_rent)) return false;
  if (!unit?.asking_rent_set_at) return true;
  if (unit && 'last_approved_at' in unit) {
    const approved = unit.last_approved_at;
    if (!approved) return true;
    const set = Date.parse(String(unit.asking_rent_set_at)), at = Date.parse(String(approved));
    return !Number.isFinite(set) || !Number.isFinite(at) || set >= at;
  }
  if (!known(unit?.last_rent) || !unit?.last_starts_on) return true;
  return day(unit.asking_rent_set_at) >= day(unit.last_starts_on);
}

type Rule = Record<string, unknown>;
/** The unit as the create form judges a lease starting on startsOn (RV-T17-3): the rent rule compares with the latest lease
 * that starts before it, as approval does (pm_rent_ceiling with the version's start). When the unit's latest lease starts on
 * or after that day, the read's ceiling is not this lease's, so the form shows no rule line and approval decides. */
export function unitForStart(unit: Unit, startsOn: string): Unit {
  const last = String(unit?.last_starts_on ?? '').slice(0, 10);
  return unit && last && startsOn && last >= startsOn.slice(0, 10) ? { ...unit, rent_ceiling: null } : unit;
}

/** The unit's rent rule (migration 20261208620000) when it applies and has a ceiling; null otherwise. */
function ruleOf(unit: Unit): Rule | null {
  const rule = (unit?.rent_ceiling ?? null) as Rule | null;
  return rule && rule.applies === true && known(rule.ceiling) ? rule : null;
}

/** The rent the unit would start from without the rule: its current asking rent, else its latest lease's rent. */
function naturalStart(unit: Unit): number | null {
  if (askingIsCurrent(unit)) return Number(unit?.asking_rent);
  if (known(unit?.last_rent)) return Number(unit?.last_rent);
  return null;
}

/** The rent a new lease of this unit starts from: the unit's current asking rent, else its latest lease's rent, kept at or
 * below the rent rule's ceiling where the rule applies, so the form never starts from a rent it then flags (UI-RC-4,
 * BW-RC-6); null when there is nothing to start from. */
export function startingRent(unit: Unit): string | null {
  const start = naturalStart(unit), rule = ruleOf(unit);
  if (start == null) return null;
  return String(rule && start > Number(rule.ceiling) ? Number(rule.ceiling) : start);
}

/** The yearly-rent hint: where the value came from while it is still that value; undefined otherwise. Beside an asking rent it
 * names the latest lease's rent, since in Riyadh the last Ejar rent can be the ceiling (BW-1), unless the rule's own line
 * already says it (UI-RC-5). */
export function startingRentHint(unit: Unit, value: string, language: 'ar' | 'en'): string | undefined {
  const ar = language === 'ar', same = (v: unknown) => known(v) && value !== '' && Number(value) === Number(v), rule = ruleOf(unit);
  const start = naturalStart(unit);
  if (rule && same(rule.ceiling) && start != null && start > Number(rule.ceiling)) {
    const above = money(start, language), asking = askingIsCurrent(unit);
    return ar
      ? `إيجار آخر عقد للوحدة، وهو حد قاعدة الإيجار؛ ${asking ? 'الإيجار المطلوب' : 'إيجار العقد الأخير المسجل'} ${above} أعلى منه. يمكنك تغييره.`
      : `The unit’s last lease rent, the rent rule’s limit; the ${asking ? 'asking rent' : 'latest recorded rent'} ${above} is above it. You can change it.`;
  }
  if (same(unit?.asking_rent)) {
    const said = !!rentCeilingNote(unit, value, language);
    const last = !said && known(unit?.last_rent) && Number(unit?.last_rent) !== Number(unit?.asking_rent) ? money(Number(unit?.last_rent), language) : '';
    return ar
      ? `من الإيجار المطلوب للوحدة${last ? `؛ إيجار آخر عقد ${last}` : ''}؛ يمكنك تغييره.`
      : `From the unit’s asking rent${last ? `; latest lease ${last}` : ''}; you can change it.`;
  }
  if (same(unit?.last_rent)) return ar ? 'من آخر عقد للوحدة؛ يمكنك تغييره.' : 'From the unit’s latest lease; you can change it.';
  return undefined;
}

/** The rent rule's line under the yearly rent (migration 20261208620000): when the rule applies to the unit and the yearly rent
 * is above the unit's last lease rent, say so and what approval will do; undefined otherwise. A building with no city written
 * is warned, never refused, and asked for its city; a rule for every unit does not cite Riyadh (UI-RC-6). */
export function rentCeilingNote(unit: Unit, value: string, language: 'ar' | 'en'): string | undefined {
  const rule = ruleOf(unit);
  if (!rule || value === '' || !known(value) || Number(value) <= Number(rule.ceiling)) return undefined;
  const ar = language === 'ar', ceiling = money(Number(rule.ceiling), language);
  if (rule.city_unknown === true) return ar
    ? `أعلى من إيجار آخر عقد للوحدة (${ceiling}). مدينة المبنى غير مكتوبة؛ إن كان في الرياض فنظام الإيجار فيها لا يسمح برفع الإيجار. اكتب مدينة المبنى.`
    : `Above the unit’s last lease rent (${ceiling}). The building’s city is not written; if it is in Riyadh, Riyadh’s rent rule does not allow a higher rent. Write the building’s city.`;
  const refuse = rule.refuses === true, all = rule.scope === 'all';
  return ar
    ? `أعلى من إيجار آخر عقد للوحدة (${ceiling}). ${all ? 'قاعدة الإيجار في إعدادات الشركة' : 'نظام الإيجار في الرياض'} لا يسمح برفع الإيجار؛ ${refuse ? 'لن يُعتمد العقد بهذا الإيجار.' : 'راجع المبلغ قبل الاعتماد.'}`
    : `Above the unit’s last lease rent (${ceiling}). ${all ? 'The company’s rent rule' : 'Riyadh’s rent rule'} does not allow a higher rent; ${refuse ? 'the lease will not be approved at this rent.' : 'check the amount before approval.'}`;
}
