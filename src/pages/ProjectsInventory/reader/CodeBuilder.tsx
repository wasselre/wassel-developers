import { useState, type DragEvent } from 'react';
import { Button } from '@/components/ui/standard/Button';
import { TextField } from '@/components/ui/standard/Field';
import { Num } from '@/components/ui/standard/Num';
import type { ReaderText } from './readerText';

/** One piece of a code: a fact of the unit, the running number, or fixed text such as "-". */
export type Piece = { kind: 'building' | 'floor' | 'model' | 'number' } | { kind: 'seq'; digits: number } | { kind: 'text'; text: string };

/** A template as pieces: `{building}-{floor}{seq:02}` → building, "-", floor, seq of 2 digits. */
export function piecesOf(template: string): Piece[] {
  const out: Piece[] = [];
  for (const m of template.matchAll(/\{(building|floor|model|number)\}|\{seq(?::(\d+))?\}|([^{]+|\{)/g)) {
    if (m[1]) out.push({ kind: m[1] as 'building' | 'floor' | 'model' | 'number' });
    else if (m[0].startsWith('{seq')) out.push({ kind: 'seq', digits: m[2] ? Number(m[2]) : 1 });
    else out.push({ kind: 'text', text: m[3] ?? m[0] });
  }
  return out;
}

export function templateOf(pieces: readonly Piece[]): string {
  return pieces.map((p) => (p.kind === 'text' ? p.text.replace(/[{}]/g, '') : p.kind === 'seq' ? `{seq:${String(p.digits).padStart(2, '0')}}` : `{${p.kind}}`)).join('');
}

/**
 * Builds a unit code from pieces instead of typing a template (owner, 17 Nov). The code reads as one row
 * of pieces, in order. Drag a piece from the choices into the code, or tap it to add it at the end; drag
 * pieces within the code to reorder them. Tapping a piece selects it, and its move and remove buttons stay
 * in one place under the code, so a keyboard or phone user keeps their place while moving it (UI review
 * r1, UI-N2, UI-N4). Pieces that cannot be added now are not offered (UI-N3).
 */
export function CodeBuilder({ label, template, offered, onChange, example, problem, t }: {
  label: string;
  template: string;
  offered: Piece['kind'][];
  onChange: (template: string) => void;
  example?: string;
  problem?: string;
  t: ReaderText;
}) {
  const pieces = piecesOf(template);
  const [text, setText] = useState('');
  const [chosen, setChosen] = useState<number | null>(null);
  const [dragging, setDragging] = useState<{ from: 'code'; at: number } | { from: 'choices'; piece: Piece } | null>(null);
  const set = (next: Piece[]): void => onChange(templateOf(next));
  const pieceName = (p: Piece): string => (p.kind === 'text' ? `«${p.text}»` : p.kind === 'seq' ? t.pieces.seq(p.digits) : t.pieces[p.kind]);
  const chipText = (p: Piece): string => (p.kind === 'text' ? p.text : p.kind === 'seq' ? '1'.padStart(p.digits, '0') : t.pieces[p.kind]);
  const insertAt = (piece: Piece, at: number): void => set([...pieces.slice(0, at), piece, ...pieces.slice(at)]);
  const move = (from: number, to: number): void => {
    if (to < 0 || to >= pieces.length) return;
    const next = [...pieces];
    const [p] = next.splice(from, 1);
    next.splice(to, 0, p!);
    set(next);
    if (chosen === from) setChosen(to);
  };
  const dropOn = (at: number) => (e: DragEvent): void => {
    e.preventDefault();
    if (!dragging) return;
    if (dragging.from === 'choices') insertAt(dragging.piece, at);
    else move(dragging.at, dragging.at < at ? at - 1 : at);
    setDragging(null);
  };
  const choice = (kind: Piece['kind']): Piece => (kind === 'seq' ? { kind: 'seq', digits: 2 } : { kind } as Piece);
  const seq = pieces.find((p): p is Extract<Piece, { kind: 'seq' }> => p.kind === 'seq');
  const facts = offered.filter((k) => k !== 'text' && !pieces.some((p) => p.kind === k));
  const selected = chosen !== null && chosen < pieces.length ? chosen : null;
  const id = label.replace(/\s+/g, '-');
  return (
    <div className="code-builder">
      <p className="reader__group-label" id={`${id}-label`}>{label}</p>
      <ol className="code-builder__code" aria-labelledby={`${id}-label`} dir="ltr" onDragOver={(e) => e.preventDefault()} onDrop={dropOn(pieces.length)}>
        {pieces.length === 0 && <li className="reader__note" dir="auto">{t.pieces.empty}</li>}
        {pieces.map((p, i) => (
          <li key={i} className="code-builder__piece" draggable
            onDragStart={() => setDragging({ from: 'code', at: i })} onDragEnd={() => setDragging(null)}
            onDragOver={(e) => e.preventDefault()} onDrop={(e) => { e.stopPropagation(); dropOn(i)(e); }}>
            <Button tone={selected === i ? 'secondary' : 'quiet'} aria-pressed={selected === i} aria-label={pieceName(p)}
              onClick={() => setChosen(selected === i ? null : i)}><span dir="auto">{chipText(p)}</span></Button>
          </li>
        ))}
      </ol>
      {selected !== null && (
        <div className="reader__row" role="group" aria-label={pieceName(pieces[selected]!)}>
          <span className="reader__note" dir="auto">{pieceName(pieces[selected]!)}</span>
          {selected > 0 && <Button tone="secondary" onClick={() => move(selected, selected - 1)}>{t.pieces.earlierShort}</Button>}
          {selected < pieces.length - 1 && <Button tone="secondary" onClick={() => move(selected, selected + 1)}>{t.pieces.laterShort}</Button>}
          <Button tone="quiet" onClick={() => { set(pieces.filter((_, j) => j !== selected)); setChosen(null); }}>{t.pieces.removeShort}</Button>
        </div>
      )}
      <p className="reader__note">{t.pieces.hint}</p>
      <ul className="code-builder__choices" aria-label={t.pieces.add}>
        {facts.filter((k) => k !== 'seq' || !seq).map((kind) => (
          <li key={kind} draggable onDragStart={() => setDragging({ from: 'choices', piece: choice(kind) })} onDragEnd={() => setDragging(null)}>
            <Button tone="secondary" onClick={() => set([...pieces, choice(kind)])}>+ {kind === 'seq' ? t.pieces.seqPlain : t.pieces[kind as 'building' | 'floor' | 'model' | 'number']}</Button>
          </li>
        ))}
        {offered.includes('text') && ['-', '/', '.'].map((sep) => (
          <li key={sep} draggable onDragStart={() => setDragging({ from: 'choices', piece: { kind: 'text', text: sep } })} onDragEnd={() => setDragging(null)}>
            <Button tone="secondary" onClick={() => set([...pieces, { kind: 'text', text: sep }])} aria-label={t.pieces.addText(sep)}>+ <span dir="ltr">{sep}</span></Button>
          </li>
        ))}
      </ul>
      {offered.includes('text') && (
        <div className="reader__row">
          <TextField id={`${id}-text`} label={t.pieces.fixedText} value={text} onChange={setText} dir="auto" />
          {text.trim() && <Button tone="secondary" onClick={() => { set([...pieces, { kind: 'text', text: text.trim() }]); setText(''); }}>{t.pieces.addFixed}</Button>}
        </div>
      )}
      {seq && (
        <div className="reader__row" role="group" aria-label={t.pieces.digits}>
          <span className="reader__note">{t.pieces.digits}</span>
          {[1, 2, 3, 4].map((d) => (
            <Button key={d} tone={seq.digits === d ? 'secondary' : 'quiet'} aria-pressed={seq.digits === d}
              onClick={() => set(pieces.map((p) => (p.kind === 'seq' ? { kind: 'seq', digits: d } : p)))}>{t.pieces.digitsExample(d)}</Button>
          ))}
        </div>
      )}
      {example && <p className="reader__note" role="status">{t.preview}: {example.split(' · ').map((code, i) => <span key={i}>{i > 0 && ' · '}<bdi dir="ltr"><Num>{code}</Num></bdi></span>)}</p>}
      {problem && <p className="reader__field-problem">{problem}</p>}
    </div>
  );
}
