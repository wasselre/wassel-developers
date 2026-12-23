// The Claude connection: personal tokens for HQ's connector (MCP) and API. A token acts as you, reaches only the
// product area and the development space, each as far as your role allows, and is shown once. Revoke it when it is no longer needed.
import { Copy, KeyRound } from 'lucide-react';
import { useState, type FormEvent } from 'react';
import { connectorUrls, createToken, loadTokens, revokeToken } from '../../../data/dev';
import type { HqSource } from '../../../data/hq';
import { useHqText } from '../../../hqI18n';
import { Busy, Choices, Loaded, Notice, mainButton, outlineButton, useLoad } from '../ui';
import { ConfirmAction, Field, Section, formatDate, inputClass, useRefusal, useT } from './devUi';

export default function Connect({ source }: { source: HqSource }) {
  const T = useT();
  const { language } = useHqText();
  const refusal = useRefusal();
  const [state, reload] = useLoad(() => loadTokens(source), [source]);
  const [label, setLabel] = useState('Claude');
  const [days, setDays] = useState('90');
  const [made, setMade] = useState<{ token: string; label: string; id: string } | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [copied, setCopied] = useState<string | null>(null);
  const [listError, setListError] = useState<string | null>(null);
  const urls = connectorUrls();
  const copy = async (text: string, what: string) => {
    try { await navigator.clipboard.writeText(text); setCopied(what); } catch { setCopied(null); }
  };
  const submit = async (event: FormEvent) => {
    event.preventDefault();
    if (!label.trim()) {
      setError(T('اكتب اسماً للاتصال، مثلاً: Claude على جهاز محمد.', 'Give the connection a name, for example: Claude on Muhammad’s computer.'));
      document.getElementById('token-label')?.focus();
      return;
    }
    setBusy(true); setError(null);
    try {
      const result = await createToken(source, label.trim(), Number(days));
      setMade({ token: result.token, label: result.label, id: result.id });
      reload();
    } catch (e) {
      setError(refusal(e));
    } finally {
      setBusy(false);
    }
  };
  const mcpUrl = urls?.mcp ?? T('(يظهر العنوان حين يتصل مقر وصل بمشروع التحكم)', '(the address shows when HQ is connected to the control project)');
  return (
    <div className="space-y-5">
      <Section title={T('ماذا يستطيع Claude', 'What Claude can do')}>
        <p className="max-w-3xl text-base leading-7">
          {T('بعد الربط يعمل Claude في المقر باسمك وبصلاحياتك: يقرأ ما ينتظرك، ويكتب في النقاشات والخطط والأهداف، ويرفع الملفات، ويسجل نتيجة الفحص. يعرض عليك كل رسالة أو موافقة أو قرار قبل أن يرسله، ويُسجَّل ما يفعله باسمك «عبر Claude». أما إضافة الأشخاص وتغيير الصلاحيات فمن المقر وحده.', 'Once connected, Claude works in HQ under your name and your permissions: it reads what waits for you, writes in discussions, plans and goals, uploads files and records checks. It shows you every message, approval and decision before it sends it, and what it does is recorded as yours, “via Claude”. Adding people and changing roles stays in HQ only.')}
        </p>
        <p className="mt-2 max-w-3xl text-base leading-7 text-brand-earth">
          {T('أمثلة: «ما الذي ينتظرني اليوم؟»، «رد على سؤال خطة الحملات بأننا موافقون»، «ارفع هذا الملف خطةً لهدف الخرائط»، «جربت البند الأول ويعمل».', 'For example: “what waits for me today?”, “answer the question on the campaigns plan: we agree”, “upload this file as the plan of the maps goal”, “I tried the first line and it works”.')}
        </p>
      </Section>

      <Section title={T('اتصال جديد', 'New connection')}>
        <form onSubmit={submit} className="space-y-4" noValidate>
          <Field label={T('اسم الاتصال', 'Connection name')} hint={T('مثلاً: Claude على جهاز محمد', 'For example: Claude on Muhammad’s computer')} htmlFor="token-label">
            <input id="token-label" className={inputClass} value={label} onChange={(e) => setLabel(e.target.value)} maxLength={80} />
          </Field>
          <Choices label={T('مدة الاتصال', 'Valid for')} value={days} onChange={setDays} options={[
            { value: '30', label: T('30 يوماً', '30 days') }, { value: '90', label: T('90 يوماً', '90 days') }, { value: '365', label: T('سنة', 'A year') },
          ]} />
          {error && <Notice tone="danger">{error}</Notice>}
          <button type="submit" className={mainButton} disabled={busy}><Busy busy={busy}><KeyRound aria-hidden="true" size={18} /></Busy>{T('إنشاء الاتصال', 'Make the connection')}</button>
        </form>
        {made && (
          <div className="mt-5 space-y-3 rounded-xl border-2 border-brand-copper bg-brand-sand/40 p-4">
            {/* Only this line is announced: the key itself is never read aloud. */}
            <p className="text-base font-bold" role="status">{T(`أُنشئ «${made.label}». انسخ المفتاح الآن: لن يظهر مرة أخرى.`, `“${made.label}” is made. Copy the key now: it is not shown again.`)}</p>
            <code dir="ltr" className="block break-all rounded-lg bg-white p-3 text-sm">{made.token}</code>
            <div className="flex flex-wrap gap-2">
              <button type="button" className={outlineButton} onClick={() => void copy(made.token, 'token')}><Copy aria-hidden="true" size={18} />{T('نسخ المفتاح', 'Copy the key')}</button>
              {urls && <button type="button" className={outlineButton} onClick={() => void copy(`${urls.mcp}/${made.token}`, 'url')}><Copy aria-hidden="true" size={18} />{T('نسخ عنوان الموصل بالمفتاح', 'Copy the connector address with the key')}</button>}
            </div>
            {copied && <p className="text-sm">{copied === 'token' ? T('نُسخ المفتاح.', 'Key copied.') : T('نُسخ العنوان.', 'Address copied.')}</p>}
            <div className="space-y-2 text-base leading-7">
              <p className="font-bold">{T('في Claude (claude.ai أو تطبيق سطح المكتب):', 'In Claude (claude.ai or the desktop app):')}</p>
              <p>{T('الإعدادات ← الموصلات ← إضافة موصل مخصص، والصق «عنوان الموصل بالمفتاح». احفظه كما تحفظ كلمة المرور.', 'Settings → Connectors → Add custom connector, and paste the “connector address with the key”. Treat it like a password.')}</p>
              <p className="font-bold">{T('في Claude Code:', 'In Claude Code:')}</p>
              <code dir="ltr" className="block break-all rounded-lg bg-white p-3 text-sm">{`claude mcp add --transport http wassel-hq ${urls?.mcp ?? '<address>'} --header "Authorization: Bearer ${made.token}"`}</code>
            </div>
          </div>
        )}
        <p className="mt-4 text-sm leading-6 text-brand-earth" dir="auto">{T('عنوان الموصل:', 'Connector address:')} <span dir="ltr">{mcpUrl}</span></p>
      </Section>

      <Section title={T('اتصالاتك', 'Your connections')}>
        {listError && <div className="mb-3"><Notice tone="danger">{listError}</Notice></div>}
        <Loaded state={state} onRetry={reload}>{(tokens) => tokens.length === 0 ? <p className="text-base text-brand-earth">{T('لا اتصالات بعد.', 'No connections yet.')}</p> : (
          <ul className="divide-y divide-brand-earth/10">
            {tokens.map((token) => {
              const live = !token.revokedAt && new Date(token.expiresAt) > new Date();
              return (
                <li key={token.id} className="flex flex-wrap items-center gap-3 py-3">
                  <div className="min-w-0 flex-1">
                    <p className="text-base font-bold">{token.label} <span dir="ltr" className="text-sm font-medium text-brand-earth">…{token.hint}</span></p>
                    <p className="text-sm text-brand-earth">
                      {token.revokedAt ? T(`أُلغي ${formatDate(token.revokedAt, language)}`, `Revoked ${formatDate(token.revokedAt, language)}`)
                        : live ? T(`يعمل حتى ${formatDate(token.expiresAt, language)}`, `Valid until ${formatDate(token.expiresAt, language)}`)
                          : T('انتهت مدته', 'Expired')}
                      {' · '}{token.lastUsedAt ? T(`آخر استخدام ${formatDate(token.lastUsedAt, language)}`, `Last used ${formatDate(token.lastUsedAt, language)}`) : T('لم يُستخدم', 'Never used')}
                    </p>
                  </div>
                  {live && <ConfirmAction busy={busy} label={T('إلغاء الاتصال', 'Revoke')}
                    warning={T(`يتوقف «${token.label}» عن العمل فوراً. لا يمكن التراجع؛ أنشئ اتصالاً جديداً عند الحاجة.`, `“${token.label}” stops working at once. This cannot be undone; make a new connection when needed.`)}
                    confirmLabel={T('نعم، ألغِ الاتصال', 'Yes, revoke it')}
                    onConfirm={async () => {
                      setBusy(true); setListError(null);
                      try { await revokeToken(source, token.id); if (made?.id === token.id) setMade(null); reload(); } catch (e) { setListError(refusal(e)); } finally { setBusy(false); }
                    }} />}
                </li>
              );
            })}
          </ul>
        )}</Loaded>
      </Section>
    </div>
  );
}
