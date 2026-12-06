// Settings → WhatsApp → Templates: Meta's approved messages, the only kind that can open a conversation or go after
// 24 hours. A new one is made step by step beside a phone that shows it as the customer will see it, then goes to Meta
// for review; the list shows each one's review status, refreshed from Meta (Task 1, 6 Dec 2026: ManyChat-like creator).
import { useEffect, useMemo, useState, type ReactNode } from 'react';
import { ArrowLeft, ArrowRight, Plus, RefreshCw, Search, Send, Trash2, X } from 'lucide-react';
import { useAppStore } from '@/stores/appStore';
import { useHas } from '@/lib/access/useAccess';
import { cloudCapability } from '@/lib/whatsappCloud/client';
import { createTemplate, deleteTemplate, loadOfficialLines, loadTemplates, refreshTemplates, templateBody, type CloudTemplate, type OfficialLine } from '@/lib/whatsappCloud/data';
import { Button, IconButton } from '@/components/ui/standard/Button';
import { StatusChip, type StatusTone } from '@/components/ui/standard/Chips';
import { ChoiceButtons } from '@/components/ui/standard/ChoiceButtons';
import { ConfirmAction } from '@/components/ui/standard/ConfirmAction';
import { TextField } from '@/components/ui/standard/Field';
import { SearchPicker } from '@/components/ui/standard/SearchPicker';
import { EmptyState } from '@/components/ui/standard/States';
import { UserFacingError } from '@/components/ui/standard/UserFacingError';
import { LineNotice } from '@/pages/Settings/components/WhatsAppLineControls';
import { rejectionLabel } from './format';
import { PhonePreview, type PreviewHeader } from './ui/PhonePreview';
import { Steps } from './ui/Steps';
import './ui/waui.css';

/** A visible caption over a choice group. Not a Field: its <label> would pass a click to the first choice. */
function Captioned({ caption, children }: { caption: string; children: ReactNode }) {
  return (
    <div className="wa-fieldset">
      <span className="wa-caption" aria-hidden="true">{caption}</span>
      {children}
    </div>
  );
}

/** ConfirmAction shows only UserFacingError text; keep the server's reason, as the page error did before. */
export function asUserFacing(err: unknown): UserFacingError {
  return err instanceof UserFacingError ? err : new UserFacingError(err instanceof Error ? err.message : String(err));
}

const STATUS_TONE: Record<string, StatusTone> = { APPROVED: 'success', PENDING: 'sand', IN_APPEAL: 'sand', REJECTED: 'danger', PAUSED: 'quiet', DISABLED: 'quiet' };

