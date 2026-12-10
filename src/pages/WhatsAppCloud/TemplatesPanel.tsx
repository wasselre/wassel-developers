// Settings → WhatsApp → Templates: Meta's approved messages, the only kind that can open a
// conversation or go after 24 hours. New ones go to Meta for review; the list shows each
// one's review status, refreshed from Meta.
import { useEffect, useMemo, useState } from 'react';
import { Plus, RefreshCw, Send, Trash2 } from 'lucide-react';
import { useAppStore } from '@/stores/appStore';
import { useHas } from '@/lib/access/useAccess';
import { cloudCapability } from '@/lib/whatsappCloud/client';
import { createTemplate, deleteTemplate, loadOfficialLines, loadTemplates, refreshTemplates, templateBody, type CloudTemplate, type OfficialLine } from '@/lib/whatsappCloud/data';
import { Button, Empty, Field, Panel, inputClass } from '@/pages/Settings/Workspaces/ui';
import { rejectionLabel } from './format';
import { ChoiceButtons } from '@/components/ui/standard/ChoiceButtons';
import { ConfirmAction } from '@/components/ui/standard/ConfirmAction';
import { SearchPicker } from '@/components/ui/standard/SearchPicker';
import { UserFacingError } from '@/components/ui/standard/UserFacingError';
import type { ReactNode } from 'react';

/** A visible caption over a choice group. Not a Field: its <label> would pass a click to the first choice. */
function Captioned({ caption, children }: { caption: string; children: ReactNode }) {
  return (
    <div className="grid min-w-0 gap-1.5 text-xs font-semibold text-charcoal/70">
      <span aria-hidden="true">{caption}</span>
      {children}
    </div>
  );
}

/** ConfirmAction shows only UserFacingError text; keep the server's reason, as the page error did before. */
export function asUserFacing(err: unknown): UserFacingError {
  return err instanceof UserFacingError ? err : new UserFacingError(err instanceof Error ? err.message : String(err));
}

const STATUS_STYLE: Record<string, string> = {
  APPROVED: 'bg-green-100 text-green-800',
  PENDING: 'bg-amber-100 text-amber-900',
  IN_APPEAL: 'bg-amber-100 text-amber-900',
  REJECTED: 'bg-red-100 text-red-800',
  PAUSED: 'bg-stone-200 text-charcoal',
  DISABLED: 'bg-stone-200 text-charcoal',
};

interface Draft {
  wabaId: string;
  name: string;
  category: 'MARKETING' | 'UTILITY';
  language: 'ar' | 'en';
  header: string;
  body: string;
  examples: string[];
  footer: string;
  buttons: string[];
}

export function languageName(code: string, ar: boolean): string {
  if (code === 'ar') return ar ? 'العربية' : 'Arabic';
  if (code === 'en') return ar ? 'الإنجليزية' : 'English';
  return code || (ar ? 'غير محددة' : 'unknown');
}

export function statusLabel(status: string, ar: boolean): string {
  const labels: Record<string, [string, string]> = {
    APPROVED: ['Approved', 'معتمد'], PENDING: ['In review', 'قيد المراجعة'], IN_APPEAL: ['Appealed', 'قيد الاعتراض'],
    REJECTED: ['Rejected', 'مرفوض'], PAUSED: ['Paused by Meta', 'أوقفته ميتا'], DISABLED: ['Disabled', 'معطّل'],
  };
  const pair = labels[status];
  return pair ? (ar ? pair[1] : pair[0]) : status;
}

/** Meta's template parts from the form; the body's {{n}} values need an example each. */
export function templateComponents(draft: Draft): unknown[] {
  const components: unknown[] = [];
  if (draft.header.trim()) components.push({ type: 'HEADER', format: 'TEXT', text: draft.header.trim() });
  const params = [...draft.body.matchAll(/\{\{\s*(\d+)\s*\}\}/g)].length;
  components.push({ type: 'BODY', text: draft.body.trim(), ...(params > 0 ? { example: { body_text: [draft.examples.slice(0, params)] } } : {}) });
  if (draft.footer.trim()) components.push({ type: 'FOOTER', text: draft.footer.trim() });
  const buttons = draft.buttons.map((b) => b.trim()).filter(Boolean);
  if (buttons.length > 0) components.push({ type: 'BUTTONS', buttons: buttons.map((text) => ({ type: 'QUICK_REPLY', text })) });
  return components;
}

