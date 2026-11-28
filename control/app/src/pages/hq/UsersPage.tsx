// HQ users (owner decision 2026-11-28): add a person with an email and a password, tick what they may open, change it
// later, give a new password, or switch them off. Opens with hq.users.manage; the database decides every change.
import { KeyRound, Plus, UserRound } from 'lucide-react';
import { useState, type FormEvent } from 'react';
import { loadMe, type HqSource } from '../../data/hq';
import { createUser, loadPermissions, loadUsers, permissionGroup, setPassword, setUserAccess, type HqPermission, type HqUser } from '../../data/users';
import { formatDay, useHqText } from '../../hqI18n';
import { formatNumber } from '../../i18n';
import { useCan } from './access';
import { MIN_PASSWORD } from './AccountPage';
import { Busy, Chip, Denied, Empty, Loaded, Notice, PageTitle, TextField, card, mainButton, outlineButton, quietButton, refusalMessage, useLoad } from './ui';

const GROUPS: { group: ReturnType<typeof permissionGroup>; ar: string; en: string }[] = [
  { group: 'dev', ar: 'مساحة التطوير', en: 'Development space' },
  { group: 'clients', ar: 'العملاء والتذاكر والطلبات', en: 'Clients, tickets and requests' },
  { group: 'jobs', ar: 'الوظائف وطلبات التوظيف', en: 'Jobs and applications' },
  { group: 'money', ar: 'الأسعار والمحافظ', en: 'Prices and wallets' },
  { group: 'fleet', ar: 'أسطول الشركات', en: 'Company fleet' },
  { group: 'other', ar: 'أخرى', en: 'Other' },
];

const EMAIL = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

/** Which one thing is open on the page: the new-user form, or one user's access or password. */
type Open = { kind: 'new' } | { kind: 'access' | 'password'; id: string } | null;

export default function UsersPage({ source }: { source: HqSource }) {
  const { language } = useHqText();
  const T = (ar: string, en: string) => (language === 'ar' ? ar : en);
  const allowed = useCan('hq.users.manage');
  const [state, reload, replace] = useLoad(async () => {
    const [users, permissions, me] = await Promise.all([loadUsers(source), loadPermissions(source), loadMe(source)]);
    return { users, permissions, myEmail: me.email?.toLowerCase() ?? null };
  }, [source]);
  const [openState, setOpenState] = useState<Open>(null);
  const [added, setAdded] = useState<string | null>(null);
  const open = openState;
  const setOpen = (next: Open) => { setAdded(null); setOpenState(next); };
  if (!allowed) return <Denied permission="hq.users.manage" />;
  return (
    <>
      <PageTitle
        title={T('المستخدمون', 'Users')}
        hint={T('من يدخل مقر وصل، وما يفتحه كل منهم. الدخول بالبريد وكلمة المرور، بلا تطبيق مصادقة.', 'Who can sign in to Wassel HQ, and what each may open. Sign-in is by email and password, with no authenticator app.')}
        actions={state.kind === 'ready' && open?.kind !== 'new'
          ? <button type="button" className={open ? outlineButton : mainButton} onClick={() => setOpen({ kind: 'new' })}><Plus aria-hidden="true" size={20} />{T('إضافة مستخدم', 'Add a user')}</button>
          : undefined}
      />
      <div className="mt-6 space-y-4">
        <Loaded state={state} onRetry={reload}>{({ users, permissions, myEmail }) => (
          <>
            {open?.kind === 'new' && <NewUser source={source} permissions={permissions} onCancel={() => setOpen(null)}
              onAdded={(user) => { setOpen(null); setAdded(user.email); replace({ myEmail, permissions, users: [user, ...users.filter((u) => u.id !== user.id)] }); }} />}
            {added && <Notice tone="success">{T(`أضفنا ${added}. أعطه البريد وكلمة المرور بنفسك.`, `Added ${added}. Give them the email and password yourself.`)}</Notice>}
            {users.length === 0
              ? <Empty title={T('لا مستخدمين بعد', 'No users yet')} hint={T('أضف أول مستخدم ببريده وكلمة مرور.', 'Add the first user with their email and a password.')} />
              : (
                <ul className="space-y-4" aria-label={T('المستخدمون', 'Users')}>
                  {users.map((user) => (
                    <li key={user.id}>
                      <UserCard source={source} user={user} permissions={permissions} self={user.email.toLowerCase() === myEmail}
                        open={open && open.kind !== 'new' && open.id === user.id ? open.kind : null}
                        onOpen={(kind) => setOpen(kind ? { kind, id: user.id } : null)}
                        onSaved={(next) => replace({ myEmail, permissions, users: users.map((u) => (u.id === next.id ? next : u)) })} />
                    </li>
                  ))}
                </ul>
              )}
          </>
        )}</Loaded>
      </div>
    </>
  );
}

