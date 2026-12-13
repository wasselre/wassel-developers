import { describe, expect, it } from 'vitest';
import type { AppModel, AppRecord } from '@/types';
import type { ClientView } from '@/pages/Clients/lib/clientView';
import { EMPTY_RELATED, type SalesClient } from './salesClients';
import { emptyFollowupSummary } from './myWork';
import {
  EMPTY_SALES_FILTERS,
  activeFilterCount,
  activePreferenceCount,
  buildSalesClientFacts,
  conditionIsActive,
  evaluateCondition,
  factsFor,
  isPhoneQuery,
  matchesNameOrPhone,
  opsFor,
  salesClientMatches,
  salesFiltersAreEmpty,
  WANTS_TO_BUY,
  type FieldCondition,
  type FilterMatch,
  type FilterOp,
  type SalesClientFacts,
  type SalesClientFilters,
} from './salesClientFilters';

const client = (view: Partial<ClientView> = {}, next: string | null = null): SalesClient => ({
  view: {
    id: 'c1',
    name: 'محمد العتيبي',
    phone: '+966551234567',
    stage: null,
    status: null,
    nextActionType: null,
    preferredUnitType: [],
    preferredCity: null,
    preferredDistrict: null,
    preferredProjects: [],
    ...view,
  } as ClientView,
  code: null,
  related: EMPTY_RELATED,
  followup: next ? { ...emptyFollowupSummary(), next: { typeKey: next, scheduledISO: null, bucket: 'none' } } : emptyFollowupSummary(),
});

const LOST = { stage: 'خاسر', isRetired: false } as const;
const noFacts: SalesClientFacts = { projectIds: new Set(), unitIds: new Set(), readiness: [], tags: [] };
const cond = (op: FilterOp, ...values: string[]): FieldCondition => ({ op, values });
const filters = (
  fields: Partial<SalesClientFilters['fields']> = {},
  extra: { match?: FilterMatch; prefs?: Partial<SalesClientFilters['preferences']['fields']>; prefMatch?: FilterMatch; search?: string } = {},
): SalesClientFilters => ({
  search: extra.search ?? '',
  match: extra.match ?? 'and',
  fields: { ...EMPTY_SALES_FILTERS.fields, ...fields },
  preferences: { match: extra.prefMatch ?? 'and', fields: { ...EMPTY_SALES_FILTERS.preferences.fields, ...extra.prefs } },
});
const match = (sc: SalesClient, f: SalesClientFilters, facts = noFacts) => salesClientMatches(sc, facts, f);

describe('Sales clients search (name or phone only)', () => {
  it('treats digit queries as phone searches across formats', () => {
    expect(isPhoneQuery('0551234567')).toBe(true);
    expect(isPhoneQuery('+966 55 123')).toBe(true);
    expect(isPhoneQuery('٠٥٥١٢٣')).toBe(true);
    expect(isPhoneQuery('محمد')).toBe(false);
    expect(isPhoneQuery('Room 5')).toBe(false);
    for (const q of ['0551234567', '551234567', '966551234567', '+966 55 123 4567', '055-123', '٠٥٥١٢٣٤٥٦٧']) {
      expect(matchesNameOrPhone('x', '+966551234567', q)).toBe(true);
    }
    expect(matchesNameOrPhone('x', '+966551234567', '0569')).toBe(false);
    expect(matchesNameOrPhone('x', null, '055')).toBe(false);
  });

  it('matches names regardless of case and common Arabic letter variants', () => {
    expect(matchesNameOrPhone('Ahmed Ali', null, 'ahmed')).toBe(true);
    expect(matchesNameOrPhone('أحمد', null, 'احمد')).toBe(true);
    expect(matchesNameOrPhone('فاطمة', null, 'فاطمه')).toBe(true);
    expect(matchesNameOrPhone('مصطفى', null, 'مصطفي')).toBe(true);
    expect(matchesNameOrPhone('Ahmed', null, 'sara')).toBe(false);
  });

  it('does not match a name search against the phone or a phone search against the name', () => {
    expect(matchesNameOrPhone('Client 0551', '+966500000000', '0551')).toBe(false);
    expect(matchesNameOrPhone(null, '+966551234567', 'abc')).toBe(false);
  });
});

