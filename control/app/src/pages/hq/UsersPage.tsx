// HQ users (owner decision 2026-11-28): add a person with an email and a password, tick what they may open, change it
// later, give a new password, or switch them off. Opens with hq.users.manage; the database decides every change.
import { KeyRound, Plus, UserRound } from 'lucide-react';
import { useState, type FormEvent } from 'react';
import type { HqSource } from '../../data/hq';
import { createUser, loadPermissions, loadUsers, permissionGroup, setPassword, setUserAccess, type HqPermission, type HqUser } from '../../data/users';
import { useHqText } from '../../hqI18n';
import { useCan } from './access';
import { Busy, Chip, Denied, Empty, Loaded, Notice, PageTitle, card, mainButton, outlineButton, quietButton, refusalMessage, useLoad } from './ui';

const GROUPS: { group: ReturnType<typeof permissionGroup>; ar: string; en: string }[] = [
  { group: 'dev', ar: 'مساحة التطوير', en: 'Development space' },
  { group: 'clients', ar: 'العملاء والتذاكر والطلبات', en: 'Clients, tickets and requests' },
  { group: 'money', ar: 'الأسعار والمحافظ', en: 'Prices and wallets' },
  { group: 'fleet', ar: 'أسطول الشركات', en: 'Company fleet' },
  { group: 'other', ar: 'أخرى', en: 'Other' },
];

const field = 'min-h-12 w-full rounded-xl border border-brand-earth/30 bg-white px-3 text-base text-brand-shade focus:outline-2 focus:outline-brand-earth';