function PermissionPicker({ permissions, chosen, onChange, idPrefix }: { permissions: HqPermission[]; chosen: string[]; onChange: (keys: string[]) => void; idPrefix: string }) {
  const { language } = useHqText();
  const T = (ar: string, en: string) => (language === 'ar' ? ar : en);
  const toggle = (key: string, on: boolean) => onChange(on ? [...chosen, key] : chosen.filter((k) => k !== key));
  return (
    <div className="space-y-4">
      <p className="text-base text-brand-earth">{T(`اخترت ${formatNumber(chosen.length, language)} من ${formatNumber(permissions.length, language)}`, `${formatNumber(chosen.length, language)} of ${formatNumber(permissions.length, language)} chosen`)}</p>
      {GROUPS.map(({ group, ar, en }) => {
        const list = permissions.filter((p) => permissionGroup(p.key) === group);
        if (!list.length) return null;
        return (
          <fieldset key={group}>
            <legend className="mb-1 text-base font-bold text-brand-shade">{T(ar, en)}</legend>
            <div className="grid gap-1 sm:grid-cols-2">
              {list.map((p) => (
                <label key={p.key} htmlFor={`${idPrefix}-${p.key}`} className="flex min-h-11 cursor-pointer items-center gap-3 rounded-xl px-2 hover:bg-brand-cream">
                  <input id={`${idPrefix}-${p.key}`} type="checkbox" className="h-5 w-5 shrink-0 accent-[#6B4226]" checked={chosen.includes(p.key)} onChange={(e) => toggle(p.key, e.target.checked)} />
                  <span className="text-base">{language === 'ar' ? p.labelAr : p.labelEn ?? p.labelAr}</span>
                </label>
              ))}
            </div>
          </fieldset>
        );
      })}
    </div>
  );
}

