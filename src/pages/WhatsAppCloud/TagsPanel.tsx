// Settings → WhatsApp → Tags: the labels people and flows put on conversations. A tag's key
// is what flows and filters name, so it is set once and never changes.
//
// Each tag is one small tile: its colour, its name and how many conversations carry it
// (of those this person can open). A tile opens the tag in place to rename, recolour or delete.
import { useEffect, useState } from 'react';
import { Plus, Save, Trash2 } from 'lucide-react';
import { useAppStore } from '@/stores/appStore';
import { deleteTag, loadChatTags, loadTags, saveTag, type CloudTag } from '@/lib/whatsappCloud/data';
import { Panel } from '@/pages/Settings/Workspaces/ui';
import { Button } from '@/components/ui/standard/Button';
import { ConfirmAction } from '@/components/ui/standard/ConfirmAction';
import { EmptyLine } from '@/components/ui/standard/EmptyLine';
import { TextField } from '@/components/ui/standard/Field';
import { Num } from '@/components/ui/standard/Num';
import { UserFacingError } from '@/components/ui/standard/UserFacingError';

const COLORS = ['#8a6a4f', '#b8734f', '#2f6f4f', '#2f5d8a', '#7a3f8a', '#a33b3b', '#6b6b6b'];
/** The colours' names, in the order of COLORS, for screen readers. */
const COLOR_NAMES: Array<[string, string]> = [['Brown', 'بني'], ['Copper', 'نحاسي'], ['Green', 'أخضر'], ['Blue', 'أزرق'], ['Purple', 'بنفسجي'], ['Red', 'أحمر'], ['Grey', 'رمادي']];
type Draft = Partial<CloudTag> & { label_ar: string; label_en: string; color: string; key?: string };

export function tagKeyFrom(label: string): string {
  return label.toLowerCase().normalize('NFKD').replace(/[^a-z0-9]+/g, '_').replace(/^_+|_+$/g, '').slice(0, 40);
}

/** How many conversations carry each tag, from the tag links this person can read. */
export function tagCounts(byChat: Map<string, string[]>): Map<string, number> {
  const counts = new Map<string, number>();
  for (const tags of byChat.values()) for (const id of tags) counts.set(id, (counts.get(id) ?? 0) + 1);
  return counts;
}

