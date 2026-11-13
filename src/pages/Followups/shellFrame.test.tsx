import { renderToStaticMarkup } from 'react-dom/server';
import { MemoryRouter, Route, Routes } from 'react-router-dom';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { resetShellPage } from '@/components/layout/shellTrail';
import { buildFollowupsFixture, TASK_BOOKING, TASK_DONE, TASK_INCOMING } from '@/dev/screens/followups/fixture';
import { useAccessStore } from '@/lib/access/useAccess';
import { useAppStore } from '@/stores/appStore';
import FollowUpWorkspacePage from './FollowUpWorkspacePage';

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
  resetShellPage();
});

function render(task: string, { shell, language = 'ar', framed }: { shell: boolean; language?: 'ar' | 'en'; framed?: string }) {
  const fixture = buildFollowupsFixture({ status: 'ready' });
  useAccessStore.setState({ me: fixture.access, status: 'ready', error: '' });
  useAppStore.setState({
    models: fixture.models, records: fixture.records, users: fixture.users, profiles: fixture.profiles,
    currentUserId: fixture.currentUserId, previewProfileId: null, initialized: fixture.initialized, language,
  });
  resetShellPage(framed ?? (shell ? `/model/followups/${task}` : null));
  return renderToStaticMarkup(
    <MemoryRouter initialEntries={[`/model/followups/${task}`]}>
      <Routes><Route path="/model/followups/:recordId" element={<FollowUpWorkspacePage />} /></Routes>
    </MemoryRouter>,
  );
}

const h1 = (html: string) => html.match(/<h1[^>]*>([\s\S]*?)<\/h1>/)?.[1]?.replace(/<[^>]+>/g, '') ?? '';

describe('the follow-up workspace in the app frame (DB-UI-2, DB-BW-3, DB-UI-7)', () => {
  it.each(['ar', 'en'] as const)('draws no back of its own when the top bar carries it, and keeps it when shown alone (%s)', (language) => {
    const back = language === 'ar' ? '>رجوع<' : '>Back<';
    for (const task of [TASK_BOOKING, TASK_INCOMING]) {
      expect(render(task, { shell: true, language }), task).not.toContain('fu-page__top-row');
      expect(render(task, { shell: true, language }), task).not.toContain(back);
      expect(render(task, { shell: false, language }), task).toContain('fu-page__top-row');
    }
  });

  it('keeps its back when the bar frames another page (D1-BW-1)', () => {
    expect(render(TASK_BOOKING, { shell: false, framed: '/sales-workspace/work-queue' })).toContain('fu-page__top-row');
  });

  it.each(['ar', 'en'] as const)('names the job and the client in its one h1, never "Edit Record" (%s)', (language) => {
    const html = render(TASK_BOOKING, { shell: true, language });
    expect((html.match(/<h1/g) ?? []).length).toBe(1);
    expect(h1(html)).toMatch(language === 'ar' ? /^مكالمة حجز موعد · / : /^Appointment Booking Call · /);
    expect(h1(html)).toContain('سارة · عميلة تجريبية');
    expect(html).not.toMatch(/تعديل السجل|Edit Record/);
    // A number that is not a client yet stays the title's name, isolated.
    expect(h1(render(TASK_INCOMING, { shell: true, language }))).toContain('050 000 0303');
  });

  it('puts appointments and visits in the page as a labelled button, never a floating «+» (DB-UI-7)', () => {
    const html = render(TASK_BOOKING, { shell: true });
    expect(html).toContain('fu-corner fu-corner--inline');
    expect(html).not.toContain('float-corner-fab');
    expect(html).toMatch(/<div class="fu-corner fu-corner--inline">[^]*?aria-haspopup="dialog"[^>]*standard-button--secondary[^]*?المواعيد والزيارات/);
    // Under the title, before the result.
    expect(html.indexOf('المواعيد والزيارات')).toBeGreaterThan(html.indexOf('</h1>'));
    expect(html.indexOf('المواعيد والزيارات')).toBeLessThan(html.indexOf('إكمال وحفظ'));
    // A completed task offers none.
    expect(render(TASK_DONE, { shell: true })).not.toContain('المواعيد والزيارات');
  });
});