export default function TemplatesPanel() {
  const ar = useAppStore((s) => s.language === 'ar');
  const t = (enText: string, arText: string) => (ar ? arText : enText);
  const canManage = useHas('sales', 'templates.manage');
  const capability = cloudCapability();
  const [templates, setTemplates] = useState<CloudTemplate[]>([]);
  const [lines, setLines] = useState<OfficialLine[]>([]);
  const [draft, setDraft] = useState<Draft | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [removing, setRemoving] = useState<CloudTemplate | null>(null);

  const reload = () => loadTemplates().then(setTemplates).catch((err: unknown) => setError(err instanceof Error ? err.message : String(err)));
  useEffect(() => {
    void reload();
    void loadOfficialLines().then(setLines).catch((err: unknown) => setError(err instanceof Error ? err.message : String(err)));
  }, []);

  const accounts = useMemo(() => [...new Map(lines.map((l) => [l.waba_id, l])).values()], [lines]);
  const params = draft ? [...draft.body.matchAll(/\{\{\s*(\d+)\s*\}\}/g)].length : 0;

  const act = async (work: () => Promise<unknown>, done: string) => {
    setBusy(true); setError(null); setNotice(null);
    try { await work(); setNotice(done); await reload(); } catch (err) { setError(err instanceof Error ? err.message : String(err)); } finally { setBusy(false); }
  };
  const submit = () => {
    if (!draft) return;
    if (!/^[a-z0-9_]{1,512}$/.test(draft.name)) { setError(t('The name takes small English letters, digits and underscores.', 'الاسم من حروف إنجليزية صغيرة وأرقام وشرطة سفلية.')); return; }
    if (!draft.body.trim() || draft.body.length > 1024) { setError(t('Write the message body, up to 1,024 characters.', 'اكتب نص الرسالة، حتى 1,024 حرفاً.')); return; }
    if (draft.examples.slice(0, params).some((e) => !e.trim())) { setError(t('Give an example for each {{n}} value; Meta reviews with them.', 'اكتب مثالاً لكل قيمة {{n}}؛ تراجع ميتا القالب بها.')); return; }
    void act(async () => {
      await createTemplate(draft.wabaId, { name: draft.name, language: draft.language, category: draft.category, components: templateComponents(draft) });
      setDraft(null);
    }, t('Sent to Meta for review. Its status updates here.', 'أُرسل إلى ميتا للمراجعة، وتتحدث حالته هنا.'));
  };

  return (
    <section className="max-w-5xl" dir={ar ? 'rtl' : 'ltr'} aria-label="WhatsApp templates">
      <Panel
        title={t('Message templates', 'قوالب الرسائل')} hintInHelp
        hint={t('Approved templates open conversations, follow up after 24 hours and go out in broadcasts. Meta reviews each one, usually within a day.',
          'القوالب المعتمدة تبدأ المحادثات وتتابع بعد 24 ساعة وتُرسل في الرسائل الجماعية. تراجع ميتا كل قالب، غالباً خلال يوم.')}
        actions={
          <>
            <Button tone="secondary" disabled={busy || !(capability.templateManagementEnabled || capability.templateSendingEnabled)} onClick={() => void act(refreshTemplates, t('Refreshed from Meta.', 'حُدّثت من ميتا.'))}><RefreshCw size={15} />{t('Refresh', 'تحديث')}</Button>
            {canManage && <Button disabled={busy || accounts.length === 0 || !capability.templateManagementEnabled} onClick={() => setDraft({ wabaId: accounts[0]?.waba_id ?? '', name: '', category: 'UTILITY', language: 'ar', header: '', body: '', examples: [], footer: '', buttons: [] })}><Plus size={15} />{t('New template', 'قالب جديد')}</Button>}
          </>
        }
      >
        {!capability.templateManagementEnabled && (
          <p role="status" className="mb-3 rounded-xl bg-amber-50 p-3 text-sm text-amber-900">{t('Template management is switched off in this deployment; the list shows the last copy from Meta.', 'إدارة القوالب متوقفة في هذا النشر؛ تعرض القائمة آخر نسخة من ميتا.')}</p>
        )}
        {error && <p role="alert" className="mb-3 rounded-xl bg-red-50 p-3 text-sm text-red-800">{error}</p>}
        {notice && <p role="status" className="mb-3 rounded-xl bg-green-50 p-3 text-sm text-green-800">{notice}</p>}
        {draft && (
          <div className="mb-5 space-y-3 rounded-2xl border border-sand/70 p-4">
            <div className="grid grid-cols-1 gap-3 md:grid-cols-2">
              {accounts.length > 7 ? (
                <SearchPicker label={t('Account', 'الحساب')} recentKey="whatsapp-template-account" value={draft.wabaId}
                  options={accounts.map((a) => ({ value: a.waba_id, label: a.verified_name ?? a.session_name, keywords: a.waba_id }))}
                  onChange={(wabaId) => setDraft({ ...draft, wabaId })} />
              ) : (
                <Captioned caption={t('Account', 'الحساب')}>
                  <ChoiceButtons label={t('Account', 'الحساب')} value={draft.wabaId}
                    options={accounts.map((a) => ({ value: a.waba_id, label: a.verified_name ?? a.session_name }))}
                    onChange={(wabaId) => setDraft({ ...draft, wabaId })} />
                </Captioned>
              )}
              <Field label={t('Name (English, for Meta)', 'الاسم (بالإنجليزية لميتا)')}><input dir="ltr" className={inputClass} value={draft.name} onChange={(e) => setDraft({ ...draft, name: e.target.value.toLowerCase().replace(/[^a-z0-9_]/g, '_') })} /></Field>
              <Captioned caption={t('Kind', 'النوع')}>
                <ChoiceButtons label={t('Kind', 'النوع')} value={draft.category}
                  options={[
                    { value: 'UTILITY', label: t('Service: about something the customer started', 'خدمة: بخصوص أمر بدأه العميل') },
                    { value: 'MARKETING', label: t('Marketing: offers and news', 'تسويق: عروض وأخبار') },
                  ]}
                  onChange={(category) => setDraft({ ...draft, category: category as Draft['category'] })} />
              </Captioned>
              <Captioned caption={t('Language', 'اللغة')}>
                <ChoiceButtons label={t('Language', 'اللغة')} value={draft.language}
                  options={[{ value: 'ar', label: 'العربية' }, { value: 'en', label: 'English' }]}
                  onChange={(language) => setDraft({ ...draft, language: language as Draft['language'] })} />
              </Captioned>
            </div>
            <Field label={t('Title (optional)', 'العنوان (اختياري)')}><input className={inputClass} maxLength={60} value={draft.header} onChange={(e) => setDraft({ ...draft, header: e.target.value })} /></Field>
            <Field label={t('Message — use {{1}}, {{2}} for values that change', 'الرسالة — استخدم {{1}} و{{2}} للقيم المتغيرة')}>
              <textarea className={`${inputClass} min-h-28`} maxLength={1024} value={draft.body} onChange={(e) => setDraft({ ...draft, body: e.target.value })} />
            </Field>
            {params > 0 && (
              <div className="grid grid-cols-1 gap-3 md:grid-cols-3">
                {Array.from({ length: params }, (_, i) => (
                  <Field key={i} label={t(`Example for {{${i + 1}}}`, `مثال لـ {{${i + 1}}}`)}>
                    <input className={inputClass} value={draft.examples[i] ?? ''} onChange={(e) => { const examples = [...draft.examples]; examples[i] = e.target.value; setDraft({ ...draft, examples }); }} />
                  </Field>
                ))}
              </div>
            )}
            <Field label={t('Footer (optional)', 'التذييل (اختياري)')}><input className={inputClass} maxLength={60} value={draft.footer} onChange={(e) => setDraft({ ...draft, footer: e.target.value })} /></Field>
            <Field label={t('Reply buttons (optional, up to 3)', 'أزرار الرد (اختيارية، حتى 3)')}>
              <div className="grid grid-cols-1 gap-2 md:grid-cols-3">
                {[0, 1, 2].map((i) => (
                  <input key={i} className={inputClass} maxLength={25} value={draft.buttons[i] ?? ''} onChange={(e) => { const buttons = [...draft.buttons]; buttons[i] = e.target.value; setDraft({ ...draft, buttons }); }} />
                ))}
              </div>
            </Field>
            <div className="flex gap-2">
              <Button disabled={busy} onClick={submit}><Send size={15} />{t('Send for review', 'إرسال للمراجعة')}</Button>
              <Button tone="secondary" onClick={() => setDraft(null)}>{t('Cancel', 'إلغاء')}</Button>
            </div>
          </div>
        )}
        {templates.length === 0 ? <Empty>{t('No templates yet.', 'لا توجد قوالب بعد.')}</Empty> : (
          <ul className="divide-y divide-sand/60">
            {templates.map((tpl) => (
              <li key={tpl.template_id} className="py-3">
                <div className="flex flex-wrap items-center gap-2">
                  <span dir="ltr" className="font-semibold">{tpl.name}</span>
                  <span className="text-xs text-charcoal/60">{tpl.language} · {tpl.category === 'MARKETING' ? t('Marketing', 'تسويق') : tpl.category === 'UTILITY' ? t('Service', 'خدمة') : tpl.category}</span>
                  <span className={`rounded-full px-2 py-0.5 text-xs ${STATUS_STYLE[tpl.status] ?? 'bg-stone-100 text-charcoal'}`}>{statusLabel(tpl.status, ar)}</span>
                  {canManage && capability.templateManagementEnabled && (
                    <span className="ms-auto">
                      <Button tone="danger" disabled={busy} label={t('Delete', 'حذف')} onClick={() => setRemoving(tpl)}><Trash2 size={15} /></Button>
                    </span>
                  )}
                </div>
                <p className="mt-1 whitespace-pre-wrap text-sm text-charcoal/80" dir="auto">{templateBody(tpl).text}</p>
                {tpl.rejected_reason && <p className="mt-1 text-xs text-red-700">{t('Meta\'s reason', 'سبب ميتا')}: {rejectionLabel(tpl.rejected_reason, ar)}</p>}
              </li>
            ))}
          </ul>
        )}
      </Panel>
      <ConfirmAction
        open={removing !== null}
        onClose={() => setRemoving(null)}
        title={removing ? t(`Delete the template ${removing.name} (${languageName(removing.language, false)}) at Meta?`, `حذف القالب ${removing.name} (${languageName(removing.language, true)}) لدى ميتا؟`) : ''}
        consequence={['APPROVED', 'PAUSED', 'DISABLED'].includes(removing?.status ?? '') // approved at some point
          ? t('Meta removes it for every line on this account. Scheduled broadcasts and flows that use it will fail to send. The name of an approved template cannot be used again for 30 days.',
            'تحذفه ميتا من كل خطوط هذا الحساب. ستفشل الرسائل الجماعية المجدولة والمسارات التي تستخدمه، ولا يمكن استخدام اسم قالب معتمد مرة أخرى قبل 30 يوماً.')
          : t('Meta removes it for every line on this account. It is not approved now, so nothing can send it. If it was approved before an edit, its name cannot be used again for 30 days.',
            'تحذفه ميتا من كل خطوط هذا الحساب. ليس معتمداً الآن، فلا يُرسَل به شيء. إن كان معتمداً قبل تعديله، فلا يمكن استخدام اسمه مرة أخرى قبل 30 يوماً.')}
        actionLabel={t('Delete template', 'حذف القالب')}
        onConfirm={async () => {
          if (!removing) return;
          try { await deleteTemplate(removing); } catch (err) { throw asUserFacing(err); }
          setError(null);
          setNotice(t('Deleted.', 'حُذف.'));
          await reload();
        }}
      />
    </section>
  );
}
