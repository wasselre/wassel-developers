/**
 * Settings → File AI (Sales V1 S5, design standard L7): on/off and which file types are read, which
 * fields are filled and in which language, which record types are linked and how sure a match must be,
 * the categories, subjects and tags lists, and the queue and use. Every change saves on its own (L7.3);
 * a person with files.ai_settings_view only sees it, with the reason under the controls (W7).
 * The database checks the same keys (file_ai_settings_read/save, file_ai_list_save, file_ai_retry_failed).
 */
import { withRiyal } from '@/components/ui/standard/format';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Button, IconButton } from '@/components/ui/standard/Button';
import { StatusChip } from '@/components/ui/standard/Chips';
import { ChoiceButtons } from '@/components/ui/standard/ChoiceButtons';
import { FailureBanner } from '@/components/ui/standard/FailureBanner';
import { ChoiceCards, FormRow, Switch, TextField, Tick } from '@/components/ui/standard/Field';
import { icons } from '@/components/ui/standard/icons';
import { standardDirection, useStandardLanguage } from '@/components/ui/standard/language';
import { Num } from '@/components/ui/standard/Num';
import { PageTop } from '@/components/ui/standard/PageTop';
import { useNarrowScreen } from '@/components/ui/standard/responsive';
import { SearchPicker } from '@/components/ui/standard/SearchPicker';
import { FailedState, LoadingShapes, NoAccessState } from '@/components/ui/standard/States';
import { useUndoableAction } from '@/components/ui/standard/useUndoableAction';
import {
  FILE_KINDS, FILL_FIELDS, failureLine, fileAiApi, FileAiSettingsError,
  type FileAiApi, type FileAiPage, type FileKind, type FillField, type LinkTarget, type ListEntry, type SettingsPatch,
} from '@/lib/fileAi/settings';
import fileAiConfig from '../../../../config/file-ai.json';
import '@/components/ui/standard/tokens.css';
import './fileAi.css';

