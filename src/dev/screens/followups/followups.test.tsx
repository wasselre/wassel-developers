import { renderToStaticMarkup } from 'react-dom/server';
import { MemoryRouter, Route, Routes } from 'react-router-dom';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { useAccessStore } from '@/lib/access/useAccess';
import { useAppStore } from '@/stores/appStore';
import FollowUpWorkspacePage from '@/pages/Followups/FollowUpWorkspacePage';
import { fuLate, fuWhen } from '@/pages/Followups/standard';
import { buildFollowupsFixture, TASK_BOOKING, TASK_DONE, TASK_INCOMING, TASK_MISSING, TASK_WHATSAPP, type FollowupsStatus } from './fixture';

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
afterEach(() => {
  useAppStore.setState(originalApp, true);
  useAccessStore.setState(originalAccess, true);
});

function render(task: string, { status = 'ready', language = 'ar' }: { status?: FollowupsStatus; language?: 'ar' | 'en' } = {}) {
  const fixture = buildFollowupsFixture({ status });
  useAccessStore.setState({ me: fixture.access, status: 'ready', error: '' });
  useAppStore.setState({
    models: fixture.models, records: fixture.records, users: fixture.users, profiles: fixture.profiles,
    currentUserId: fixture.currentUserId, previewProfileId: null, initialized: fixture.initialized, language,
  });
  return renderToStaticMarkup(
    <MemoryRouter initialEntries={[`/model/followups/${task}`]}>
      <Routes><Route path="/model/followups/:recordId" element={<FollowUpWorkspacePage />} /></Routes>
    </MemoryRouter>,
  );
}

const mains = (html: string) => (html.match(/data-tone="main"/g) ?? []).length;

describe('follow-up workspace on the standard', () => {
  it.each(['ar', 'en'] as const)('draws the booking call with one h1, the outcome and one main button (%s)', (language) => {
    const html = render(TASK_BOOKING, { language });
    expect((html.match(/<h1/g) ?? []).length).toBe(1);
    expect(html).toContain(language === 'ar' ? 'سارة · عميلة تجريبية' : 'سارة · عميلة تجريبية');
    expect(html).toContain(language === 'ar' ? 'إكمال وحفظ' : 'Complete &amp; Save');
    expect(html).toContain(language === 'ar' ? 'اختر نتيجة المكالمة أولاً.' : 'Choose the call result first.');
    expect(mains(html)).toBe(1);
    expect(html).not.toMatch(/<select|type="date|type="datetime-local"|[٠-٩]/);
  });

  it('makes the WhatsApp check-in the main button before a message was sent', () => {
    const html = render(TASK_WHATSAPP);
    expect(mains(html)).toBe(1);
    expect(html).toContain('إرسال رسالة تفقّد');
    expect(html).not.toContain('إكمال وحفظ');
  });

  it('asks who called first on a missed call and names the caller by the number', () => {
    const html = render(TASK_INCOMING);
    expect(html).toContain('data-mode="classify"');
    expect(html).toContain('050 000 0303');
    expect(html).toContain('من المتصل؟');
    expect(mains(html)).toBe(1);
  });

  it('shows a completed task read-only, with no main button', () => {
    const html = render(TASK_DONE);
    expect(mains(html)).toBe(0);
    expect(html).not.toContain('إكمال وحفظ');
  });

  it.each([
    ['loading', TASK_BOOKING, 'data-status="loading"'],
    ['empty', TASK_MISSING, 'المتابعة غير موجودة'],
    ['failed', TASK_BOOKING, 'تعذّر فتح المتابعة'],
    ['no-access', TASK_BOOKING, 'لا تملك صلاحية عرض هذا السجل'],
  ] as const)('draws the %s state', (status, task, text) => {
    const html = render(task, { status });
    expect(html).toContain(text);
  });
});

describe('follow-up dates', () => {
  it('writes times in the B6.3 form with Latin digits', () => {
    const now = new Date('2026-11-12T09:00:00Z');
    expect(fuWhen('2026-11-16T13:30:00Z', 'ar', now)).toBe('الاثنين 16 نوفمبر · 4:30 م');
    expect(fuWhen('', 'ar', now)).toBe('');
  });

  it('counts a date-only due day in Riyadh calendar days, at least one (C4)', () => {
    const now = Date.parse('2026-11-12T21:30:00Z'); // 00:30 on 13 November in Riyadh
    expect(fuLate('2026-11-12', 'ar', now)).toBe('متأخرة يوماً');
    expect(fuLate('2026-11-10', 'en', now)).toBe('3 days late');
    expect(fuLate('2026-11-14', 'ar', now)).toBe('');
    expect(fuLate(new Date(now - 2 * 3_600_000).toISOString(), 'ar', now)).toBe('متأخرة ساعتين');
  });
});