function NewUser({ source, permissions, onCancel, onAdded }: { source: HqSource; permissions: HqPermission[]; onCancel: () => void; onAdded: (user: HqUser) => void }) {
  const { language } = useHqText();
  const T = (ar: string, en: string) => (language === 'ar' ? ar : en);
  const [email, setEmail] = useState('');
  const [password, setPw] = useState('');
  const [keys, setKeys] = useState<string[]>(['hq.dev.use']);
  const [busy, setBusy] = useState(false);
  const [tried, setTried] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const badEmail = !EMAIL.test(email.trim());
  const shortPassword = password.length < MIN_PASSWORD;
  const submit = async (event: FormEvent) => {
    event.preventDefault();
    if (busy) return;
    setTried(true);
    if (badEmail || shortPassword) return;
    setBusy(true); setError(null);
    try { onAdded(await createUser(source, email.trim(), password, keys)); } catch (e) { setError(refusalMessage(e, language)); } finally { setBusy(false); }
  };
  return (
    <form onSubmit={submit} noValidate className={`${card} space-y-4 p-5 sm:p-6`} aria-labelledby="new-user-title">
      <h2 id="new-user-title" className="text-xl font-bold">{T('مستخدم جديد', 'A new user')}</h2>
      {error && <Notice tone="danger">{error}</Notice>}
      <div className="grid gap-4 sm:grid-cols-2">
        <TextField id="new-user-email" type="email" inputMode="email" autoComplete="off" dir="ltr" label={T('البريد الإلكتروني', 'Email')}
          invalid={tried && badEmail} hint={tried && badEmail ? T('اكتب بريداً إلكترونياً كاملاً، مثل name@wassel.re.', 'Enter a full email address, such as name@wassel.re.') : undefined}
          value={email} onChange={setEmail} />
        <TextField id="new-user-password" type="password" autoComplete="new-password" dir="ltr" label={T('كلمة المرور', 'Password')}
          invalid={tried && shortPassword} hint={tried && shortPassword ? T('كلمة المرور 10 أحرف على الأقل.', 'The password must be at least 10 characters.') : T('10 أحرف على الأقل.', 'At least 10 characters.')}
          value={password} onChange={setPw} />
      </div>
      <p className="text-base leading-7 text-brand-earth">{T('أعطِ الشخص البريد وكلمة المرور بنفسك؛ يغيّر كلمة المرور من «كلمة المرور» أعلى الصفحة بعد دخوله.', 'Give the person the email and password yourself; after signing in they can change the password from “My password” at the top of the page.')}</p>
      <h3 className="text-lg font-bold">{T('ما يفتحه', 'What they may open')}</h3>
      <PermissionPicker permissions={permissions} chosen={keys} onChange={setKeys} idPrefix="new" />
      <div className="flex flex-col gap-2 sm:flex-row">
        <button type="submit" className={`${mainButton} w-full sm:w-auto`} aria-disabled={busy || undefined}><Busy busy={busy}>{T(busy ? 'جارٍ الإضافة…' : 'إضافة المستخدم', busy ? 'Adding…' : 'Add the user')}</Busy></button>
        <button type="button" className={`${outlineButton} w-full sm:w-auto`} onClick={onCancel}>{T('إلغاء', 'Cancel')}</button>
      </div>
    </form>
  );
}

