// HQ users (owner decision 2026-11-28): add a person with an email and a password, tick what they may open, change it
// later, give a new password, or switch them off. Opens with hq.users.manage; the database decides every change.
import { ChevronDown, Copy, Eye, EyeOff, KeyRound, Plus, UserRound } from 'lucide-react';
import { useEffect, useState, type FormEvent, type ReactNode } from 'react';
import { loadMe, type HqSource } from '../../data/hq';
import { createUser, loadPermissions, loadUsers, permissionGroup, setPassword, setUserAccess, type HqPermission, type HqUser } from '../../data/users';
import { formatDay, useHqText } from '../../hqI18n';
import { formatNumber } from '../../i18n';
import { useCan } from './access';
import { MAX_PASSWORD, MIN_PASSWORD } from './AccountPage';
import { Busy, Chip, Denied, Empty, Loaded, Notice, PageTitle, TextField, card, mainButton, outlineButton, quietButton, refusalMessage, successStyle, useLoad } from './ui';

const GROUPS: { group: ReturnType<typeof permissionGroup>; ar: string; en: string }[] = [
  { group: 'products', ar: 'المنتجات', en: 'Products' },
  { group: 'dev', ar: 'مساحة التطوير', en: 'Development space' },
  { group: 'clients', ar: 'العملاء والتذاكر والطلبات', en: 'Clients, tickets and requests' },
  { group: 'jobs', ar: 'الوظائف وطلبات التوظيف', en: 'Jobs and applications' },
  { group: 'money', ar: 'الأسعار والمحافظ', en: 'Prices and wallets' },
  { group: 'fleet', ar: 'أسطول الشركات', en: 'Company fleet' },
  { group: 'other', ar: 'أخرى', en: 'Other' },
];

const EMAIL = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
const passwordOk = (value: string) => value.length >= MIN_PASSWORD && new TextEncoder().encode(value).length <= MAX_PASSWORD;

/** Today, yesterday, or the day in words (Riyadh days). */
function lastSignIn(at: string, language: 'ar' | 'en', now = new Date()): string {
  const day = (date: Date) => new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Riyadh' }).format(date);
  const seen = day(new Date(at));
  if (seen === day(now)) return language === 'ar' ? 'اليوم' : 'today';
  if (seen === day(new Date(now.getTime() - 86_400_000))) return language === 'ar' ? 'أمس' : 'yesterday';
  return formatDay(seen, language, now);
}

/**
 * A password typed for someone else: shown on request (the person who sets it must hand it over), never offered to
 * the browser's password manager as the manager's own.
 */
function OtherPasswordField({ id, label, value, onChange, invalid }: { id: string; label: string; value: string; onChange: (value: string) => void; invalid: boolean }) {
  const { language } = useHqText();
  const T = (ar: string, en: string) => (language === 'ar' ? ar : en);
  const [shown, setShown] = useState(false);
  return (
    <div>
      <TextField id={id} type={shown ? 'text' : 'password'} autoComplete="off" dir="ltr" label={label} invalid={invalid}
        hint={invalid ? T('كلمة المرور من 10 إلى 72 حرفاً.', 'The password must be 10 to 72 characters.') : T('من 10 إلى 72 حرفاً.', '10 to 72 characters.')}
        value={value} onChange={onChange} />
      <button type="button" className={`${quietButton} mt-1`} aria-pressed={shown} aria-controls={id} onClick={() => setShown(!shown)}>
        {shown ? <EyeOff aria-hidden="true" size={20} /> : <Eye aria-hidden="true" size={20} />}
        {shown ? T('إخفاء كلمة المرور', 'Hide the password') : T('إظهار كلمة المرور', 'Show the password')}
      </button>
    </div>
  );
}

