/**
 * "Add proof of delivery" for one card payment (P3.5: a centred card over a blurred page on a computer, a sheet on a
 * phone): a short note, a file (PDF, PNG, JPEG or WEBP up to 3 MB), or both, with the upload's progress (P9.3) and the
 * saved receipt on the button (P5.1).
 */
import { useRef, useState } from 'react';
import { FailureBanner } from '@/components/ui/standard/FailureBanner';
import { FileAdder } from '@/components/ui/standard/FileAdder';
import { TextField } from '@/components/ui/standard/Field';
import { fileSize } from '@/components/ui/standard/files';
import { Overlay } from '@/components/ui/standard/Overlay';
import { UserFacingError } from '@/components/ui/standard/UserFacingError';
import type { DisputePayment } from '@/lib/payments/disputeEvidence';
import { PaymentDisputesError, type PaymentDisputesApi } from '@/lib/payments/disputesApi';
import { checkPaperFile, fileProblemWords, PAPER_ACCEPT } from '@/lib/payments/fileRules';
import { T, type Lang } from './texts';

export function AddProof({ payment, name, api, lang, onClose, onSaved }: {
  payment: DisputePayment;
  name: string;
  api: PaymentDisputesApi;
  lang: Lang;
  onClose: () => void;
  onSaved: () => Promise<void>;
}) {
  const u = T[lang].proof;
  const [note, setNote] = useState('');
  const [file, setFile] = useState<File | null>(null);
  const [fileError, setFileError] = useState('');
  const [tried, setTried] = useState(false);
  const [progress, setProgress] = useState<number | null>(null);
  const [busy, setBusy] = useState(false);
  const [done, setDone] = useState(false);
  const [failure, setFailure] = useState<{ message: string; attempt: number; retry: boolean } | null>(null);
  const abort = useRef<AbortController | null>(null);

  const noteError = note.trim().length > 1000 ? u.noteLong : undefined;
  // Shown at once on a save with nothing to keep (the field's own error waits for the person to leave the box).
  const nothing = tried && !note.trim() && !file;

  const save = async () => {
    setTried(true);
    if ((!note.trim() && !file) || note.trim().length > 1000) throw new UserFacingError(u.notSaved);
    setBusy(true);
    setFailure(null);
    if (file) setProgress(0);
    const controller = new AbortController();
    abort.current = controller;
    try {
      await api.addProof({ kind: payment.kind, paymentId: payment.payment_id, note: note.trim(), file }, lang, (p) => setProgress(p), controller.signal);
      setDone(true);
      await onSaved();
    } catch (e) {
      const cancelled = e instanceof PaymentDisputesError && e.kind === 'cancelled';
      setFailure((f) => ({ message: e instanceof UserFacingError ? e.message : T[lang].failed, attempt: (f?.attempt ?? 0) + 1,
        retry: cancelled || (e instanceof PaymentDisputesError && e.retryable) }));
      throw e;
    } finally {
      abort.current = null;
      setBusy(false);
      setProgress(null);
    }
  };

  return (
    <Overlay open onClose={() => { if (!busy) onClose(); }} title={u.title(name)} closeBlocked={busy} closeDisabledReason={busy ? u.wait : undefined}
      primary={{ label: u.save, busy, result: done ? 'saved' : undefined, onResultEnd: onClose, onClick: save }}
      secondary={{ label: busy ? u.cancelUpload : u.cancel, onClick: () => { if (busy) abort.current?.abort(); else onClose(); } }}>
      <div className="pay-disputes__proof">
        <TextField label={u.note} value={note} onChange={setNote} textarea rows={3} maxLength={1100} optional={Boolean(file)}
          placeholder={u.noteHint} error={noteError} />
        {nothing && <p className="pay-disputes__error" role="alert">{u.needSomething}</p>}
        <div className="pay-disputes__file-pick">
          <h3>{u.file}</h3>
          {file && (
            <div className="pay-disputes__chosen">
              <span><bdi>{file.name}</bdi> · <bdi>{fileSize(file.size, lang)}</bdi></span>
              {progress !== null && (
                <div className="pay-disputes__progress" role="progressbar" aria-valuemin={0} aria-valuemax={100} aria-valuenow={progress} aria-label={u.uploading(progress)}>
                  <span style={{ inlineSize: `${progress}%` }} />
                  <span className="pay-disputes__progress-words">{u.uploading(progress)}</span>
                </div>
              )}
            </div>
          )}
          {!busy && (
            <FileAdder multiple={false} accept={PAPER_ACCEPT} hint={u.hint} label={file ? u.another : u.file}
              onAdd={(files) => {
                const picked = files[0];
                if (!picked) return;
                const check = checkPaperFile(picked);
                if (!check.ok) { setFileError(fileProblemWords(check.problem, lang)); return; }
                setFileError('');
                setFile(picked);
              }} />
          )}
          {fileError && <p className="pay-disputes__error" role="alert">{fileError}</p>}
        </div>
        {failure && <FailureBanner message={failure.message} attempt={failure.attempt} onClose={() => setFailure(null)} {...(failure.retry ? { onRetry: save } : {})} />}
      </div>
    </Overlay>
  );
}
