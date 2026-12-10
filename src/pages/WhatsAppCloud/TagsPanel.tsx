// Settings → WhatsApp → Tags: the labels people and flows put on conversations. A tag's key
// is what flows and filters name, so it is set once and never changes.
import { useEffect, useState } from 'react';
import { Plus, Save, Trash2 } from 'lucide-react';
import { useAppStore } from '@/stores/appStore';
import { deleteTag, loadTags, saveTag, type CloudTag } from '@/lib/whatsappCloud/data';
import { Button, Empty, Field, Panel, inputClass } from '@/pages/Settings/Workspaces/ui';
import { ConfirmAction } from '@/components/ui/standard/ConfirmAction';
import { UserFacingError } from '@/components/ui/standard/UserFacingError';

const COLORS = ['#8a6a4f', '#b8734f', '#2f6f4f', '#2f5d8a', '#7a3f8a', '#a33b3b', '#6b6b6b'];
type Draft = Partial<CloudTag> & { label_ar: string; label_en: string; color: string; key?: string };

export function tagKeyFrom(label: string): string {
  return label.toLowerCase().normalize('NFKD').replace(/[^a-z0-9]+/g, '_').replace(/^_+|_+$/g, '').slice(0, 40);
}

export default function TagsPanel() {
  const ar = useAppStore((s) => s.language === 'ar');
  const t = (enText: string, arText: string) => (ar ? arText : enText);
  const [tags, setTags] = useState<CloudTag[]>([]);
  const [draft, setDraft] = useState<Draft | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [removing, setRemoving] = useState<CloudTag | null>(null);

  const reload = () => loadTags().then(setTags).catch((err: unknown) => setError(err instanceof Error ? err.message : String(err)));
  useEffect(() => { void reload(); }, []);

  const submit = async () => {
    if (!draft) return;
    const key = draft.id ? draft.key : (draft.key?.trim() || tagKeyFrom(draft.label_en));
    if (!draft.id && !/^[a-z0-9_]{1,40}$/.test(key ?? '')) { setError(t('Give the tag an English name of letters or digits; it becomes its key.', 'اكتب اسماً إنجليزياً من حروف أو أرقام؛ يصبح مفتاح الوسم.')); return; }
    setBusy(true); setError(null);
    try {
      await saveTag({ ...draft, key });
      setDraft(null);
      await reload();
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    } finally {
      setBusy(false);
    }
  };
  // ConfirmAction shows a failure itself, so the delete throws instead of setting the page error.
  const remove = async (tag: CloudTag) => {
    try { await deleteTag(tag.id); } catch (err) {
      throw err instanceof UserFacingError ? err : new UserFacingError(err instanceof Error ? err.message : String(err));
    }
    setError(null);
    await reload();
  };

  return (
    <section className="max-w-4xl" dir={ar ? 'rtl' : 'ltr'} aria-label="Conversation tags">
      <Panel
        title={t('Conversation tags', 'وسوم المحادثات')} hintInHelp
        hint={t('People tag conversations in the inbox and flows tag them as they run. Broadcasts and filters choose by tag.', 'يضع الموظفون الوسوم في صندوق المحادثات، وتضعها المسارات الآلية أثناء عملها، وتختار الرسائل الجماعية والفلاتر حسبها.')}
        actions={<Button tone="secondary" onClick={() => setDraft({ label_ar: '', label_en: '', color: COLORS[0] as string })}><Plus size={15} />{t('New tag', 'وسم جديد')}</Button>}
      >
        {error && <p role="alert" className="mb-3 rounded-xl bg-red-50 p-3 text-sm text-red-800">{error}</p>}
        {draft && (
          <div className="mb-4 grid grid-cols-1 gap-3 rounded-2xl border border-sand/70 p-4 md:grid-cols-3">
            <Field label={t('Arabic name', 'الاسم بالعربية')}><input className={inputClass} maxLength={60} value={draft.label_ar} onChange={(e) => setDraft({ ...draft, label_ar: e.target.value })} /></Field>
            <Field label={t('English name', 'الاسم بالإنجليزية')}><input className={inputClass} maxLength={60} value={draft.label_en} onChange={(e) => setDraft({ ...draft, label_en: e.target.value })} /></Field>
            {/* Not a Field: its <label> would pass a click on the caption to the first colour. */}
            <div className="grid gap-1.5 text-xs font-semibold text-charcoal/70">
              <span aria-hidden="true">{t('Colour', 'اللون')}</span>
              <div className="flex flex-wrap gap-1.5" role="radiogroup" aria-label={t('Colour', 'اللون')}>
                {COLORS.map((color) => (
                  <button key={color} type="button" role="radio" aria-checked={draft.color === color} aria-label={color} onClick={() => setDraft({ ...draft, color })}
                    className={`h-7 w-7 rounded-full border-2 ${draft.color === color ? 'border-chocolate' : 'border-transparent'}`} style={{ background: color }} />
                ))}
              </div>
            </div>
            <div className="flex gap-2 md:col-span-3">
              <Button disabled={busy || !draft.label_ar.trim() || !draft.label_en.trim()} onClick={() => void submit()}><Save size={15} />{t('Save', 'حفظ')}</Button>
              <Button tone="secondary" onClick={() => setDraft(null)}>{t('Cancel', 'إلغاء')}</Button>
            </div>
          </div>
        )}
        {tags.length === 0 ? <Empty>{t('No tags yet.', 'لا توجد وسوم بعد.')}</Empty> : (
          <ul className="divide-y divide-sand/60">
            {tags.map((tag) => (
              <li key={tag.id} className="flex items-center gap-3 py-2.5">
                <span className="h-3 w-3 shrink-0 rounded-full" style={{ background: tag.color }} />
                <span className="font-semibold">{ar ? tag.label_ar : tag.label_en}</span>
                <span dir="ltr" className="text-xs text-charcoal/50">{tag.key}</span>
                <span className="ms-auto flex gap-2">
                  <Button tone="secondary" onClick={() => setDraft({ ...tag })}>{t('Edit', 'تعديل')}</Button>
                  <Button tone="danger" disabled={busy} label={t('Delete', 'حذف')} onClick={() => setRemoving(tag)}><Trash2 size={15} /></Button>
                </span>
              </li>
            ))}
          </ul>
        )}
      </Panel>
      <ConfirmAction
        open={removing !== null}
        onClose={() => setRemoving(null)}
        title={removing ? t(`Delete the tag "${removing.label_en}"?`, `حذف الوسم «${removing.label_ar}»؟`) : ''}
        consequence={t('It comes off every conversation, and flows and filters that use it stop matching. This cannot be undone.',
          'سيُزال من كل المحادثات، وتتوقف المسارات والفلاتر التي تستخدمه عن مطابقته. لا يمكن التراجع عن ذلك.')}
        actionLabel={t('Delete tag', 'حذف الوسم')}
        onConfirm={() => (removing ? remove(removing) : undefined)}
      />
    </section>
  );
}