type Lang = 'ar' | 'en';
const T = {
  ar: {
    title: 'قراءة الملفات بالذكاء الاصطناعي', crumbSettings: 'الإعدادات',
    subtitle: 'يقرأ الذكاء الاصطناعي ما يُرفع من ملفات، ويملأ حقولها مباشرة، ويربطها بالسجلات. يمكن تعديل أي حقل بعد ذلك.',
    groups: { run: 'التشغيل', fields: 'ما يملؤه', links: 'الربط بالسجلات', lists: 'التصنيفات والوسوم', use: 'الطابور والاستهلاك' },
    on: 'قراءة الملفات المرفوعة', onHint: 'عند التشغيل يقرأ كل ملف جديد من الأنواع المختارة. لا تُقرأ الملفات القديمة دفعة واحدة.',
    notInPlan: 'قراءة الملفات ليست ضمن باقتك، فلا يُقرأ شيء مهما كان هذا الإعداد. تواصل مع وصل.',
    kinds: 'أنواع الملفات التي تُقرأ', kind: { image: 'الصور', pdf: 'ملفات PDF', document: 'Word و PowerPoint', video: 'الفيديو', audio: 'الصوت' } as Record<FileKind, string>,
    fields: 'الحقول التي يملؤها',
    field: { description: 'الوصف', title: 'العنوان (إن كان فارغاً)', primary_category: 'التصنيف الرئيسي', subjects: 'التصنيفات الفرعية', asset_nature: 'طبيعة الملف',
      acquisition_source: 'مصدر الحصول', usage_rights: 'حقوق الاستخدام', production_state: 'حالة الإنتاج', tags: 'الوسوم' } as Record<FillField, string>,
    language: 'لغة الوصف والعنوان والوسوم', ar: 'العربية', arHint: 'للفريق الذي يعمل بالعربية', en: 'الإنجليزية', enHint: 'للفريق الذي يعمل بالإنجليزية',
    link: 'ربط الملف بسجل تلقائياً', linkHint: 'يُربط الملف بسجل حين يظهر اسمه في الملف ولا يطابق الاسمَ إلا سجل واحد من نوعه. الربط الموجود لا يتغير.',
    targets: 'أنواع السجلات التي يُربط بها', noTargets: 'لم يُختر نوع بعد. اختر نوعاً ليبدأ الربط.',
    sure: 'متى يُربط', sureLevels: [['1', 'الاسم نفسه'], ['0.9', 'قريب جداً'], ['0.75', 'قريب']] as Array<[string, string]>,
    addTarget: 'إضافة نوع سجل', removeTarget: (name: string) => `إزالة ${name}`,
    categories: 'التصنيفات الرئيسية', categoriesHint: 'يختار الذكاء الاصطناعي من المفعّل فقط. حين لا يجد ما يناسب يُعلَّم اختياره «تخمين».',
    subjects: 'التصنيفات الفرعية', addName: 'الاسم بالعربية', addNameEn: 'الاسم بالإنجليزية (اختياري)',
    addCategory: 'إضافة تصنيف', addSubject: 'إضافة تصنيف فرعي', needName: 'اكتب الاسم بالعربية أولاً',
    tags: 'قائمة الوسوم', tagsHint: 'يفضّلها الذكاء الاصطناعي حين تنطبق.', tagName: 'وسم جديد', addTag: 'إضافة وسم', removeTag: (t: string) => `إزالة الوسم ${t}`,
    tagsEmpty: 'لا وسوم في القائمة. يكتب الذكاء الاصطناعي وسوماً قصيرة بنفسه.', listOnly: 'الوسوم من القائمة فقط', listOnlyHint: 'لا يضيف وسماً خارج القائمة.',
    tagRemoved: (t: string) => `أزلنا الوسم ${t}`,
    month: 'هذا الشهر', sar: 'ر.س', calls: 'عملية', read30: 'قُرئ في 30 يوماً', queued: 'في الطابور', waiting: 'منها ينتظر الميزانية', failed30: 'تعذّرت قراءته',
    months: 'الأشهر الماضية', noUse: 'لم يُستخدم بعد هذا الشهر.', paused: 'متوقف مؤقتاً',
    failures: 'ملفات تعذّرت قراءتها', noFailures: 'لا ملفات متعثرة. ستظهر هنا مع السبب إن تعذّرت قراءة ملف.',
    retry: (n: number) => `إعادة قراءة الملفات المتعثرة (${n})`, retried: (n: number) => `أعدنا ${n} ملف إلى الطابور`,
    viewOnly: 'للعرض فقط: التعديل يحتاج صلاحية «تعديل إعدادات قراءة الملفات بالذكاء الاصطناعي».',
    saved: 'تم الحفظ', saveFailed: 'لم يُحفظ التغيير. الإعدادات كما كانت.', changed: 'غيّر شخص آخر الإعدادات للتو، فحمّلنا الجديدة. أعد التغيير إن لزم.',
    method: 'طريقة القراءة', methodClassic: 'القراءة الكاملة: تُقرأ الصورة أو ملف PDF كاملاً دفعة واحدة. Word وPowerPoint يُقرآن صفحةً صفحة.',
    methodPages: 'القراءة صفحةً صفحة: نص الملف أولاً، ثم الصفحات التي لم يغطها النص فقط.',
    methodNext: 'تتغير الطريقة بعد مقارنة الطريقتين على ملفات حقيقية يوافق عليها المالك.',
    per100: (n: string) => `التكلفة التقديرية: نحو ${n}\u00a0ر.س\u061c لكل 100 ملف (من استهلاك هذا الشهر).`,
    per100None: 'تظهر التكلفة التقديرية لكل 100 ملف بعد قراءة أول الملفات هذا الشهر.',
    clientsWarn: 'الملف المربوط بعميل يظهر في ملف العميل لكل من يرى العميل.',
    loadFailed: 'تعذّر تحميل الإعدادات. لم يتغير شيء.', noAccess: 'هذه الصفحة لمن يملك صلاحية إعدادات قراءة الملفات.', grantedBy: 'مدير الإعدادات التقنية',
  },
  en: {
    title: 'File AI', crumbSettings: 'Settings',
    subtitle: 'AI reads the files you upload, fills their fields directly and links them to records. Any field can be edited afterwards.',
    groups: { run: 'On and off', fields: 'What it fills', links: 'Links to records', lists: 'Categories and tags', use: 'Queue and use' },
    on: 'Read uploaded files', onHint: 'When on, every new file of the chosen types is read. Older files are not read in bulk.',
    notInPlan: 'File reading is not in your plan, so nothing is read whatever this says. Ask Wassel.',
    kinds: 'File types read', kind: { image: 'Pictures', pdf: 'PDF files', document: 'Word and PowerPoint', video: 'Video', audio: 'Audio' } as Record<FileKind, string>,
    fields: 'Fields it fills',
    field: { description: 'Description', title: 'Title (when blank)', primary_category: 'Main category', subjects: 'Sub-categories', asset_nature: 'Nature of the file',
      acquisition_source: 'Source', usage_rights: 'Usage rights', production_state: 'Production state', tags: 'Tags' } as Record<FillField, string>,
    language: 'Language of descriptions, titles and tags', ar: 'Arabic', arHint: 'For a team that works in Arabic', en: 'English', enHint: 'For a team that works in English',
    link: 'Link files to records automatically', linkHint: 'A file is linked when a name in it matches exactly one record of that type. An existing link never changes.',
    targets: 'Record types it links to', noTargets: 'No type chosen yet. Choose one to start linking.',
    sure: 'When to link', sureLevels: [['1', 'Same name'], ['0.9', 'Very close'], ['0.75', 'Close']] as Array<[string, string]>,
    addTarget: 'Add a record type', removeTarget: (name: string) => `Remove ${name}`,
    categories: 'Main categories', categoriesHint: 'AI chooses only from those switched on. When none fits, its choice is marked "guess".',
    subjects: 'Sub-categories', addName: 'Name in Arabic', addNameEn: 'Name in English (optional)',
    addCategory: 'Add a category', addSubject: 'Add a sub-category', needName: 'Type the Arabic name first',
    tags: 'Tags list', tagsHint: 'AI prefers these when they fit.', tagName: 'New tag', addTag: 'Add tag', removeTag: (t: string) => `Remove the tag ${t}`,
    tagsEmpty: 'No tags in the list. AI writes short tags itself.', listOnly: 'Tags from the list only', listOnlyHint: 'It adds no tag outside the list.',
    tagRemoved: (t: string) => `Removed the tag ${t}`,
    month: 'This month', sar: 'SAR', calls: 'calls', read30: 'Read in 30 days', queued: 'In the queue', waiting: 'of them waiting for budget', failed30: 'Could not be read',
    months: 'Earlier months', noUse: 'Not used yet this month.', paused: 'Paused',
    failures: 'Files that could not be read', noFailures: 'No files stuck. A file that could not be read appears here with the reason.',
    retry: (n: number) => `Read the stuck files again (${n})`, retried: (n: number) => `Put ${n} files back in the queue`,
    viewOnly: 'View only: changing this needs the permission "Change file AI settings and lists".',
    saved: 'Saved', saveFailed: 'The change was not saved. The settings are as they were.', changed: 'Someone else just changed the settings, so we loaded theirs. Make your change again if needed.',
    method: 'How files are read', methodClassic: 'Whole-file reading: a picture or PDF is read whole at once. Word and PowerPoint are read page by page.',
    methodPages: 'Page-by-page reading: the file’s own text first, then only the pages the text did not cover.',
    methodNext: 'The method changes after both are compared on real files and the owner approves.',
    per100: (n: string) => `Estimated cost: about SAR\u00a0${n} per 100 files (from this month’s use).`,
    per100None: 'The estimated cost per 100 files shows once the first files are read this month.',
    clientsWarn: 'A file linked to a client shows in that client’s file to everyone who can see the client.',
    loadFailed: 'The settings could not be loaded. Nothing changed.', noAccess: 'This page is for people with the file AI settings permission.', grantedBy: 'the technical settings admin',
  },
} as const;