describe('Field conditions', () => {
  it('evaluates any (OR), all (AND), none (NOT), empty and not empty', () => {
    const held = ['p1', 'p2'];
    expect(evaluateCondition(cond('any', 'p1', 'p9'), held)).toBe(true);
    expect(evaluateCondition(cond('any', 'p8', 'p9'), held)).toBe(false);
    expect(evaluateCondition(cond('all', 'p1', 'p2'), held)).toBe(true);
    expect(evaluateCondition(cond('all', 'p1', 'p9'), held)).toBe(false);
    expect(evaluateCondition(cond('none', 'p8', 'p9'), held)).toBe(true);
    expect(evaluateCondition(cond('none', 'p2', 'p9'), held)).toBe(false);
    expect(evaluateCondition(cond('empty'), [])).toBe(true);
    expect(evaluateCondition(cond('empty'), held)).toBe(false);
    expect(evaluateCondition(cond('not_empty'), held)).toBe(true);
    expect(evaluateCondition(cond('not_empty'), [])).toBe(false);
  });

  it('offers AND only for fields a client can hold several values of', () => {
    expect(opsFor('projects')).toContain('all');
    expect(opsFor('units')).toContain('all');
    expect(opsFor('unitType')).toContain('all');
    expect(opsFor('tags')).toContain('all');
    expect(opsFor('stage')).not.toContain('all');
    expect(opsFor('nextAction')).not.toContain('all');
  });

  it('treats a value-less any / all / none as inactive', () => {
    expect(conditionIsActive(cond('any'))).toBe(false);
    expect(conditionIsActive(cond('none'))).toBe(false);
    expect(conditionIsActive(cond('empty'))).toBe(true);
    expect(match(client(), filters({ projects: cond('all') }))).toBe(true);
  });
});

describe('Sales clients filters', () => {
  const facts: SalesClientFacts = { projectIds: new Set(['p1', 'p2']), unitIds: new Set(['u1']), readiness: ['ready'], tags: ['بنك الأرقام', 'عملاء المشاريع'] };

  it('filters stage, status and next action with any / none / empty', () => {
    const sc = client({ stage: 'زيارة', status: 'مهتم' }, 'offer_follow_up');
    expect(match(sc, filters({ stage: cond('any', 'زيارة', 'حجز') }))).toBe(true);
    expect(match(sc, filters({ stage: cond('none', 'زيارة') }))).toBe(false);
    expect(match(sc, filters({ status: cond('any', 'بارد') }))).toBe(false);
    expect(match(sc, filters({ nextAction: cond('any', 'offer_follow_up') }))).toBe(true);
    expect(match(sc, filters({ nextAction: cond('empty') }))).toBe(false);
    expect(match(client(), filters({ nextAction: cond('empty') }))).toBe(true);
    expect(match(client({ nextActionType: 'financing' }), filters({ nextAction: cond('any', 'financing') }))).toBe(true);
  });

  it('filters multi-value projects and units with AND, OR and NOT', () => {
    const sc = client();
    expect(match(sc, filters({ projects: cond('all', 'p1', 'p2') }), facts)).toBe(true);
    expect(match(sc, filters({ projects: cond('all', 'p1', 'p3') }), facts)).toBe(false);
    expect(match(sc, filters({ projects: cond('any', 'p1', 'p3') }), facts)).toBe(true);
    expect(match(sc, filters({ projects: cond('none', 'p3') }), facts)).toBe(true);
    expect(match(sc, filters({ units: cond('none', 'u1') }), facts)).toBe(false);
    expect(match(sc, filters({ units: cond('empty') }))).toBe(true);
  });

  it('filters tags with AND, OR, NOT and empty', () => {
    const sc = client();
    expect(match(sc, filters({ tags: cond('all', 'بنك الأرقام', 'عملاء المشاريع') }), facts)).toBe(true);
    expect(match(sc, filters({ tags: cond('all', 'بنك الأرقام', 'الاستهداف الأولي') }), facts)).toBe(false);
    expect(match(sc, filters({ tags: cond('any', 'الاستهداف الأولي', 'عملاء المشاريع') }), facts)).toBe(true);
    expect(match(sc, filters({ tags: cond('none', 'عملاء المشاريع') }), facts)).toBe(false);
    expect(match(sc, filters({ tags: cond('empty') }))).toBe(true);
    expect(match(sc, filters({ tags: cond('not_empty') }), facts)).toBe(true);
  });

  it('combines fields with AND or OR', () => {
    const sc = client({ stage: 'زيارة' });
    const f = { stage: cond('any', 'حجز'), projects: cond('any', 'p1') };
    expect(match(sc, filters(f, { match: 'and' }), facts)).toBe(false);
    expect(match(sc, filters(f, { match: 'or' }), facts)).toBe(true);
    expect(match(sc, filters({ stage: cond('any', 'حجز'), projects: cond('any', 'p9') }, { match: 'or' }), facts)).toBe(false);
  });

  it('evaluates client preferences as one group with its own AND / OR', () => {
    const sc = client({ preferredUnitType: ['villa', 'townhouse'], preferredCity: 'الرياض', preferredDistrict: 'الملقا، حطين' });
    const prefs = { unitType: cond('all', 'villa', 'townhouse'), city: cond('any', 'جدة') };
    expect(match(sc, filters({}, { prefs, prefMatch: 'and' }), facts)).toBe(false);
    expect(match(sc, filters({}, { prefs, prefMatch: 'or' }), facts)).toBe(true);
    expect(match(sc, filters({}, { prefs: { readiness: cond('any', 'ready'), district: cond('any', 'حطين') } }), facts)).toBe(true);
    expect(match(client({ preferredDistrict: 'Al Malqa, Hittin' }), filters({}, { prefs: { district: cond('any', 'Hittin') } }))).toBe(true);
    // Preferences count as one field in the outer OR.
    expect(match(sc, filters({ stage: cond('any', 'حجز') }, { match: 'or', prefs: { city: cond('any', 'الرياض') } }), facts)).toBe(true);
  });

  it('always applies the search on top of the filters', () => {
    const sc = client({ stage: 'زيارة' });
    expect(match(sc, filters({ stage: cond('any', 'زيارة') }, { match: 'or', search: 'سارة' }))).toBe(false);
    expect(match(sc, filters({ stage: cond('any', 'زيارة') }, { search: '0551' }))).toBe(true);
  });

  it('counts active filters with preferences as one', () => {
    expect(salesFiltersAreEmpty(EMPTY_SALES_FILTERS)).toBe(true);
    expect(salesFiltersAreEmpty({ ...EMPTY_SALES_FILTERS, search: '  ' })).toBe(true);
    const f = filters({ units: cond('any', 'u1') }, { prefs: { city: cond('any', 'x'), readiness: cond('not_empty') } });
    expect(salesFiltersAreEmpty(f)).toBe(false);
    expect(activePreferenceCount(f)).toBe(2);
    expect(activeFilterCount(f)).toBe(2);
  });
});

