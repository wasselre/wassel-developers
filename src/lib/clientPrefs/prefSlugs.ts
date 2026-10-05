/**
 * The client-preference fields the follow-up flow edits, in their sections
 * (operator, 2026-10-05):
 *   1. Geographic — the location field (city cascade + places).
 *   2. Basic — unit type, bedrooms, budget, purchase goal.
 *   3. Advanced (collapsed) — the rest the matcher can use.
 * Unit age (preferred_max_unit_age) is deliberately absent: hidden from the
 * editor and left out of every save patch, so a stored value is untouched.
 */
export const GEO_PREF_SLUGS = ['location'] as const;
export const BASIC_PREF_SLUGS = ['preferred_unit_type', 'preferred_bedrooms', 'budget', 'purchase_objective'] as const;
export const ADVANCED_PREF_SLUGS = ['preferred_readiness', 'preferred_area', 'preferred_amenities', 'preference_notes'] as const;
export const EDITABLE_PREF_SLUGS = [...GEO_PREF_SLUGS, ...BASIC_PREF_SLUGS, ...ADVANCED_PREF_SLUGS] as const;
