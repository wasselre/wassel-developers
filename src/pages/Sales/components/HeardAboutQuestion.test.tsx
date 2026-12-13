import { readFileSync } from 'node:fs';
import { renderToStaticMarkup } from 'react-dom/server';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { buildFormsFixture } from '@/dev/screens/forms/formsFixture';
import { useAccessStore } from '@/lib/access/useAccess';
import { HEARD_ABOUT_FIELD } from '@/lib/clientSource';
import { applyAdhocFilters } from '@/lib/adhocFilterUtils';
import DynamicCell from '@/pages/Records/components/DynamicCell';
import { useAppStore } from '@/stores/appStore';
import type { AppModel, AppRecord } from '@/types';
import { HeardAboutQuestion } from './HeardAboutQuestion';

vi.mock('@/stores/appStore', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@/stores/appStore')>();
  const hook = Object.assign((selector?: (state: ReturnType<typeof actual.useAppStore.getState>) => unknown) => {
    const state = actual.useAppStore.getState();
    return selector ? selector(state) : state;
  }, actual.useAppStore);
  return { ...actual, useAppStore: hook };
});
vi.mock('@/lib/access/useAccess', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@/lib/access/useAccess')>();
  const hook = Object.assign((selector?: (state: ReturnType<typeof actual.useAccessStore.getState>) => unknown) => {
    const state = actual.useAccessStore.getState();
    return selector ? selector(state) : state;
  }, actual.useAccessStore);
  return { ...actual, useAccessStore: hook };
});
vi.mock('react-i18next', async (importOriginal) => ({ ...await importOriginal<typeof import('react-i18next')>(), useTranslation: () => ({ t: (key: string) => key }) }));

// Rendered to a string here, where the store of translations has no server snapshot.
vi.mock('@/lib/recordTranslation/resolver', async (importOriginal) => ({ ...await importOriginal<typeof import('@/lib/recordTranslation/resolver')>(), useFieldDisplayVersion: () => 0 }));

const originalApp = useAppStore.getState();
const originalAccess = useAccessStore.getState();
afterEach(() => { useAppStore.setState(originalApp, true); useAccessStore.setState(originalAccess, true); });

function setUp(language: 'ar' | 'en' = 'ar') {
  const fixture = buildFormsFixture({ status: 'ready' });
  useAccessStore.setState({ me: fixture.access, status: 'ready', error: '' });
  useAppStore.setState({ models: fixture.models, records: fixture.records, users: fixture.users, profiles: fixture.profiles,
    currentUserId: fixture.currentUserId, previewProfileId: null, initialized: fixture.initialized, language });
  return fixture.models.find((m) => m.name === 'clients')!;
}
const fieldOf = (model: AppModel) => model.schema.sections.flatMap((s) => s.fields).find((f) => f.name === HEARD_ABOUT_FIELD)!;
const ask = (model: AppModel, value = '') => renderToStaticMarkup(<HeardAboutQuestion clientsModel={model} value={value} onChange={() => undefined} />);

describe('«كيف عرفت عنا؟»', () => {
  it('shows the six answers as buttons, none chosen, said to be optional', () => {
    const html = ask(setUp());
    expect((html.match(/role="radio"/g) ?? []).length).toBe(6);
    expect(html).not.toContain('aria-checked="true"');
    expect(html).toContain('اختياري');
    for (const word of ['معرض', 'لوحة', 'توصية', 'إعلان', 'وسيط', 'غيره']) expect(html).toContain(word);
    expect((ask(setUp('en'), 'referral').match(/aria-checked="true"/g) ?? []).length).toBe(1);
  });

  it('is not asked where the company has no such field yet, so the app works before the migration', () => {
    const model = setUp();
    const without = { ...model, schema: { ...model.schema, sections: model.schema.sections.map((s) => ({ ...s, fields: s.fields.filter((f) => f.name !== HEARD_ABOUT_FIELD) })) } };
    expect(ask(without)).toBe('');
  });

  it('a company with more than seven answers gets the search picker', () => {
    const model = setUp();
    const more = { ...model, schema: { ...model.schema, sections: model.schema.sections.map((s) => ({ ...s, fields: s.fields.map((f) => (f.name === HEARD_ABOUT_FIELD
      ? { ...f, options: [...f.options!, { id: 'x1', value: 'radio', label_ar: 'إذاعة', label_en: 'Radio' }, { id: 'x2', value: 'tv', label_ar: 'تلفاز', label_en: 'TV' }] } : f)) })) } };
    expect(ask(more)).not.toContain('role="radio"');
    expect(ask(more)).toContain('كيف عرفت عنا؟');
  });

  it('each form saves the answer in its own field, and how the client was added stays as it was', () => {
    for (const [file, entry] of [['src/pages/Sales/ManualClientPage.tsx', "creation_source: 'manual'"], ['src/pages/Chats/components/LeadIntakeModal.tsx', "creation_source: 'manual'"],
      ['src/pages/Followups/components/QuickVisitModal.tsx', "creation_source: 'walk_in_visit', client_sources: ['walk_in_visit']"]] as const) {
      const source = readFileSync(file, 'utf8');
      expect(source).toContain(entry);
      expect(source).toMatch(/heardAboutField && \w*\.?heardAbout \? \{ \[HEARD_ABOUT_FIELD\]: \w*\.?heardAbout \} : \{\}/);
    }
  });
});

describe('the places that list every field of a client', () => {
  const rows = [
    { id: 'ad', data: { creation_source: 'whatsapp_ad', [HEARD_ABOUT_FIELD]: 'billboard' } },
    { id: 'said-ad', data: { creation_source: 'manual', [HEARD_ABOUT_FIELD]: 'ad' } },
    { id: 'sign', data: { creation_source: 'manual', [HEARD_ABOUT_FIELD]: 'billboard' } },
    { id: 'none', data: { creation_source: 'manual' } },
  ] as unknown as AppRecord[];

  it('a cell shows the ad, the answer, or "Not recorded"', () => {
    const field = fieldOf(setUp('en'));
    const cell = (r: AppRecord) => renderToStaticMarkup(<DynamicCell field={field} value={r.data[HEARD_ABOUT_FIELD]} allRecords={{}} recordData={r.data} recordId={r.id} />).replace(/<[^>]+>/g, '');
    expect(rows.map(cell)).toEqual(['Ad', 'Ad', 'Billboard', 'Not recorded']);
  });

  it('the filter finds what the cell shows', () => {
    const model = setUp();
    const find = (values: string[]) => applyAdhocFilters(rows, { [fieldOf(model).id]: { kind: 'values', values } }, model, [model], {}).map((r) => r.id);
    expect(find(['ad'])).toEqual(['ad', 'said-ad']);
    expect(find(['billboard'])).toEqual(['sign']);
  });
});