export interface DraftButton { kind: 'reply' | 'url'; text: string; url: string }
type HeaderKind = 'none' | 'text' | 'image' | 'video' | 'document';
interface Draft {
  wabaId: string;
  name: string;
  category: 'MARKETING' | 'UTILITY';
  language: 'ar' | 'en';
  headerKind: HeaderKind;
  header: string;
  body: string;
  examples: string[];
  footer: string;
  buttons: DraftButton[];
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

/** A website button's address: https only, as Meta's review expects; no {{n}} part (it would need a value per send). */
export function validButtonUrl(url: string): boolean {
  try { const parsed = new URL(url.trim()); return parsed.protocol === 'https:' && !/\{\{/.test(url) && url.trim().length <= 2000; } catch { return false; }
}

/**
 * Meta's template parts from the form; the body's {{n}} values need an example each. Quick replies come before website
 * buttons, because Meta refuses buttons of the two kinds mixed together.
 */
export function templateComponents(draft: Pick<Draft, 'header' | 'body' | 'examples' | 'footer' | 'buttons'> & { headerKind?: HeaderKind }): unknown[] {
  const components: unknown[] = [];
  const headerKind = draft.headerKind ?? 'text';
  if (headerKind === 'text' && draft.header.trim()) components.push({ type: 'HEADER', format: 'TEXT', text: draft.header.trim() });
  const params = [...draft.body.matchAll(/\{\{\s*(\d+)\s*\}\}/g)].length;
  components.push({ type: 'BODY', text: draft.body.trim(), ...(params > 0 ? { example: { body_text: [draft.examples.slice(0, params)] } } : {}) });
  if (draft.footer.trim()) components.push({ type: 'FOOTER', text: draft.footer.trim() });
  const buttons = draft.buttons.map((b) => ({ ...b, text: b.text.trim(), url: b.url.trim() })).filter((b) => b.text);
  const replies = buttons.filter((b) => b.kind === 'reply').map((b) => ({ type: 'QUICK_REPLY', text: b.text }));
  const links = buttons.filter((b) => b.kind === 'url').map((b) => ({ type: 'URL', text: b.text, url: b.url }));
  if (replies.length + links.length > 0) components.push({ type: 'BUTTONS', buttons: [...replies, ...links] });
  return components;
}

type Step = 'basics' | 'message' | 'buttons' | 'review';
const STEP_ORDER: Step[] = ['basics', 'message', 'buttons', 'review'];

export default function TemplatesPanel() {
  const ar = useAppStore((s) => s.language === 'ar');
  const t = (enText: string, arText: string) => (ar ? arText : enText);
  const canManage = useHas('sales', 'templates.manage');
  const capability = cloudCapability();
  const [templates, setTemplates] = useState<CloudTemplate[]>([]);
  const [lines, setLines] = useState<OfficialLine[]>([]);
  const [draft, setDraft] = useState<Draft | null>(null);
  const [step, setStep] = useState<Step>('basics');
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [removing, setRemoving] = useState<CloudTemplate | null>(null);
  const [query, setQuery] = useState('');

  const reload = () => loadTemplates().then(setTemplates).catch((err: unknown) => setError(err instanceof Error ? err.message : String(err)));
  useEffect(() => {
    void reload();
    void loadOfficialLines().then(setLines).catch((err: unknown) => setError(err instanceof Error ? err.message : String(err)));
  }, []);

  const accounts = useMemo(() => [...new Map(lines.map((l) => [l.waba_id, l])).values()], [lines]);
  const act = async (work: () => Promise<unknown>, done: string) => {
    setBusy(true); setError(null); setNotice(null);
    try { await work(); setNotice(done); await reload(); } catch (err) { setError(err instanceof Error ? err.message : String(err)); } finally { setBusy(false); }
  };
  const startNew = () => { setError(null); setNotice(null); setStep('basics'); setDraft({ wabaId: accounts[0]?.waba_id ?? '', name: '', category: 'UTILITY', language: 'ar', headerKind: 'none', header: '', body: '', examples: [], footer: '', buttons: [] }); };
  const shown = query.trim() ? templates.filter((tpl) => `${tpl.name} ${templateBody(tpl).text}`.toLowerCase().includes(query.trim().toLowerCase())) : templates;

  if (draft) return <TemplateCreator draft={draft} setDraft={setDraft} step={step} setStep={setStep} accounts={accounts} ar={ar} busy={busy} error={error}
    onClose={() => { setDraft(null); setError(null); }}
    onSubmit={() => void act(async () => {
      await createTemplate(draft.wabaId, { name: draft.name, language: draft.language, category: draft.category, components: templateComponents(draft) });
      setDraft(null);
    }, t('Sent to Meta for review. Its status updates here.', 'أُرسل إلى ميتا للمراجعة، وتتحدث حالته هنا.'))} />;

  return (
    <section className="max-w-5xl" dir={ar ? 'rtl' : 'ltr'} aria-label="WhatsApp templates">
      <div className="wa-card">
        <div className="wa-section-head">
          <div>
            <h2>{t('Message templates', 'قوالب الرسائل')}</h2>
            <p>{t('Approved templates start conversations, follow up after 24 hours and go out in broadcasts. Meta reviews each one, usually within a day.',
              'القوالب المعتمدة تبدأ المحادثات وتتابع بعد 24 ساعة وتُرسل في الرسائل الجماعية. تراجع ميتا كل قالب، غالباً خلال يوم.')}</p>
          </div>
          <div className="flex flex-wrap gap-2">
            <Button tone="secondary" icon={<RefreshCw />} disabled={busy || !(capability.templateManagementEnabled || capability.templateSendingEnabled)} onClick={() => void act(refreshTemplates, t('Refreshed from Meta.', 'حُدّثت من ميتا.'))}>{t('Refresh', 'تحديث')}</Button>
            {canManage && <Button icon={<Plus />} disabled={busy || accounts.length === 0 || !capability.templateManagementEnabled}
              disabledReason={accounts.length === 0 ? t('Connect an official line first.', 'اربط خطاً رسمياً أولاً.') : !capability.templateManagementEnabled ? t('Template management is switched off.', 'إدارة القوالب متوقفة.') : undefined}
              onClick={startNew}>{t('New template', 'قالب جديد')}</Button>}
          </div>
        </div>
        <div className="grid gap-3">
          {!capability.templateManagementEnabled && <LineNotice>{t('Template management is switched off in this deployment; the list shows the last copy from Meta.', 'إدارة القوالب متوقفة في هذا النشر؛ تعرض القائمة آخر نسخة من ميتا.')}</LineNotice>}
          {error && <LineNotice tone="error" role="alert">{error}</LineNotice>}
          {notice && <LineNotice tone="success">{notice}</LineNotice>}
          {templates.length > 5 && <div style={{ maxWidth: 360 }}><TextField label={t('Search templates', 'ابحث في القوالب')} type="search" value={query} onChange={setQuery}
            prefix={<Search size={20} aria-hidden="true" />} /></div>}
        </div>
        {templates.length === 0 ? <EmptyState message={t('No templates yet. Your approved messages will appear here.', 'لا توجد قوالب بعد. ستظهر هنا رسائلك المعتمدة.')} /> : (
          <ul className="wa-list">
            {shown.map((tpl) => (
              <li key={tpl.template_id}>
                <div className="wa-row">
                  <h3 className="wa-row__title" dir="ltr">{tpl.name}</h3>
                  <StatusChip tone={STATUS_TONE[tpl.status] ?? 'quiet'}>{statusLabel(tpl.status, ar)}</StatusChip>
                  <span className="wa-row__meta">{languageName(tpl.language, ar)} · {tpl.category === 'MARKETING' ? t('Marketing', 'تسويق') : tpl.category === 'UTILITY' ? t('Service', 'خدمة') : tpl.category}</span>
                  {canManage && capability.templateManagementEnabled && (
                    <span className="wa-row__push">
                      <IconButton tone="danger" disabled={busy} label={t('Delete', 'حذف')} icon={<Trash2 />} onClick={() => setRemoving(tpl)} />
                    </span>
                  )}
                </div>
                <p className="wa-snippet" dir="auto">{templateBody(tpl).text}</p>
                {tpl.rejected_reason && <p className="wa-row__meta" style={{ marginTop: 4 }}>{t('Meta\'s reason', 'سبب ميتا')}: {rejectionLabel(tpl.rejected_reason, ar)}</p>}
              </li>
            ))}
            {shown.length === 0 && <li><p className="wa-note">{t(`No template matches “${query.trim()}”.`, `لا يوجد قالب يطابق «${query.trim()}».`)}</p></li>}
          </ul>
        )}
      </div>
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

function TemplateCreator({ draft, setDraft, step, setStep, accounts, ar, busy, error, onClose, onSubmit }: {
  draft: Draft; setDraft: (draft: Draft) => void; step: Step; setStep: (step: Step) => void; accounts: OfficialLine[]; ar: boolean; busy: boolean;
  error: string | null; onClose: () => void; onSubmit: () => void;
}) {
  const t = (enText: string, arText: string) => (ar ? arText : enText);
  const params = [...draft.body.matchAll(/\{\{\s*(\d+)\s*\}\}/g)].length;
  const account = accounts.find((a) => a.waba_id === draft.wabaId);
  const Back = ar ? ArrowRight : ArrowLeft;
  const Forward = ar ? ArrowLeft : ArrowRight;
  const set = (patch: Partial<Draft>) => setDraft({ ...draft, ...patch });

  // What stops each step, in words (W7); null when the step is complete.
  const problems: Record<Step, string | null> = {
    basics: !draft.wabaId ? t('Choose the account.', 'اختر الحساب.')
      : !/^[a-z0-9_]{1,512}$/.test(draft.name) ? t('Write a name in small English letters, digits and _.', 'اكتب اسماً بحروف إنجليزية صغيرة وأرقام و _.') : null,
    message: !draft.body.trim() ? t('Write the message.', 'اكتب الرسالة.')
      : draft.body.length > 1024 ? t('The message is longer than 1,024 characters.', 'الرسالة أطول من 1,024 حرفاً.')
        : draft.headerKind === 'text' && !draft.header.trim() ? t('Write the title, or choose no title.', 'اكتب العنوان، أو اختر بلا عنوان.')
          : draft.examples.slice(0, params).filter((e) => e?.trim()).length < params ? t('Give an example for each {{n}} value; Meta reviews with them.', 'اكتب مثالاً لكل قيمة {{n}}؛ تراجع ميتا القالب بها.') : null,
    buttons: draft.buttons.some((b) => !b.text.trim()) ? t('Write the text of each button, or remove it.', 'اكتب نص كل زر، أو احذفه.')
      : draft.buttons.some((b) => b.kind === 'url' && !validButtonUrl(b.url)) ? t('Each website button needs a full address that starts with https://', 'كل زر موقع يحتاج عنواناً كاملاً يبدأ بـ https://') : null,
    review: null,
  };
  const at = STEP_ORDER.indexOf(step);
  const firstOpen = STEP_ORDER.find((key) => problems[key]) ?? 'review';
  const reachable = STEP_ORDER[Math.min(STEP_ORDER.length - 1, Math.max(at, STEP_ORDER.indexOf(firstOpen)))] ?? 'review';
  const next = STEP_ORDER[at + 1];
  const previous = STEP_ORDER[at - 1];
  const stepLabels: Record<Step, string> = { basics: t('Basics', 'الأساسيات'), message: t('Message', 'الرسالة'), buttons: t('Buttons', 'الأزرار'), review: t('Review and send', 'المراجعة والإرسال') };
  const header: PreviewHeader = draft.headerKind === 'none' ? null : draft.headerKind === 'text' ? { kind: 'text', text: draft.header } : { kind: draft.headerKind };
  const addValue = () => set({ body: `${draft.body}${draft.body && !/\s$/.test(draft.body) ? ' ' : ''}{{${params + 1}}}` });
  const replies = draft.buttons.filter((b) => b.kind === 'reply').length;
  const links = draft.buttons.filter((b) => b.kind === 'url').length;

  return (
    <section className="max-w-6xl" dir={ar ? 'rtl' : 'ltr'} aria-label={t('New template', 'قالب جديد')}>
      <div className="wa-card">
        <div className="wa-section-head">
          <div>
            <Button tone="quiet" icon={<Back />} disabled={busy} onClick={onClose}>{t('Templates', 'القوالب')}</Button>
            <h2 style={{ marginTop: 8 }}>{t('New template', 'قالب جديد')}</h2>
            <p>{t('Write it step by step. The phone shows it exactly as the customer will see it.', 'اكتبه خطوة بخطوة. يعرضه الهاتف كما سيراه العميل تماماً.')}</p>
          </div>
        </div>
        <Steps ar={ar} current={step} reachable={reachable} onSelect={(key) => setStep(key as Step)} steps={STEP_ORDER.map((key) => ({ key, label: stepLabels[key] }))} />
        <div className="wa-editor" style={{ marginTop: 16 }}>
          <div className="wa-editor__main">
            {error && <LineNotice tone="error" role="alert">{error}</LineNotice>}
            {step === 'basics' && <>
              {accounts.length > 7 ? (
                <SearchPicker label={t('Account', 'الحساب')} recentKey="whatsapp-template-account" value={draft.wabaId}
                  options={accounts.map((a) => ({ value: a.waba_id, label: a.verified_name ?? a.session_name, keywords: a.waba_id }))}
                  onChange={(wabaId) => set({ wabaId })} />
              ) : (
                <Captioned caption={t('Account', 'الحساب')}>
                  <ChoiceButtons label={t('Account', 'الحساب')} value={draft.wabaId}
                    options={accounts.map((a) => ({ value: a.waba_id, label: a.verified_name ?? a.session_name }))}
                    onChange={(wabaId) => set({ wabaId })} />
                </Captioned>
              )}
              <TextField label={t('Name (English, for Meta)', 'الاسم (بالإنجليزية لميتا)')} dir="ltr" value={draft.name} maxLength={512}
                hint={t('Only you see it. Small letters, digits and _, for example visit_reminder.', 'لا يراه العميل. حروف صغيرة وأرقام و _، مثل visit_reminder.')}
                onChange={(value) => set({ name: value.toLowerCase().replace(/[^a-z0-9_]/g, '_') })} />
              <Captioned caption={t('Kind', 'النوع')}>
                <ChoiceButtons label={t('Kind', 'النوع')} value={draft.category}
                  options={[
                    { value: 'UTILITY', label: t('Service: about something the customer started', 'خدمة: بخصوص أمر بدأه العميل') },
                    { value: 'MARKETING', label: t('Marketing: offers and news', 'تسويق: عروض وأخبار') },
                  ]}
                  onChange={(category) => set({ category: category as Draft['category'] })} />
              </Captioned>
              <Captioned caption={t('Language', 'اللغة')}>
                <ChoiceButtons label={t('Language', 'اللغة')} value={draft.language}
                  options={[{ value: 'ar', label: 'العربية' }, { value: 'en', label: 'English' }]}
                  onChange={(language) => set({ language: language as Draft['language'] })} />
              </Captioned>
            </>}
            {step === 'message' && <>
              <Captioned caption={t('Title', 'العنوان')}>
                <ChoiceButtons label={t('Title', 'العنوان')} value={draft.headerKind}
                  options={[
                    { value: 'none', label: t('No title', 'بلا عنوان') },
                    { value: 'text', label: t('Text', 'نص') },
                    { value: 'image', label: t('Picture (soon)', 'صورة (قريباً)'), disabled: true },
                    { value: 'video', label: t('Video (soon)', 'فيديو (قريباً)'), disabled: true },
                    { value: 'document', label: t('Document (soon)', 'مستند (قريباً)'), disabled: true },
                  ]}
                  onChange={(headerKind) => set({ headerKind: headerKind as HeaderKind })} />
              </Captioned>
              <p className="wa-row__meta">{t('Pictures, videos and documents as the title are coming soon: Meta needs a sample file uploaded first.', 'الصورة والفيديو والمستند كعنوان قريباً: تحتاج ميتا رفع ملف نموذجي أولاً.')}</p>
              {draft.headerKind === 'text' && <TextField label={t('Title text', 'نص العنوان')} value={draft.header} maxLength={60} dir="auto" onChange={(header) => set({ header })} />}
              <div className="grid gap-2">
                <TextField textarea rows={6} label={t('Message', 'الرسالة')} value={draft.body} maxLength={1024} dir="auto" onChange={(body) => set({ body })}
                  hint={t('Use *bold* and _italic_. {{1}}, {{2}} are values that change for each customer, such as a name or a date.', 'استخدم *عريض* و _مائل_. {{1}} و {{2}} قيم تتغير لكل عميل، مثل الاسم أو التاريخ.')} />
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <Button tone="secondary" icon={<Plus />} onClick={addValue}>{t(`Add a value {{${params + 1}}}`, `إضافة قيمة {{${params + 1}}}`)}</Button>
                  <span className="wa-counter"><bdi dir="ltr">{draft.body.length} / 1024</bdi></span>
                </div>
              </div>
              {params > 0 && <div className="wa-grid-2">
                {Array.from({ length: params }, (_, i) => (
                  <TextField key={i} label={t(`Example for {{${i + 1}}}`, `مثال لـ {{${i + 1}}}`)} value={draft.examples[i] ?? ''} dir="auto"
                    onChange={(value) => { const examples = [...draft.examples]; examples[i] = value; set({ examples }); }} />
                ))}
              </div>}
            </>}
            {step === 'buttons' && <>
              <TextField label={t('Footer (optional)', 'التذييل (اختياري)')} value={draft.footer} maxLength={60} dir="auto" onChange={(footer) => set({ footer })}
                hint={t('A short line in small letters under the message, such as how to stop messages.', 'سطر قصير بخط صغير تحت الرسالة، مثل طريقة إيقاف الرسائل.')} />
              <div className="wa-fieldset">
                <span className="wa-caption">{t('Buttons (optional, up to 3)', 'الأزرار (اختيارية، حتى 3)')}</span>
                {draft.buttons.length === 0 && <p className="wa-note">{t('A quick reply lets the customer answer in one tap; a website button opens a page.', 'زر الرد السريع يتيح للعميل الرد بلمسة؛ وزر الموقع يفتح صفحة.')}</p>}
                {draft.buttons.map((button, i) => {
                  const update = (patch: Partial<DraftButton>) => set({ buttons: draft.buttons.map((b, n) => n === i ? { ...b, ...patch } : b) });
                  return <div key={i} className="wa-button-row">
                    <div className="wa-button-row__head"><span>{t(`Button ${i + 1}`, `الزر ${i + 1}`)}</span>
                      <IconButton label={t(`Remove button ${i + 1}`, `حذف الزر ${i + 1}`)} icon={<X />} onClick={() => set({ buttons: draft.buttons.filter((_, n) => n !== i) })} /></div>
                    <ChoiceButtons label={t(`Kind of button ${i + 1}`, `نوع الزر ${i + 1}`)} value={button.kind}
                      options={[{ value: 'reply', label: t('Quick reply', 'رد سريع') }, { value: 'url', label: t('Website link', 'رابط موقع'), disabled: button.kind !== 'url' && links >= 2 }]}
                      onChange={(kind) => update({ kind: kind as DraftButton['kind'] })} />
                    <TextField label={t('Button text', 'نص الزر')} value={button.text} maxLength={25} dir="auto" onChange={(text) => update({ text })} />
                    {button.kind === 'url' && <TextField label={t('Website address', 'عنوان الموقع')} type="url" dir="ltr" value={button.url} placeholder="https://"
                      error={button.url.trim() && !validButtonUrl(button.url) ? t('Write a full address that starts with https://', 'اكتب عنواناً كاملاً يبدأ بـ https://') : undefined}
                      onChange={(url) => update({ url })} />}
                  </div>;
                })}
                <div><Button tone="secondary" icon={<Plus />} disabled={draft.buttons.length >= 3} disabledReason={draft.buttons.length >= 3 ? t('Three buttons at most.', 'ثلاثة أزرار على الأكثر.') : undefined}
                  onClick={() => set({ buttons: [...draft.buttons, { kind: 'reply', text: '', url: '' }] })}>{t('Add a button', 'إضافة زر')}</Button></div>
                {replies > 0 && links > 0 && <p className="wa-row__meta">{t('Quick replies are shown before website buttons, as Meta requires.', 'تظهر الردود السريعة قبل أزرار المواقع، كما تشترط ميتا.')}</p>}
              </div>
            </>}
            {step === 'review' && <div className="wa-review">
              <h3 className="wa-big">{t('Ready to send for review', 'جاهز للإرسال للمراجعة')}</h3>
              <dl className="wa-stats">
                <div><dt>{t('Name', 'الاسم')}</dt><dd dir="ltr">{draft.name}</dd></div>
                <div><dt>{t('Kind', 'النوع')}</dt><dd>{draft.category === 'MARKETING' ? t('Marketing', 'تسويق') : t('Service', 'خدمة')}</dd></div>
                <div><dt>{t('Language', 'اللغة')}</dt><dd>{languageName(draft.language, ar)}</dd></div>
                <div><dt>{t('Account', 'الحساب')}</dt><dd><bdi>{account?.verified_name ?? account?.session_name ?? '—'}</bdi></dd></div>
              </dl>
              <p className="wa-note">{t('Meta reviews it, usually within a day. Its status shows in the list; once approved it can be used in conversations, broadcasts and flows.', 'تراجعه ميتا، غالباً خلال يوم. تظهر حالته في القائمة؛ وبعد اعتماده يُستخدم في المحادثات والرسائل الجماعية والمسارات.')}</p>
            </div>}
            <div className="wa-editor__actions">
              {previous && <Button tone="secondary" icon={<Back />} disabled={busy} onClick={() => setStep(previous)}>{t('Back', 'السابق')}</Button>}
              <span className="wa-push">
                {next ? <Button icon={<Forward />} disabledReason={problems[step] ?? undefined} onClick={() => setStep(next)}>{t('Next', 'التالي')}</Button>
                  : <Button icon={<Send />} busy={busy} disabledReason={STEP_ORDER.map((key) => problems[key]).find(Boolean) ?? undefined} onClick={onSubmit}>{t('Send for review', 'إرسال للمراجعة')}</Button>}
              </span>
            </div>
          </div>
          <aside className="wa-editor__side" aria-label={t('Live preview', 'معاينة مباشرة')}>
            <PhonePreview ar={ar} businessName={account?.verified_name ?? t('Your business', 'نشاطك التجاري')} values={draft.examples}
              message={{ header, body: draft.body, footer: draft.footer, buttons: [...draft.buttons.filter((b) => b.kind === 'reply'), ...draft.buttons.filter((b) => b.kind === 'url')] }}
              caption={t('Live preview: changes as you type.', 'معاينة مباشرة: تتغير أثناء الكتابة.')} />
          </aside>
        </div>
      </div>
    </section>
  );
}
