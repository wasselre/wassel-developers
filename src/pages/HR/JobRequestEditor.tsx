/** A job and its budget are proposed in one current-page task. No HR entries are cached on the device. */
import { useContext, useState } from 'react';
import { HrApiContext, requestKey, type Row } from '@/lib/hr/api';
import { riyadhToday } from '@/lib/hr/format';
import { StandardForm, TextField, useStandardForm } from '@/components/ui/standard/Field';
import { DecimalMoneyField } from '@/components/ui/standard/DecimalMoneyField';
import { FailureBanner, RevealedFailureBanner } from '@/components/ui/standard/FailureBanner';
import { TaskPage } from '@/components/ui/standard/TaskPage';
import { HrCalendarField, HrChoiceField, hrMay, hrRetry, useHrPageCommand, useHrPageRead } from './availabilityDesign';
import { text, useT } from './parts';
import './availabilityStandard.css';
export function JobRequestEditor({ job, canSave, onClose, onAcknowledged }: { job?: Row; canSave: () => boolean; onClose: () => void; onAcknowledged: () => void | Promise<void> }) {
  const t = useT(), api = useContext(HrApiContext), form = useStandardForm();
  const [base] = useState(() => ({ id: job?.id, version: job?.version ?? null, request_key: job ? null : requestKey() }));
  const [value, setValue] = useState(() => ({ title_ar: text(job?.title_ar), title_en: text(job?.title_en), department: text(job?.department), project_id: text((job?.project as Row | null)?.id), start_date: text(job?.start_date) || riyadhToday(), headcount: text(job?.headcount) || '1', budget: text(job?.budget), justification: text(job?.justification) }));
  const [acknowledged, setAcknowledged] = useState(false);
  const allowed = () => !acknowledged && canSave() && (hrMay('hr.jobs.request') || hrMay('hr.jobs.approve'));
  const command = useHrPageCommand(allowed), places = useHrPageRead((client) => client.places(), 'job-places', allowed());
  const set = (key: keyof typeof value, next: string) => setValue((old) => ({ ...old, [key]: next }));
  const save = async () => {
    if (!form.check() || !places.data || value.project_id && !places.data.projects.some((project) => project.id === value.project_id)) return false;
    return command.run(() => api.jobAction('save', { ...value, project_id: value.project_id || null, ...base }), async () => { setAcknowledged(true); await onAcknowledged(); });
  };
  const currentProject = job?.project as Row | null | undefined;
  const projects = places.data?.projects ?? (currentProject?.id === value.project_id ? [{ id: value.project_id, name: text(currentProject.name) }] : []);
  const projectMissing = !!places.data && !!value.project_id && !places.data.projects.some((project) => project.id === value.project_id);
  const disabled = command.busy || !allowed();
  return <TaskPage title={job ? t('تعديل الوظيفة وميزانيتها', 'Edit the job and budget') : t('اقتراح وظيفة وميزانيتها', 'Propose a job and budget')} onClose={onClose} closeBlocked={command.busy}
    primary={{ label: t('حفظ', 'Save job'), busy: command.busy, disabledReason: !allowed() ? t('لا يمكنك تعديل هذه الوظيفة الآن.', 'You cannot edit this job now.') : !places.data ? t('انتظر تحميل المشاريع، أو أعد محاولة القراءة.', 'Wait for projects to load, or retry the read.') : projectMissing ? t('اختر مشروعاً متاحاً، أو امسح الاختيار.', 'Choose an available project, or clear the selection.') : undefined, onClick: async () => { await save(); } }} secondary={{ label: t('إلغاء', 'Cancel'), onClick: onClose }}>
    <StandardForm form={form} className="hr-availability-form" onSubmit={() => { void save(); }}>
      {command.error && <RevealedFailureBanner message={command.error} attempt={command.attempt} onClose={command.closeError} onRetry={() => hrRetry(save)} />}
      {places.error && <FailureBanner message={places.error} attempt={places.attempt} onClose={places.closeError} onRetry={places.retry} />}
      <TextField label={t('المسمى بالعربية', 'Title in Arabic')} value={value.title_ar} onChange={(next) => set('title_ar', next)} disabled={disabled} />
      <TextField label={t('المسمى بالإنجليزية', 'Title in English')} value={value.title_en} onChange={(next) => set('title_en', next)} disabled={disabled} />
      <TextField label={t('القسم', 'Department')} value={value.department} onChange={(next) => set('department', next)} disabled={disabled} />
      <HrChoiceField form={form} label={t('المشروع', 'Project')} value={value.project_id} onChange={(next) => set('project_id', next)} disabled={disabled || !places.data} options={[{ value: '', label: '—' }, ...projects.map((project) => ({ value: project.id, label: project.name || t('مشروع بلا اسم', 'Unnamed project') }))]} />
      <HrCalendarField form={form} label={t('تاريخ البداية', 'Start date')} value={value.start_date} onChange={(next) => set('start_date', next)} required disabled={disabled} />
      <TextField label={t('عدد الأماكن', 'Places')} type="number" min={1} max={500} step={1} value={value.headcount} onChange={(next) => set('headcount', next)} disabled={disabled} />
      <DecimalMoneyField label={t('الميزانية السنوية (ريال)', 'Yearly budget (SAR)')} value={value.budget} onChange={(next) => set('budget', next)} required disabled={disabled} />
      <TextField label={t('المبرر', 'Why it is needed')} textarea rows={4} value={value.justification} onChange={(next) => set('justification', next)} disabled={disabled} />
    </StandardForm>
  </TaskPage>;
}