function UserCard({ source, user, permissions, self, open, onOpen, onSaved }: {
  source: HqSource; user: HqUser; permissions: HqPermission[]; self: boolean; open: 'access' | 'password' | null;
  onOpen: (kind: 'access' | 'password' | null) => void; onSaved: (user: HqUser) => void;
}) {
  const { language } = useHqText();
  const T = (ar: string, en: string) => (language === 'ar' ? ar : en);
  const [keys, setKeys] = useState(user.keys);
  const [password, setPw] = useState('');
  const [tried, setTried] = useState(false);
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState<{ tone: 'success' | 'danger'; text: string } | null>(null);
  const run = async (work: () => Promise<void>, done: string) => {
    if (busy) return;
    setBusy(true); setMessage(null);
    try { await work(); setMessage({ tone: 'success', text: done }); } catch (e) { setMessage({ tone: 'danger', text: refusalMessage(e, language) }); } finally { setBusy(false); }
  };
  const toggle = (kind: 'access' | 'password') => {
    setMessage(null); setTried(false); setPw(''); setKeys(user.keys);
    onOpen(open === kind ? null : kind);
  };
  const lastSeen = user.lastSignInAt ? formatDay(user.lastSignInAt.slice(0, 10), language) : null;
  return (
    <section className={`${card} space-y-3 p-4 sm:p-5`} aria-label={user.email}>
      <div className="flex flex-wrap items-center gap-x-3 gap-y-2">
        <UserRound aria-hidden="true" size={20} className="text-brand-copper" />
        <h2 className="break-all text-lg font-bold"><bdi dir="ltr">{user.email}</bdi></h2>
        {self && <Chip>{T('أنت', 'You')}</Chip>}
        <Chip tone={user.active ? 'success' : 'danger'}>{user.active ? T('يعمل', 'Active') : T('موقوف', 'Switched off')}</Chip>
      </div>
      <p className="text-base text-brand-earth">
        {T(`يفتح ${formatNumber(user.keys.length, language)} من ${formatNumber(permissions.length, language)} صلاحية`, `Opens ${formatNumber(user.keys.length, language)} of ${formatNumber(permissions.length, language)} permissions`)}
        {' · '}
        {lastSeen ? T(`آخر دخول ${lastSeen}`, `Last signed in ${lastSeen}`) : T('لم يدخل بعد', 'Not signed in yet')}
      </p>
      <div className="flex flex-wrap gap-2">
        <button type="button" className={outlineButton} aria-expanded={open === 'access'} onClick={() => toggle('access')}>{T('الصلاحيات', 'Access')}</button>
        <button type="button" className={outlineButton} aria-expanded={open === 'password'} onClick={() => toggle('password')}><KeyRound aria-hidden="true" size={20} />{T('كلمة مرور جديدة', 'New password')}</button>
        {!self && (
          <button type="button" className={quietButton} aria-disabled={busy || undefined}
            onClick={() => void run(async () => { onSaved(await setUserAccess(source, user.id, user.keys, !user.active)); onOpen(null); },
              user.active ? T(`أوقفنا ${user.email}. لن يفتح المقر حتى تعيد تشغيله.`, `Switched ${user.email} off. They cannot open HQ until you switch them back on.`) : T(`أعدنا تشغيل ${user.email}.`, `Switched ${user.email} back on.`))}>
            {user.active ? T('إيقاف المستخدم', 'Switch off') : T('إعادة التشغيل', 'Switch back on')}
          </button>
        )}
      </div>
      {message && <Notice tone={message.tone}>{message.text}</Notice>}
      {open === 'access' && (
        <div className="space-y-4 border-t border-brand-earth/10 pt-4">
          {self && <p className="text-base leading-7 text-brand-earth">{T('لا يمكنك سحب «إدارة مستخدمي المقر» منك، حتى يبقى من يدير المستخدمين.', 'You cannot take “Manage HQ users” away from yourself, so someone can always manage users.')}</p>}
          <PermissionPicker permissions={permissions} chosen={keys} onChange={setKeys} idPrefix={user.id} />
          <div className="flex flex-col gap-2 sm:flex-row">
            <button type="button" className={`${mainButton} w-full sm:w-auto`} aria-disabled={busy || undefined}
              onClick={() => void run(async () => { onSaved(await setUserAccess(source, user.id, keys, user.active)); onOpen(null); }, T(`حفظنا صلاحيات ${user.email}.`, `Saved access for ${user.email}.`))}>
              <Busy busy={busy}>{T(busy ? 'جارٍ الحفظ…' : 'حفظ الصلاحيات', busy ? 'Saving…' : 'Save access')}</Busy>
            </button>
            <button type="button" className={`${outlineButton} w-full sm:w-auto`} onClick={() => toggle('access')}>{T('إلغاء', 'Cancel')}</button>
          </div>
        </div>
      )}
      {open === 'password' && (
        <form className="space-y-4 border-t border-brand-earth/10 pt-4" noValidate onSubmit={(e) => {
          e.preventDefault();
          setTried(true);
          if (password.length < MIN_PASSWORD) return;
          void run(async () => { await setPassword(source, user.id, password); setPw(''); setTried(false); onOpen(null); },
            self ? T('حفظنا كلمة مرورك الجديدة.', 'Saved your new password.') : T(`حفظنا كلمة المرور الجديدة لـ ${user.email}. أعطها له بنفسك.`, `Saved the new password for ${user.email}. Give it to them yourself.`));
        }}>
          <div className="max-w-md">
            <TextField id={`${user.id}-password`} type="password" autoComplete="new-password" dir="ltr" label={T('كلمة المرور الجديدة', 'New password')}
              invalid={tried && password.length < MIN_PASSWORD}
              hint={tried && password.length < MIN_PASSWORD ? T('كلمة المرور 10 أحرف على الأقل.', 'The password must be at least 10 characters.') : T('10 أحرف على الأقل.', 'At least 10 characters.')}
              value={password} onChange={setPw} />
          </div>
          <div className="flex flex-col gap-2 sm:flex-row">
            <button type="submit" className={`${mainButton} w-full sm:w-auto`} aria-disabled={busy || undefined}><Busy busy={busy}>{T(busy ? 'جارٍ الحفظ…' : 'حفظ كلمة المرور', busy ? 'Saving…' : 'Save the password')}</Busy></button>
            <button type="button" className={`${outlineButton} w-full sm:w-auto`} onClick={() => toggle('password')}>{T('إلغاء', 'Cancel')}</button>
          </div>
        </form>
      )}
    </section>
  );
}
