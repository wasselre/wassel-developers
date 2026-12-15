/**
 * In the library's side panel, for a file that is marketing material: its versions (the original and every edit made
 * from it) and everywhere any of them is used, plus «تعديل الصورة» for a picture (docs/marketing/content.md). Nothing
 * shows for a file that is not marketing material, or for someone holding neither permission.
 */
import { useEffect, useState } from 'react';
import { useHas } from '@/lib/access/useAccess';
import { contentApi, type AssetUsage, type FileAsset } from '@/lib/marketingContent/api';
import { editWords } from '@/lib/marketingContent/picture';
import { when } from '@/lib/marketingContent/words';
import { Button } from '@/components/ui/standard/Button';
import { StandardLink } from '@/components/ui/standard/Link';
import { useStandardLanguage } from '@/components/ui/standard/language';
import { PictureEditor } from './PictureEditor';
import './content.css';

const USE_WORDS: Record<string, [string, string]> = {
  post: ['منشور', 'Post'], publication: ['نشر', 'Publishing'], approval: ['صورة الاعتماد', 'Approval picture'],
};

export function MaterialVersions({ fileId, title, onVersionAdded }: { fileId: string; title: string; onVersionAdded?: () => void }) {
  const lang = useStandardLanguage();
  const ar = lang === 'ar';
  const t = (a: string, e: string) => (ar ? a : e);
  const canUsage = useHas('marketing', 'assets.usage_view');
  const canEdit = useHas('marketing', 'assets.edit_image');
  const [asset, setAsset] = useState<FileAsset | null>(null);
  const [usage, setUsage] = useState<AssetUsage | null>(null);
  const [failed, setFailed] = useState(false);
  const [editing, setEditing] = useState(false);
  const [tick, setTick] = useState(0);

  useEffect(() => {
    let live = true;
    setAsset(null); setUsage(null); setFailed(false);
    if (!canUsage && !canEdit) return undefined;
    void (async () => {
      try {
        const a = await contentApi.assetOfFile(fileId);
        if (!live) return;
        setAsset(a);
        if (a && canUsage) { const u = await contentApi.usage(a.id); if (live) setUsage(u); }
      } catch { if (live) setFailed(true); }
    })();
    return () => { live = false; };
  }, [fileId, canUsage, canEdit, tick]);

  if (!asset && !failed) return null;
  if (failed) {
    return (
      <section className="mct-versions" aria-label={t('النسخ والاستخدام', 'Versions and use')}>
        <p className="mct-error">{t('تعذّر تحميل النسخ وأماكن الاستخدام.', 'The versions and uses could not be loaded.')}</p>
        <Button tone="quiet" onClick={() => setTick((n) => n + 1)}>{t('إعادة المحاولة', 'Try again')}</Button>
      </section>
    );
  }
  const picture = asset && (asset.kind === 'photo' || asset.kind === 'design') && !asset.archived;
  const versions = usage?.versions ?? [];
  const uses = usage?.used_in ?? [];
  const mine = (id: string) => id === asset?.id;

  return (
    <section className="mct-versions" aria-labelledby={`mct-v-${fileId}`}>
      <h3 id={`mct-v-${fileId}`}>{t('النسخ والاستخدام', 'Versions and use')}</h3>
      {canUsage && usage && (
        <>
          <ol className="mct-thumbs" aria-label={t('النسخ', 'Versions')}>
            {versions.map((v, i) => (
              <li key={v.id}>
                <strong>{i === 0 ? t('الأصل', 'Original') : t(`النسخة ${i + 1}`, `Version ${i + 1}`)}</strong>
                <span>{[mine(v.id) ? t('هذه', 'This one') : null, editWords(v.edit, ar) || null, when(v.created_at, lang)].filter(Boolean).join(' · ')}</span>
              </li>
            ))}
          </ol>
          {uses.length === 0
            ? <p className="mct-note">{t('لم تُستخدم أي نسخة منها في منشور بعد.', 'No version of it is used in a post yet.')}</p>
            : (
              <ul className="mct-thumbs" aria-label={t('أين تُستخدم', 'Where it is used')}>
                {uses.slice(0, 5).map((u) => (
                  <li key={`${u.kind}-${u.id}-${u.asset_id}`}>
                    <strong>{t(...(USE_WORDS[u.kind] ?? ['استخدام', 'Use']))}</strong>
                    <StandardLink tap to={u.kind === 'publication' ? '/m/publishing' : `/m/content/${u.id}`}>{u.title || t('بلا عنوان', 'Untitled')}</StandardLink>
                    {!mine(u.asset_id) && <span>{t('(نسخة أخرى)', '(another version)')}</span>}
                    {!u.current && <span>{t('(سابقًا)', '(before)')}</span>}
                  </li>
                ))}
                {uses.length > 5 && <li>{t(`و${uses.length - 5} أخرى`, `and ${uses.length - 5} more`)}</li>}
              </ul>
            )}
        </>
      )}
      {canEdit && picture && (
        <Button tone="secondary" onClick={() => setEditing(true)}>{t('تعديل الصورة', 'Edit the picture')}</Button>
      )}
      {editing && asset && (
        <PictureEditor fileId={fileId} assetId={asset.id} title={title} onClose={() => setEditing(false)}
          onSaved={() => { setEditing(false); setTick((n) => n + 1); onVersionAdded?.(); }} />
      )}
    </section>
  );
}
