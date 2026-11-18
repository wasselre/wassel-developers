import { Overlay } from '@/components/ui/standard/Overlay';
import { EmptyState } from '@/components/ui/standard/States';
import { useTranslation } from 'react-i18next';
import { Link2 } from 'lucide-react';
import type { DocVariableGroup } from '@/lib/documents/variables';

interface Props {
  open: boolean;
  groups: DocVariableGroup[];
  onInsert: (slug: string) => void;
  onClose: () => void;
  /** Opens the Linked-records modal — offered when there's nothing to insert. */
  onManageLinks: () => void;
}

/**
 * "Insert CRM variable" picker — lists every resolvable variable from the
 * document's linked records (grouped per record) with a live value preview.
 * Clicking inserts the `{{slug}}` token at the cursor; the decoration layer
 * immediately displays the resolved value.
 */
export default function CrmVariablesPopover({ open, groups, onInsert, onClose, onManageLinks }: Props) {
  const { t } = useTranslation();

  return (
    <Overlay open={open} onClose={onClose} title={t('doc.vars.title')}>
      {groups.length === 0 ? (
        // Nothing to insert until a record is linked: the next step replaces this dialog (never two at once).
        <EmptyState
          message={t('doc.vars.empty')}
          action={{ label: t('doc.links.title'), icon: <Link2 aria-hidden />, onClick: () => { onClose(); onManageLinks(); } }}
        />
      ) : (
        <div className="space-y-4">
          {groups.map((g) => (
            <section key={g.linkId} aria-label={`${g.recordTitle} · ${g.modelLabel}`}>
              <h4 className="text-sm font-bold text-charcoal mb-1.5">
                {g.recordTitle} <span className="font-normal text-(--standard-earth)">· {g.modelLabel}</span>
              </h4>
              <div className="space-y-0.5">
                {g.variables.map((v) => (
                  <button
                    key={`${g.linkId}:${v.slug}`}
                    type="button"
                    onClick={() => onInsert(v.slug)}
                    aria-label={`${v.label}: ${v.value}`}
                    className="w-full min-h-(--standard-tap-phone) md:min-h-(--standard-tap-computer) flex items-center gap-2 px-2.5 py-1.5 rounded-lg hover:bg-(--standard-cream) text-start group focus-visible:outline-2 focus-visible:outline-(--standard-copper)"
                  >
                    <span className="text-sm font-bold text-charcoal shrink-0">{v.label}</span>
                    <span className="text-xs text-(--standard-earth) truncate flex-1">{v.value}</span>
                    <span className="text-xs text-(--standard-earth) opacity-0 group-hover:opacity-100 group-focus-visible:opacity-100 font-mono shrink-0" dir="ltr" aria-hidden>
                      {'{{'}{v.slug}{'}}'}
                    </span>
                  </button>
                ))}
              </div>
            </section>
          ))}
        </div>
      )}
    </Overlay>
  );
}
