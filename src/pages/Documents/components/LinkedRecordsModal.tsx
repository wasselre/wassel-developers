import { useEffect, useMemo, useState } from 'react';
import { Overlay } from '@/components/ui/standard/Overlay';
import { TextField } from '@/components/ui/standard/Field';
import { IconButton } from '@/components/ui/standard/Button';
import { EmptyState, LoadingShapes } from '@/components/ui/standard/States';
import FilesPick from '@/pages/Files/FilesPick';
import { useTranslation } from 'react-i18next';
import { Database, Plus, X } from 'lucide-react';
import { useAppStore } from '@/stores/appStore';
import {
  addDocumentLink,
  linkableModels,
  listLinksForFile,
  recordTitle,
  removeDocumentLink,
  type DocumentLink,
} from '@/lib/documents/links';

interface Props {
  fileId: string;
  open: boolean;
  onClose: () => void;
}

/**
 * "Linked records" manager for a document — opened from the doc header.
 * Lists the document's record relationships and lets the user add/remove
 * them via a model picker + in-memory record search (the SPA store already
 * holds all records, so the search is instant with no network).
 */
export default function LinkedRecordsModal({ fileId, open, onClose }: Props) {
  const { t } = useTranslation();
  const isAr = useAppStore((s) => s.language === 'ar');
  const models = useAppStore((s) => s.models);
  /** Store shape: Record<modelId, AppRecord[]> — per-model arrays. */
  const recordsMap = useAppStore((s) => s.records);

  const [links, setLinks] = useState<DocumentLink[]>([]);
  const [loading, setLoading] = useState(false);
  const [busy, setBusy] = useState(false);
  const pickable = useMemo(() => linkableModels(models), [models]);
  const [modelId, setModelId] = useState<string>('');
  const [query, setQuery] = useState('');

  useEffect(() => {
    if (!open) return;
    setQuery('');
    const first = pickable[0];
    if (!modelId && first) setModelId(first.id);
    let cancelled = false;
    setLoading(true);
    listLinksForFile(fileId)
      .then((rows) => {
        if (!cancelled) setLinks(rows);
      })
      .catch(() => {
        /* surfaced */
      })
      .finally(() => {
        if (!cancelled) setLoading(false);
      });
    return () => {
      cancelled = true;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open, fileId]);

  const selectedModel = useMemo(() => models.find((m) => m.id === modelId), [models, modelId]);

  /** Instant in-memory search over the selected model's records by title. */
  const results = useMemo(() => {
    if (!selectedModel) return [];
    const q = query.trim().toLowerCase();
    const linkedIds = new Set(links.filter((l) => l.model_id === selectedModel.id).map((l) => l.record_id));
    const pool = (recordsMap[selectedModel.id] ?? []).filter((r) => !linkedIds.has(r.id));
    const scored = q
      ? pool.filter((r) => recordTitle(selectedModel, r, isAr).toLowerCase().includes(q))
      : pool;
    return scored.slice(0, 8);
  }, [selectedModel, recordsMap, query, links, isAr]);

  if (!open) return null;

  const add = async (recordId: string) => {
    if (!selectedModel || busy) return;
    setBusy(true);
    try {
      const row = await addDocumentLink(fileId, selectedModel.id, recordId);
      setLinks((prev) => [row, ...prev.filter((l) => l.id !== row.id)]);
      setQuery('');
    } catch {
      /* surfaced */
    } finally {
      setBusy(false);
    }
  };

  const remove = async (link: DocumentLink) => {
    if (busy) return;
    setBusy(true);
    try {
      await removeDocumentLink(link.id);
      setLinks((prev) => prev.filter((l) => l.id !== link.id));
    } catch {
      /* surfaced */
    } finally {
      setBusy(false);
    }
  };

  const titleFor = (link: DocumentLink): { record: string; model: string } => {
    const m = models.find((x) => x.id === link.model_id);
    const r = (recordsMap[link.model_id] ?? []).find((x) => x.id === link.record_id);
    return {
      record: r ? recordTitle(m, r, isAr) : t('doc.links.record_missing'),
      model: m ? (isAr ? m.label_ar : m.label_en) : '—',
    };
  };

  const heading = (text: string) => <h4 className="text-sm font-bold text-charcoal mb-2">{text}</h4>;

  return (
    <Overlay open={open} onClose={onClose} title={t('doc.links.title')}>
      <div className="space-y-5">
        <section>
          {heading(t('doc.links.current'))}
          {loading ? (
            <LoadingShapes variant="list" rows={2} label={t('doc.links.current')} />
          ) : links.length === 0 ? (
            <EmptyState message={t('doc.links.empty')} />
          ) : (
            <ul className="space-y-1.5">
              {links.map((link) => {
                const tt = titleFor(link);
                return (
                  <li key={link.id} className="flex items-center gap-2 ps-3 rounded-xl bg-(--standard-cream) border border-(--standard-cream)">
                    <Database size={14} className="text-(--standard-earth) shrink-0" aria-hidden />
                    <div className="flex-1 min-w-0 py-2">
                      <div className="text-sm font-bold text-charcoal truncate">{tt.record}</div>
                      <div className="text-xs text-(--standard-earth)">{tt.model}</div>
                    </div>
                    <IconButton
                      tone="danger"
                      label={`${t('doc.links.remove')}: ${tt.record}`}
                      icon={<X aria-hidden />}
                      disabled={busy}
                      onClick={() => void remove(link)}
                    />
                  </li>
                );
              })}
            </ul>
          )}
        </section>

        <section className="space-y-3">
          {heading(t('doc.links.add'))}
          <FilesPick
            label={isAr ? 'نوع السجل' : 'Record type'}
            value={modelId}
            options={pickable.map((m) => ({ value: m.id, label: isAr ? m.label_ar : m.label_en }))}
            onChange={(value) => { setModelId(value); setQuery(''); }}
          />
          <TextField
            label={t('doc.links.search_placeholder')}
            value={query}
            onChange={setQuery}
            placeholder={t('doc.links.search_placeholder')}
            type="search"
            dir="auto"
          />
          <div className="space-y-1">
            {results.map((r) => (
              <button
                key={r.id}
                type="button"
                onClick={() => void add(r.id)}
                disabled={busy}
                className="w-full min-h-(--standard-tap-phone) md:min-h-(--standard-tap-computer) flex items-center gap-2 px-3 py-2 rounded-xl border border-(--standard-cream) hover:bg-(--standard-cream) text-start disabled:opacity-50 focus-visible:outline-2 focus-visible:outline-(--standard-copper)"
              >
                <Plus size={14} className="text-(--standard-earth) shrink-0" aria-hidden />
                <span className="text-sm text-charcoal truncate">{recordTitle(selectedModel, r, isAr)}</span>
              </button>
            ))}
            {results.length === 0 && query.trim() && (
              <p className="text-sm text-(--standard-earth) px-1 py-2" role="status">{t('doc.links.no_results')}</p>
            )}
          </div>
        </section>
      </div>
    </Overlay>
  );
}
