import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Overlay } from '@/components/ui/standard/Overlay';
import { TextField } from '@/components/ui/standard/Field';
import { FailureBanner } from '@/components/ui/standard/FailureBanner';
import { createFolder } from '@/lib/files/client';
import type { FolderRow } from '@/types';

interface Props {
  open: boolean;
  parentFolderId: string | null;
  existingNames: string[];
  onClose: () => void;
  onCreated: (folder: FolderRow) => void;
}

export default function CreateFolderModal({ open, parentFolderId, existingNames, onClose, onCreated }: Props) {
  const { t } = useTranslation();
  const [name, setName] = useState('');
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [attempt, setAttempt] = useState(0);

  const reset = () => {
    setName('');
    setError(null);
    setSubmitting(false);
  };

  const submit = async () => {
    const trimmed = name.trim();
    if (!trimmed) return;
    if (existingNames.includes(trimmed)) {
      setError(t('files.new_folder.duplicate'));
      setAttempt((n) => n + 1);
      return;
    }
    setSubmitting(true);
    setError(null);
    try {
      const folder = await createFolder(trimmed, parentFolderId);
      onCreated(folder);
      reset();
      onClose();
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
      setAttempt((n) => n + 1);
    } finally {
      setSubmitting(false);
    }
  };

  const close = () => { reset(); onClose(); };

  return (
    <Overlay
      open={open}
      onClose={close}
      closeBlocked={submitting}
      title={t('files.new_folder.title')}
      primary={{
        label: t('common.create'),
        onClick: () => submit(),
        busy: submitting,
        disabledReason: name.trim() ? undefined : t('files.new_folder.placeholder'),
      }}
    >
      <form onSubmit={(e) => { e.preventDefault(); void submit(); }}>
        <TextField
          id="new-folder-name"
          label={t('files.new_folder.title')}
          value={name}
          dir="auto"
          placeholder={t('files.new_folder.placeholder')}
          onChange={(v) => { setName(v); if (error) setError(null); }}
        />
      </form>
      {/* A refusal stays on screen until the person closes it or tries again (D7). */}
      {error && (
        <div className="mt-3">
          <FailureBanner message={error} attempt={attempt} onRetry={() => submit()} onClose={() => setError(null)} />
        </div>
      )}
    </Overlay>
  );
}
