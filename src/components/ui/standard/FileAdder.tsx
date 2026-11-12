import { useId, useState, type ChangeEvent, type DragEvent, type ReactNode } from 'react';
import { icons, type StandardIcon } from './icons';
import { standardDirection, useStandardLanguage } from './language';
import { useNarrowScreen } from './responsive';
import './tokens.css';
import './Files.css';

const TEXT = {
  ar: {
    group: 'إضافة الملفات',
    camera: 'تصوير',
    gallery: 'من الصور',
    file: 'ملف',
    drop: 'اسحب الملفات إلى هنا أو',
    choose: 'اختر ملفاً',
    hint: 'PDF أو صورة',
  },
  en: {
    group: 'Add files',
    camera: 'Take photo',
    gallery: 'From photos',
    file: 'File',
    drop: 'Drag files here or',
    choose: 'Choose a file',
    hint: 'PDF or image',
  },
} as const;

export interface FileAdderProps {
  onAdd: (files: File[]) => void;
  /** What the "ملف" choice and the computer picker accept. */
  accept?: string;
  multiple?: boolean;
  /** A line under the choices ("PDF أو صورة · حتى 10 ميجابايت"). */
  hint?: string;
  /** The group's name for screen readers. */
  label?: string;
  /** Shown instead of the choices when adding is not possible right now (W7). */
  disabledReason?: string;
}

function selected(event: ChangeEvent<HTMLInputElement>, onAdd: (files: File[]) => void) {
  const files = Array.from(event.target.files ?? []);
  event.target.value = '';
  if (files.length) onAdd(files);
}

/** A real file input inside its label, so the whole choice opens the picker and the input keeps its name (A2). */
export function FileInputLabel({
  className,
  accept,
  multiple,
  capture,
  disabled,
  onAdd,
  ariaLabel,
  children,
}: {
  className: string;
  accept?: string;
  multiple?: boolean;
  capture?: 'environment' | 'user';
  disabled?: boolean;
  onAdd: (files: File[]) => void;
  ariaLabel?: string;
  children: ReactNode;
}) {
  return (
    <label className={`${className} standard-file-input${disabled ? ' standard-file-input--disabled' : ''}`}>
      <input
        type="file"
        className="standard-visually-hidden"
        accept={accept}
        multiple={multiple}
        capture={capture}
        disabled={disabled}
        aria-label={ariaLabel}
        onChange={(event) => selected(event, onAdd)}
      />
      {children}
    </label>
  );
}

function Choice({ icon: Icon, label, ...input }: {
  icon: StandardIcon;
  label: string;
  accept?: string;
  multiple?: boolean;
  capture?: 'environment';
  disabled?: boolean;
  onAdd: (files: File[]) => void;
}) {
  return (
    <FileInputLabel className="standard-file-adder__choice" {...input}>
      <Icon className="standard-file-adder__choice-icon" size={24} />
      <span>{label}</span>
    </FileInputLabel>
  );
}

/** P9.2: three large choices on a phone (تصوير، من الصور، ملف), drag and drop plus a button on a computer. */
export function FileAdder({
  onAdd,
  accept = 'image/*,application/pdf',
  multiple = true,
  hint,
  label,
  disabledReason,
}: FileAdderProps) {
  const language = useStandardLanguage();
  const text = TEXT[language];
  const narrow = useNarrowScreen();
  const groupId = useId();
  const reasonId = useId();
  const [dragging, setDragging] = useState(false);
  const disabled = Boolean(disabledReason?.trim());
  const groupLabel = label ?? text.group;

  const drop = (event: DragEvent<HTMLDivElement>) => {
    event.preventDefault();
    setDragging(false);
    if (disabled) return;
    const files = Array.from(event.dataTransfer.files ?? []);
    if (files.length) onAdd(multiple ? files : files.slice(0, 1));
  };

  return (
    <div
      className={`standard-file-adder${narrow ? ' standard-file-adder--phone' : ' standard-file-adder--computer'}`}
      dir={standardDirection(language)}
      role="group"
      aria-labelledby={groupId}
      aria-describedby={disabled ? reasonId : undefined}
    >
      <span id={groupId} className="standard-visually-hidden">{groupLabel}</span>
      {narrow ? (
        <div className="standard-file-adder__choices">
          <Choice icon={icons.camera} label={text.camera} accept="image/*" capture="environment" disabled={disabled} onAdd={onAdd} />
          <Choice icon={icons.image} label={text.gallery} accept="image/*" multiple={multiple} disabled={disabled} onAdd={onAdd} />
          <Choice icon={icons.fileText} label={text.file} accept={accept} multiple={multiple} disabled={disabled} onAdd={onAdd} />
        </div>
      ) : (
        <div
          className={`standard-file-adder__drop${dragging ? ' standard-file-adder__drop--active' : ''}`}
          data-dragging={dragging || undefined}
          onDragEnter={(event) => { event.preventDefault(); if (!disabled) setDragging(true); }}
          onDragOver={(event) => { event.preventDefault(); event.dataTransfer.dropEffect = disabled ? 'none' : 'copy'; }}
          onDragLeave={(event) => {
            if (!event.currentTarget.contains(event.relatedTarget as Node | null)) setDragging(false);
          }}
          onDrop={drop}
        >
          <icons.upload className="standard-file-adder__drop-icon" size={24} />
          <p className="standard-file-adder__drop-text">{text.drop}</p>
          <FileInputLabel
            className="standard-button standard-button--secondary standard-file-button"
            accept={accept}
            multiple={multiple}
            disabled={disabled}
            onAdd={onAdd}
          >
            {text.choose}
          </FileInputLabel>
        </div>
      )}
      {disabled
        ? <p id={reasonId} className="standard-file-adder__reason">{disabledReason}</p>
        : <p className="standard-file-adder__hint">{hint ?? text.hint}</p>}
    </div>
  );
}