/** What to hand over after a password was set for someone: the email and the password, with a copy button. */
function HandOver({ email, password, onClose }: { email: string; password: string; onClose: () => void }) {
  const { language } = useHqText();
  const T = (ar: string, en: string) => (language === 'ar' ? ar : en);
  const [copied, setCopied] = useState(false);
  return (
    <div role="status" className="space-y-2 rounded-xl px-4 py-3 text-base leading-7" style={successStyle}>
      <p>{T('حُفظت كلمة المرور. أعطِ الشخص هذا بنفسك، ثم أغلق الرسالة:', 'Password saved. Give the person this yourself, then close this message:')}</p>
      <p>{T('البريد', 'Email')}: <bdi dir="ltr" className="font-bold">{email}</bdi></p>
      <p>{T('كلمة المرور', 'Password')}: <bdi dir="ltr" className="break-all font-bold">{password}</bdi></p>
      <div className="flex flex-wrap gap-2">
        <button type="button" className={quietButton} onClick={() => {
          void navigator.clipboard?.writeText(`${email}\n${password}`).then(() => setCopied(true), () => setCopied(false));
        }}><Copy aria-hidden="true" size={20} />{copied ? T('نُسخا', 'Copied') : T('نسخ البريد وكلمة المرور', 'Copy the email and password')}</button>
        <button type="button" className={quietButton} onClick={onClose}>{T('إغلاق', 'Close')}</button>
      </div>
    </div>
  );
}

/** Computers get the list as a table, phones as cards (P10.1, P10.2). */
function useWide(): boolean {
  const query = '(min-width: 768px)';
  const read = () => typeof window !== 'undefined' && typeof window.matchMedia === 'function' && window.matchMedia(query).matches;
  const [wide, setWide] = useState(read);
  useEffect(() => {
    if (typeof window === 'undefined' || typeof window.matchMedia !== 'function') return undefined;
    const list = window.matchMedia(query);
    const change = () => setWide(list.matches);
    list.addEventListener('change', change);
    return () => list.removeEventListener('change', change);
  }, []);
  return wide;
}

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
  const [added, setAdded] = useState<{ email: string; password: string } | null>(null);
  const open = openState;
  const setOpen = (next: Open) => { setAdded(null); setOpenState(next); };
  const wide = useWide();
  /** Switched-off people sit in their own folded group; someone switched off on this visit stays put (with Undo). */
  const [kept, setKept] = useState<Set<string>>(() => new Set());
  const [showOff, setShowOff] = useState(false);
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
              onAdded={(user, password) => { setOpen(null); setAdded({ email: user.email, password }); replace({ myEmail, permissions, users: [user, ...users.filter((u) => u.id !== user.id)] }); }} />}
            {added && (
              <>
                <Notice tone="success">{T(`أضفنا ${added.email}.`, `Added ${added.email}.`)}</Notice>
                <HandOver email={added.email} password={added.password} onClose={() => setAdded(null)} />
              </>
            )}
            {users.length === 0
              ? <Empty title={T('لا مستخدمين بعد', 'No users yet')} hint={T('أضف أول مستخدم ببريده وكلمة مرور.', 'Add the first user with their email and a password.')} />
              : (() => {
                const item = (user: HqUser) => (
                  <UserCard key={user.id} layout={wide ? 'row' : 'card'} source={source} user={user} permissions={permissions} self={user.email.toLowerCase() === myEmail}
                    open={open && open.kind !== 'new' && open.id === user.id ? open.kind : null}
                    onOpen={(kind) => setOpen(kind ? { kind, id: user.id } : null)}
                    onSaved={(next) => {
                      if (user.active && !next.active) setKept((set) => new Set(set).add(next.id));
                      replace({ myEmail, permissions, users: users.map((u) => (u.id === next.id ? next : u)) });
                    }} />
                );
                const main = users.filter((u) => u.active || kept.has(u.id));
                const off = users.filter((u) => !u.active && !kept.has(u.id));
                const list = (group: HqUser[], label: string) => (wide ? (
                  <div className={`${card} overflow-x-auto`}>
                    <table className="w-full min-w-[720px] text-start" aria-label={label}>
                      <thead>
                        <tr className="text-sm font-bold text-brand-earth">
                          <th scope="col" className="px-4 py-3 text-start">{T('المستخدم', 'User')}</th>
                          <th scope="col" className="px-4 py-3 text-start">{T('الحالة', 'State')}</th>
                          <th scope="col" className="px-4 py-3 text-start">{T('الصلاحيات', 'Permissions')}</th>
                          <th scope="col" className="px-4 py-3 text-start">{T('آخر دخول', 'Last signed in')}</th>
                          <th scope="col" className="px-4 py-3 text-start"><span className="sr-only">{T('الإجراءات', 'Actions')}</span></th>
                        </tr>
                      </thead>
                      <tbody>{group.map(item)}</tbody>
                    </table>
                  </div>
                ) : <ul className="space-y-4" aria-label={label}>{group.map((user) => <li key={user.id}>{item(user)}</li>)}</ul>);
                return (
                  <>
                    {main.length > 0 && list(main, T('المستخدمون', 'Users'))}
                    {off.length > 0 && (
                      <section className="space-y-3">
                        <button type="button" className={quietButton} aria-expanded={showOff} aria-controls="switched-off-users" onClick={() => setShowOff(!showOff)}>
                          <ChevronDown aria-hidden="true" size={20} className={showOff ? 'rotate-180' : ''} />
                          {T(`الموقوفون (${formatNumber(off.length, language)})`, `Switched off (${formatNumber(off.length, language)})`)}
                        </button>
                        <div id="switched-off-users" hidden={!showOff}>{showOff && list(off, T('الموقوفون', 'Switched off'))}</div>
                      </section>
                    )}
                  </>
                );
              })()}
          </>
        )}</Loaded>
      </div>
    </>
  );
}

