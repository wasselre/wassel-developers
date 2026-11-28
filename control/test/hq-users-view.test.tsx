// HQ users and email/password sign-in (owner decision 2026-11-28), against the in-memory synthetic HQ and a fake auth client.
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, create, type ReactTestInstance, type ReactTestRenderer } from 'react-test-renderer';
import App from '../app/src/App';
import { createFakeFleetSource } from '../app/src/data/fake';
import { createFakeHqSource } from '../app/src/data/fakeHq';
import type { HqSource } from '../app/src/data/hq';
import { ControlI18nProvider, type Language } from '../app/src/i18n';
import HqRoot from '../app/src/pages/hq/HqRoot';
import { parseRoute, routeHref, type HqRoute } from '../app/src/pages/hq/routes';

const mounted: ReactTestRenderer[] = [];

beforeEach(() => {
  (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
  vi.stubGlobal('document', { documentElement: { lang: '', dir: '' }, title: '' });
});

afterEach(async () => {
  for (const renderer of mounted.splice(0)) await act(async () => renderer.unmount());
  vi.unstubAllGlobals();
  vi.unstubAllEnvs();
});

async function flush() {
  for (let i = 0; i < 8; i += 1) await Promise.resolve();
}

async function render(route: HqRoute, options: { source?: HqSource; language?: Language; fakeMode?: boolean } = {}) {
  let renderer: ReactTestRenderer | undefined;
  await act(async () => {
    renderer = create(
      <ControlI18nProvider initialLanguage={options.language ?? 'en'}>
        <HqRoot hqSource={options.source ?? createFakeHqSource()} fleetSource={createFakeFleetSource()} fakeMode={options.fakeMode ?? true} initialRoute={route} />
      </ControlI18nProvider>,
    );
    await flush();
  });
  mounted.push(renderer!);
  return renderer!;
}

function text(node: ReactTestInstance): string {
  return node.children.map((child) => typeof child === 'string' ? child : text(child)).join(' ').replace(/\s+/g, ' ');
}

const buttons = (renderer: ReactTestRenderer, label: string) => renderer.root.findAllByType('button').filter((button) => text(button).trim() === label);

async function click(renderer: ReactTestRenderer, label: string, index = 0) {
  const button = buttons(renderer, label)[index];
  if (!button) throw new Error(`No button "${label}"`);
  await act(async () => { button.props.onClick?.({ preventDefault() {} }); await flush(); });
}

async function type(renderer: ReactTestRenderer, id: string, value: string) {
  const field = renderer.root.find((node) => node.type === 'input' && node.props.id === id);
  await act(async () => { field.props.onChange({ target: { value } }); await flush(); });
}

async function tick(renderer: ReactTestRenderer, id: string, checked: boolean) {
  const box = renderer.root.find((node) => node.type === 'input' && node.props.id === id);
  await act(async () => { box.props.onChange({ target: { checked } }); await flush(); });
}

async function submit(renderer: ReactTestRenderer, containing: string) {
  const form = renderer.root.findAllByType('form').find((node) => text(node).includes(containing));
  if (!form) throw new Error(`No form with "${containing}"`);
  await act(async () => { form.props.onSubmit({ preventDefault() {} }); await flush(); });
}

const cardOf = (renderer: ReactTestRenderer, email: string) => renderer.root.find((node) => node.type === 'section' && node.props['aria-label'] === email);

describe('HQ sign-in', () => {
  function fakeAuth(options: { passwordFails?: boolean } = {}) {
    const auth = {
      getSession: vi.fn(async () => ({ data: { session: null }, error: null })),
      signInWithPassword: vi.fn(async () => ({ error: options.passwordFails ? new Error('Invalid login credentials') : null })),
      signInWithOtp: vi.fn(async () => ({ error: null })),
      verifyOtp: vi.fn(async () => ({ error: null })),
      signOut: vi.fn(async () => ({ error: null })),
    };
    const hq = createFakeHqSource();
    const client = { auth, rpc: hq.rpc, functions: hq.functions };
    return { auth, factory: () => client as never };
  }

  async function renderApp(factory: () => never, language: Language = 'en') {
    vi.stubEnv('VITE_CONTROL_SUPABASE_URL', 'https://fakecontrol0.supabase.co');
    vi.stubEnv('VITE_CONTROL_SUPABASE_ANON_KEY', 'fake-anon-key');
    vi.stubEnv('VITE_CONTROL_FAKE', '0');
    let renderer: ReactTestRenderer | undefined;
    await act(async () => { renderer = create(<App clientFactory={factory} initialLanguage={language} />); await flush(); });
    mounted.push(renderer!);
    return renderer!;
  }

  it('signs in with email and password first, with no authenticator step', async () => {
    const { auth, factory } = fakeAuth();
    const renderer = await renderApp(factory);
    expect(text(renderer.root)).toContain('Sign in with your email and password.');
    expect(renderer.root.findAll((node) => node.type === 'input' && node.props.id === 'control-password')).toHaveLength(1);
    await type(renderer, 'control-email', ' owner@example.test ');
    await type(renderer, 'control-password', 'a long password');
    await submit(renderer, 'Sign in');
    expect(auth.signInWithPassword).toHaveBeenCalledWith({ email: 'owner@example.test', password: 'a long password' });
    expect(auth.signInWithOtp).not.toHaveBeenCalled();
    const page = text(renderer.root);
    expect(page).not.toContain('authenticator');
    expect(page).toContain('Sample Developer A');
  });

  it('says plainly when the password is wrong, and offers a sign-in code instead', async () => {
    const { auth, factory } = fakeAuth({ passwordFails: true });
    const renderer = await renderApp(factory);
    await type(renderer, 'control-email', 'owner@example.test');
    await type(renderer, 'control-password', 'wrong password');
    await submit(renderer, 'Sign in');
    expect(text(renderer.root)).toContain('The email or password is not right.');
    await click(renderer, 'Send me a sign-in code instead');
    expect(text(renderer.root)).toContain('set a password under “My password”');
    await submit(renderer, 'Send sign-in code');
    expect(auth.signInWithOtp).toHaveBeenCalledWith({ email: 'owner@example.test', options: { shouldCreateUser: false } });
    await type(renderer, 'control-code', '١٢٣٤٥٦');
    await submit(renderer, 'Sign in to the control app');
    expect(auth.verifyOtp).toHaveBeenCalledWith({ email: 'owner@example.test', token: '123456', type: 'email' });
  });

  it('goes back from the code to the password form, in Arabic too', async () => {
    const { factory } = fakeAuth();
    const renderer = await renderApp(factory, 'ar');
    await click(renderer, 'أرسل لي رمز دخول بدلاً من ذلك');
    await click(renderer, 'الدخول بكلمة المرور بدلاً من ذلك');
    expect(renderer.root.findAll((node) => node.type === 'input' && node.props.id === 'control-password')).toHaveLength(1);
  });

  it('shows no second-factor screen while HQ does not require it', async () => {
    const fake = createFakeHqSource();
    const source: HqSource = { ...fake, rpc: (name, args) => name === 'hq_me'
      ? Promise.resolve({ data: { operator: true, email: 'owner@example.test', aal: 'aal1', secondFactorRequired: false, keys: ['hq.clients.view'] }, error: null })
      : fake.rpc(name, args) };
    const renderer = await render({ name: 'clients' }, { source, fakeMode: false });
    expect(text(renderer.root)).not.toContain('authenticator');
    expect(text(renderer.root)).toContain('Sample Developer A');
  });
});

describe('HQ users page', () => {
  it('routes to users and my password', () => {
    expect(parseRoute('#/users')).toEqual({ name: 'users' });
    expect(parseRoute('#/account')).toEqual({ name: 'account' });
    expect(routeHref({ name: 'users' })).toBe('#/users');
    expect(routeHref({ name: 'account' })).toBe('#/account');
  });

  it('shows Users in the menu only for a user manager, and My password for everyone', async () => {
    const manager = await render({ name: 'clients' });
    expect(manager.root.findAll((node) => node.type === 'a' && text(node).trim() === 'Users')).toHaveLength(1);
    const dev = await render({ name: 'dev' }, { source: createFakeHqSource({ keys: ['hq.dev.use'] }) });
    expect(dev.root.findAll((node) => node.type === 'a' && text(node).trim() === 'Users')).toHaveLength(0);
    expect(dev.root.findAll((node) => node.type === 'a' && text(node).trim() === 'My password')).toHaveLength(1);
    const denied = await render({ name: 'users' }, { source: createFakeHqSource({ keys: ['hq.dev.use'] }) });
    expect(text(denied.root)).toContain('hq.users.manage');
  });

  it('adds a user with only the development space ticked by default', async () => {
    const source = createFakeHqSource();
    const renderer = await render({ name: 'users' }, { source });
    expect(text(renderer.root)).toContain('owner@example.test');
    await click(renderer, 'Add a user');
    expect(buttons(renderer, 'Add a user')).toHaveLength(0);
    await type(renderer, 'new-user-email', 'muhammad@example');
    await type(renderer, 'new-user-password', 'short');
    await submit(renderer, 'Add the user');
    let page = text(renderer.root);
    expect(page).toContain('Enter a full email address');
    expect(page).toContain('The password must be at least 10 characters.');
    await type(renderer, 'new-user-email', 'Muhammad@Example.test');
    await type(renderer, 'new-user-password', 'a long password');
    await submit(renderer, 'Add the user');
    const card = cardOf(renderer, 'muhammad@example.test');
    expect(text(card)).toContain('Opens 1 of');
    expect(text(card)).toContain('Not signed in yet');
    const users = await source.rpc('hq_users');
    expect((users.data as { email: string; keys: string[] }[]).find((u) => u.email === 'muhammad@example.test')?.keys).toEqual(['hq.dev.use']);
    page = text(renderer.root);
    expect(page).not.toContain('A new user');
    expect(page).toContain('Added muhammad@example.test. Give them the email and password yourself.');
  });

  it('refuses adding someone who is already switched on', async () => {
    const renderer = await render({ name: 'users' });
    await click(renderer, 'Add a user');
    await type(renderer, 'new-user-email', 'support@example.test');
    await type(renderer, 'new-user-password', 'a long password');
    await submit(renderer, 'Add the user');
    expect(text(renderer.root)).toContain('That email already belongs to someone');
  });

  it('changes access, switches someone off and back on, and sets their password', async () => {
    const source = createFakeHqSource();
    const renderer = await render({ name: 'users' }, { source });
    const id = '00000000-0000-4000-8000-000000000998';
    await act(async () => { cardOf(renderer, 'support@example.test').findAll((n) => n.type === 'button' && text(n).trim() === 'Access')[0]!.props.onClick(); await flush(); });
    await tick(renderer, `${id}-hq.dev.use`, true);
    await click(renderer, 'Save access');
    expect(text(cardOf(renderer, 'support@example.test'))).toContain('Saved access for support@example.test.');
    expect(text(cardOf(renderer, 'support@example.test'))).toContain('Opens 4 of');
    await act(async () => { cardOf(renderer, 'support@example.test').findAll((n) => n.type === 'button' && text(n).trim() === 'Switch off')[0]!.props.onClick(); await flush(); });
    expect(text(cardOf(renderer, 'support@example.test'))).toContain('Switched off');
    await act(async () => { cardOf(renderer, 'support@example.test').findAll((n) => n.type === 'button' && text(n).trim() === 'Switch back on')[0]!.props.onClick(); await flush(); });
    expect(text(cardOf(renderer, 'support@example.test'))).toContain('Active');
    await act(async () => { cardOf(renderer, 'support@example.test').findAll((n) => n.type === 'button' && text(n).trim() === 'New password')[0]!.props.onClick(); await flush(); });
    await type(renderer, `${id}-password`, 'another long one');
    await submit(renderer, 'Save the password');
    expect(text(cardOf(renderer, 'support@example.test'))).toContain('Saved the new password for support@example.test.');
    const audit = await source.rpc('hq_audit_log');
    expect((audit.data as { action: string }[]).map((row) => row.action)).toEqual(expect.arrayContaining(['hq_user_access', 'hq_user_password']));
  });

  it('never offers switching yourself off, and refuses taking your own user management', async () => {
    const renderer = await render({ name: 'users' });
    const mine = cardOf(renderer, 'owner@example.test');
    expect(text(mine)).toContain('You');
    expect(mine.findAll((n) => n.type === 'button' && text(n).trim() === 'Switch off')).toHaveLength(0);
    await act(async () => { mine.findAll((n) => n.type === 'button' && text(n).trim() === 'Access')[0]!.props.onClick(); await flush(); });
    await tick(renderer, '00000000-0000-4000-8000-000000000999-hq.users.manage', false);
    await click(renderer, 'Save access');
    expect(text(cardOf(renderer, 'owner@example.test'))).toContain('You cannot switch yourself off or remove your own user management.');
  });

  it('keeps one thing open at a time', async () => {
    const renderer = await render({ name: 'users' });
    await act(async () => { cardOf(renderer, 'support@example.test').findAll((n) => n.type === 'button' && text(n).trim() === 'Access')[0]!.props.onClick(); await flush(); });
    expect(buttons(renderer, 'Save access')).toHaveLength(1);
    await click(renderer, 'Add a user');
    expect(buttons(renderer, 'Save access')).toHaveLength(0);
    expect(text(renderer.root)).toContain('A new user');
  });

  it('reads in Arabic', async () => {
    const renderer = await render({ name: 'users' }, { language: 'ar' });
    const page = text(renderer.root);
    expect(page).toContain('المستخدمون');
    expect(page).toContain('إضافة مستخدم');
    expect(page).not.toMatch(/[٠-٩]/);
  });
});

describe('My password', () => {
  it('lets anyone set their own password, checking length and a second typing', async () => {
    const source = createFakeHqSource({ keys: ['hq.dev.use'] });
    const renderer = await render({ name: 'account' }, { source });
    expect(text(renderer.root)).toContain('owner@example.test');
    await type(renderer, 'account-password', 'short');
    await submit(renderer, 'Save the password');
    expect(text(renderer.root)).toContain('The password must be at least 10 characters.');
    await type(renderer, 'account-password', 'a long password');
    await type(renderer, 'account-password-again', 'a long passwore');
    await submit(renderer, 'Save the password');
    expect(text(renderer.root)).toContain('The two do not match.');
    await type(renderer, 'account-password-again', 'a long password');
    await submit(renderer, 'Save the password');
    expect(text(renderer.root)).toContain('New password saved.');
  });

  it('shows the server refusal in words', async () => {
    const fake = createFakeHqSource();
    const source: HqSource = { ...fake, functions: { invoke: async () => ({ data: null, error: { context: { json: async () => ({ error: 'unauthorized' }) } } }) } };
    const renderer = await render({ name: 'account' }, { source, language: 'ar' });
    await type(renderer, 'account-password', 'a long password');
    await type(renderer, 'account-password-again', 'a long password');
    await submit(renderer, 'حفظ كلمة المرور');
    expect(text(renderer.root)).toContain('انتهت جلسة دخولك');
  });
});
