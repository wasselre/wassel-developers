import { useEffect, useState } from 'react';
import { Overlay } from '@/components/ui/standard/Overlay';
import { TextField } from '@/components/ui/standard/Field';
import { APP_UNIT_TYPES } from '@/lib/reader/apply';
import { Choices } from './Choices';
import type { ReaderText } from './readerText';

/**
 * Sets one value on every selected row of the review table: the unit kind from the app's list, or the
 * building. Only the table changes; nothing reaches the units until the reading is saved.
 */
export function BulkSet({ field, count, t, onClose, onSave }: {
  field: 'kind' | 'building' | null;
  count: number;
  t: ReaderText;
  onClose: () => void;
  onSave: (field: 'kind' | 'building', value: string | null) => void;
}) {
  const [value, setValue] = useState('');
  useEffect(() => { setValue(''); }, [field]);
  if (!field) return null;
  const label = field === 'kind' ? t.setKind : t.setBuilding;
  return (
    <Overlay
      open={!!field}
      onClose={onClose}
      title={label}
      primary={{ label: t.apply, onClick: () => onSave(field, value.trim() || null), disabledReason: value.trim() ? undefined : field === 'kind' ? t.chooseKind : t.typeBuilding }}
      secondary={{ label: t.cancel, onClick: onClose, initialFocus: true }}
    >
      <div className="reader">
        <p className="reader__note" style={{ margin: 0 }}>{t.setForSelected} · {count}</p>
        {field === 'kind'
          ? <Choices label={t.fields.kind!} options={APP_UNIT_TYPES.map((k) => ({ value: k, label: k }))} value={value} onChange={setValue} />
          : <TextField id="reader-bulk-building" label={t.fields.building!} value={value} onChange={setValue} dir="auto" />}
      </div>
    </Overlay>
  );
}