type Status = 'loading' | 'failed' | 'no-access' | 'ready';

export default function FileAiSettingsPage({ api = fileAiApi }: { api?: FileAiApi }) {
  const lang = useStandardLanguage() as Lang;
  const t = T[lang];
  const narrow = useNarrowScreen();
  const [status, setStatus] = useState<Status>('loading');
  const [page, setPage] = useState<FileAiPage | null>(null);
  const [loadAttempt, setLoadAttempt] = useState(0);
  const [failure, setFailure] = useState<{ message: string; attempt: number; group: string; retry?: () => Promise<void> } | null>(null);
  const [savedAt, setSavedAt] = useState<string | null>(null);
  const savedTimer = useRef<number | null>(null);
  const { run: runUndoable } = useUndoableAction();

  const load = useCallback(async () => {
    try {
      setPage(await api.read());
      setStatus('ready');
    } catch (e) {
      setStatus(e instanceof FileAiSettingsError && e.kind === 'no_access' ? 'no-access' : 'failed');
      setLoadAttempt((n) => n + 1);
      throw e;
    }
  }, [api]);
  useEffect(() => { void load().catch(() => undefined); }, [load]);

  const showSaved = (group: string) => {
    setSavedAt(group);
    if (savedTimer.current) window.clearTimeout(savedTimer.current);
    savedTimer.current = window.setTimeout(() => setSavedAt(null), 2000);
  };

  /** One change: shown at once, saved, and put back with a plain banner if the save fails (P5.3). */
  const change = useCallback(async (group: string, patch: SettingsPatch) => {
    if (!page) return;
    const before = page;
    setPage({ ...page, settings: { ...page.settings, ...patch } });
    const attemptSave = async () => {
      try {
        const { version } = await api.save(patch, before.settings.version);
        setPage((p) => (p ? { ...p, settings: { ...p.settings, ...patch, version } } : p));
        setFailure(null);
        showSaved(group);
      } catch (e) {
        setPage(before);
        if (e instanceof FileAiSettingsError && e.kind === 'changed') {
          await load().catch(() => undefined);
          setFailure((f) => ({ message: t.changed, group, attempt: (f?.attempt ?? 0) + 1 }));
          return;
        }
        setFailure((f) => ({ message: t.saveFailed, group, attempt: (f?.attempt ?? 0) + 1, retry: async () => {
          const { version } = await api.save(patch, before.settings.version);
          setPage((p) => (p ? { ...p, settings: { ...p.settings, ...patch, version } } : p));
          setFailure(null); showSaved(group);
        } }));
      }
    };
    await attemptSave();
  }, [api, load, page, t]);

  const saveEntry = useCallback(async (list: 'category' | 'subject', entry: ListEntry | null, ar: string, en: string, active: boolean) => {
    if (!page) return;
    try {
      const { value } = await api.saveListEntry(list, entry?.value ?? null, ar, en, active);
      const key = list === 'category' ? 'categories' : 'subjects';
      setPage((p) => {
        if (!p) return p;
        const rows = p[key];
        const next = rows.some((r) => r.value === value)
          ? rows.map((r) => (r.value === value ? { ...r, active, label_ar: ar || r.label_ar, label_en: en || r.label_en } : r))
          : [...rows, { value, label_ar: ar, label_en: en || ar, active }];
        return { ...p, [key]: next };
      });
      setFailure(null);
      showSaved('lists');
    } catch {
      setFailure((f) => ({ message: t.saveFailed, group: 'lists', attempt: (f?.attempt ?? 0) + 1 }));
      throw new Error('not saved');
    }
  }, [api, page, t]);

  if (status === 'loading') return <div className="file-ai" dir={standardDirection(lang)}><LoadingShapes variant="form" /></div>;
  if (status === 'no-access') return <div className="file-ai" dir={standardDirection(lang)}><NoAccessState message={t.noAccess} grantedBy={t.grantedBy} /></div>;
  if (status === 'failed' || !page) {
    return <div className="file-ai" dir={standardDirection(lang)}><FailedState message={t.loadFailed} attempt={loadAttempt} onRetry={load} /></div>;
  }

  const s = page.settings;
  const can = page.can_manage;
  // One view-only notice, at the top (UI-S7-8); the cards do not repeat it.
  const reason: string | undefined = undefined;
  const modelName = (name: string) => {
    const m = page.models.find((x) => x.name === name);
    return m ? (lang === 'ar' ? m.label_ar : m.label_en) : name;
  };
  // A failed save is said inside the group that changed, beside where «تم الحفظ» shows, with «إعادة المحاولة» (UI-S7-3).
  const savedLine = (group: string) => (
    <>
      <span className="file-ai__saved" role="status" aria-live="polite">{savedAt === group ? <>{<icons.check />} {t.saved}</> : null}</span>
      {failure?.group === group && (
        // Brought into view and focused when it appears, so on a phone it is never above the screen (UI-S7-3 recheck).
        <div className="file-ai__group-failure" key={failure.attempt} tabIndex={-1} role="group" aria-label={failure.message}
          ref={(el) => { if (el && typeof el.scrollIntoView === 'function') { el.scrollIntoView({ block: 'center', behavior: 'auto' }); el.focus({ preventScroll: true }); } }}>
          <FailureBanner message={failure.message} attempt={failure.attempt} onClose={() => setFailure(null)}
            {...(failure.retry ? { onRetry: failure.retry } : {})} />
        </div>
      )}
    </>
  );

  return (
    <div className={`file-ai${narrow ? ' file-ai--phone' : ''}`} dir={standardDirection(lang)} lang={lang}>
      <PageTop title={t.title} subtitle={t.subtitle} phone={narrow}
        breadcrumb={[{ label: t.crumbSettings, href: '/settings' }, { label: t.title }]} />
      {!can && <p className="file-ai__note">{t.viewOnly}</p>}

      <div className="file-ai__layout">
        {!narrow && (
          <nav className="file-ai__groups" aria-label={t.title}>
            <ol>
              {(Object.keys(t.groups) as Array<keyof typeof t.groups>).map((g) => (
                <li key={g}><a href={`#file-ai-${g}`}>{t.groups[g]}</a></li>
              ))}
            </ol>
          </nav>
        )}
        <div className="file-ai__body">
          <section className="file-ai__card" id="file-ai-run" aria-labelledby="file-ai-run-title">
            <div className="file-ai__card-head"><h2 id="file-ai-run-title">{t.groups.run}</h2>{savedLine('run')}</div>
            {!page.in_plan && <p className="file-ai__note">{t.notInPlan}</p>}
            <Switch label={t.on} description={t.onHint} checked={s.is_enabled} disabled={!can}
              onChange={(v) => void change('run', { is_enabled: v })} />
            <ChoiceButtons multiple label={t.kinds} value={s.read_kinds}
              options={FILE_KINDS.map((k) => ({ value: k, label: t.kind[k], disabled: !can }))}
              onChange={(v) => void change('run', { read_kinds: FILE_KINDS.filter((k) => v.includes(k)) })} />
            {reason && <p className="file-ai__reason">{reason}</p>}
          </section>

          <section className="file-ai__card" id="file-ai-fields" aria-labelledby="file-ai-fields-title">
            <div className="file-ai__card-head"><h2 id="file-ai-fields-title">{t.groups.fields}</h2>{savedLine('fields')}</div>
            <fieldset className="file-ai__ticks">
              <legend>{t.fields}</legend>
              {FILL_FIELDS.map((f) => (
                <Tick key={f} label={t.field[f]} checked={s.fill_fields.includes(f)} disabled={!can}
                  onChange={(on) => void change('fields', { fill_fields: FILL_FIELDS.filter((x) => (x === f ? on : s.fill_fields.includes(x))) })} />
              ))}
            </fieldset>
            <ChoiceCards label={t.language} value={s.output_language}
              options={[{ value: 'ar', label: t.ar, description: t.arHint, disabled: !can }, { value: 'en', label: t.en, description: t.enHint, disabled: !can }]}
              onChange={(v) => void change('fields', { output_language: v === 'en' ? 'en' : 'ar' })} />
            {reason && <p className="file-ai__reason">{reason}</p>}
          </section>

          <LinksCard t={t} lang={lang} page={page} can={can} reason={reason} modelName={modelName} savedLine={savedLine('links')}
            onChange={(patch) => void change('links', patch)} />

          <ListsCard t={t} lang={lang} page={page} can={can} reason={reason} savedLine={savedLine('lists')} saveEntry={saveEntry}
            onTags={(tags, removed) => {
              if (removed) {
                const before = s.tag_list;
                void runUndoable({ action: () => change('lists', { tag_list: tags }), undo: () => change('lists', { tag_list: before }), message: t.tagRemoved(removed) });
              } else void change('lists', { tag_list: tags });
            }}
            onListOnly={(v) => void change('lists', { tags_from_list_only: v })} />

          <UseCard t={t} lang={lang} page={page} can={can} reason={reason} api={api} onRetried={() => load().catch(() => undefined)} />
        </div>
      </div>
    </div>
  );
}

