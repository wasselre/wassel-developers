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
  vi.stubGlobal('document', { documentElement: { lang: '', dir: '', style: { setProperty() {}, removeProperty() {} } }, title: '' });
  // The sign-in page's standard failure banner checks focus targets against HTMLElement.
  if (typeof HTMLElement === 'undefined') vi.stubGlobal('HTMLElement', class {});
  // The shared standard frame reads the screen width; these tests draw the computer layout.
  if (typeof window === 'undefined') {
    vi.stubGlobal('window', {
      matchMedia: () => ({ matches: false, addEventListener() {}, removeEventListener() {} }), location: { hash: '' },
      innerWidth: 1366, innerHeight: 900, scrollY: 0, scrollTo() {}, addEventListener() {}, removeEventListener() {},
      setTimeout: (fn: () => void, ms?: number) => setTimeout(fn, ms), clearTimeout: (id: ReturnType<typeof setTimeout>) => clearTimeout(id),
    });
  }
});

afterEach(async () => {
  for (const renderer of mounted.splice(0)) await act(async () => renderer.unmount());
  vi.unstubAllGlobals();
  vi.unstubAllEnvs();
});

async function flush() {
  for (let i = 0; i < 8; i += 1) await Promise.resolve();
}

async function render(route: HqRoute | undefined, options: { source?: HqSource; language?: Language; fakeMode?: boolean } = {}) {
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
      signInWithPassword: vi.fn(async () => ({ error: options.passwordFails ? Object.assign(new Error('Invalid login credentials'), { status: 400, code: 'invalid_credentials' }) : null })),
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
    // Whoever works on products starts on My turn (2026-12-23).
    expect(page).toContain('My turn');
  });

  it('does not blame the password when the service cannot be reached or is busy', async () => {
    for (const [failure, words] of [[{ status: 0, message: 'Failed to fetch' }, 'The control connection is unavailable'], [{ status: 429, message: 'Request rate limit reached' }, 'Too many sign-in tries']] as const) {
      const { auth, factory } = fakeAuth();
      auth.signInWithPassword.mockResolvedValueOnce({ error: Object.assign(new Error(failure.message), failure) } as never);
      const renderer = await renderApp(factory);
      await type(renderer, 'control-email', 'owner@example.test');
      await type(renderer, 'control-password', 'a long password');
      await submit(renderer, 'Sign in');
      expect(text(renderer.root)).toContain(words);
      expect(text(renderer.root)).not.toContain('The email or password is not right.');
    }
  });

  it('says plainly when the password is wrong, and offers a sign-in code instead', async () => {
    const { auth, factory } = fakeAuth({ passwordFails: true });
    const renderer = await renderApp(factory);
    await type(renderer, 'control-email', 'owner@example.test');
    await type(renderer, 'control-password', 'wrong password');
    await submit(renderer, 'Sign in');
    expect(text(renderer.root)).toContain('The email or password is not right.');
    await click(renderer, 'Send me a sign-in code instead');
    expect(text(renderer.root)).toContain('set a password under “My account”');
    await submit(renderer, 'Send sign-in code');
    expect(auth.signInWithOtp).toHaveBeenCalledWith({ email: 'owner@example.test', options: { shouldCreateUser: false } });
    await type(renderer, 'control-code', '١٢٣٤٥٦');
    await submit(renderer, 'Sign in to the control app');
    expect(auth.verifyOtp).toHaveBeenCalledWith({ email: 'owner@example.test', token: '123456', type: 'email' });
  });

  it('stops empty boxes and a short code before asking the sign-in service', async () => {
    const { auth, factory } = fakeAuth();
    const renderer = await renderApp(factory);
    await submit(renderer, 'Sign in');
    expect(auth.signInWithPassword).not.toHaveBeenCalled();
    expect(text(renderer.root)).toContain('Email');
    await click(renderer, 'Send me a sign-in code instead');
    await submit(renderer, 'Send sign-in code');
    expect(auth.signInWithOtp).not.toHaveBeenCalled();
    await type(renderer, 'control-email', 'owner@example.test');
    await submit(renderer, 'Send sign-in code');
    await type(renderer, 'control-code', '123');
    await submit(renderer, 'Sign in to the control app');
    expect(auth.verifyOtp).not.toHaveBeenCalled();
    expect(text(renderer.root)).toContain('Type the 6 to 10 digits from the email.');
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

  it('shows Users in the menu only for a user manager, and My account for everyone', async () => {
    const manager = await render({ name: 'clients' });
    expect(manager.root.findAll((node) => node.type === 'a' && text(node).trim() === 'Users')).toHaveLength(1);
    const dev = await render({ name: 'dev' }, { source: createFakeHqSource({ keys: ['hq.dev.use'] }) });
    expect(dev.root.findAll((node) => node.type === 'a' && text(node).trim() === 'Users')).toHaveLength(0);
    expect(dev.root.findAll((node) => node.type === 'a' && text(node).trim() === 'My account')).toHaveLength(1);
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
    expect(page).toContain('The password must be 10 to 72 characters.');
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
    expect(page).toContain('Added muhammad@example.test.');
    expect(page).toContain('a long password');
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
    // The name and mobile a person saved in My account show with their email.
    expect(text(cardOf(renderer, 'support@example.test'))).toContain('Sample Support');
    expect(cardOf(renderer, 'support@example.test').findAll((n) => n.type === 'a' && n.props.href === 'tel:+966551234567')).toHaveLength(1);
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
    expect(text(cardOf(renderer, 'support@example.test'))).toContain('Password saved. Give the person this yourself');
    const audit = await source.rpc('hq_audit_log');
    expect((audit.data as { action: string }[]).map((row) => row.action)).toEqual(expect.arrayContaining(['hq_user_access', 'hq_user_password']));
  });

  it('never offers switching yourself off, and keeps your own user management ticked', async () => {
    const renderer = await render({ name: 'users' });
    const mine = cardOf(renderer, 'owner@example.test');
    expect(text(mine)).toContain('You');
    expect(mine.findAll((n) => n.type === 'button' && text(n).trim() === 'Switch off')).toHaveLength(0);
    expect(mine.findAll((n) => n.type === 'a' && n.props.href === '#/account')).toHaveLength(1);
    await act(async () => { mine.findAll((n) => n.type === 'button' && text(n).trim() === 'Access')[0]!.props.onClick(); await flush(); });
    const box = renderer.root.find((n) => n.type === 'input' && n.props.id === '00000000-0000-4000-8000-000000000999-hq.users.manage');
    expect(box.props.disabled).toBe(true);
    expect(box.props.checked).toBe(true);
    expect(text(cardOf(renderer, 'owner@example.test'))).toContain('You cannot take this from yourself');
  });

  it('shows the password set for someone, offers undo after switching off, and logs changes in words', async () => {
    const source = createFakeHqSource();
    const renderer = await render({ name: 'users' }, { source });
    const card = () => cardOf(renderer, 'support@example.test');
    const press = async (label: string) => { await act(async () => { card().findAll((n) => n.type === 'button' && text(n).trim() === label)[0]!.props.onClick(); await flush(); }); };
    await press('Switch off');
    expect(text(card())).toContain('Switched support@example.test off.');
    await press('Undo');
    expect(text(card())).toContain('Active');
    await press('New password');
    await type(renderer, '00000000-0000-4000-8000-000000000998-password', 'handover-pass-1');
    const field = () => renderer.root.find((n) => n.type === 'input' && n.props.id === '00000000-0000-4000-8000-000000000998-password');
    expect(field().props.type).toBe('password');
    expect(field().props.autoComplete).toBe('off');
    await press('Show the password');
    expect(field().props.type).toBe('text');
    await submit(renderer, 'Save the password');
    expect(text(card())).toContain('handover-pass-1');
    expect(text(card())).toContain('Copy the email and password');
    await press('Close');
    expect(text(card())).not.toContain('handover-pass-1');
    await press('Access');
    await tick(renderer, '00000000-0000-4000-8000-000000000998-hq.dev.use', true);
    await click(renderer, 'Save access');
    const audit = await render({ name: 'audit' }, { source });
    const log = text(audit.root);
    expect(log).toContain('HQ user switched off');
    expect(log).toContain('HQ user switched back on');
    expect(log).toContain('added: Use the development space');
    expect(log).not.toContain('hq.dev.use');
  });

  it('starts someone without the clients page on the first section they may open, showing only those', async () => {
    const renderer = await render(undefined as unknown as HqRoute, { source: createFakeHqSource({ keys: ['hq.tickets.view', 'hq.tickets.manage'] }) });
    const menu = renderer.root.findAll((n) => n.type === 'nav')[0]!;
    expect(menu.findAll((n) => n.type === 'a').map((a) => text(a).trim())).toEqual(['Tickets']);
    expect(text(renderer.root)).toContain('لوحة المبيعات');
  });

  it('folds switched-off people, and shows a table on a computer', async () => {
    const renderer = await render({ name: 'users' });
    expect(renderer.root.findAll((n) => n.type === 'section' && n.props['aria-label'] === 'former@example.test')).toHaveLength(0);
    await click(renderer, 'Switched off (1)');
    expect(text(cardOf(renderer, 'former@example.test'))).toContain('Switch back on');
    vi.stubGlobal('window', { matchMedia: () => ({ matches: true, addEventListener() {}, removeEventListener() {} }), location: { hash: '' } });
    const wide = await render({ name: 'users' });
    const table = wide.root.findAllByType('table')[0]!;
    expect(table.findAll((n) => n.type === 'tr' && n.props['aria-label'] === 'support@example.test').length).toBeGreaterThan(0);
    await act(async () => { table.findAll((n) => n.type === 'button' && text(n).trim() === 'Switch off')[0]!.props.onClick(); await flush(); });
    expect(text(wide.root.findAllByType('table')[0]!)).toContain('Undo');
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

describe('My account', () => {
  it('lets anyone set their own password, checking length and a second typing', async () => {
    const source = createFakeHqSource({ keys: ['hq.dev.use'] });
    const renderer = await render({ name: 'account' }, { source });
    expect(text(renderer.root)).toContain('owner@example.test');
    await type(renderer, 'account-password', 'short');
    await submit(renderer, 'Save the password');
    expect(text(renderer.root)).toContain('The password must be 10 to 72 characters.');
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

describe('My account details and email', () => {
  it('saves a name and a local mobile number in international form', async () => {
    const source = createFakeHqSource({ keys: ['hq.dev.use'] });
    const renderer = await render({ name: 'account' }, { source });
    await type(renderer, 'account-name', 'Rayyan');
    await type(renderer, 'account-phone', '055 123 4567');
    await submit(renderer, 'Save my details');
    expect(text(renderer.root)).toContain('Your details are saved.');
    const me = await source.rpc('hq_me');
    expect(me.data).toMatchObject({ name: 'Rayyan', phone: '+966551234567' });
    expect(renderer.root.find((n) => n.type === 'input' && n.props.id === 'account-phone').props.value).toBe('551234567');
    await type(renderer, 'account-phone', '12');
    await submit(renderer, 'Save my details');
    expect(text(renderer.root)).toContain('Enter a 9-digit Saudi mobile starting with 5');
    expect(renderer.root.find((n) => n.type === 'input' && n.props.id === 'account-phone').props['aria-invalid']).toBe(true);
    await type(renderer, 'account-phone', '+44 7700 900123');
    await submit(renderer, 'Save my details');
    expect((await source.rpc('hq_me')).data).toMatchObject({ phone: '+447700900123' });
  });

  it('changes the sign-in email only with the current password', async () => {
    const source = createFakeHqSource({ keys: ['hq.dev.use'] });
    const renderer = await render({ name: 'account' }, { source });
    await type(renderer, 'account-email', 'new@example.test');
    await submit(renderer, 'Change the email');
    expect(text(renderer.root)).toContain('Type your current password to confirm the change.');
    expect(text(renderer.root)).toContain('The two emails do not match.');
    await type(renderer, 'account-email-again', 'NEW@example.test');
    await type(renderer, 'account-email-password', 'not the password');
    await submit(renderer, 'Change the email');
    expect(text(renderer.root)).toContain('The current password is not right.');
    await type(renderer, 'account-email-password', 'sample-password');
    await submit(renderer, 'Change the email');
    expect(text(renderer.root)).toContain('Sign in with new@example.test from now on.');
  });
});
