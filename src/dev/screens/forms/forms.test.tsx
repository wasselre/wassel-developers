import { readFileSync } from 'node:fs';
import { renderToStaticMarkup } from 'react-dom/server';
import { MemoryRouter } from 'react-router-dom';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { useAccessStore } from '@/lib/access/useAccess';
import { useAppStore } from '@/stores/appStore';
import ManualClientPage from '@/pages/Sales/ManualClientPage';
import { buildFormsFixture, type FormsFixtureStatus } from './formsFixture';

// Zustand's server snapshot is the initial (empty) store: read the current state instead, keeping the real setters.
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

const originalApp = useAppStore.getState();
const originalAccess = useAccessStore.getState();

function render({ status = 'ready', manyProjects = false, language = 'ar' }: { status?: FormsFixtureStatus; manyProjects?: boolean; language?: 'ar' | 'en' } = {}) {
  const fixture = buildFormsFixture({ status, manyProjects });
  useAccessStore.setState({ me: fixture.access, status: 'ready', error: '' });
  useAppStore.setState({
    models: fixture.models, records: fixture.records, users: fixture.users, profiles: fixture.profiles,
    currentUserId: fixture.currentUserId, previewProfileId: null, initialized: fixture.initialized, language,
  });
  return renderToStaticMarkup(<MemoryRouter initialEntries={['/model/clients/new']}><ManualClientPage /></MemoryRouter>);
}

afterEach(() => {
  useAppStore.setState(originalApp, true);
  useAccessStore.setState(originalAccess, true);
});

describe('ManualClientPage on the design standard', () => {
  it('asks the same four things with standard boxes and choices, and no browser dropdown or date box', () => {
    const html = render();
    expect(html).not.toMatch(/<select|type="datetime-local"|type="date"/);
    for (const text of ['عميل جديد', 'اسم العميل', 'رقم الهاتف', 'المشروع الرئيسي', 'غير محدد', 'مشروع تجريبي أ', 'الإجراء الأول', 'اتصال أول', 'الرد عبر واتساب', 'اتصال في موعد محدد', 'سجل فقط — بدون مهمة', 'إنشاء العميل']) {
      expect(html).toContain(text);
    }
    expect(html.match(/data-tone="main"/g)).toHaveLength(1);
  });

  it('offers the budget, the bedrooms and a short note as optional boxes, only where the company has the fields', () => {
    const html = render();
    for (const text of ['الحد الأقصى للميزانية', 'عدد غرف النوم المطلوب', 'ملاحظة قصيرة']) expect(html).toContain(text);
    expect(html.match(/data-client-request/g)).toHaveLength(1);
    const { models } = useAppStore.getState();
    useAppStore.setState({ models: models.map((m) => (m.name !== 'clients' ? m : { ...m, schema: { ...m.schema, sections: m.schema.sections.map((section) => ({
      ...section, fields: section.fields.filter((f) => !['budget', 'preferred_bedrooms', 'preference_notes'].includes(f.name)) })) } })) });
    const without = renderToStaticMarkup(<MemoryRouter initialEntries={['/model/clients/new']}><ManualClientPage /></MemoryRouter>);
    expect(without).not.toContain('data-client-request');
    expect(without).toContain('اسم العميل');
  });

  it('keeps every English string', () => {
    const html = render({ language: 'en' });
    for (const text of ['New client', 'Client name', 'Phone number', 'Main project interest', 'Unresolved', 'Initial action', 'Initial call', 'Answer in WhatsApp', 'Scheduled call', 'Record only — no task', 'Create client', 'Choose the right starting action.']) {
      expect(html).toContain(text);
    }
  });

  it('turns more than seven projects into a search picker', () => {
    const html = render({ manyProjects: true });
    expect(html).toContain('data-picker-trigger');
    expect(html).not.toContain('مشروع تجريبي أ</button>');
  });

  it('says who may create a client when the person may not', () => {
    const html = render({ status: 'no-access' });
    expect(html).toContain('لا تملك صلاحية إنشاء عميل.');
    expect(html).not.toContain('إنشاء العميل</span>');
  });
});

describe('QuickVisitModal keeps what it saves', () => {
  const source = readFileSync('src/pages/Followups/components/QuickVisitModal.tsx', 'utf8');

  it('saves the visit time through the Riyadh helpers and the same visit and walk-in client fields', () => {
    expect(source).toContain('scheduled_datetime: riyadhNowWithOffset()');
    expect(source).toContain('scheduled_datetime: withRiyadhOffset(visitData.scheduled_datetime)');
    expect(source).toContain("creation_source: 'walk_in_visit', client_sources: ['walk_in_visit']");
    expect(source).toContain("initial_action: 'none', main_project_id: data.project_id ?? null");
    expect(source).toContain('if (followupId) p.source_followup_id = followupId;');
  });

  it('uses the standard pop-up and pickers, not the old modal or browser boxes', () => {
    expect(source).toContain("from '@/components/ui/standard/Overlay'");
    expect(source).toContain('<DateTimePicker');
    expect(source).not.toContain("from '@/components/ui/Modal'");
    expect(source).not.toContain('ClientSearch');
  });
});