function PermissionPicker({ permissions, chosen, onChange, idPrefix, locked = [] }: {
  permissions: HqPermission[]; chosen: string[]; onChange: (keys: string[]) => void; idPrefix: string;
  /** Boxes that stay ticked (your own user management), with the reason under them. */
  locked?: string[];
}) {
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
              {list.map((p) => {
                const fixed = locked.includes(p.key);
                return (
                  <div key={p.key}>
                    <label htmlFor={`${idPrefix}-${p.key}`} className={`flex min-h-11 scroll-mb-40 items-center sm:scroll-mb-0 gap-3 rounded-xl px-2 ${fixed ? 'cursor-not-allowed' : 'cursor-pointer hover:bg-brand-cream'}`}>
                      <input id={`${idPrefix}-${p.key}`} type="checkbox" className="h-5 w-5 shrink-0 accent-[#6B4226]" checked={fixed || chosen.includes(p.key)} disabled={fixed}
                        aria-describedby={fixed ? `${idPrefix}-${p.key}-why` : undefined} onChange={(e) => toggle(p.key, e.target.checked)} />
                      <span className="text-base">{language === 'ar' ? p.labelAr : p.labelEn ?? p.labelAr}</span>
                    </label>
                    {fixed && <p id={`${idPrefix}-${p.key}-why`} className="ps-10 text-sm leading-6 text-brand-earth">{T('لا يمكنك سحبها منك، حتى يبقى من يدير المستخدمين.', 'You cannot take this from yourself, so someone can always manage users.')}</p>}
                  </div>
                );
              })}
            </div>
          </fieldset>
        );
      })}
    </div>
  );
}

