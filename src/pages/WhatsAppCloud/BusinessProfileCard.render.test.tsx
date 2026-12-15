import { act, create, type ReactTestInstance, type ReactTestRenderer } from 'react-test-renderer';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { CloudBusinessProfile } from '@/lib/whatsappCloud/client';

vi.mock('@/lib/whatsappCloud/client', () => ({
  loadBusinessProfile: vi.fn(), saveBusinessProfile: vi.fn(),
  CloudRequestError: class CloudRequestError extends Error { constructor(readonly status: number, message: string, readonly code: string | null = null) { super(message); } },
}));

import BusinessProfileCard, { type BusinessProfileServices } from './BusinessProfileCard';
import { TextField } from '@/components/ui/standard/Field';
import { profileFailure, profileProblem } from './format';
import { CloudRequestError } from '@/lib/whatsappCloud/client';

const stored: CloudBusinessProfile = { about: 'Homes in Riyadh', address: '', description: '', email: '', websites: ['https://example.sa'], vertical: 'PROF_SERVICES', profile_picture_url: null };
let renderer: ReactTestRenderer | null = null;
const text = (node: ReactTestInstance): string => node.children.map((child) => typeof child === 'string' ? child : text(child)).join('');
const saveButton = (view: ReactTestRenderer) => view.root.find((node) => node.type === 'button' && text(node).includes('Save at Meta'));
const field = (view: ReactTestRenderer, label: string) => view.root.findAllByType(TextField).find((node) => node.props.label === label)!;

beforeEach(() => {
  vi.stubGlobal('window', { setTimeout: globalThis.setTimeout.bind(globalThis), clearTimeout: globalThis.clearTimeout.bind(globalThis), matchMedia: () => ({ matches: false, addEventListener() {}, removeEventListener() {} }) });
});
afterEach(async () => {
  if (renderer) await act(async () => { renderer?.unmount(); });
  renderer = null;
  vi.unstubAllGlobals();
});

async function mount(services: BusinessProfileServices) {
  await act(async () => { renderer = create(<BusinessProfileCard ar={false} session="app_official" services={services} />); await Promise.resolve(); });
  return renderer!;
}

describe('the business profile card', () => {
  it('reads the profile, saves only a change, and shows what Meta now holds', async () => {
    const save = vi.fn(async (_s: string, profile: CloudBusinessProfile) => ({ ...profile, profile_picture_url: null }));
    const view = await mount({ load: vi.fn(async () => stored), save });
    expect(field(view, 'About').props.value).toBe('Homes in Riyadh');
    expect(field(view, 'Second website').props.value).toBe('');
    expect(saveButton(view).props['aria-disabled'] ?? saveButton(view).props.disabled).toBeTruthy();
    await act(async () => { field(view, 'Second website').props.onChange('https://second.sa'); });
    await act(async () => { saveButton(view).props.onClick(); await Promise.resolve(); });
    expect(save).toHaveBeenCalledWith('app_official', expect.objectContaining({ websites: ['https://example.sa', 'https://second.sa'] }), null);
    expect(view.root.findAll((node) => node.props.role === 'status').map(text).join(' ')).toContain('within minutes');
  });

  it('says what a refused save means and keeps what was typed', async () => {
    const save = vi.fn(async () => { throw new CloudRequestError(503, 'raw server text', 'META_UNAVAILABLE'); });
    const view = await mount({ load: vi.fn(async () => stored), save });
    await act(async () => { field(view, 'Address').props.onChange('Riyadh'); });
    await act(async () => { saveButton(view).props.onClick(); for (let i = 0; i < 5; i += 1) await Promise.resolve(); });
    const alerts = view.root.findAll((node) => node.props.role === 'alert').map(text).join(' ');
    expect(alerts).toContain('Your entries are kept');
    expect(alerts).not.toContain('raw server text');
    expect(field(view, 'Address').props.value).toBe('Riyadh');
  });

  it('offers no retry when only reconnecting the number helps', async () => {
    const view = await mount({ load: vi.fn(async () => { throw new CloudRequestError(503, 'x', 'NO_TOKEN'); }), save: vi.fn() });
    expect(view.root.findAll((node) => node.props.role === 'alert').map(text).join(' ')).toContain('Connect the number again');
    expect(view.root.findAll((node) => node.type === 'button' && text(node).includes('Try again'))).toHaveLength(0);
  });

  it('sends a picture refusal to the picture, in plain words', () => {
    expect(profileFailure('PROFILE_INVALID', true, 'save', true)).toEqual(expect.objectContaining({ picture: true, retry: false }));
    expect(profileFailure('PROFILE_INVALID', false, 'save', false).picture).toBe(false);
    expect(profileFailure('NO_APP_ID', true, 'save', true).text).toContain('دعم وصل');
  });

  it('says when Meta could not be read, and reads again on request', async () => {
    const load = vi.fn().mockRejectedValueOnce(new Error('Meta did not answer in time.')).mockResolvedValueOnce(stored);
    const view = await mount({ load, save: vi.fn() });
    expect(view.root.findAll((node) => node.props.role === 'alert').map(text).join(' ')).toContain('could not be read');
    await act(async () => { view.root.find((node) => node.type === 'button' && text(node).includes('Try again')).props.onClick(); await Promise.resolve(); });
    expect(load).toHaveBeenCalledTimes(2);
    expect(field(view, 'About').props.value).toBe('Homes in Riyadh');
  });

  it('names what blocks a save in plain words', () => {
    expect(profileProblem({ about: '', email: '', websites: [] }, true)).toBe('اكتب النبذة أولاً.');
    expect(profileProblem({ about: 'x', email: 'a@', websites: [] }, false)).toBe('The email is not valid.');
    expect(profileProblem({ about: 'x', email: '', websites: ['example.sa'] }, false)).toBe('Write the website in full, starting with https://');
    expect(profileProblem({ about: 'x', email: 'a@b.sa', websites: ['https://a.sa', ''] }, false)).toBeNull();
  });
});
