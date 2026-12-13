import { describe, expect, it, vi } from 'vitest';
import { renderToStaticMarkup } from 'react-dom/server';

// Two active lines: the official one is the company default, the Wassel line is
// the line the chat was opened on (test, 7 Dec: "Send to client" from a
// Wassel-line chat preselected the official line).
const devices = [
  { device_id: 'app_official', phone: '+966500000001', friendly_name_en: 'Official', friendly_name_ar: 'الرسمي', is_active: true, is_default: true },
  { device_id: 'app_test9f86d081_line_227e38e70ce4', phone: '+966500000002', friendly_name_en: 'Wassel line', friendly_name_ar: 'خط وصل', is_active: true, is_default: false },
];
const state = { language: 'en', waDevices: devices, startNewChat: vi.fn(), addToast: vi.fn(), models: [], records: {} };

vi.mock('@/stores/appStore', () => {
  const useAppStore = (selector?: (s: object) => unknown) => (selector ? selector(state) : state);
  useAppStore.getState = () => state;
  return { useAppStore };
});
vi.mock('react-router-dom', () => ({ useNavigate: () => vi.fn() }));
vi.mock('../chatsBasePath', () => ({ useChatsBasePath: () => '/chats', chatPath: () => '/chats/x' }));
vi.mock('@/hooks/usePermission', () => ({ useApplyViewScope: () => [] }));

import { sendLineName } from '@/lib/chat/sendLine';
import StartChatModal, { startChatDefaultDevice } from './StartChatModal';

/** The device_id of the "Send from" choice that is on, found by its name. */
function selectedLine(html: string): string | null {
  const name = /<button[^>]*aria-checked="true"[^>]*>([^<]*)<\/button>/.exec(html)?.[1];
  return devices.find((d) => name === sendLineName(d as never, false))?.device_id ?? null;
}

describe('New conversation: "Send from" line', () => {
  it('starts on the line of the chat it was opened from', () => {
    const html = renderToStaticMarkup(
      <StartChatModal onClose={() => {}} initialPhone="+966512345678" initialDeviceId="app_test9f86d081_line_227e38e70ce4" />,
    );
    expect(selectedLine(html)).toBe('app_test9f86d081_line_227e38e70ce4');
  });

  it('falls back to the default line when the id is not an active line', () => {
    const html = renderToStaticMarkup(
      <StartChatModal onClose={() => {}} initialPhone="+966512345678" initialDeviceId="app_gone_line" />,
    );
    expect(selectedLine(html)).toBe('app_official');
  });

  it('keeps the default line when no line is passed (other callers)', () => {
    const html = renderToStaticMarkup(<StartChatModal onClose={() => {}} initialPhone="+966512345678" />);
    expect(selectedLine(html)).toBe('app_official');
  });

  it('asks, with nothing chosen, when a project goes to somebody whose line is unknown', () => {
    const html = renderToStaticMarkup(<StartChatModal onClose={() => {}} initialPhone="+12025550112" initialBody="A project" />);
    expect(selectedLine(html)).toBeNull();
    expect(html).toContain('We do not know which line this customer writes on');
  });

  it('picks the first active line when none is marked default', () => {
    const noDefault = devices.map((d) => ({ ...d, is_default: false }));
    expect(startChatDefaultDevice(noDefault, null)?.device_id).toBe('app_official');
    expect(startChatDefaultDevice([], 'app_official')).toBeNull();
  });
});
