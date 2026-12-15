import { useState } from 'react';
import { PhoneField, TextField, phoneIsComplete } from '@/components/ui/standard/Field';
import { Overlay } from '@/components/ui/standard/Overlay';
import { SelectField } from '@/components/ui/standard/SelectField';
import { useStandardLanguage } from '@/components/ui/standard/language';
import { normalizePhone } from '@/lib/phone';
import type { ThreadDetail } from '@/lib/marketingEngagement/api';
import { personName, reasonText } from '@/lib/marketingEngagement/words';
import { useStudio } from '../StudioWorkspace';
import { useEngagementApi } from './shared';

/**
 * Sends the person behind a comment or a message to Sales as a client (docs/marketing/engagement.md). Sales calls, so a
 * mobile number is needed: the one they wrote in the conversation is filled in, else the person asks for it first. The
 * Sales intake finds an existing client by the number and records the contact in their file instead of adding a second.
 */
export function SendToSalesSheet({ thread, onClose, onSent }: { thread: ThreadDetail; onClose: () => void; onSent: () => Promise<void> }) {
  const language = useStandardLanguage();
  const text = (ar: string, en: string) => (language === 'ar' ? ar : en);
  const s = useStudio();
  const api = useEngagementApi();
  const [phone, setPhone] = useState(() => (thread.phone_hint ? normalizePhone(thread.phone_hint) ?? '' : ''));
  const [name, setName] = useState(thread.person_name ?? '');
  const [project, setProject] = useState(thread.project?.id ?? '');
  const [note, setNote] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [done, setDone] = useState<{ existing: boolean; caller: string } | null>(null);
  const ready = phoneIsComplete(phone);

  const send = async () => {
    setBusy(true); setError('');
    try {
      const result = await api.toSales({ thread_id: thread.id, phone, name: name.trim() || null, project_id: project || null, note: note.trim() || null });
      setDone({ existing: result.existing, caller: personName(result.caller, language) || '' });
    } catch (e) {
      setError(reasonText(e, language));
    } finally { setBusy(false); }
  };

  if (done) {
    return (
      <Overlay open onClose={() => void onSent()} title={text('أُرسل إلى المبيعات', 'Sent to Sales')}
        primary={{ label: text('العودة إلى المحادثة', 'Back to the conversation'), onClick: onSent }}>
        <p className="eng-line">{done.existing
          ? text(`${name || 'هذا الشخص'} عميل لدى المبيعات بهذا الرقم من قبل، فسجّلنا هذا التواصل في ملفه ولم نضف عميلًا جديدًا.`,
            `${name || 'This person'} is already a Sales client with this number, so we recorded this contact in their file instead of adding a new client.`)
          : text(`أضفنا ${name || 'هذا الشخص'} عميلًا جديدًا لدى المبيعات، وأُنشئت له مكالمة أولى كما لأي عميل جديد.`,
            `We added ${name || 'this person'} to Sales as a new client, with a first call to make like any new client.`)}
          {' '}{done.caller ? text(`يتصل به ${done.caller}.`, `${done.caller} will call.`) : text('يتولى فريق المبيعات الاتصال به.', 'The Sales team will call.')}</p>
      </Overlay>
    );
  }

  const listed = s.data.projects.map((p) => ({ value: p.id, label: p.project_name }));
  // The post's own project may not be in the loaded list (another client's view, or an archived project): keep it by name.
  if (thread.project && !listed.some((o) => o.value === thread.project!.id)) listed.unshift({ value: thread.project.id, label: thread.project.name ?? text('المشروع المرتبط بالمنشور', "The post's project") });
  const projectOptions = [{ value: '', label: text('بلا مشروع', 'No project') }, ...listed];
  return (
    <Overlay open onClose={onClose} title={text('إرسال إلى المبيعات', 'Send to Sales')}
      primary={{ label: text('إرسال إلى المبيعات', 'Send to Sales'), onClick: send, busy,
        disabledReason: ready ? undefined : text('اكتب رقم جوال ليتصل به فريق المبيعات.', 'Write a mobile number so the sales team can call.') }}
      secondary={{ label: text('إلغاء', 'Cancel'), onClick: onClose }}>
      <div className="eng-sheet">
        {error && <p className="eng-reason" role="alert">{error}</p>}
        <p className="eng-line">{thread.phone_hint
          ? text('وجدنا هذا الرقم في كلامه، فتأكد منه قبل الإرسال.', 'We found this number in what they wrote; check it before sending.')
          : text('لم يكتب رقمًا في المحادثة. اطلبه منه في الرد، ثم اكتبه هنا.', 'They did not write a number in the conversation. Ask for it in your reply, then write it here.')}</p>
        <div className="eng-form">
          <PhoneField label={text('رقم الجوال', 'Mobile number')} required value={phone} onChange={setPhone} />
          <TextField label={text('الاسم', 'Name')} value={name} onChange={setName} optional />
          <SelectField label={text('المشروع الذي يسأل عنه', 'Project they ask about')} value={project} options={projectOptions} onChange={setProject} />
        </div>
        <TextField textarea rows={3} label={text('ملاحظة لفريق المبيعات', 'Note for the sales team')} value={note} onChange={setNote} optional maxLength={1000}
          hint={text('تُحفظ في سجل وصوله إلى المبيعات، مع المنصة ورابط المنشور.', 'Kept in the record of how they reached Sales, with the platform and the link to the post.')} />
      </div>
    </Overlay>
  );
}
