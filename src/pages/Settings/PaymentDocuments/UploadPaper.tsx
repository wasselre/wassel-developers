/**
 * The upload pop-up for one paper (P3.5: a centred card over a blurred page on a computer, a sheet on a phone; never a
 * side panel): its typed details side by side, then the file (PDF, PNG, JPEG or WEBP up to 3 MB), with the upload's
 * progress (P9.3). A personal detail already saved shows masked and may be left empty to keep it.
 */
import { useMemo, useRef, useState } from 'react';
import { DatePicker } from '@/components/ui/standard/DatePicker';
import { FailureBanner } from '@/components/ui/standard/FailureBanner';
import { FileAdder } from '@/components/ui/standard/FileAdder';
import { FormRow, TextField } from '@/components/ui/standard/Field';
import { fileSize } from '@/components/ui/standard/files';
import { Overlay } from '@/components/ui/standard/Overlay';
import { UserFacingError } from '@/components/ui/standard/UserFacingError';
import type { PaymentDocumentsApi } from '@/lib/payments/api';
import { PaymentDocumentsError } from '@/lib/payments/api';
import { cleanDetails, DOC_SPECS, docTitle, detailsProblems, problemWords, type FieldSpec } from '@/lib/payments/documentTypes';
import { checkPaperFile, fileProblemWords, PAPER_ACCEPT } from '@/lib/payments/fileRules';
import { reasonWords } from '@/lib/payments/reasons';
import type { PaperRow } from '@/lib/payments/status';
import { T, U, type Lang } from './texts';
import { ProfileNumber } from './ProfileNumber';

const EXAMPLES: Partial<Record<FieldSpec['key'], string>> = {
  number: '7000000001', iban: `SA${'0'.repeat(22)}`, id: '1000000000', mobile: '0500000000', holder: 'شركة …', postal_code: '12345',
  building_number: '1234', secondary_number: '5678', country: 'SA',
};

