import { useEffect, useMemo, useRef, useState } from 'react';
import { Overlay } from '@/components/ui/standard/Overlay';
import { Button } from '@/components/ui/standard/Button';
import { FailureBanner } from '@/components/ui/standard/FailureBanner';
import { FileAdder } from '@/components/ui/standard/FileAdder';
import RecordFormModal from '@/pages/Records/components/RecordFormModal';
import { useAppStore } from '@/stores/appStore';
import { useHas } from '@/lib/access/useAccess';
import { readerAccess, setReaderEnabled, type ReaderAccess } from '@/lib/reader/data';
import { projectPrefill, readProjectInfo, type ProjectFound } from '@/lib/reader/projectInfo';
import type { AppModel } from '@/types';
import { Choices } from '../reader/Choices';
import { addProjectText } from './addProjectText';
import '../reader/reader.css';

export type UnitsHow = 'manual' | 'import' | 'ai';
type ProjectHow = 'manual' | 'ai';
type Step = 'choose' | 'files' | 'reading' | 'found' | 'form';

const SHEET = /\.(xlsx|xls|csv)$/i;

/**
 * "Add project": two questions first — how the project's facts are filled (by hand or by the AI reader)
 * and how its units are (by hand, by importing a table, or by the AI reader) — then the files when a
 * choice needs them, what the reader found with where it found it, and the project form starting from
 * those values. Nothing is saved before the person saves the form; the units follow on the new project.
 */
