import { act, create, type ReactTestInstance, type ReactTestRenderer } from 'react-test-renderer';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const f = vi.hoisted(() => ({
  canManage: true, mode: vi.fn(), saveMode: vi.fn(), list: vi.fn(), words: vi.fn(), saveWords: vi.fn(),
}));
vi.mock('@/stores/appStore', () => ({ useAppStore: (selector: (s: object) => unknown) => selector({ language: 'en', models: [] }) }));
vi.mock('@/lib/access/useAccess', () => ({ useHas: (_kind: string, key: string) => key !== 'whatsapp.consent.manage' || f.canManage }));
vi.mock('@/hooks/usePermission', () => ({ useCanAccessPage: () => false, usePermission: () => false }));
vi.mock('@/lib/whatsappCloud/consent', async (original) => ({
  ...(await original<typeof import('@/lib/whatsappCloud/consent')>()),
  loadConsentMode: f.mode, saveConsentMode: f.saveMode, loadConsentList: f.list, loadStopWords: f.words, saveStopWords: f.saveWords,
}));
vi.mock('@/pages/Chats/components/MarketingConsent', () => ({ default: () => null }));
vi.mock('@/components/ui/standard/ConfirmAction', async () => {
  const { Button } = await import('@/components/ui/standard/Button');
  const ConfirmAction = ({ open, title, consequence, actionLabel, onConfirm }: { open: boolean; title: string; consequence: string; actionLabel: string; onConfirm: () => void }) => (open
    ? <div role="dialog"><h2>{title}</h2><p>{consequence}</p><Button tone="main" onClick={() => onConfirm()}>{actionLabel}</Button></div> : null);
  return { ConfirmAction };
});

import ConsentSection from './ConsentSection';

let view: ReactTestRenderer | null = null;
const words = (node: ReactTestInstance | string): string => (typeof node === 'string' ? node : node.children.map(words).join(''));
const all = () => words(view!.root);
const button = (label: string) => view!.root.findAll((n) => n.type === 'button' && words(n).includes(label))[0];
const mount = async () => { await act(async () => { view = create(<ConsentSection ar={false} />); }); };

beforeEach(() => {
  vi.stubGlobal('window', Object.assign(globalThis, { matchMedia: () => ({ matches: false, addEventListener: vi.fn(), removeEventListener: vi.fn() }) }));
  f.canManage = true;
  f.mode.mockReset().mockResolvedValue({ require_opt_in: false, without_record: 412, version: 3 });
  f.saveMode.mockReset().mockResolvedValue({ require_opt_in: true, version: 4 });
  f.list.mockReset().mockResolvedValue({ rows: [], counts: { agreed: 0, none: 0, withdrawn: 0, stopped: 0, marketing_off: 0 } });
  f.words.mockReset().mockResolvedValue({ opt_out_phrases: [], opt_out_exact: [], version: 1 });
});
afterEach(() => { act(() => view?.unmount()); view = null; vi.unstubAllGlobals(); });

describe('ConsentSection: the recorded-agreement setting', () => {
  it('while off, says how many have no agreement on record, and turning it on asks first with that number', async () => {
    await mount();
    expect(all()).toContain('Customers with no agreement on record, across the company: 412');
    const toggle = view!.root.findAll((n) => n.type === 'button' && n.props.role === 'switch')[0]
      ?? view!.root.findAll((n) => n.type === 'input' && n.props.type === 'checkbox')[0]!;
    await act(async () => { (toggle.props.onClick ?? toggle.props.onChange)({ target: { checked: true }, currentTarget: { checked: true } }); });
    expect(all()).toContain('Require a recorded agreement?');
    expect(all()).toContain('Customers they will stop reaching: 412');
    expect(f.saveMode).not.toHaveBeenCalled();
    await act(async () => { button('Require an agreement')!.props.onClick(); });
    expect(f.saveMode).toHaveBeenCalledWith(true, 3);
  });

  it('shows no banner while on, and no change without the manage key', async () => {
    f.mode.mockResolvedValue({ require_opt_in: true, without_record: 412, version: 3 });
    f.canManage = false;
    await mount();
    expect(all()).not.toContain('no agreement on record, across the company:');
    expect(all()).toContain('Changing it needs its own permission');
  });
});

describe('ConsentSection: the list', () => {
  it('does not repeat the page title, and has a group for conversations with no recorded consent', async () => {
    f.list.mockImplementation(async (view: string) => ({
      rows: view === 'none' ? [{ chat_wid: '966500000001@c.us', chat_record_id: 'r1', at: '2026-12-15T09:00:00.000Z', how: 'none', wording: null, done_by: null, phone: '+966500000001', name: 'Sara' }] : [],
      counts: { agreed: 2, none: 1, withdrawn: 0, stopped: 0, marketing_off: 0 },
    }));
    await mount();
    expect(view!.root.findAll((n) => n.type === 'h2' && words(n) === 'Contacts and consent')).toHaveLength(0);
    expect(all()).toContain('No recorded consent');
  });
});
