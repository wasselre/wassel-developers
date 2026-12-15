// Writing or editing a message template, beside its live preview (Templates page). Every part Meta offers: a text,
// picture, video or document header; the message and its examples; a footer; reply, link, call and offer-code
// buttons; and verification-code templates, whose message Meta writes. Facts and limits: ./templateDraft.ts.
import type { ReactNode } from 'react';
import { Link2, MessageSquareReply, Phone, Plus, Send, Ticket, X } from 'lucide-react';
import { Button } from '@/components/ui/standard/Button';
import { ChoiceButtons } from '@/components/ui/standard/ChoiceButtons';
import { FileAdder } from '@/components/ui/standard/FileAdder';
import { TextField } from '@/components/ui/standard/Field';
import { SearchPicker } from '@/components/ui/standard/SearchPicker';
import { SelectField } from '@/components/ui/standard/SelectField';
import type { CloudTemplate, OfficialLine } from '@/lib/whatsappCloud/data';
import { TemplatePhone, templateMessage } from './TemplatePhone';
import { buttonRoom, draftComponents, isRtl, LANGUAGES, LIMITS, variableCount, type ButtonKind, type Draft, type DraftButton, type HeaderKind, type TemplateKind, keptFileFits } from './templateDraft';
import { HEADER_FILE_LIMITS } from '@/lib/whatsappCloud/data';
import './templates.css';

export const ACCEPT: Record<'IMAGE' | 'VIDEO' | 'DOCUMENT', string> = { IMAGE: 'image/jpeg,image/png', VIDEO: 'video/mp4', DOCUMENT: 'application/pdf' };
const ltr = (text: string) => `⁦${text}⁩`;

/** A visible caption over a choice group. Not a Field: its <label> would pass a click to the first choice. */
function Captioned({ caption, children }: { caption: string; children: ReactNode }) {
  return <div className="wa-tpl__captioned"><span aria-hidden="true">{caption}</span>{children}</div>;
}

type FileKind = 'IMAGE' | 'VIDEO' | 'DOCUMENT';

/** Why a chosen file cannot be a header of this kind, in the person's language; null when it can. Meta's own limits. */
export function headerFileProblem(kind: FileKind, file: File, ar: boolean): string | null {
  const t = (en: string, arText: string) => (ar ? arText : en);
  if (!ACCEPT[kind].split(',').includes(file.type)) {
    return kind === 'IMAGE' ? t('The picture must be JPEG or PNG.', 'يجب أن تكون الصورة JPEG أو PNG.')
      : kind === 'VIDEO' ? t('The video must be MP4.', 'يجب أن يكون الفيديو MP4.') : t('The document must be a PDF.', 'يجب أن يكون المستند PDF.');
  }
  if (file.size > HEADER_FILE_LIMITS[kind]) {
    const mb = HEADER_FILE_LIMITS[kind] / 1024 / 1024;
    return t(`Meta takes up to ${mb} MB for this kind of file. Choose a smaller copy.`, `تقبل ميتا لهذا النوع من الملفات حتى ${mb} ميجابايت. اختر نسخة أصغر.`);
  }
  return null;
}

/** What a header of this kind takes. */
export function headerFileHint(kind: FileKind, ar: boolean, everyMessage = true): string {
  const mb = HEADER_FILE_LIMITS[kind] / 1024 / 1024;
  const types = kind === 'IMAGE' ? 'JPEG / PNG' : kind === 'VIDEO' ? 'MP4' : 'PDF';
  const sent = everyMessage ? (ar ? ' · يُرسل مع كل رسالة' : ' · sent with every message') : '';
  return ar ? `${types} · حتى ${mb} ميجابايت${sent}` : `${types} · up to ${mb} MB${sent}`;
}

