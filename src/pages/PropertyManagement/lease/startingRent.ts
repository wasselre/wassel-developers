import { money } from '@/components/ui/standard/format';

type Unit = Record<string, unknown> | null | undefined;
const known = (value: unknown) => value != null && value !== '' && Number.isFinite(Number(value));
const day = (value: unknown) => String(value ?? '').slice(0, 10);

/** Whether the unit's asking rent is the one to start from: it is set, and the unit has no lease the person may see that
 * started after it was set (an asking rent from before the latest lease is older than that lease's rent, BW-3). */
function askingIsCurrent(unit: Unit): boolean {
  if (!known(unit?.asking_rent)) return false;
  if (!known(unit?.last_rent) || !unit?.last_starts_on || !unit?.asking_rent_set_at) return true;
  return day(unit.asking_rent_set_at) >= day(unit.last_starts_on);
}

/** The rent a new lease of this unit starts from: the unit's current asking rent, else its latest lease's rent; null when neither. */
export function startingRent(unit: Unit): string | null {
  if (askingIsCurrent(unit)) return String(Number(unit?.asking_rent));
  if (known(unit?.last_rent)) return String(Number(unit?.last_rent));
  return null;
}

/** The yearly-rent hint: where the value came from while it is still that value, and the latest lease's rent beside an asking
 * rent that differs from it, since in Riyadh the last Ejar rent can be the ceiling (BW-1); undefined otherwise. */
export function startingRentHint(unit: Unit, value: string, language: 'ar' | 'en'): string | undefined {
  const ar = language === 'ar', same = (v: unknown) => known(v) && value !== '' && Number(value) === Number(v);
  if (same(unit?.asking_rent)) {
    const last = known(unit?.last_rent) && Number(unit?.last_rent) !== Number(unit?.asking_rent) ? money(Number(unit?.last_rent), language) : '';
    return ar
      ? `من الإيجار المطلوب للوحدة${last ? `؛ إيجار آخر عقد ${last}` : ''}؛ يمكنك تغييره.`
      : `From the unit’s asking rent${last ? `; latest lease ${last}` : ''}; you can change it.`;
  }
  if (same(unit?.last_rent)) return ar ? 'من آخر عقد للوحدة؛ يمكنك تغييره.' : 'From the unit’s latest lease; you can change it.';
  return undefined;
}

/** The rent rule's line under the yearly rent (migration 20261208620000): when the rule applies to the unit and the rent is
 * above the unit's last lease rent, say so, and in refuse mode that approval will not go through; undefined otherwise. */
export function rentCeilingNote(unit: Unit, value: string, language: 'ar' | 'en'): string | undefined {
  const rule = (unit?.rent_ceiling ?? null) as Record<string, unknown> | null;
  if (!rule || rule.applies !== true || !known(rule.ceiling) || value === '' || !known(value) || Number(value) <= Number(rule.ceiling)) return undefined;
  const ar = language === 'ar', ceiling = money(Number(rule.ceiling), language), refuse = rule.mode === 'refuse';
  return ar
    ? `أعلى من إيجار آخر عقد للوحدة (${ceiling}). نظام الإيجار في الرياض لا يسمح برفع الإيجار؛ ${refuse ? 'لن يُعتمد العقد بهذا الإيجار.' : 'راجع المبلغ قبل الاعتماد.'}`
    : `Above the unit’s last lease rent (${ceiling}). Riyadh’s rent rule does not allow a higher rent; ${refuse ? 'the lease will not be approved at this rent.' : 'check the amount before approval.'}`;
}
