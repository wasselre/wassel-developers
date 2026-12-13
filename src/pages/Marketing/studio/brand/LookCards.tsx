/** The brand board's look: the logo on light and dark, the colours as swatches, and the fonts' names with a sample. */
import { useRef } from 'react';
import { ImageIcon, Palette, Plus, Type, Upload, X } from 'lucide-react';
import { Button, IconButton } from '@/components/ui/standard/Button';
import { EmptyLine } from '@/components/ui/standard/EmptyLine';
import { TextField } from '@/components/ui/standard/Field';
import type { BrandColor } from '@/lib/studioWriter/core';
import { useStudio } from '../../StudioWorkspace';
import { BrandCard, useNewRowFocus, type BrandEditProps } from './BrandCard';
import { colourCodeOk, tidyColourCode } from './colourCode';

export function LogoCard({ logo, canEdit, changed, onFile }: { logo: string; canEdit: boolean; changed: boolean; onFile: (file: File) => void }) {
  const s = useStudio();
  const input = useRef<HTMLInputElement>(null);
  const upload = s.text('رفع شعار', 'Upload a logo');
  return (
    <BrandCard className="br-third" title={s.text('الشعار', 'Logo')} icon={<ImageIcon />} changed={changed}
      foot={canEdit && <>
        <Button tone="secondary" icon={<Upload />} onClick={() => input.current?.click()}>{upload}</Button>
        <input ref={input} hidden type="file" aria-label={upload} accept="image/png,image/jpeg,image/webp,image/svg+xml" onChange={(e) => {
          const file = e.target.files?.[0];
          if (file) onFile(file);
        }} />
      </>}>
      {logo ? (
        <div className="br-logos">
          <span className="br-logo"><img src={logo} alt={s.text('الشعار على خلفية فاتحة', 'Logo on a light background')} /></span>
          <span className="br-logo br-logo--dark"><img src={logo} alt={s.text('الشعار على خلفية داكنة', 'Logo on a dark background')} /></span>
        </div>
      ) : <p className="br-quiet">{s.text('لا شعار بعد', 'No logo yet')}</p>}
    </BrandCard>
  );
}

export function ColoursCard({ b, set, canEdit, changed, editing, onEdit, newHex, onRemove }: BrandEditProps & { newHex: string; onRemove: (index: number) => void }) {
  const s = useStudio();
  const { list, willAdd } = useNewRowFocus(b.colors.length);
  const change = (i: number, patch: Partial<BrandColor>) => set({ colors: b.colors.map((x, k) => (k === i ? { ...x, ...patch } : x)) });
  const add = () => { willAdd(); onEdit(true); set({ colors: [...b.colors, { name: '', hex: newHex }] }); };
  const any = b.colors.length > 0, open = canEdit && editing && any, title = s.text('الألوان', 'Colours');
  const wrong = (hex: string) => (colourCodeOk(tidyColourCode(hex)) ? undefined : s.text('اكتب # ثم 6 خانات: 0-9 أو A-F', 'Write # then 6 of 0-9 or A-F'));
  return (
    <BrandCard className="br-twothirds" title={title} icon={<Palette />} changed={changed} canEdit={canEdit && any} editing={open} onEdit={onEdit}
      foot={open && <Button tone="secondary" icon={<Plus />} onClick={add}>{s.text('لون', 'Colour')}</Button>}>
      {!any && <EmptyLine message={s.text('لا ألوان بعد', 'No colours yet')} action={canEdit ? { label: s.text('إضافة لون', 'Add a colour'), onClick: add } : undefined} />}
      {open && (
        <div className="br-rows" ref={list}>
          {b.colors.map((c, i) => (
            <div className="br-row br-colour" key={i}>
              <input type="color" className="br-colour__box" aria-label={s.text('اللون', 'Colour')} value={colourCodeOk(c.hex) ? c.hex : newHex} onChange={(e) => change(i, { hex: e.target.value })} />
              <TextField className="br-colour__name" label={s.text('اسم اللون', 'Colour name')} dir="auto" value={c.name} onChange={(name) => change(i, { name })} />
              <TextField className="br-colour__code" label={s.text('رمز اللون', 'Colour code')} dir="ltr" value={c.hex} validate={wrong} onChange={(hex) => change(i, { hex })}
                onBlur={() => { const hex = tidyColourCode(c.hex); if (hex !== c.hex) change(i, { hex }); }} />
              <IconButton className="br-remove" label={s.text('حذف', 'Remove')} icon={<X />} onClick={() => onRemove(i)} />
            </div>
          ))}
        </div>
      )}
      {any && !open && (
        <ul className="br-swatches" aria-label={title}>
          {b.colors.map((c, i) => (
            <li key={i}>
              <span className="br-swatch" style={colourCodeOk(c.hex) ? { background: c.hex } : undefined} aria-hidden="true" />
              <strong dir="auto" title={c.name}>{c.name.trim() || s.text('بلا اسم', 'No name')}</strong>
              {colourCodeOk(c.hex) ? <span className="br-swatch__code"><bdi dir="ltr">{c.hex}</bdi></span> : <span className="br-wrong">{s.text('صحّح الرمز', 'Fix the code')}</span>}
            </li>
          ))}
        </ul>
      )}
    </BrandCard>
  );
}

/** The font the app itself loads, so the one whose sample is true. */
const APP_FONT = 'tajawal';

export function TypeCard({ b, set, canEdit, changed, editing, onEdit }: BrandEditProps) {
  const s = useStudio();
  const open = canEdit && editing;
  const rows = [
    { key: 'heading' as const, label: s.text('خط العناوين', 'Heading font'), sample: s.text('عنوان في سطر واحد', 'A heading in one line') },
    { key: 'body' as const, label: s.text('خط النص', 'Body font'), sample: s.text('وهذا نص يُقرأ تحت العنوان.', 'And text that reads under it.') },
  ];
  const another = rows.some((row) => { const font = b.fonts[row.key]?.trim().toLowerCase(); return font && font !== APP_FONT; });
  return (
    <BrandCard className="br-half" title={s.text('الخطوط', 'Type')} icon={<Type />} changed={changed} canEdit={canEdit} editing={editing} onEdit={onEdit}>
      {open && (
        <div className="br-pair">
          {rows.map((row) => <TextField key={row.key} label={row.label} dir="ltr" value={b.fonts[row.key] ?? ''} onChange={(font) => set({ fonts: { ...b.fonts, [row.key]: font } })} />)}
        </div>
      )}
      <div className="br-type">
        {rows.map((row) => (
          <div key={row.key}>
            {!open && <p className="br-type__font"><span>{row.label}</span><strong>{b.fonts[row.key]?.trim() ? <bdi>{b.fonts[row.key]}</bdi> : s.text('لم يُحدد بعد', 'Not set yet')}</strong></p>}
            <p className={`br-type__${row.key}`}>{row.sample}</p>
          </div>
        ))}
      </div>
      {another && <p className="br-quiet">{s.text('النموذج مرسوم بخط Tajawal، لا بخط الشركة.', 'The sample is drawn in Tajawal, not in the company’s font.')}</p>}
    </BrandCard>
  );
}