export function AddProjectFlow({ projectModel, canCreateUnits, language, onClose, onSaved }: {
  projectModel: AppModel;
  canCreateUnits: boolean;
  language: 'ar' | 'en';
  onClose: () => void;
  onSaved: (projectId: string, units: UnitsHow, files: File[]) => void;
}) {
  const t = addProjectText(language);
  const ar = language === 'ar';
  const records = useAppStore((s) => s.records);
  const canRead = useHas('inventory', 'inventory.reader');
  const [access, setAccess] = useState<ReaderAccess | null>(null);
  const [accessKnown, setAccessKnown] = useState(false);
  const [step, setStep] = useState<Step>('choose');
  const [projectHow, setProjectHow] = useState<ProjectHow>('manual');
  const [unitsHow, setUnitsHow] = useState<UnitsHow>(canCreateUnits ? 'manual' : 'import');
  const [files, setFiles] = useState<File[]>([]);
  const [found, setFound] = useState<{ prefill: Record<string, unknown>; found: ProjectFound[]; developerUnmatched: string | null } | null>(null);
  const [failure, setFailure] = useState<{ message: string; attempt: number } | null>(null);
  const abort = useRef<AbortController | null>(null);
  const saved = useRef(false);

  useEffect(() => {
    let live = true;
    readerAccess().then((a) => { if (live) setAccess(a); }).catch(() => { if (live) setAccess(null); }).finally(() => { if (live) setAccessKnown(true); });
    return () => { live = false; abort.current?.abort(); };
  }, []);

  const aiOn = canRead && !!access?.is_enabled;
  const companies = useMemo(() => {
    const field = projectModel.schema.sections.flatMap((s) => s.fields).find((f) => f.name === 'developer');
    const list = field?.lookup_model_id ? records[field.lookup_model_id] ?? [] : [];
    return list.filter((c) => !c.data.company_type || c.data.company_type === 'developer' || (Array.isArray(c.data.company_type) && c.data.company_type.includes('developer')));
  }, [projectModel, records]);

  const needsFiles = projectHow === 'ai' || unitsHow !== 'manual';
  const sheetsOnly = projectHow === 'manual' && unitsHow === 'import';
  const filesProblem = !files.length ? t.chooseFiles : unitsHow === 'import' && !files.some((f) => SHEET.test(f.name)) ? t.chooseSheet : undefined;
  // AI reading off: whoever manages it turns it on here, with no trip to settings (owner, 17 Nov).
  const canTurnOn = canRead && !!access && !access.is_enabled && access.can_manage;
  const notes = [!canRead ? t.noReader : canRead && access && !access.is_enabled ? (canTurnOn ? t.aiOffManager : t.aiOff) : '', !canCreateUnits ? t.noUnitsCreate : ''].filter(Boolean);
  const [turningOn, setTurningOn] = useState(false);
  const turnOn = async (): Promise<void> => {
    setTurningOn(true);
    try {
      await setReaderEnabled(true);
      setAccess(await readerAccess());
    } catch (err) {
      setFailure((f) => ({ message: err instanceof Error ? err.message : String(err), attempt: (f?.attempt ?? 0) + 1 }));
    } finally {
      setTurningOn(false);
    }
  };

  const read = async (): Promise<void> => {
    setFailure(null);
    setStep('reading');
    const controller = new AbortController();
    abort.current = controller;
    try {
      const answer = await readProjectInfo(files, projectModel, ar, controller.signal);
      setFound(projectPrefill(answer, projectModel, companies, ar, files.map((f) => f.name)));
      setStep('found');
    } catch (err) {
      if (controller.signal.aborted) { setStep('files'); return; }
      // The server's own sentence says what failed and whether to try again (UI review recheck 2).
      const why = err instanceof Error ? err.message : String(err);
      setFailure((f) => ({ message: `${why} ${t.manualHint}`, attempt: (f?.attempt ?? 0) + 1 }));
      setStep('files');
    }
  };

  if (step === 'form') {
    return (
      <RecordFormModal
        modelId={projectModel.id}
        recordId={null}
        prefill={found?.prefill}
        onSaved={(id) => {
          saved.current = true;
          const handed = unitsHow === 'import' ? files.filter((f) => SHEET.test(f.name)) : unitsHow === 'ai' ? files : [];
          onSaved(id, unitsHow, handed);
        }}
        onClose={() => { if (!saved.current) onClose(); }}
      />
    );
  }

  if (step === 'choose') {
    return (
      <Overlay open onClose={onClose} title={t.title}
        primary={{ label: t.next, onClick: () => setStep(needsFiles ? 'files' : 'form'), disabledReason: accessKnown ? undefined : t.loading }}
        secondary={{ label: t.cancel, onClick: onClose, initialFocus: true }}>
        <div className="reader">
          {!accessKnown ? <p className="reader__note" role="status">{t.loading}</p> : (
            <>
              <Choices label={t.projectHow} value={projectHow} onChange={(v) => setProjectHow(v as ProjectHow)}
                options={[{ value: 'manual', label: t.projectManual }, ...(aiOn ? [{ value: 'ai', label: t.projectAi }] : [])]} />
              <Choices label={t.unitsHow} value={unitsHow} onChange={(v) => setUnitsHow(v as UnitsHow)}
                options={[
                  ...(canCreateUnits ? [{ value: 'manual', label: t.unitsManual }] : []),
                  ...(canRead ? [{ value: 'import', label: t.unitsImport }] : []),
                  ...(aiOn ? [{ value: 'ai', label: t.unitsAi }] : []),
                ]} />
              <p className="reader__note">{t.unitsLater}</p>
              {notes.map((n) => <p key={n} className="reader__note">{n}</p>)}
              {canTurnOn && (
                <div className="reader__row">
                  <Button tone="secondary" busy={turningOn} onClick={() => { void turnOn(); }}>{t.turnOnAi}</Button>
                </div>
              )}
              {failure && step === 'choose' && <FailureBanner message={failure.message} attempt={failure.attempt} onClose={() => setFailure(null)} />}
            </>
          )}
        </div>
      </Overlay>
    );
  }

  if (step === 'files' || step === 'reading') {
    const reading = step === 'reading';
    return (
      <Overlay open onClose={() => { abort.current?.abort(); onClose(); }} title={t.filesTitle}
        primary={{
          label: projectHow === 'ai' ? t.read : t.next,
          busy: reading,
          disabledReason: reading ? t.reading : filesProblem,
          onClick: () => { if (projectHow === 'ai') void read(); else setStep('form'); },
        }}
        secondary={reading
          ? { label: t.stop, onClick: () => abort.current?.abort() }
          : { label: t.back, onClick: () => setStep('choose'), initialFocus: true }}>
        <div className="reader">
          {failure && <FailureBanner message={failure.message} attempt={failure.attempt} onClose={() => setFailure(null)} />}
          {failure && <div className="reader__row"><Button tone="secondary" onClick={() => { setFound(null); setStep('form'); }}>{t.manualInstead}</Button></div>}
          <p className="reader__lead">{t.filesLead(projectHow === 'ai', unitsHow)}</p>
          <FileAdder onAdd={(added) => setFiles((old) => [...old, ...added.filter((f) => !old.some((o) => o.name === f.name && o.size === f.size))])}
            accept={sheetsOnly ? '.xlsx,.xls,.csv' : '.pdf,.xlsx,.xls,.csv,.jpg,.jpeg,.png,.webp'} multiple
            hint={sheetsOnly ? t.acceptsSheet : t.accepts} label={t.addFiles} disabledReason={reading ? t.reading : undefined} />
          {files.length > 0 && (
            <ul className="reader__files" aria-label={t.chosen(files.length)}>
              {files.map((f) => (
                <li key={`${f.name}-${f.size}`} className="reader__file">
                  <span className="reader__file-name" dir="auto">{f.name}</span>
                  {!reading && <Button tone="quiet" aria-label={t.removeFile(f.name)} onClick={() => setFiles((old) => old.filter((o) => o !== f))}>{t.remove}</Button>}
                </li>
              ))}
            </ul>
          )}
          {reading && <p className="reader__note" role="status">{t.reading}</p>}
        </div>
      </Overlay>
    );
  }

  return (
    <Overlay open onClose={onClose} title={t.foundTitle} size="wide"
      primary={{ label: t.toForm, onClick: () => setStep('form') }}
      secondary={{ label: t.back, onClick: () => setStep('files'), initialFocus: true }}>
      <div className="reader">
        <p className="reader__lead">{found?.found.length ? t.foundLead : t.nothingFound}</p>
        {found?.developerUnmatched && <p className="reader__problem">{t.developerUnmatched(found.developerUnmatched)}</p>}
        {!!found?.found.length && (
          <dl className="reader__found">
            {found.found.map((f) => (
              <div key={f.field}>
                <dt>{f.label}</dt>
                <dd dir="auto">{f.value}</dd>
                {f.source && <dd className="reader__note" dir="auto">{f.source}</dd>}
              </div>
            ))}
          </dl>
        )}
      </div>
    </Overlay>
  );
}