export default function UsersPage({ source }: { source: HqSource }) {
  const { language } = useHqText();
  const T = (ar: string, en: string) => (language === 'ar' ? ar : en);
  const allowed = useCan('hq.users.manage');
  const [state, reload, replace] = useLoad(async () => ({ users: await loadUsers(source), permissions: await loadPermissions(source) }), [source]);
  const [adding, setAdding] = useState(false);
  if (!allowed) return <Denied permission="hq.users.manage" />;
  return (
    <>
      <PageTitle
        title={T('المستخدمون', 'Users')}
        hint={T('من يدخل مقر وصل، وما يفتحه كل منهم. الدخول بالبريد وكلمة المرور.', 'Who can sign in to Wassel HQ, and what each may open. Sign-in is by email and password.')}
        actions={<button type="button" className={mainButton} onClick={() => setAdding(true)}><Plus aria-hidden="true" size={18} />{T('إضافة مستخدم', 'Add a user')}</button>}
      />
      <div className="mt-6 space-y-4" aria-live="polite">
        <Loaded state={state} onRetry={reload}>{({ users, permissions }) => (
          <>
            {adding && <NewUser source={source} permissions={permissions} onCancel={() => setAdding(false)}
              onAdded={(user) => { setAdding(false); replace({ users: [user, ...users.filter((u) => u.id !== user.id)], permissions }); }} />}
            {users.length === 0
              ? <Empty title={T('لا مستخدمين بعد', 'No users yet')} />
              : users.map((user) => (
                <UserCard key={user.id} source={source} user={user} permissions={permissions}
                  onSaved={(next) => replace({ users: users.map((u) => (u.id === next.id ? next : u)), permissions })} />
              ))}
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
      {GROUPS.map(({ group, ar, en }) => {
        const list = permissions.filter((p) => permissionGroup(p.key) === group);
        if (!list.length) return null;
        return (
          <fieldset key={group}>
            <legend className="mb-1 text-sm font-bold text-brand-earth">{T(ar, en)}</legend>
            <div className="grid gap-1 sm:grid-cols-2">
              {list.map((p) => (
                <label key={p.key} htmlFor={`${idPrefix}-${p.key}`} className="flex min-h-11 cursor-pointer items-center gap-3 rounded-lg px-2 hover:bg-brand-cream">
                  <input id={`${idPrefix}-${p.key}`} type="checkbox" className="h-5 w-5 accent-[#6B4226]" checked={chosen.includes(p.key)} onChange={(e) => toggle(p.key, e.target.checked)} />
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
  const [error, setError] = useState<string | null>(null);
  const submit = async (event: FormEvent) => {
    event.preventDefault();
    const missing = [!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email.trim()) && T('البريد', 'the email'), password.length < 10 && T('كلمة مرور من 10 أحرف على الأقل', 'a password of at least 10 characters')].filter(Boolean);
    if (missing.length) { setError(T(`أكمل: ${missing.join('، ')}.`, `Fill in ${missing.join(' and ')}.`)); return; }
    setBusy(true); setError(null);
    try { onAdded(await createUser(source, email.trim(), password, keys)); } catch (e) { setError(refusalMessage(e, language)); } finally { setBusy(false); }
  };
  return (
    <form onSubmit={submit} noValidate className={`${card} space-y-4 p-5`}>
      <h2 className="text-lg font-bold">{T('مستخدم جديد', 'A new user')}</h2>
      {error && <Notice tone="danger">{error}</Notice>}
      <div className="grid gap-4 sm:grid-cols-2">
        <label className="block space-y-1"><span className="text-sm font-bold text-brand-earth">{T('البريد الإلكتروني', 'Email')}</span>
          <input type="email" autoComplete="off" dir="ltr" className={field} value={email} onChange={(e) => setEmail(e.target.value)} /></label>
        <label className="block space-y-1"><span className="text-sm font-bold text-brand-earth">{T('كلمة المرور (10 أحرف على الأقل)', 'Password (at least 10 characters)')}</span>
          <input type="password" autoComplete="new-password" dir="ltr" className={field} value={password} onChange={(e) => setPw(e.target.value)} /></label>
      </div>
      <p className="text-sm leading-6 text-brand-earth">{T('أرسل البريد وكلمة المرور للشخص بنفسك؛ يمكنه تغيير كلمة المرور بعد الدخول.', 'Give the person the email and password yourself; they can change the password after signing in.')}</p>
      <PermissionPicker permissions={permissions} chosen={keys} onChange={setKeys} idPrefix="new" />
      <div className="flex flex-wrap gap-2">
        <button type="submit" className={mainButton} aria-disabled={busy || undefined}><Busy busy={busy}>{null}</Busy>{T('إضافة المستخدم', 'Add the user')}</button>
        <button type="button" className={outlineButton} onClick={onCancel}>{T('إلغاء', 'Cancel')}</button>
      </div>
    </form>
  );
}

function UserCard({ source, user, permissions, onSaved }: { source: HqSource; user: HqUser; permissions: HqPermission[]; onSaved: (user: HqUser) => void }) {
  const { language } = useHqText();
  const T = (ar: string, en: string) => (language === 'ar' ? ar : en);
  const [open, setOpen] = useState<'access' | 'password' | null>(null);
  const [keys, setKeys] = useState(user.keys);
  const [password, setPw] = useState('');
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState<{ tone: 'success' | 'danger'; text: string } | null>(null);
  const run = async (work: () => Promise<void>, done: string) => {
    setBusy(true); setMessage(null);
    try { await work(); setMessage({ tone: 'success', text: done }); } catch (e) { setMessage({ tone: 'danger', text: refusalMessage(e, language) }); } finally { setBusy(false); }
  };
  const lastSeen = user.lastSignInAt ? new Date(user.lastSignInAt).toLocaleDateString(language === 'ar' ? 'ar-SA-u-nu-latn' : 'en-GB', { day: 'numeric', month: 'short', year: 'numeric' }) : null;
  return (
    <section className={`${card} space-y-3 p-4`} aria-label={user.email}>
      <div className="flex flex-wrap items-center gap-3">
        <UserRound aria-hidden="true" size={20} className="text-brand-earth" />
        <span className="text-base font-bold" dir="ltr">{user.email}</span>
        <Chip tone={user.active ? 'success' : 'danger'}>{user.active ? T('يعمل', 'Active') : T('موقوف', 'Switched off')}</Chip>
        <span className="text-sm text-brand-earth">{lastSeen ? T(`آخر دخول ${lastSeen}`, `Last signed in ${lastSeen}`) : T('لم يدخل بعد', 'Not signed in yet')}</span>
        <span className="ms-auto flex flex-wrap gap-2">
          <button type="button" className={outlineButton} aria-expanded={open === 'access'} onClick={() => { setOpen(open === 'access' ? null : 'access'); setKeys(user.keys); setMessage(null); }}>{T('الصلاحيات', 'Access')}</button>
          <button type="button" className={outlineButton} aria-expanded={open === 'password'} onClick={() => { setOpen(open === 'password' ? null : 'password'); setMessage(null); }}><KeyRound aria-hidden="true" size={16} />{T('كلمة مرور جديدة', 'New password')}</button>
          <button type="button" className={quietButton} aria-disabled={busy || undefined}
            onClick={() => void run(async () => onSaved(await setUserAccess(source, user.id, user.keys, !user.active)), user.active ? T('أُوقف المستخدم.', 'User switched off.') : T('أُعيد تشغيل المستخدم.', 'User switched back on.'))}>
            {user.active ? T('إيقاف', 'Switch off') : T('إعادة تشغيل', 'Switch on')}
          </button>
        </span>
      </div>
      <p className="text-sm text-brand-earth">{T(`يفتح ${user.keys.length} من ${permissions.length} صلاحية`, `Opens ${user.keys.length} of ${permissions.length} permissions`)}</p>
      {message && <Notice tone={message.tone}>{message.text}</Notice>}
      {open === 'access' && (
        <div className="space-y-4 border-t border-brand-sand pt-4">
          <PermissionPicker permissions={permissions} chosen={keys} onChange={setKeys} idPrefix={user.id} />
          <button type="button" className={mainButton} aria-disabled={busy || undefined}
            onClick={() => void run(async () => { onSaved(await setUserAccess(source, user.id, keys, user.active)); setOpen(null); }, T('حُفظت الصلاحيات.', 'Access saved.'))}>
            <Busy busy={busy}>{null}</Busy>{T('حفظ الصلاحيات', 'Save access')}
          </button>
        </div>
      )}
      {open === 'password' && (
        <form className="flex flex-wrap items-end gap-3 border-t border-brand-sand pt-4" noValidate onSubmit={(e) => {
          e.preventDefault();
          if (password.length < 10) { setMessage({ tone: 'danger', text: T('كلمة المرور 10 أحرف على الأقل.', 'The password must be at least 10 characters.') }); return; }
          void run(async () => { await setPassword(source, user.id, password); setPw(''); setOpen(null); }, T('حُفظت كلمة المرور الجديدة. أرسلها للشخص بنفسك.', 'New password saved. Give it to the person yourself.'));
        }}>
          <label className="block min-w-64 flex-1 space-y-1"><span className="text-sm font-bold text-brand-earth">{T('كلمة المرور الجديدة (10 أحرف على الأقل)', 'New password (at least 10 characters)')}</span>
            <input type="password" autoComplete="new-password" dir="ltr" className={field} value={password} onChange={(e) => setPw(e.target.value)} /></label>
          <button type="submit" className={mainButton} aria-disabled={busy || undefined}><Busy busy={busy}>{null}</Busy>{T('حفظ كلمة المرور', 'Save the password')}</button>
        </form>
      )}
    </section>
  );
}
