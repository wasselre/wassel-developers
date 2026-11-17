import { useState, type FormEvent, type ReactNode } from 'react';
import type { HqSource } from '../../data/hq';
import { defaultFields, loadJobs, saveJob, loadApplications, saveApplication, type Job, type JobField, type Application } from '../../data/jobs';
import { useHqText } from '../../hqI18n';
import { useCan } from './access';
import { HqLink, type HqRoute, type Navigate } from './routes';
import { Choices, Loaded, PageTitle, card, mainButton, outlineButton, quietButton, dangerStyle, useLoad } from './ui';
const input = 'block w-full rounded-xl border border-brand-earth/30 bg-white px-3 py-3 text-base text-brand-shade focus:outline-2 focus:outline-brand-earth';
function Field({ label, children }: {
    label: string;
    children: ReactNode;
}) { return <label className="block space-y-2 text-base font-bold text-brand-earth"><span>{label}</span>{children}</label>; }
function useText() { const { language } = useHqText(); return (ar: string, en: string) => language === 'ar' ? ar : en; }
export default function JobsPage({ source, route, navigate }: {
    source: HqSource;
    route: HqRoute;
    navigate: Navigate;
}) {
    const T = useText();
    const [state, reload] = useLoad(() => loadJobs(source), [source]);
    const manage = useCan('hq.jobs.manage');
    const viewApplications = useCan('hq.applications.view');
    return <><PageTitle title={T('الوظائف', 'Jobs')} hint={T('انشر الفرص وتابع طلبات التوظيف ومرفقاتها الخاصة.', 'Publish opportunities and manage applications and private attachments.')} actions={<button className={quietButton} onClick={reload}>{T('تحديث', 'Refresh')}</button>}/>
 <Loaded state={state} onRetry={reload}>{jobs => {
            if (route.name === 'applications')
                return <Applications source={source} job={jobs.find(j => j.id === route.id)} id={route.id} applicationId={route.applicationId} navigate={navigate}/>;
            if (route.name === 'job') {
                const job = route.id === 'new' ? undefined : jobs.find(j => j.id === route.id);
                if (route.id !== 'new' && !job)
                    return <p role="alert">{T('الوظيفة غير موجودة', 'Job not found')}</p>;
                return manage ? <JobEditor source={source} original={job} navigate={navigate}/> : <p role="alert">{T('لا تملك صلاحية إدارة الوظائف', 'You do not have permission to manage jobs')}</p>;
            }
            return <div className="mt-6 space-y-4">{manage && <HqLink to={{ name: 'job', id: 'new' }} navigate={navigate} className={mainButton}>{T('وظيفة جديدة', 'New job')}</HqLink>}{!jobs.length && <p className={`${card} p-6`}>{T('لا توجد وظائف بعد.', 'No jobs yet.')}</p>}{jobs.map(job => <article key={job.id} className={`${card} space-y-3 p-5`}><h2 className="text-xl font-bold">{T(job.title_ar, job.title_en)}</h2><p>{T(job.status === 'published' ? 'منشورة' : job.status === 'closed' ? 'مغلقة' : 'مسودة', job.status)}</p><div className="flex flex-wrap gap-2">{manage && <HqLink className={outlineButton} navigate={navigate} to={{ name: 'job', id: job.id! }}>{T('تعديل', 'Edit')}</HqLink>}{viewApplications && <HqLink className={outlineButton} navigate={navigate} to={{ name: 'applications', id: job.id! }}>{T('طلبات التوظيف', 'Applications')}</HqLink>}{job.published_at && <a className={quietButton} target="_blank" rel="noreferrer" href={`https://wassel.re/jobs/${job.slug}`}>{T('الرابط العام ومشاركة الوظيفة', 'Public job and sharing')}</a>}</div></article>)}</div>;
        }}</Loaded></>;
}
function JobEditor({ source, original, navigate }: {
    source: HqSource;
    original?: Job;
    navigate: Navigate;
}) {
    const T = useText();
    const [job, setJob] = useState<Job>(original ?? { slug: '', title_ar: '', title_en: '', body_ar: '', body_en: '', fields: defaultFields.map(f => ({ ...f })), status: 'draft' });
    const [busy, setBusy] = useState(false);
    const [error, setError] = useState('');
    const [saved, setSaved] = useState(false);
    const change = (key: keyof Job, value: unknown) => setJob(j => ({ ...j, [key]: value }));
    const editField = (index: number, patch: Partial<JobField>) => change('fields', job.fields.map((f, i) => i === index ? { ...f, ...patch } : f));
    async function submit(e: FormEvent) { e.preventDefault(); setError(''); setSaved(false); if (job.fields.filter(f => f.type === 'file').length > 3 || job.fields.some(f => f.type === 'file' && !f.extensions?.length)) {
        setError(T('اختر نوعًا واحدًا على الأقل لكل مرفق، وبحد أقصى 3 حقول رفع.', 'Choose at least one accepted type per upload field, with at most 3 upload fields.'));
        return;
    } setBusy(true); try {
        const saved = await saveJob(source, job);
        navigate({ name: 'job', id: saved.id! });
        setJob(saved);
        setSaved(true);
    }
    catch (error) {
        const code = (error as {
            code?: string;
        }).code;
        setError(code === 'version_conflict' ? T('عدّل شخص آخر هذه الوظيفة. احتفظ بنصك ثم أعد فتح الوظيفة لتحميل آخر نسخة.', 'Someone else changed this job. Keep your text, then reopen the job to load the latest version.') : T('تعذّر الحفظ. راجع البيانات والصلاحيات ثم حاول مجددًا.', 'Could not save. Check the fields and your permissions, then retry.'));
    }
    finally {
        setBusy(false);
    } }
    return <form className="mt-6 space-y-6" onSubmit={submit}><HqLink className={quietButton} navigate={navigate} to={{ name: 'jobs' }}>{T('العودة إلى الوظائف', 'Back to jobs')}</HqLink>
 <fieldset disabled={busy} className={`${card} space-y-5 p-5`}><legend className="px-2 text-xl font-bold">{T('تفاصيل الوظيفة', 'Job details')}</legend>
 <Field label={T('الرابط الدائم (حروف إنجليزية صغيرة وأرقام وشرطات)', 'Permanent URL (lowercase letters, numbers and hyphens)')}><input className={input} dir="ltr" required maxLength={100} pattern="[a-z0-9]+(-[a-z0-9]+)*" value={job.slug} readOnly={Boolean(job.published_at)} onChange={e => change('slug', e.target.value)}/></Field>
 <div className="grid gap-5 md:grid-cols-2">{(['ar', 'en'] as const).map(lang => <div key={lang} className="space-y-5" dir={lang === 'ar' ? 'rtl' : 'ltr'}><Field label={lang === 'ar' ? 'المسمى بالعربية' : 'English title'}><input className={input} required minLength={2} maxLength={200} value={job[`title_${lang}`]} onChange={e => change(`title_${lang}`, e.target.value)}/></Field><Field label={lang === 'ar' ? 'الوصف بالعربية' : 'English description'}><textarea className={input} required minLength={20} maxLength={20000} rows={16} value={job[`body_${lang}`]} onChange={e => change(`body_${lang}`, e.target.value)}/></Field></div>)}</div>
 <Choices label={T('حالة النشر', 'Publication status')} value={job.status} disabled={busy} onChange={value => change('status', value)} options={[...(!job.published_at ? [{ value: 'draft', label: T('مسودة — غير ظاهرة للعامة', 'Draft — hidden from the public') }] : []), { value: 'published', label: T('منشورة — تقبل الطلبات', 'Published — accepting applications') }, ...(job.published_at ? [{ value: 'closed', label: T('مغلقة — لا تقبل طلبات جديدة', 'Closed — no new applications') }] : [])]}/></fieldset>
 <section className={`${card} space-y-5 p-5`}><h2 className="text-xl font-bold">{T('نموذج التقديم', 'Application form')}</h2><p>{T('الاسم والبريد والجوال والموافقة ثابتة. حد إجمالي المرفقات 3 ميجابايت، وحتى 3 ملفات. الأنواع المدعومة: PDF وDOCX والصور وملفات الصوت الموضحة لكل حقل.', 'Name, email, phone and consent are included. Up to 3 files, 3 MB combined. Supported types: PDF, DOCX, images and the audio types chosen for each field.')}</p>
 {job.fields.map((f, index) => <fieldset disabled={busy} key={f.id} className="space-y-3 rounded-xl border border-brand-earth/20 p-4"><legend className="px-2 font-bold">{T('السؤال', 'Question')} {index + 1}</legend><div className="grid gap-3 md:grid-cols-2"><Field label="السؤال بالعربية"><input className={input} dir="rtl" required minLength={2} maxLength={160} value={f.label_ar} onChange={e => editField(index, { label_ar: e.target.value })}/></Field><Field label="English question"><input className={input} dir="ltr" required minLength={2} maxLength={160} value={f.label_en} onChange={e => editField(index, { label_en: e.target.value })}/></Field></div><Choices label={T('نوع الإجابة', 'Answer type')} value={f.type} disabled={busy} onChange={value => editField(index, { type: value as JobField['type'], ...(value === 'file' ? { extensions: ['pdf'], max_bytes: 3145728 } : {}) })} options={[{ value: 'text', label: T('نص قصير', 'Short text') }, { value: 'textarea', label: T('نص طويل', 'Long text') }, { value: 'file', label: T('رفع ملف', 'File upload') }]}/><label className="flex min-h-11 items-center gap-3"><input type="checkbox" checked={f.required} onChange={e => editField(index, { required: e.target.checked })}/>{T('مطلوب', 'Required')}</label>
 {f.type === 'file' && <><p>{T('الأنواع المقبولة', 'Accepted types')}</p><div className="flex flex-wrap gap-4">{['pdf', 'docx', 'png', 'jpg', 'mp3', 'm4a', 'wav', 'ogg', 'webm'].map(ext => <label key={ext} className="flex min-h-11 items-center gap-2"><input type="checkbox" checked={f.extensions?.includes(ext) ?? false} onChange={e => editField(index, { extensions: e.target.checked ? [...(f.extensions ?? []), ext] : (f.extensions ?? []).filter(x => x !== ext) })}/>{ext.toUpperCase()}</label>)}</div><Choices label={T('الحد لكل ملف', 'Per-file limit')} value={String(f.max_bytes)} disabled={busy} onChange={value => editField(index, { max_bytes: Number(value) })} options={[1, 2, 3].map(mb => ({ value: String(mb * 1048576), label: mb + ' MB' }))}/></>}
 <button type="button" className={quietButton} onClick={() => change('fields', job.fields.filter((_, i) => i !== index))}>{T('حذف السؤال', 'Remove question')}</button></fieldset>)}
 <button type="button" disabled={busy || job.fields.length >= 15} className={outlineButton} onClick={() => change('fields', [...job.fields, { id: 'q_' + crypto.randomUUID().replaceAll('-', '').slice(0, 12), type: 'textarea', label_ar: '', label_en: '', required: false }])}>{T('إضافة سؤال', 'Add question')}</button></section>
 {saved && <p role="status" className="rounded-xl bg-brand-sand p-4">{T('تم حفظ التغييرات.', 'Changes saved.')}</p>}{job.published_at && <a className={quietButton} href={'https://wassel.re/jobs/' + job.slug} target="_blank" rel="noreferrer">{T('فتح الرابط العام', 'Open public job')}</a>}{error && <p role="alert" className="rounded-xl p-4" style={dangerStyle}>{error}</p>}<button type="submit" disabled={busy} className={mainButton}>{busy ? T('جارٍ الحفظ…', 'Saving…') : T('حفظ التغييرات', 'Save changes')}</button></form>;
}
function Applications({ source, job, id, applicationId, navigate }: {
    source: HqSource;
    job?: Job;
    id: string;
    applicationId?: string;
    navigate: Navigate;
}) {
    const T = useText();
    const [state, reload] = useLoad(() => loadApplications(source, id), [source, id]);
    return <section className="mt-6 space-y-5"><HqLink className={quietButton} navigate={navigate} to={{ name: 'jobs' }}>{T('العودة إلى الوظائف', 'Back to jobs')}</HqLink><h2 className="text-xl font-bold">{job ? T(job.title_ar, job.title_en) : T('طلبات التوظيف', 'Applications')}</h2><Loaded state={state} onRetry={reload}>{items => { const a = items.find(x => x.id === applicationId); if (applicationId)
        return a ? <ApplicationDetail key={a.id + ':' + a.version} source={source} initial={a} onSaved={reload} navigate={navigate} jobId={id}/> : <p role="alert">{T('الطلب غير موجود', 'Application not found')}</p>; return <div className="space-y-3">{!items.length && <p>{T('لا توجد طلبات بعد.', 'No applications yet.')}</p>}{items.map(a => <article key={a.id} className={`${card} p-5`}><HqLink navigate={navigate} to={{ name: 'applications', id, applicationId: a.id }} className="text-lg font-bold underline">#{a.number} · {a.name}</HqLink><p dir="ltr" className="mt-2 text-start">{a.email}</p><p>{new Date(a.received_at).toLocaleString()} · {statusText(a.status, T)}</p></article>)}</div>; }}</Loaded></section>;
}
const statuses = ['new', 'reviewing', 'interview', 'offered', 'hired', 'rejected', 'withdrawn'];
function statusText(s: string, T: (ar: string, en: string) => string) { return T(({ new: 'جديد', reviewing: 'قيد المراجعة', interview: 'مقابلة', offered: 'عرض وظيفي', hired: 'تم التوظيف', rejected: 'غير مناسب', withdrawn: 'منسحب' } as Record<string, string>)[s] ?? s, s); }
function ApplicationDetail({ source, initial, onSaved, navigate, jobId }: {
    source: HqSource;
    initial: Application;
    onSaved: () => void;
    navigate: Navigate;
    jobId: string;
}) {
    const T = useText();
    const [a, setA] = useState(initial);
    const [busy, setBusy] = useState(false);
    const [error, setError] = useState('');
    const manage = useCan('hq.applications.manage');
    async function download(path: string, name: string) { setError(''); try {
        if (!source.storage)
            throw new Error();
        const result = await source.storage.from('hq-applications').download(path);
        if (result.error || !result.data)
            throw new Error();
        const url = URL.createObjectURL(result.data);
        const link = document.createElement('a');
        link.href = url;
        link.download = name;
        link.click();
        setTimeout(() => URL.revokeObjectURL(url), 60000);
    }
    catch {
        setError(T('تعذّر تنزيل المرفق. تحقق من صلاحياتك وحاول مجددًا.', 'Could not download the attachment. Check your permissions and retry.'));
    } }
    async function save(e: FormEvent) { e.preventDefault(); setBusy(true); setError(''); try {
        await saveApplication(source, a);
        onSaved();
    }
    catch {
        setError(T('تعذّر الحفظ أو تغيّر الطلب. احتفظ بملاحظتك وحدّث الصفحة ثم حاول مجددًا.', 'Could not save, or the application changed. Keep your note, refresh and retry.'));
    }
    finally {
        setBusy(false);
    } }
    return <article className={`${card} space-y-5 p-5`}><HqLink className={quietButton} navigate={navigate} to={{ name: 'applications', id: jobId }}>{T('العودة إلى الطلبات', 'Back to applications')}</HqLink><h3 className="text-xl font-bold">#{a.number} · {a.name}</h3><p><a className="underline" href={`mailto:${a.email}`}>{a.email}</a> · <a className="underline" dir="ltr" href={`tel:${a.phone}`}>{a.phone}</a></p><p>{T('تاريخ التقديم والموافقة على معالجة بيانات التوظيف:', 'Application and recruiting-data consent received:')} {new Date(a.received_at).toLocaleString()}</p>{a.job_snapshot.fields.map(f => <section key={f.id} className="space-y-2 border-t border-brand-earth/15 pt-4"><h4 className="font-bold">{T(f.label_ar, f.label_en)}</h4>{f.type === 'file' ? a.files.filter(file => file.field_id === f.id).map(file => <button key={file.path} className={`${outlineButton} break-all`} onClick={() => void download(file.path, file.name)}>{file.name} · {(file.size / 1048576).toFixed(2)} MB</button>) : <p className="whitespace-pre-wrap break-words">{a.answers[f.id] || T('لم تُقدّم إجابة', 'No answer supplied')}</p>}</section>)}<details><summary className="cursor-pointer font-bold">{T('الوصف وقت التقديم', 'Job description at application time')}</summary><p className="mt-3 whitespace-pre-wrap">{T(a.job_snapshot.body_ar, a.job_snapshot.body_en)}</p></details>
 {manage && <form onSubmit={save} className="space-y-4"><Choices label={T('الحالة', 'Status')} value={a.status} disabled={busy} onChange={value => setA({ ...a, status: value })} options={statuses.map(value => ({ value, label: statusText(value, T) }))}/><Field label={T('ملاحظات داخلية', 'Internal notes')}><textarea className={input} rows={4} maxLength={5000} value={a.note} disabled={busy} onChange={e => setA({ ...a, note: e.target.value })}/></Field><button className={mainButton} disabled={busy}>{busy ? T('جارٍ الحفظ…', 'Saving…') : T('حفظ المتابعة', 'Save follow-up')}</button></form>}{error && <p role="alert" className="rounded-xl p-4" style={dangerStyle}>{error}</p>}</article>;
}