function NewUser({ source, permissions, onCancel, onAdded }: { source: HqSource; permissions: HqPermission[]; onCancel: () => void; onAdded: (user: HqUser, password: string) => void }) {
  const { language } = useHqText();
  const T = (ar: string, en: string) => (language === 'ar' ? ar : en);
  const [email, setEmail] = useState('');
  const [password, setPw] = useState('');
  const [keys, setKeys] = useState<string[]>(['hq.dev.use']);
  const [busy, setBusy] = useState(false);
  const [tried, setTried] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const badEmail = !EMAIL.test(email.trim());
  const shortPassword = !passwordOk(password);
  const submit = async (event: FormEvent) => {
    event.preventDefault();
    if (busy) return;
    setTried(true);
    if (badEmail || shortPassword) return;
    setBusy(true); setError(null);
    try { onAdded(await createUser(source, email.trim(), password, keys), password); } catch (e) { setError(refusalMessage(e, language)); } finally { setBusy(false); }
  };
  return (
    <form onSubmit={submit} noValidate className={`${card} space-y-4 p-5 sm:p-6`} aria-labelledby="new-user-title">
      <h2 id="new-user-title" className="text-xl font-bold">{T('مستخدم جديد', 'A new user')}</h2>
      {error && <Notice tone="danger">{error}</Notice>}
      <div className="grid gap-4 sm:grid-cols-2">
        <TextField id="new-user-email" type="email" inputMode="email" autoComplete="off" dir="ltr" label={T('البريد الإلكتروني', 'Email')}
          invalid={tried && badEmail} hint={tried && badEmail ? T('اكتب بريداً إلكترونياً كاملاً، مثل name@wassel.re.', 'Enter a full email address, such as name@wassel.re.') : undefined}
          value={email} onChange={setEmail} />
        <OtherPasswordField id="new-user-password" label={T('كلمة المرور', 'Password')} invalid={tried && shortPassword} value={password} onChange={setPw} />
      </div>
      <p className="text-base leading-7 text-brand-earth">{T('أعطِ الشخص البريد وكلمة المرور بنفسك؛ يغيّرها من «حسابي» في القائمة بعد دخوله.', 'Give the person the email and password yourself; after signing in they can change it from “My account” in the menu.')}</p>
      <h3 className="text-lg font-bold">{T('ما يفتحه', 'What they may open')}</h3>
      <PermissionPicker permissions={permissions} chosen={keys} onChange={setKeys} idPrefix="new" />
      <div className="flex flex-col gap-2 sm:flex-row">
        <button type="submit" className={`${mainButton} w-full sm:w-auto`} aria-disabled={busy || undefined}><Busy busy={busy}>{T(busy ? 'جارٍ الإضافة…' : 'إضافة المستخدم', busy ? 'Adding…' : 'Add the user')}</Busy></button>
        <button type="button" className={`${outlineButton} w-full sm:w-auto`} onClick={onCancel}>{T('إلغاء', 'Cancel')}</button>
      </div>
    </form>
  );
}

