import { useEffect, useId, useRef, useState, type ReactNode } from 'react';
import { FailureBanner } from './FailureBanner';
import { standardText, useStandardLanguage } from './language';
import { Overlay } from './Overlay';
import { userFacingMessage } from './UserFacingError';
import './ConfirmAction.css';

export interface ConfirmActionProps {
  open: boolean;
  onClose: () => void;
  title: string;
  consequence: string;
  actionLabel: string;
  onConfirm: () => void | Promise<void>;
  typeToConfirm?: string;
  /** What the person should see before deciding, below the consequence (a list, a note that is still loading). */
  details?: ReactNode;
  /** Holds the action, with this reason, while something the decision needs is still being read. */
  waitReason?: string;
}

const weakLabels = new Set(['موافق', 'تنفيذ', 'نعم', 'تأكيد', 'ok', 'execute', 'yes', 'confirm']);

export function ConfirmAction({
  open,
  onClose,
  title,
  consequence,
  actionLabel,
  onConfirm,
  typeToConfirm,
  details,
  waitReason,
}: ConfirmActionProps) {
  const language = useStandardLanguage();
  const text = standardText[language];
  const inputId = useId();
  const [typed, setTyped] = useState('');
  const [busy, setBusy] = useState(false);
  const [failure, setFailure] = useState<{ attempt: number; message: string } | null>(null);
  const actionButton = useRef<HTMLButtonElement>(null);
  const operation = useRef(0);
  const matches = !typeToConfirm || typed.trim() === typeToConfirm.trim();
  const disabledReason = waitReason ? waitReason : matches ? undefined : language === 'ar'
    ? `اكتب «${typeToConfirm}» كما هو للمتابعة.`
    : `Type “${typeToConfirm}” exactly to continue.`;

  useEffect(() => {
    if (!import.meta.env.DEV) return;
    if (!consequence.trim()) {
      console.error('ConfirmAction requires a consequence. Undoable actions belong in UndoBar.');
    }
    if (weakLabels.has(actionLabel.trim().toLowerCase())) {
      console.error('ConfirmAction actionLabel must name the irreversible action with a specific verb.');
    }
  }, [actionLabel, consequence]);

  useEffect(() => {
    operation.current += 1;
    if (!open) return;
    setTyped('');
    setBusy(false);
    setFailure(null);
  }, [open]);

  useEffect(() => () => {
    operation.current += 1;
  }, []);

  const requestClose = () => {
    if (!busy) onClose();
  };

  const confirm = async () => {
    if (busy || !matches) return;
    const id = ++operation.current;
    setBusy(true);
    try {
      await onConfirm();
      if (operation.current !== id) return;
      setBusy(false);
      setFailure(null);
      onClose();
    } catch (reason) {
      if (operation.current !== id) return;
      setBusy(false);
      setFailure((current) => ({
        attempt: (current?.attempt ?? 0) + 1,
        message: userFacingMessage(reason, language === 'ar'
          ? 'لم يكتمل الإجراء. لم يتغير شيء. استخدم الزر الأحمر لإعادة المحاولة.'
          : 'The action did not complete. Nothing changed. Use the red button to try again.'),
      }));
      actionButton.current?.focus();
      throw reason;
    }
  };

  return (
    <Overlay
      open={open}
      onClose={requestClose}
      title={title}
      replace
      closeBlocked={busy}
      closeDisabledReason={busy ? text.running : undefined}
      // The red button and «إلغاء» share the pop-up's own action row (Saad, 21 Dec 2026: the red one stretched across
      // the card with «إلغاء» alone under it): side by side and sized to their words on a computer, stacked full width
      // on a phone's sheet, as every other pop-up's buttons.
      primary={{
        label: actionLabel,
        tone: 'danger',
        className: 'standard-confirm__action',
        buttonRef: actionButton,
        busy,
        disabledReason,
        onClick: async () => {
          try {
            await confirm();
          } catch {
            return;
          }
        },
      }}
      secondary={{
        label: text.cancel,
        onClick: requestClose,
        disabledReason: busy ? text.running : undefined,
        // Focus opens on the typed name when there is one, otherwise on Cancel: never on the danger button (P3.2).
        initialFocus: !typeToConfirm,
      }}
    >
      <p className="standard-confirm__consequence">{consequence}</p>
      {details}
      {failure && (
        <FailureBanner
          message={failure.message}
          attempt={failure.attempt}
          returnFocusRef={actionButton}
          onClose={() => setFailure(null)}
        />
      )}
      {typeToConfirm && (
        <div className="standard-confirm__field">
          <label htmlFor={inputId}>{language === 'ar' ? 'للتأكيد اكتب:' : 'To confirm, type:'} <bdi>{typeToConfirm}</bdi></label>
          <input
            id={inputId}
            value={typed}
            onChange={(event) => setTyped(event.target.value)}
            autoComplete="off"
            disabled={busy}
            data-overlay-initial-focus
          />
        </div>
      )}
    </Overlay>
  );
}
