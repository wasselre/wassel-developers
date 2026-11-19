import { act, create, type ReactTestInstance, type ReactTestRenderer } from 'react-test-renderer';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import NotificationSettings from './NotificationSettings';

const fixture = vi.hoisted(() => ({
  save: vi.fn(), subscribed: vi.fn(), defaults: { hot_lead_enabled: true, customer_replied_enabled: true, whatsapp_inbound_enabled: true, whatsapp_inbox_user_id: null },
}));
vi.mock('@/stores/appStore', () => {
  const state = { language: 'en', currentUserId: 'test-owner', authUid: 'test-owner', addToast: vi.fn(), users: [
    { id: 'test-owner', name_en: 'TEST owner', name_ar: 'مالك تجريبي', is_active: true },
    { id: 'test-recipient', name_en: 'TEST recipient', name_ar: 'مستلم تجريبي', is_active: true },
  ] };
  return { useAppStore: (selector?: (s: typeof state) => unknown) => selector ? selector(state) : state };
});
vi.mock('@/lib/access/useAccess', () => ({ useHas: () => true }));
vi.mock('./MaqsamIncomingSettings', () => ({ default: () => null }));
vi.mock('./MaqsamVoicePhone', () => ({ MaqsamVoiceControl: () => null }));
vi.mock('@/lib/push/client', () => ({ getPushState: () => 'unconfigured', isDeviceSubscribed: fixture.subscribed, enablePush: vi.fn(), disablePush: vi.fn() }));
vi.mock('@/lib/push/builtinSettings', () => ({
  PUSH_BUILTIN_DEFAULTS: fixture.defaults, loadPushBuiltinSettings: async () => fixture.defaults, savePushBuiltinSettings: fixture.save,
}));

let renderer: ReactTestRenderer | null = null;
beforeEach(() => {
  fixture.save.mockReset();
  fixture.subscribed.mockReset().mockResolvedValue(false);
  vi.stubGlobal('window', { ...globalThis, matchMedia: () => ({ matches: false, addEventListener() {}, removeEventListener() {} }) });
});
afterEach(() => { if (renderer) act(() => renderer!.unmount()); renderer = null; vi.unstubAllGlobals(); });
const root = () => renderer!.root;
const text = (node: ReactTestInstance): string => node.children.map((c) => typeof c === 'string' ? c : text(c)).join('');
const retry = async () => {
  const button = root().find((n) => n.type === 'button' && text(n) === 'Try again');
  await act(async () => { button.props.onClick({ preventDefault() {} }); await Promise.resolve(); });
};

it.each(['refused', 'network failure'])('restores the alert after %s and retries the exact requested value', async (failure) => {
  if (failure === 'refused') fixture.save.mockResolvedValueOnce({ ok: false, error: '42501 private detail' });
  else fixture.save.mockRejectedValueOnce(new Error('private network detail'));
  fixture.save.mockResolvedValueOnce({ ok: true });
  await act(async () => { renderer = create(<NotificationSettings />); });
  const toggle = () => root().findAll((n) => n.type === 'input' && n.props.type === 'checkbox')[0]!;
  expect(toggle().props.checked).toBe(true);
  await act(async () => { toggle().props.onChange(); await Promise.resolve(); });
  expect(toggle().props.checked).toBe(true);
  expect(toggle().props.disabled).toBe(false);
  const alert = root().findByProps({ role: 'alert' });
  expect(text(alert)).toContain('previous choice was restored');
  expect(text(alert)).not.toMatch(/42501|private/);
  await retry();
  expect(fixture.save).toHaveBeenNthCalledWith(1, { hot_lead_enabled: false });
  expect(fixture.save).toHaveBeenNthCalledWith(2, { hot_lead_enabled: false });
  expect(toggle().props.checked).toBe(false);
  expect(root().findAllByProps({ role: 'alert' })).toHaveLength(0);
});

it('restores a refused inbox choice and retries the selected person without silently choosing another', async () => {
  fixture.save.mockResolvedValueOnce({ ok: false }).mockResolvedValueOnce({ ok: true });
  await act(async () => { renderer = create(<NotificationSettings />); });
  const person = () => root().find((n) => n.type === 'button' && n.props.role === 'radio' && text(n) === 'TEST recipient');
  await act(async () => { person().props.onClick(); await Promise.resolve(); });
  expect(person().props['aria-checked']).toBe(false);
  expect(root().findAllByProps({ role: 'alert' })).toHaveLength(1);
  await retry();
  expect(fixture.save).toHaveBeenNthCalledWith(1, { whatsapp_inbox_user_id: 'test-recipient' });
  expect(fixture.save).toHaveBeenNthCalledWith(2, { whatsapp_inbox_user_id: 'test-recipient' });
  expect(person().props['aria-checked']).toBe(true);
  expect(root().findAllByProps({ role: 'alert' })).toHaveLength(0);
});

it('keeps unknown notification settings unavailable after a device-read failure and recovers without writing defaults', async () => {
  fixture.subscribed.mockRejectedValueOnce(new Error('private device state')).mockResolvedValueOnce(false);
  await act(async () => { renderer = create(<NotificationSettings />); });
  expect(text(root().findByProps({ role: 'alert' }))).toContain('Could not read notification settings');
  expect(root().findAll((n) => n.type === 'input' && n.props.type === 'checkbox')).toHaveLength(0);
  expect(fixture.save).not.toHaveBeenCalled();
  await retry();
  expect(root().findAllByProps({ role: 'alert' })).toHaveLength(0);
  expect(root().findAll((n) => n.type === 'input' && n.props.type === 'checkbox')).toHaveLength(3);
  expect(fixture.save).not.toHaveBeenCalled();
});
