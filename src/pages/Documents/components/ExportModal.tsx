import { useState } from 'react';
import { Overlay } from '@/components/ui/standard/Overlay';
import { FailureBanner } from '@/components/ui/standard/FailureBanner';
import { useTranslation } from 'react-i18next';
import { FileCode, FileText, FileType, Loader2, Printer } from 'lucide-react';
import type { LucideIcon } from 'lucide-react';
import type { JSONContent } from '@tiptap/core';
import { useAppStore } from '@/stores/appStore';
import {
  buildDocxBlob,
  buildHtmlShell,
  downloadBlob,
  downloadText,
  openPrintPdf,
  safeFilename,
  tiptapToMarkdown,
} from '@/lib/documents/export';
import type { PageSettings } from '@/lib/documents/pageSettings';

interface Props {
  open: boolean;
  title: string;
  /** Page geometry + header/footer — flows into PDF/HTML shells and DOCX. */
  settings: PageSettings;
  /** Live editor content getters — fresh even before the next autosave. */
  getJson: () => JSONContent;
  getHtml: () => string;
  onClose: () => void;
}

type Format = 'pdf' | 'docx' | 'html' | 'md';

const FORMATS: Array<{ id: Format; icon: LucideIcon }> = [
  { id: 'pdf', icon: Printer },
  { id: 'docx', icon: FileType },
  { id: 'html', icon: FileCode },
  { id: 'md', icon: FileText },
];

/** Export menu — PDF (print engine), DOCX, HTML, Markdown. */
export default function ExportModal({ open, title, settings, getJson, getHtml, onClose }: Props) {
  const { t } = useTranslation();
  const isAr = useAppStore((s) => s.language === 'ar');
  const addToast = useAppStore((s) => s.addToast);
  const [busy, setBusy] = useState<Format | null>(null);
  /** A failed export stays in the dialog with a retry of the same format (D7). */
  const [failure, setFailure] = useState<{ format: Format; message: string; attempt: number } | null>(null);

  if (!open) return null;

  const run = async (format: Format) => {
    setBusy(format);
    try {
      const dir: 'rtl' | 'ltr' = isAr ? 'rtl' : 'ltr';
      const base = safeFilename(title);
      if (format === 'pdf') {
        const ok = openPrintPdf(title, getHtml(), dir, settings);
        if (!ok) throw new Error(t('doc.export.popup_blocked'));
      } else if (format === 'html') {
        downloadText(`${base}.html`, buildHtmlShell(title, getHtml(), dir, settings), 'text/html');
      } else if (format === 'md') {
        downloadText(`${base}.md`, tiptapToMarkdown(getJson()), 'text/markdown');
      } else {
        const blob = await buildDocxBlob(getJson(), isAr, settings);
        downloadBlob(`${base}.docx`, blob);
      }
      addToast(t('doc.export.done'), 'success');
      setFailure(null);
      onClose();
    } catch (err) {
      const message = err instanceof Error ? err.message : String(err);
      setFailure((current) => ({ format, message, attempt: (current?.attempt ?? 0) + 1 }));
    } finally {
      setBusy(null);
    }
  };

  return (
    <Overlay
      open={open}
      onClose={() => { setFailure(null); onClose(); }}
      closeBlocked={!!busy}
      title={t('doc.export.title')}
    >
      {failure && (
        <FailureBanner
          message={failure.message}
          attempt={failure.attempt}
          onRetry={() => run(failure.format)}
          onClose={() => setFailure(null)}
        />
      )}
      {/* Each format is its own action: choosing one exports it at once (there is no separate confirm). */}
      <div className="space-y-2" role="group" aria-label={t('doc.export.title')}>
        {FORMATS.map(({ id, icon: Icon }) => (
          <button
            key={id}
            type="button"
            onClick={() => void run(id)}
            disabled={!!busy}
            aria-busy={busy === id || undefined}
            className="w-full min-h-(--standard-tap-phone) md:min-h-(--standard-tap-computer) flex items-center gap-3 px-3 py-2.5 rounded-xl border border-(--standard-cream) hover:bg-(--standard-cream) text-start transition-colors disabled:opacity-50 focus-visible:outline-2 focus-visible:outline-(--standard-copper)"
          >
            {busy === id ? (
              <Loader2 size={18} className="animate-spin text-(--standard-earth) shrink-0" aria-hidden />
            ) : (
              <Icon size={18} className="text-(--standard-earth) shrink-0" aria-hidden />
            )}
            <div className="min-w-0">
              <div className="text-sm font-bold text-charcoal">{t(`doc.export.${id}`)}</div>
              <div className="text-xs text-(--standard-earth)">{t(`doc.export.${id}_hint`)}</div>
            </div>
          </button>
        ))}
      </div>
    </Overlay>
  );
}