function UserCard({ layout = 'card', source, user, permissions, self, open, onOpen, onSaved }: {
  layout?: 'card' | 'row';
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
  /** After switching someone off: the undo, which switches them back on with the same access. */
  const [undoOff, setUndoOff] = useState(false);
  const [handOver, setHandOver] = useState<string | null>(null);
  const run = async (work: () => Promise<void>, done: string | null) => {
    if (busy) return false;
    setBusy(true); setMessage(null);
    try { await work(); if (done) setMessage({ tone: 'success', text: done }); return true; }
    catch (e) { setMessage({ tone: 'danger', text: refusalMessage(e, language) }); return false; }
    finally { setBusy(false); }
  };
  const clear = () => { setMessage(null); setUndoOff(false); setHandOver(null); };
  const toggle = (kind: 'access' | 'password') => {
    clear(); setTried(false); setPw(''); setKeys(user.keys);
    onOpen(open === kind ? null : kind);
  };
  const switchTo = async (active: boolean) => {
    clear();
    const ok = await run(async () => { onSaved(await setUserAccess(source, user.id, user.keys, active)); onOpen(null); },
      active ? T(`أعدنا تفعيل ${user.email}.`, `Switched ${user.email} back on.`) : null);
    if (ok && !active) setUndoOff(true);
  };
  const lastSeen = user.lastSignInAt ? lastSignIn(user.lastSignInAt, language) : null;
  const notice = message && <Notice tone={message.tone}>{message.text}</Notice>;
  const opens = T(`يفتح ${formatNumber(user.keys.length, language)} من ${formatNumber(permissions.length, language)} صلاحية`, `Opens ${formatNumber(user.keys.length, language)} of ${formatNumber(permissions.length, language)} permissions`);
  const seen = lastSeen ? T(`آخر دخول ${lastSeen}`, `Last signed in ${lastSeen}`) : T('لم يدخل بعد', 'Not signed in yet');
  const state = <Chip tone={user.active ? 'success' : 'danger'}>{user.active ? T('مفعّل', 'Active') : T('موقوف', 'Switched off')}</Chip>;
  const actions = (
    <div className="flex flex-wrap gap-2">
        <button type="button" className={outlineButton} aria-expanded={open === 'access'} onClick={() => toggle('access')}>{T('الصلاحيات', 'Access')}</button>
        {self
          ? <a href="#/account" className={outlineButton}><KeyRound aria-hidden="true" size={20} />{T('حسابي', 'My account')}</a>
          : <button type="button" className={outlineButton} aria-expanded={open === 'password'} onClick={() => toggle('password')}><KeyRound aria-hidden="true" size={20} />{T('كلمة مرور جديدة', 'New password')}</button>}
        {!self && (
          <button type="button" className={quietButton} aria-disabled={busy || undefined} onClick={() => void switchTo(!user.active)}>
            {user.active ? T('إيقاف المستخدم', 'Switch off') : T('إعادة تفعيل المستخدم', 'Switch back on')}
          </button>
        )}
    </div>
  );
  const below: ReactNode = (
    <>
      {undoOff && !user.active && (
        <div role="status" className="flex flex-wrap items-center justify-between gap-3 rounded-xl px-4 py-2 text-base" style={successStyle}>
          <span>{T(`أوقفنا ${user.email}. لن يفتح المقر حتى تعيد تفعيله.`, `Switched ${user.email} off. They cannot open HQ until you switch them back on.`)}</span>
          <button type="button" className={quietButton} aria-disabled={busy || undefined} onClick={() => void switchTo(true)}>{T('تراجع', 'Undo')}</button>
        </div>
      )}
      {handOver && <HandOver email={user.email} password={handOver} onClose={() => setHandOver(null)} />}
      {open === null && notice}
      {open === 'access' && (
        <div className="space-y-4 border-t border-brand-earth/10 pt-4">
          <PermissionPicker permissions={permissions} chosen={keys} onChange={setKeys} idPrefix={user.id} locked={self ? ['hq.users.manage'] : []} />
          {/* On a phone the save stays in reach at the bottom of the screen while the long list scrolls. */}
          <div className="sticky bottom-0 -mx-4 space-y-2 border-t border-brand-earth/10 bg-white px-4 py-3 sm:static sm:mx-0 sm:border-0 sm:p-0">
            {notice}
            <div className="flex flex-col gap-2 sm:flex-row">
              <button type="button" className={`${mainButton} w-full sm:w-auto`} aria-disabled={busy || undefined}
                onClick={() => void run(async () => {
                  onSaved(await setUserAccess(source, user.id, self ? [...new Set([...keys, 'hq.users.manage'])] : keys, user.active)); onOpen(null);
                }, T(`حفظنا صلاحيات ${user.email}.`, `Saved access for ${user.email}.`))}>
                <Busy busy={busy}>{T(busy ? 'جارٍ الحفظ…' : 'حفظ الصلاحيات', busy ? 'Saving…' : 'Save access')}</Busy>
              </button>
              <button type="button" className={`${outlineButton} w-full sm:w-auto`} onClick={() => toggle('access')}>{T('إلغاء', 'Cancel')}</button>
            </div>
          </div>
        </div>
      )}
      {open === 'password' && (
        <form className="space-y-4 border-t border-brand-earth/10 pt-4" noValidate onSubmit={(e) => {
          e.preventDefault();
          setTried(true);
          if (!passwordOk(password)) return;
          const typed = password;
          // The hand-over message says it was saved and what to give; no second success message (P5.5).
          void run(async () => { await setPassword(source, user.id, typed); setPw(''); setTried(false); onOpen(null); setHandOver(typed); }, null);
        }}>
          <div className="max-w-md">
            <OtherPasswordField id={`${user.id}-password`} label={T('كلمة المرور الجديدة', 'New password')} invalid={tried && !passwordOk(password)} value={password} onChange={setPw} />
          </div>
          {notice}
          <div className="flex flex-col gap-2 sm:flex-row">
            <button type="submit" className={`${mainButton} w-full sm:w-auto`} aria-disabled={busy || undefined}><Busy busy={busy}>{T(busy ? 'جارٍ الحفظ…' : 'حفظ كلمة المرور', busy ? 'Saving…' : 'Save the password')}</Busy></button>
            <button type="button" className={`${outlineButton} w-full sm:w-auto`} onClick={() => toggle('password')}>{T('إلغاء', 'Cancel')}</button>
          </div>
        </form>
      )}
    </>
  );
  const name = user.name?.trim() || null;
  const reach = (
    <span className="flex flex-wrap items-center gap-x-3 gap-y-1 text-base font-normal text-brand-earth">
      {name && <bdi dir="ltr" className="break-all">{user.email}</bdi>}
      {user.phone && <a href={`tel:${user.phone}`} className="inline-flex min-h-11 items-center px-1 underline underline-offset-4 hover:text-brand-shade" aria-label={T(`اتصل بـ ${name ?? user.email}`, `Call ${name ?? user.email}`)}><bdi dir="ltr">{user.phone}</bdi></a>}
    </span>
  );
  const hasReach = Boolean(name || user.phone);
  const hasBelow = Boolean((undoOff && !user.active) || handOver || open || message);
  if (layout === 'row') {
    return (
      <>
        <tr className="border-t border-brand-earth/10 align-middle" aria-label={user.email}>
          <th scope="row" className="px-4 py-3 text-start font-bold">
            <span className="flex flex-wrap items-center gap-2">{name ? <span>{name}</span> : <bdi dir="ltr" className="break-all">{user.email}</bdi>}{self && <Chip>{T('أنت', 'You')}</Chip>}</span>
            {hasReach && reach}
          </th>
          <td className="px-4 py-3">{state}</td>
          <td className="px-4 py-3 text-base">{T(`${formatNumber(user.keys.length, language)} من ${formatNumber(permissions.length, language)}`, `${formatNumber(user.keys.length, language)} of ${formatNumber(permissions.length, language)}`)}</td>
          <td className="px-4 py-3 text-base text-brand-earth">{lastSeen ?? T('لم يدخل بعد', 'Not signed in yet')}</td>
          <td className="px-4 py-3">{actions}</td>
        </tr>
        {hasBelow && <tr aria-label={user.email}><td colSpan={5} className="space-y-3 px-4 pb-4">{below}</td></tr>}
      </>
    );
  }
  return (
    <section className={`${card} space-y-3 p-4 sm:p-5`} aria-label={user.email}>
      <div className="flex flex-wrap items-center gap-x-3 gap-y-2">
        <UserRound aria-hidden="true" size={20} className="text-brand-copper" />
        <h2 className="break-all text-lg font-bold">{name ?? <bdi dir="ltr">{user.email}</bdi>}</h2>
        {self && <Chip>{T('أنت', 'You')}</Chip>}
        {state}
      </div>
      {hasReach && reach}
      <p className="text-base text-brand-earth">{opens}{' · '}{seen}</p>
      {actions}
      {below}
    </section>
  );
}