export function UploadPaper({ row, api, lang, onClose, onSaved, canOpenProfile = false }: {
  row: PaperRow;
  api: PaymentDocumentsApi;
  lang: Lang;
  onClose: () => void;
  onSaved: () => Promise<void>;
  canOpenProfile?: boolean;
}) {
  const u = U[lang];
  const spec = DOC_SPECS[row.type];
  const saved = row.paper?.details ?? {};
  // The CR and VAT numbers come from the Company profile: never typed here, never asked for.
  const fromProfile = Boolean(row.profile);
  const savedKeys = useMemo(() => new Set([...Object.keys(saved), ...(fromProfile ? ['number'] : [])]), [saved, fromProfile]);
  const typed = spec.fields.filter((f) => !(fromProfile && f.key === 'number'));
  const [values, setValues] = useState<Record<string, string>>({});
  const [touched, setTouched] = useState<Record<string, boolean>>({});
  const [file, setFile] = useState<File | null>(null);
  const [fileError, setFileError] = useState('');
  const [progress, setProgress] = useState<number | null>(null);
  const [busy, setBusy] = useState(false);
  const [done, setDone] = useState(false);
  const [failure, setFailure] = useState<{ message: string; attempt: number; retry: boolean } | null>(null);
  const abort = useRef<AbortController | null>(null);
  const [serverProblems, setServerProblems] = useState<Record<string, string>>({});
  const [tried, setTried] = useState(false);

  const problems = detailsProblems(row.type, values, savedKeys);
  const hasFile = Boolean(row.paper?.file);
  const needsFile = row.requiresUpload && !hasFile && !file;
  const title = docTitle(row.type, row.index, row.count, lang);

  const errorFor = (field: FieldSpec) => {
    const p = problems[field.key] ?? (serverProblems[field.key] as 'format' | 'required' | undefined);
    return p && (touched[field.key] || tried) ? problemWords(field, p, lang) : undefined;
  };
  const set = (key: string) => (value: string) => {
    setValues((v) => ({ ...v, [key]: value }));
    setServerProblems((p) => { const next = { ...p }; delete next[key]; return next; });
  };

  const save = async () => {
    setTried(true);
    if (Object.keys(problems).length || needsFile) {
      if (needsFile) setFileError(u.needFile);
      throw new UserFacingError(u.notSaved);
    }
    setBusy(true);
    setFailure(null);
    if (file) setProgress(0);
    const controller = new AbortController();
    abort.current = controller;
    try {
      await api.save({ type: row.type, index: row.index, details: cleanDetails(row.type, values), file }, lang, (p) => setProgress(p), controller.signal);
      setDone(true);
      await onSaved();
    } catch (e) {
      if (e instanceof PaymentDocumentsError && Object.keys(e.problems).length) setServerProblems(e.problems);
      const cancelled = e instanceof PaymentDocumentsError && e.kind === 'cancelled';
      // A cancelled or broken upload may have saved the details already: the list shows what was kept.
      if (cancelled || (e instanceof PaymentDocumentsError && e.retryable)) void onSaved().catch(() => undefined);
      setFailure((f) => ({ message: e instanceof UserFacingError ? e.message : u.notSaved, attempt: (f?.attempt ?? 0) + 1,
        retry: cancelled || (e instanceof PaymentDocumentsError && e.retryable) }));
      throw e;
    } finally {
      abort.current = null;
      setBusy(false);
      setProgress(null);
    }
  };

  const field = (f: FieldSpec) => {
    const label = lang === 'ar' ? f.ar : f.en;
    const savedValue = saved[f.key];
    const keep = savedValue ? u.keep(savedValue) : undefined;
    if (f.kind === 'date') {
      return (
        <div key={f.key} className="pay-docs__field">
          <DatePicker label={label} value={values[f.key] ?? ''} onChange={(v) => { set(f.key)(v); setTouched((t) => ({ ...t, [f.key]: true })); }}
            past={f.key === 'date_of_birth'} allowPast={f.key === 'date_of_birth'} optional={Boolean(keep)} />
          {keep && <p className="pay-docs__keep">{keep}</p>}
          {errorFor(f) && <p className="pay-docs__field-error" role="alert">{errorFor(f)}</p>}
        </div>
      );
    }
    const latin = f.kind !== 'text';
    return (
      <TextField key={f.key} label={label} value={values[f.key] ?? ''} onChange={set(f.key)} onBlur={() => setTouched((t) => ({ ...t, [f.key]: true }))}
        error={errorFor(f)} hint={keep} required={f.required && !keep} optional={!f.required || Boolean(keep)}
        dir={latin ? 'ltr' : 'auto'} inputMode={latin && f.kind !== 'iban' && f.kind !== 'country' ? 'numeric' : undefined}
        maxLength={f.kind === 'iban' ? 34 : 255} autoComplete="off"
        placeholder={keep ? undefined : EXAMPLES[f.key] ? `${u.example} ${EXAMPLES[f.key]}` : undefined} />
    );
  };

  return (
    <Overlay open onClose={() => { if (!busy) onClose(); }} title={u.title(title)} closeBlocked={busy} closeDisabledReason={busy ? u.wait : undefined}
      primary={{ label: hasFile && !file ? u.saveOnly : u.save, busy, result: done ? 'saved' : undefined, onResultEnd: onClose, onClick: save }}
      secondary={{ label: busy ? u.cancelUpload : u.cancel, onClick: () => { if (busy) abort.current?.abort(); else onClose(); } }}>
      <div className="pay-docs__upload">
        {row.status === 'needs_new' && row.reasons.length > 0 && (
          <p className="pay-docs__reason"><strong>{u.reason}</strong> {row.reasons.map((code) => reasonWords(code, lang)).join(' ')}</p>
        )}
        {fromProfile && <ProfileNumber row={row} t={T[lang]} lang={lang} canOpenProfile={canOpenProfile} />}
        {typed.length > 0 && (
          <FormRow className="pay-docs__fields">{typed.map(field)}</FormRow>
        )}
        <div className="pay-docs__file-pick">
          <h3>{u.file}</h3>
          {hasFile && !file && row.paper?.file && <p className="pay-docs__quiet"><bdi>{u.current(row.paper.file.name)}</bdi></p>}
          {file ? (
            <div className="pay-docs__chosen">
              <span className="pay-docs__chosen-name"><bdi>{file.name}</bdi> · <bdi>{fileSize(file.size, lang)}</bdi></span>
              {progress !== null && (
                <div className="pay-docs__progress" role="progressbar" aria-valuemin={0} aria-valuemax={100} aria-valuenow={progress} aria-label={u.uploading(progress)}>
                  <span style={{ inlineSize: `${progress}%` }} />
                  <span className="pay-docs__progress-words">{u.uploading(progress)}</span>
                </div>
              )}
            </div>
          ) : null}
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
          {fileError && <p className="pay-docs__field-error" role="alert">{fileError}</p>}
        </div>
        {failure && <FailureBanner message={failure.message} attempt={failure.attempt} onClose={() => setFailure(null)} {...(failure.retry ? { onRetry: save } : {})} />}
      </div>
    </Overlay>
  );
}