type Texts = (typeof T)[Lang];

const LINKABLE_MODELS = ['all_projects', 'our_projects', 'buildings', 'units', 'clients', 'deals', 'reservations', 'developers'];

function LinksCard({ t, lang, page, can, reason, modelName, savedLine, onChange }: {
  t: Texts; lang: Lang; page: FileAiPage; can: boolean; reason?: string; modelName: (n: string) => string; savedLine: React.ReactNode;
  onChange: (patch: SettingsPatch) => void;
}) {
  const s = page.settings;
  // The record types a file is about (BW-S7-8), whichever this company has; not every model.
  const free = page.models.filter((m) => LINKABLE_MODELS.includes(m.name) && !s.link_targets.some((x) => x.model === m.name));
  const setTargets = (targets: LinkTarget[]) => onChange({ link_targets: targets });
  const level = (c: number) => (c >= 1 ? '1' : c >= 0.9 ? '0.9' : '0.75');
  return (
    <section className="file-ai__card" id="file-ai-links" aria-labelledby="file-ai-links-title">
      <div className="file-ai__card-head"><h2 id="file-ai-links-title">{t.groups.links}</h2>{savedLine}</div>
      <Switch label={t.link} description={t.linkHint} checked={s.auto_link_enabled} disabled={!can} onChange={(v) => onChange({ auto_link_enabled: v })} />
      <h3 className="file-ai__sub">{t.targets}</h3>
      {s.link_targets.length === 0 && <p className="file-ai__quiet">{t.noTargets}</p>}
      <ul className="file-ai__targets">
        {s.link_targets.map((target) => (
          <li key={target.model} className="file-ai__target">
            <div className="file-ai__target-head">
              <span className="file-ai__target-name">{modelName(target.model)}</span>
              {target.model === 'clients' && <span className="file-ai__note">{t.clientsWarn}</span>}
              <IconButton icon={<icons.close />} label={t.removeTarget(modelName(target.model))} disabled={!can}
                onClick={() => setTargets(s.link_targets.filter((x) => x.model !== target.model))} />
            </div>
            <ChoiceButtons label={t.sure} value={level(target.min_confidence)}
              options={t.sureLevels.map(([value, label]) => ({ value, label, disabled: !can }))}
              onChange={(v) => setTargets(s.link_targets.map((x) => (x.model === target.model ? { ...x, min_confidence: Number(v) } : x)))} />
          </li>
        ))}
      </ul>
      {can && free.length > 0 && (
        <SearchPicker label={t.addTarget} value="" noRecent
          options={free.map((m) => ({ value: m.name, label: lang === 'ar' ? m.label_ar : m.label_en }))}
          onChange={(value) => setTargets([...s.link_targets, { model: value, min_confidence: 0.9 }])} />
      )}
      {reason && <p className="file-ai__reason">{reason}</p>}
    </section>
  );
}

