import { useEffect, useId, useRef, useState } from 'react';
import { Button } from './Button';
import { FailureBanner } from './FailureBanner';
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
}

export function ConfirmAction({
  open,
  onClose,
  title,
  consequence,
  actionLabel,
  onConfirm,
  typeToConfirm,
}: ConfirmActionProps) {
  const inputId = useId();
  const [typed, setTyped] = useState('');
  const [busy, setBusy] = useState(false);
  const [failure, setFailure] = useState<{ attempt: number; message: string } | null>(null);
  const actionButton = useRef<HTMLButtonElement>(null);
  const operation = useRef(0);
  const matches = !typeToConfirm || typed.trim() === typeToConfirm.trim();
  const disabledReason = matches ? undefined : `اكتب «${typeToConfirm}» كما هو للمتابعة.`;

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
        message: userFacingMessage(reason, 'لم يكتمل الإجراء. لم يتغير شيء. يمكنك إعادة المحاولة.'),
      }));
      throw reason;
    }
  };

  return (
    <Overlay
      open={open}
      onClose={onClose}
      title={title}
      secondary={{ label: 'إلغاء', onClick: onClose }}
    >
      <p className="standard-confirm__consequence">{consequence}</p>
      {failure && (
        <FailureBanner
          message={failure.message}
          attempt={failure.attempt}
          returnFocusRef={actionButton}
          onRetry={confirm}
          onClose={() => setFailure(null)}
        />
      )}
      {typeToConfirm && (
        <div className="standard-confirm__field">
          <label htmlFor={inputId}>للتأكيد اكتب: <bdi>{typeToConfirm}</bdi></label>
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
      <Button
        ref={actionButton}
        tone="danger"
        fullWidth
        busy={busy}
        disabledReason={disabledReason}
        className="standard-confirm__action"
        onClick={async () => {
          try {
            await confirm();
          } catch {
            return;
          }
        }}
      >
        {actionLabel}
      </Button>
    </Overlay>
  );
}