describe('buildSalesClientFacts', () => {
  const model = (id: string, name: string) => ({ id, name, schema: { sections: [] } }) as unknown as AppModel;
  const rec = (id: string, model_id: string, data: Record<string, unknown>) => ({ id, model_id, data }) as AppRecord;

  it('collects projects, units and tags from options, reservations, offers and the client', () => {
    const models = [model('m-opt', 'client_property_options'), model('m-res', 'reservations'), model('m-off', 'offer_prices')];
    const records = {
      'm-opt': [
        rec('o1', 'm-opt', { client_id: 'c1', source_type: 'project', source_id: 'p1', status: 'interested' }),
        rec('o2', 'm-opt', { client_id: 'c1', source_type: 'unit', source_id: 'u1' }),
        rec('o3', 'm-opt', { client_id: 'c1', source_type: 'project', source_id: 'p9', status: 'eliminated' }),
      ],
      'm-res': [rec('r1', 'm-res', { client_id: 'c2', project_id: 'p2', unit_id: 'u2' })],
      'm-off': [rec('f1', 'm-off', { client_id: ['c1'], project_id: 'p3', unit_id: 'u3' })],
    };
    const clients = [rec('c1', 'm-cli', { preferred_readiness: ['ready'], tags: ['عملاء المشاريع'] }), rec('c3', 'm-cli', {})];
    const index = buildSalesClientFacts(models, records, clients);
    expect([...factsFor(index, 'c1').projectIds].sort()).toEqual(['p1', 'p3']);
    expect([...factsFor(index, 'c1').unitIds].sort()).toEqual(['u1', 'u3']);
    expect(factsFor(index, 'c1').readiness).toEqual(['ready']);
    expect(factsFor(index, 'c1').tags).toEqual(['عملاء المشاريع']);
    expect(factsFor(index, 'c3').tags).toEqual([]);
    expect([...factsFor(index, 'c2').unitIds]).toEqual(['u2']);
    expect(factsFor(index, 'c3').projectIds.size).toBe(0);
  });
});

describe('loss reason', () => {
  const found = (values: string[], view: Partial<ClientView>) => salesClientMatches(client(view), noFacts, filters({ lostReason: cond('any', ...values) }));

  it('"wants to buy, offer didn\'t fit" finds lost clients with a reason that means it, and nobody else', () => {
    for (const lostReason of ['price', 'location', 'unit_not_suitable', 'timing_issue', 'financing_issue']) expect(found([WANTS_TO_BUY], { ...LOST, lostReason }), lostReason).toBe(true);
    for (const lostReason of ['bought_elsewhere', 'other', 'not_serious', 'invalid_number', 'duplicate', 'a_company_reason', null]) expect(found([WANTS_TO_BUY], { ...LOST, lostReason }), String(lostReason)).toBe(false);
    expect(found([WANTS_TO_BUY], { ...LOST, lostReason: 'price', isRetired: true })).toBe(false);
    expect(found([WANTS_TO_BUY], { stage: 'مهتم', isRetired: false, lostReason: 'price' })).toBe(false);
    // An old client still «غير مؤهل» (before the separate step) is found by the reason, not by the group.
    expect(found([WANTS_TO_BUY], { stage: 'غير مؤهل', isRetired: false, lostReason: 'price' })).toBe(false);
    expect(found(['price'], { stage: 'غير مؤهل', isRetired: false, lostReason: 'price' })).toBe(true);
  });

  it('a single reason is its own choice, a company\'s own included', () => {
    expect(found(['price'], { ...LOST, lostReason: 'price' })).toBe(true);
    expect(found(['price'], { ...LOST, lostReason: 'location' })).toBe(false);
    expect(found(['a_company_reason'], { ...LOST, lostReason: 'a_company_reason' })).toBe(true);
  });
});