function AddEntry({ t, list, can, onAdd }: { t: Texts; list: 'category' | 'subject'; can: boolean; onAdd: (ar: string, en: string) => Promise<void> }) {
  const [ar, setAr] = useState('');
  const [en, setEn] = useState('');
  const [busy, setBusy] = useState(false);
  if (!can) return null;
  return (
    <div className="file-ai__add">
      <FormRow>
        <TextField label={t.addName} value={ar} onChange={setAr} maxLength={80} />
        <TextField label={t.addNameEn} value={en} onChange={setEn} maxLength={80} dir="ltr" />
      </FormRow>
      <Button tone="secondary" icon={<icons.plus />} busy={busy} disabled={!ar.trim()} disabledReason={!ar.trim() ? t.needName : undefined}
        onClick={async () => {
          setBusy(true);
          try { await onAdd(ar.trim(), en.trim()); setAr(''); setEn(''); } catch { /* the banner says it */ } finally { setBusy(false); }
        }}>
        {list === 'category' ? t.addCategory : t.addSubject}
      </Button>
    </div>
  );
}

function ListsCard({ t, lang, page, can, reason, savedLine, saveEntry, onTags, onListOnly }: {
  t: Texts; lang: Lang; page: FileAiPage; can: boolean; reason?: string; savedLine: React.ReactNode;
  saveEntry: (list: 'category' | 'subject', entry: ListEntry | null, ar: string, en: string, active: boolean) => Promise<void>;
  onTags: (tags: string[], removed?: string) => void; onListOnly: (v: boolean) => void;
}) {
  const s = page.settings;
  const [tag, setTag] = useState('');
  const label = (e: ListEntry) => (lang === 'ar' ? e.label_ar : e.label_en);
  const entries = (list: 'category' | 'subject', rows: ListEntry[]) => (
    <div className="file-ai__ticks file-ai__ticks--two">
      {rows.map((e) => (
        <Tick key={e.value} label={label(e)} checked={e.active} disabled={!can}
          onChange={(on) => void saveEntry(list, e, e.label_ar, e.label_en, on).catch(() => undefined)} />
      ))}
    </div>
  );
  return (
    <section className="file-ai__card" id="file-ai-lists" aria-labelledby="file-ai-lists-title">
      <div className="file-ai__card-head"><h2 id="file-ai-lists-title">{t.groups.lists}</h2>{savedLine}</div>
      <h3 className="file-ai__sub">{t.categories}</h3>
      <p className="file-ai__quiet">{t.categoriesHint}</p>
      {entries('category', page.categories)}
      <AddEntry t={t} list="category" can={can} onAdd={(ar, en) => saveEntry('category', null, ar, en, true)} />
      <h3 className="file-ai__sub">{t.subjects}</h3>
      {entries('subject', page.subjects)}
      <AddEntry t={t} list="subject" can={can} onAdd={(ar, en) => saveEntry('subject', null, ar, en, true)} />
      <h3 className="file-ai__sub">{t.tags}</h3>
      <p className="file-ai__quiet">{s.tag_list.length ? t.tagsHint : t.tagsEmpty}</p>
      {s.tag_list.length > 0 && (
        <ul className="file-ai__tags">
          {s.tag_list.map((tg) => (
            <li key={tg} className="file-ai__tag">
              <span dir="auto">{tg}</span>
              <IconButton icon={<icons.close />} label={t.removeTag(tg)} disabled={!can} onClick={() => onTags(s.tag_list.filter((x) => x !== tg), tg)} />
            </li>
          ))}
        </ul>
      )}
      {can && (
        <div className="file-ai__add">
          <TextField label={t.tagName} value={tag} onChange={setTag} maxLength={60} />
          <Button tone="secondary" icon={<icons.plus />} disabled={!tag.trim() || s.tag_list.includes(tag.trim())}
            disabledReason={!tag.trim() ? t.needName : undefined}
            onClick={() => { onTags([...s.tag_list, tag.trim()]); setTag(''); }}>{t.addTag}</Button>
        </div>
      )}
      <Switch label={t.listOnly} description={t.listOnlyHint} checked={s.tags_from_list_only} disabled={!can || s.tag_list.length === 0} onChange={onListOnly} />
      {reason && <p className="file-ai__reason">{reason}</p>}
    </section>
  );
}