export default function TagsPanel() {
  const ar = useAppStore((s) => s.language === 'ar');
  const t = (enText: string, arText: string) => (ar ? arText : enText);
  const [tags, setTags] = useState<CloudTag[] | null>(null);
  const [counts, setCounts] = useState<Map<string, number> | null>(null);
  const [draft, setDraft] = useState<Draft | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [removing, setRemoving] = useState<CloudTag | null>(null);

  const reload = () => {
    void loadChatTags().then((byChat) => setCounts(tagCounts(byChat))).catch(() => setCounts(null));
    return loadTags().then(setTags).catch((err: unknown) => { setTags((now) => now ?? []); setError(err instanceof Error ? err.message : String(err)); });
  };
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
    setDraft(null);
    await reload();
  };
  const newTag = () => setDraft({ label_ar: '', label_en: '', color: COLORS[0] as string });
  const editing = draft?.id ? (tags ?? []).find((tag) => tag.id === draft.id) ?? null : null;
  const missing = !draft?.label_ar.trim() || !draft?.label_en.trim();

  return (
    <section className="max-w-6xl" dir={ar ? 'rtl' : 'ltr'} aria-label="Conversation tags">
      <Panel
        title={t('Conversation tags', 'وسوم المحادثات')} hintInHelp
        hint={t('People tag conversations in the inbox and flows tag them as they run. Broadcasts and filters choose by tag. The number is how many of the conversations you can open carry the tag.',
          'يضع الموظفون الوسوم في صندوق المحادثات، وتضعها المسارات الآلية أثناء عملها، وتختار الرسائل الجماعية والفلاتر حسبها. الرقم عدد المحادثات التي تحمل الوسم مما يمكنك فتحه.')}
        actions={<Button tone="secondary" icon={<Plus size={18} />} disabledReason={draft ? t('Finish the open tag first.', 'أكمل الوسم المفتوح أولاً.') : undefined} onClick={newTag}>{t('New tag', 'وسم جديد')}</Button>}
      >
        {error && <p role="alert" className="mb-3 rounded-xl bg-(--standard-danger-surface) px-3 py-2 text-sm text-(--standard-danger)">{error}</p>}
        {draft && (
          <div className="mb-4 grid grid-cols-1 gap-3 rounded-2xl border border-sand/70 p-4 md:grid-cols-3">
            <TextField label={t('Arabic name', 'الاسم بالعربية')} required maxLength={60} dir="rtl" value={draft.label_ar} onChange={(label_ar) => setDraft({ ...draft, label_ar })} />
            <TextField label={t('English name', 'الاسم بالإنجليزية')} required maxLength={60} dir="ltr" value={draft.label_en} onChange={(label_en) => setDraft({ ...draft, label_en })}
              hint={editing ? <>{t('Flows use the key', 'تستخدم المسارات المفتاح')} <bdi dir="ltr">{editing.key}</bdi></> : undefined} />
            {/* Not a Field: its <label> would pass a click on the caption to the first colour. */}
            <div className="grid content-start gap-1.5 text-sm font-bold text-(--standard-earth)">
              <span aria-hidden="true">{t('Colour', 'اللون')}</span>
              <div className="flex flex-wrap gap-1" role="radiogroup" aria-label={t('Colour', 'اللون')}>
                {COLORS.map((color, i) => (
                  <button key={color} type="button" role="radio" aria-checked={draft.color === color} aria-label={COLOR_NAMES[i]?.[ar ? 1 : 0] ?? color} onClick={() => setDraft({ ...draft, color })}
                    className={`grid h-11 w-11 place-items-center rounded-full border-2 md:h-10 md:w-10 ${draft.color === color ? 'border-(--standard-earth)' : 'border-transparent'}`}>
                    <span className="h-7 w-7 rounded-full" style={{ background: color }} />
                  </button>
                ))}
              </div>
            </div>
            <div className="flex flex-wrap items-center gap-2 md:col-span-3">
              <Button busy={busy} icon={<Save size={18} />} disabledReason={missing ? t('Write both names.', 'اكتب الاسمين.') : undefined} onClick={() => void submit()}>{t('Save', 'حفظ')}</Button>
              <Button tone="secondary" onClick={() => setDraft(null)}>{t('Cancel', 'إلغاء')}</Button>
              {editing && <Button tone="quiet" className="ms-auto" icon={<Trash2 size={18} />} aria-label={t('Delete', 'حذف')} onClick={() => setRemoving(editing)}>{t('Delete tag', 'حذف الوسم')}</Button>}
            </div>
          </div>
        )}
        {tags !== null && tags.length === 0 ? (
          <EmptyLine message={t('No tags yet', 'لا توجد وسوم بعد')} action={draft ? undefined : { label: t('New tag', 'وسم جديد'), onClick: newTag }} />
        ) : (
          <ul className="grid grid-cols-1 gap-2 sm:grid-cols-2 lg:grid-cols-4" aria-label={t('Tags', 'الوسوم')}>
            {(tags ?? []).map((tag) => {
              const name = ar ? tag.label_ar : tag.label_en;
              const count = counts?.get(tag.id) ?? (counts ? 0 : null);
              const open = draft?.id === tag.id;
              return (
                <li key={tag.id}>
                  <button type="button" aria-pressed={open} onClick={() => setDraft({ ...tag })}
                    aria-label={count === null ? t(`Edit ${name}`, `تعديل ${name}`) : t(`Edit ${name}, on ${count} conversations`, `تعديل ${name}، على ${count} محادثة`)}
                    className={`flex min-h-11 w-full items-center gap-2.5 rounded-xl border bg-white px-3 py-2 text-start transition hover:bg-cream md:min-h-10 ${open ? 'border-(--standard-earth)' : 'border-sand/70'}`}>
                    <span aria-hidden="true" className="h-3.5 w-3.5 shrink-0 rounded-full" style={{ background: tag.color }} />
                    <span className="min-w-0 flex-1 truncate text-base font-bold text-charcoal" title={name}>{name}</span>
                    {count !== null && <span aria-hidden="true" className="rounded-full bg-sand/50 px-2 text-sm font-bold text-(--standard-earth)"><Num>{count}</Num></span>}
                  </button>
                </li>
              );
            })}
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