export default function TemplateEditor({ ar, draft, setDraft, accounts, line, busy, problem, fileProblem, usesNote, upload, onSubmit, onCancel, onFileProblem }: {
  ar: boolean;
  draft: Draft;
  setDraft: (draft: Draft) => void;
  accounts: OfficialLine[];
  line: OfficialLine | undefined;
  busy: boolean;
  /** Why it cannot go to Meta yet; shown under the send button. */
  problem: string | null;
  onSubmit: () => void;
  onCancel: () => void;
  onFileProblem: (message: string | null) => void;
  /** A refused file, said beside the file box as well as under the send button (review M3). */
  fileProblem?: string | null;
  /** While editing: the broadcasts and flows that send this template (TemplateUsesNote). */
  usesNote?: ReactNode;
  /** The chosen header file's upload, when sent: progress, or a failure with a retry (HeaderUpload). */
  upload?: ReactNode;
}) {
  const t = (en: string, arText: string) => (ar ? arText : en);
  const editing = draft.templateId !== null;
  const approved = draft.status === 'APPROVED';
  const auth = draft.category === 'AUTHENTICATION';
  const set = (patch: Partial<Draft>) => setDraft({ ...draft, ...patch });
  const params = variableCount(draft.body);
  const room = buttonRoom(draft);
  const setButton = (index: number, patch: Partial<DraftButton>) => set({ buttons: draft.buttons.map((b, i) => (i === index ? { ...b, ...patch } : b)) });
  const addButton = (kind: ButtonKind) => set({ buttons: [...draft.buttons, { kind, text: '', value: '', example: '' }] });
  const kinds: Array<{ value: TemplateKind; label: string }> = [
    { value: 'UTILITY', label: t('Service', 'خدمة') },
    { value: 'MARKETING', label: t('Marketing', 'تسويق') },
    { value: 'AUTHENTICATION', label: t('Verification code', 'رمز تحقق') },
  ];
  const headers: Array<{ value: HeaderKind; label: string }> = [
    { value: 'NONE', label: t('None', 'بلا عنوان') }, { value: 'TEXT', label: t('Text', 'نص') },
    { value: 'IMAGE', label: t('Picture', 'صورة') }, { value: 'VIDEO', label: t('Video', 'فيديو') }, { value: 'DOCUMENT', label: t('Document', 'مستند') },
  ];
  const buttonName: Record<ButtonKind, string> = {
    QUICK_REPLY: t('Reply button', 'زر رد'), URL: t('Link button', 'زر رابط'), PHONE_NUMBER: t('Call button', 'زر اتصال'), COPY_CODE: t('Offer code button', 'زر رمز العرض'),
  };
  const noRoom = t("Meta's limit for this kind of button is reached.", 'وصلت إلى حد ميتا لهذا النوع من الأزرار.');

  const chooseFile = (files: File[]) => {
    const file = files[0];
    if (!file || draft.header === 'NONE' || draft.header === 'TEXT') return;
    const refused = headerFileProblem(draft.header, file, ar);
    onFileProblem(refused);
    if (!refused) set({ headerFile: { file, type: file.type, name: file.name, size: file.size } });
  };

  const sendLabel = editing ? t('Send changes for review', 'إرسال التعديل للمراجعة') : t('Send for review', 'إرسال للمراجعة');
  const preview = templateMessage(draftComponents(draft) as CloudTemplate['components']);
  if (auth) preview.message.body = draft.language.startsWith('ar') ? '{{1}} هو رمز التحقق الخاص بك.' : '{{1}} is your verification code.';

  return (
    <div className="wa-tpl" data-editing={editing ? 'yes' : 'no'}>
      <div className="wa-tpl__form">
        {editing && usesNote}
        <div className="wa-tpl__grid">
          {editing ? (
            <TextField label={t('Account', 'الحساب')} value={accounts.find((a) => a.waba_id === draft.wabaId)?.verified_name ?? draft.wabaId} disabled onChange={() => undefined}
              hint={t('A template stays on its account.', 'يبقى القالب على حسابه.')} />
          ) : accounts.length > 7 ? (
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
          <TextField label={t('Name for Meta', 'الاسم لدى ميتا')} required dir="ltr" value={draft.name} disabled={editing}
            hint={editing ? t('Meta keeps the name.', 'تحتفظ ميتا بالاسم.') : <bdi dir="ltr">a-z 0-9 _</bdi>}
            onChange={(value) => set({ name: value.toLowerCase().replace(/[^a-z0-9_]/g, '_').slice(0, LIMITS.name) })} />
          <Captioned caption={t('Kind', 'النوع')}>
            <ChoiceButtons label={t('Kind', 'النوع')} value={draft.category}
              options={kinds.map((k) => ({ ...k, disabled: editing && (approved || (k.value === 'AUTHENTICATION') !== auth) }))}
              onChange={(category) => set({ category: category as TemplateKind, buttons: category === 'MARKETING' ? draft.buttons : draft.buttons.filter((b) => b.kind !== 'COPY_CODE') })} />
          </Captioned>
          <SelectField label={t('Language', 'اللغة')} value={draft.language} disabled={editing}
            options={LANGUAGES.map((l) => ({ value: l.code, label: ar ? l.ar : l.en }))}
            onChange={(language) => set({ language })} />
        </div>
        {editing && approved && <p className="wa-card__line">{t('Meta takes an approved template back for review; it can be edited once a day and 10 times a month, and keeps its kind.',
          'تعيد ميتا مراجعة القالب المعتمد بعد تعديله؛ يمكن تعديله مرة في اليوم و10 مرات في الشهر، ويبقى نوعه كما هو.')}</p>}

        {auth ? (
          <>
            <p className="wa-card__line">{t('Meta writes this message itself, in the chosen language: «{{1}} is your verification code.» Your system sends the code.',
              'تكتب ميتا هذه الرسالة بنفسها باللغة المختارة: «{{1}} هو رمز التحقق الخاص بك.» ويرسل نظامك الرمز.')}</p>
            <div className="wa-tpl__grid">
              <Captioned caption={t('Safety note', 'تنبيه الأمان')}>
                <ChoiceButtons label={t('Safety note', 'تنبيه الأمان')} value={draft.securityNote ? 'yes' : 'no'}
                  options={[{ value: 'yes', label: t('Add «Do not share this code»', 'أضف «لا تشارك هذا الرمز»') }, { value: 'no', label: t('Without it', 'بدونه') }]}
                  onChange={(value) => set({ securityNote: value === 'yes' })} />
              </Captioned>
              <TextField label={t('The code lasts (minutes)', 'مدة صلاحية الرمز (بالدقائق)')} optional inputMode="numeric" dir="ltr" value={draft.expiryMinutes}
                hint={t('1 to 90; shown under the message', 'من 1 إلى 90، وتظهر تحت الرسالة')} onChange={(value) => set({ expiryMinutes: value.replace(/[^\d]/g, '').slice(0, 2) })} />
              <TextField label={t('Copy button words', 'نص زر النسخ')} optional maxLength={LIMITS.buttonText} value={draft.copyText}
                hint={t('Meta writes «Copy code» if left empty', 'تكتب ميتا «نسخ الرمز» إن تُرك فارغاً')} onChange={(copyText) => set({ copyText })} />
            </div>
          </>
        ) : (
          <>
            <Captioned caption={t('Header', 'العنوان')}>
              <ChoiceButtons label={t('Header', 'العنوان')} value={draft.header} options={headers}
                onChange={(header) => { onFileProblem(null); set({ header: header as HeaderKind, headerFile: null }); }} />
            </Captioned>
            {draft.header === 'TEXT' && (
              <div className="wa-tpl__grid">
                <TextField label={t('Header text', 'نص العنوان')} required maxLength={LIMITS.headerText} value={draft.headerText}
                  hint={t('Up to 60 characters; one value {{1}} at most', 'حتى 60 حرفاً، وقيمة واحدة {{1}} على الأكثر')} onChange={(headerText) => set({ headerText })} />
                {variableCount(draft.headerText) > 0 && <TextField label={t('Example for the header {{1}}', 'مثال لقيمة العنوان {{1}}')} required value={draft.headerExample} onChange={(headerExample) => set({ headerExample })} />}
              </div>
            )}
            {(draft.header === 'IMAGE' || draft.header === 'VIDEO' || draft.header === 'DOCUMENT') && (
              <div className="wa-tpl__file">
                {draft.headerFile
                  ? <p className="wa-card__line" role="status">{t('Chosen', 'الملف المختار')}: <bdi>{draft.headerFile.name}</bdi> · {ltr(`${(draft.headerFile.size / 1024 / 1024).toFixed(1)} MB`)}</p>
                  : keptFileFits(draft) && <p className="wa-card__line" role="status">{t('The kept file stays unless you choose another.', 'يبقى الملف الحالي ما لم تختر غيره.')}</p>}
                <FileAdder multiple={false} accept={ACCEPT[draft.header]} label={t('Header file', 'ملف العنوان')}
                  hint={headerFileHint(draft.header, ar)}
                  onAdd={chooseFile} />
                {upload}
                {fileProblem && <p className="wa-card__line wa-tpl__problem" role="alert">{fileProblem}</p>}
              </div>
            )}
            <TextField label={t('Message', 'الرسالة')} required textarea rows={4} maxLength={LIMITS.body} value={draft.body}
              hint={t('{{1}}, {{2}} for values that change; not at the very start or end', '{{1}} و{{2}} للقيم المتغيرة، لا في أول الرسالة ولا في آخرها')}
              onChange={(body) => set({ body })} />
            {params > 0 && (
              <div className="wa-tpl__grid wa-tpl__grid--3">
                {Array.from({ length: params }, (_, i) => (
                  <TextField key={i} required label={t(`Example for {{${i + 1}}}`, `مثال لـ {{${i + 1}}}`)} value={draft.examples[i] ?? ''}
                    onChange={(value) => { const examples = [...draft.examples]; examples[i] = value; set({ examples }); }} />
                ))}
              </div>
            )}
            <TextField label={t('Footer', 'التذييل')} optional maxLength={LIMITS.footer} value={draft.footer} onChange={(footer) => set({ footer })} />

            <div className="wa-tpl__buttons" role="group" aria-label={t('Buttons', 'الأزرار')}>
              <p className="wa-tpl__head">{t('Buttons', 'الأزرار')} <span className="wa-card__line">{t('up to 10', 'حتى 10')}</span></p>
              {draft.buttons.map((b, i) => (
                <div key={i} className="wa-tpl__button" data-kind={b.kind}>
                  <span className="wa-tpl__button-kind">{buttonName[b.kind]}</span>
                  {b.kind !== 'COPY_CODE' && <TextField label={t('Button words', 'نص الزر')} required maxLength={LIMITS.buttonText} value={b.text} onChange={(text) => setButton(i, { text })} />}
                  {b.kind === 'URL' && <TextField label={t('Address', 'الرابط')} required dir="ltr" type="url" maxLength={LIMITS.url} value={b.value}
                    hint={t('May end in {{1}} for a part that changes', 'يجوز أن ينتهي بـ {{1}} لجزء متغير')} onChange={(value) => setButton(i, { value })} />}
                  {b.kind === 'URL' && /\{\{\s*1\s*\}\}\s*$/.test(b.value) && <TextField label={t('Example ending', 'مثال لنهاية الرابط')} required dir="ltr" value={b.example} onChange={(example) => setButton(i, { example })} />}
                  {b.kind === 'PHONE_NUMBER' && <TextField label={t('Number', 'الرقم')} required dir="ltr" type="tel" inputMode="tel" maxLength={LIMITS.phone} value={b.value}
                    hint={t('With the country code', 'مع مفتاح الدولة')} onChange={(value) => setButton(i, { value })} />}
                  {b.kind === 'COPY_CODE' && <TextField label={t('Example code', 'مثال للرمز')} required dir="ltr" maxLength={LIMITS.code} value={b.value}
                    hint={t('Each message carries its own code', 'تحمل كل رسالة رمزها')} onChange={(value) => setButton(i, { value: value.replace(/[^A-Za-z0-9]/g, '') })} />}
                  <Button tone="quiet" icon={<X />} aria-label={t(`Remove ${buttonName[b.kind]}`, `إزالة ${buttonName[b.kind]}`)} onClick={() => set({ buttons: draft.buttons.filter((_, j) => j !== i) })}>{t('Remove', 'إزالة')}</Button>
                </div>
              ))}
              <div className="wa-tpl__add">
                <Button tone="secondary" icon={<MessageSquareReply />} disabledReason={room.QUICK_REPLY ? undefined : noRoom} onClick={() => addButton('QUICK_REPLY')}>{buttonName.QUICK_REPLY}</Button>
                <Button tone="secondary" icon={<Link2 />} disabledReason={room.URL ? undefined : t('Meta allows two link buttons.', 'تسمح ميتا بزرّي رابط فقط.')} onClick={() => addButton('URL')}>{buttonName.URL}</Button>
                <Button tone="secondary" icon={<Phone />} disabledReason={room.PHONE_NUMBER ? undefined : t('Meta allows one call button.', 'تسمح ميتا بزر اتصال واحد.')} onClick={() => addButton('PHONE_NUMBER')}>{buttonName.PHONE_NUMBER}</Button>
                <Button tone="secondary" icon={<Ticket />}
                  disabledReason={draft.category !== 'MARKETING' ? t('Offer codes are for marketing templates.', 'رمز العرض لقوالب التسويق فقط.') : room.COPY_CODE ? undefined : t('Meta allows one offer code.', 'تسمح ميتا برمز عرض واحد.')}
                  onClick={() => addButton('COPY_CODE')}>{buttonName.COPY_CODE}</Button>
              </div>
            </div>
          </>
        )}

        <div className="wa-tpl__actions">
          <Button busy={busy} icon={editing ? <Send /> : <Plus />} disabledReason={problem ?? undefined} onClick={onSubmit}>{sendLabel}</Button>
          <Button tone="secondary" onClick={onCancel}>{t('Cancel', 'إلغاء')}</Button>
        </div>
      </div>
      <div className="wa-tpl__preview">
        <TemplatePhone {...preview} rtl={isRtl(draft.language)} line={line} fallbackName={t('Your company', 'شركتك')}
          label={t('How the customer sees it', 'كما يراه العميل')} emptyText={isRtl(draft.language) ? 'تظهر رسالتك هنا.' : 'Your message shows here.'} />
      </div>
    </div>
  );
}