function UseCard({ t, lang, page, can, reason, api, onRetried }: {
  t: Texts; lang: Lang; page: FileAiPage; can: boolean; reason?: string; api: FileAiApi; onRetried: () => void;
}) {
  const [busy, setBusy] = useState(false);
  const [done, setDone] = useState<string | null>(null);
  const [failed, setFailed] = useState(0);
  const u = page.usage;
  const q = page.queue;
  const monthName = useMemo(() => new Intl.DateTimeFormat(lang === 'ar' ? 'ar-SA-u-nu-latn-ca-gregory' : 'en-GB', { month: 'long', year: 'numeric' }), [lang]);
  const sar = (n: number) => <Num>{withRiyal(n.toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 }), isAr ? 'ar' : 'en')}</Num>;
  const retryable = page.failures.length;
  return (
    <section className="file-ai__card" id="file-ai-use" aria-labelledby="file-ai-use-title">
      <div className="file-ai__card-head">
        <h2 id="file-ai-use-title">{t.groups.use}</h2>
        {u?.state === 'paused' && <StatusChip tone="danger">{t.paused}</StatusChip>}
      </div>
      <h3 className="file-ai__sub">{t.method}</h3>
      <p className="file-ai__quiet">{(fileAiConfig as { analysis?: { pipeline?: string } }).analysis?.pipeline === 'pages' ? t.methodPages : t.methodClassic} {t.methodNext}</p>
      <p className="file-ai__quiet">{u && u.calls > 0
        ? t.per100(((u.sar / u.calls) * 100).toLocaleString('en-US', { maximumFractionDigits: 0 }))
        : t.per100None}</p>
      <dl className="file-ai__counters">
        <div><dt>{t.month}</dt><dd>{u ? sar(u.sar) : <Num>0</Num>}<span className="file-ai__meta">{u ? <><Num>{u.calls}</Num> {t.calls}</> : t.noUse}</span></dd></div>
        <div><dt>{t.read30}</dt><dd><Num>{q.completed_30d}</Num></dd></div>
        <div><dt>{t.queued}</dt><dd><Num>{q.queued}</Num>{q.waiting > 0 && <span className="file-ai__meta"><Num>{q.waiting}</Num> {t.waiting}</span>}</dd></div>
        <div><dt>{t.failed30}</dt><dd><Num>{q.failed_30d}</Num></dd></div>
      </dl>
      {u && u.months.length > 1 && (
        <>
          <h3 className="file-ai__sub">{t.months}</h3>
          <ul className="file-ai__months">
            {u.months.filter((m) => m.month !== u.month).map((m) => (
              <li key={m.month}><span>{monthName.format(new Date(`${m.month}T12:00:00Z`))}</span><span>{sar(m.sar)}</span></li>
            ))}
          </ul>
        </>
      )}
      <h3 className="file-ai__sub">{t.failures}</h3>
      {page.failures.length === 0 ? <p className="file-ai__quiet">{t.noFailures}</p> : (
        <ul className="file-ai__failures">
          {page.failures.map((f) => (
            <li key={f.file_id}><span className="file-ai__failure-name" dir="auto">{f.name ?? '—'}</span><span className="file-ai__quiet">{failureLine(f.error, lang)}</span></li>
          ))}
        </ul>
      )}
      {failed > 0 && <FailureBanner message={t.saveFailed} attempt={failed} onClose={() => setFailed(0)} />}
      {retryable > 0 && (
        <Button tone="secondary" icon={<icons.retry />} busy={busy} disabled={!can} disabledReason={can ? reason : t.viewOnly}
          onClick={async () => {
            setBusy(true);
            try { const n = await api.retryFailed(); setDone(t.retried(n)); onRetried(); } catch { setFailed((x) => x + 1); } finally { setBusy(false); }
          }}>
          {t.retry(retryable)}
        </Button>
      )}
      {done && <p className="file-ai__quiet" role="status">{done}</p>}
    </section>
  );
}
