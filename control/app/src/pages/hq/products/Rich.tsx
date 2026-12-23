// Shows Markdown text, and lets a person choose lines of it to comment on: drag over words, or press a line and then
// another one to choose everything between them.
import { useEffect, useMemo, useRef, useState, type KeyboardEvent, type ReactNode } from 'react';
import { Check, MessageSquareText, Square, SquareCheck } from 'lucide-react';
import { Button } from '@/components/ui/standard/Button';
import type { Mark } from '../../../data/products';
import { blocks, sections, type Block, type Section } from './markdown';
import { InlineText, useWords } from './parts';

export type Picked = { from: number; to: number };

export function Rich({ text, only, onPick, pickLabel, marks, onMark, spot }: {
  text: string;
  /** Shows only these lines (one section of a plan). */
  only?: Picked;
  onPick?: (lines: Picked) => void;
  pickLabel?: string;
  marks?: readonly Mark[];
  onMark?: (mark: Mark) => void;
  /** Lines to bring into view and light up for a moment. */
  spot?: Picked | null;
}) {
  const { t } = useWords();
  const root = useRef<HTMLDivElement>(null);
  const [picked, setPicked] = useState<Picked | null>(null);
  const [stop, setStop] = useState<number | null>(null);
  const all = useMemo(() => blocks(text), [text]);
  const shown = only ? all.filter((b) => b.from >= only.from && b.to <= only.to) : all;
  useEffect(() => { setPicked(null); setStop(null); }, [text]);
  useEffect(() => {
    if (!spot) return;
    root.current?.querySelector(`[data-from="${shown.find((b) => b.to >= spot.from)?.from ?? -1}"]`)?.scrollIntoView?.({ block: 'center' });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [spot?.from, text]);

  const lineOf = (node: Node | null): Picked | null => {
    const box = (node instanceof Element ? node : node?.parentElement)?.closest('[data-from]');
    return box && root.current?.contains(box) ? { from: Number(box.getAttribute('data-from')), to: Number(box.getAttribute('data-to')) } : null;
  };
  const dragged = () => {
    const selection = typeof window !== 'undefined' ? window.getSelection() : null;
    if (!onPick || !selection || selection.isCollapsed || selection.rangeCount === 0) return false;
    const range = selection.getRangeAt(0);
    const a = lineOf(range.startContainer); const b = lineOf(range.endContainer);
    if (!a && !b) return false;
    setPicked({ from: Math.min((a ?? b!).from, (b ?? a!).from), to: Math.max((a ?? b!).to, (b ?? a!).to) });
    return true;
  };
  const press = (block: Block) => {
    if (!onPick || dragged()) return;
    setPicked((now) => {
      if (now && block.from >= now.from && block.to <= now.to) return null;
      return now ? { from: Math.min(now.from, block.from), to: Math.max(now.to, block.to) } : { from: block.from, to: block.to };
    });
  };
  const inside = (block: Block, lines: Picked | null | undefined) => Boolean(lines && block.from >= lines.from && block.to <= lines.to);
  const overlaps = (block: Block, lines: Picked) => block.from <= lines.to && block.to >= lines.from;
  const attrs = (block: Block, kind = '') => ({
    'data-from': block.from, 'data-to': block.to,
    className: `pr-block ${kind} ${onPick ? 'pr-pick' : ''} ${inside(block, picked) ? 'pr-picked' : ''} ${spot && overlaps(block, spot) ? 'pr-spot' : ''}`,
    ...(onPick ? {
      onClick: (event: { target: EventTarget }) => { if (!(event.target as Element).closest('a, button')) press(block); },
    } : {}),
  });
  // The keyboard's way in: one stop for the whole text, arrows between its lines, Enter to choose one.
  const chooser = (block: Block) => onPick && (
    <button type="button" className="pr-choose" data-line={block.from} tabIndex={block.from === (stop ?? shown.find((b) => b.t !== 'rule')?.from) ? 0 : -1} aria-pressed={inside(block, picked)}
      aria-label={`${t('اختيار السطر', 'Choose line')} ${block.from}`} onFocus={() => setStop(block.from)} onClick={() => press(block)}
      onKeyDown={(event: KeyboardEvent) => {
        if (event.key !== 'ArrowDown' && event.key !== 'ArrowUp') return;
        event.preventDefault();
        const every = [...(root.current?.querySelectorAll<HTMLButtonElement>('.pr-choose') ?? [])];
        every[every.indexOf(event.currentTarget as HTMLButtonElement) + (event.key === 'ArrowDown' ? 1 : -1)]?.focus();
      }}><Check aria-hidden="true" size={16} /></button>
  );
  const margin = (block: Block) => {
    const here = marks?.filter((mark) => overlaps(block, mark) && !shown.some((other) => other.from < block.from && overlaps(other, mark))) ?? [];
    return here.map((mark) => (
      <button key={mark.commentId} type="button" onClick={() => onMark?.(mark)} title={mark.text}
        aria-label={`${t('افتح التعليق', 'Open the comment')}: ${mark.text}`}
        className="ms-1 inline-flex size-11 items-center md:size-8 justify-center rounded-lg align-middle text-brand-copper hover:bg-brand-sand focus-visible:outline-2 focus-visible:outline-brand-copper">
        <MessageSquareText aria-hidden="true" size={16} />
      </button>
    ));
  };
  const bar = (block: Block) => picked && onPick && picked.to >= block.from && picked.to <= block.to && (
    <div key={`bar-${block.from}`} className="my-2 flex flex-wrap items-center gap-2 rounded-xl bg-brand-cream p-2" role="group" aria-label={t('السطور المختارة', 'Chosen lines')}>
      <Button tone="secondary" icon={<MessageSquareText aria-hidden="true" size={18} />} onClick={() => { onPick(picked); setPicked(null); window.getSelection?.()?.removeAllRanges(); }}>
        {pickLabel ?? t('التعليق على هذا', 'Comment on this')}
      </Button>
      <Button tone="quiet" onClick={() => setPicked(null)}>{t('إلغاء الاختيار', 'Clear')}</Button>
    </div>
  );

  const out: ReactNode[] = [];
  for (let i = 0; i < shown.length; i += 1) {
    const block = shown[i]!;
    if (block.t === 'row') {
      const rows = [block];
      while (shown[i + 1]?.t === 'row' && !(shown[i + 1] as typeof block).first) { i += 1; rows.push(shown[i] as typeof block); }
      out.push(
        <div key={block.from} className="pr-table"><table><tbody>
          {rows.map((row) => {
            const Cell = row.head ? 'th' : 'td';
            const { className, ...rest } = attrs(row);
            return <tr key={row.from} {...rest} className={className.replace('pr-block', '')}>{row.cells.map((cell, index) => <Cell key={index} dir="auto">{index === 0 && chooser(row)}<InlineText text={cell} />{index === row.cells.length - 1 && margin(row)}</Cell>)}</tr>;
          })}
        </tbody></table></div>,
      );
      const last = rows.find((row) => picked && picked.to >= row.from && picked.to <= row.to);
      if (last) out.push(bar(last));
      continue;
    }
    if (block.t === 'rule') { out.push(<hr key={block.from} className="my-3 border-brand-earth/20" />); continue; }
    const key = block.from;
    if (block.t === 'heading') {
      const Tag = block.level <= 1 ? 'h3' : block.level === 2 ? 'h4' : 'h5';
      out.push(<div key={key} {...attrs(block, 'pr-block--heading')}>{chooser(block)}<Tag dir="auto"><InlineText text={block.text} />{margin(block)}</Tag></div>);
    } else if (block.t === 'item') {
      out.push(
        <div key={key} {...attrs(block)} style={{ paddingInlineStart: 6 + block.depth * 20 }}>{chooser(block)}
          <div className="pr-item" dir="auto">{block.done === null ? <span aria-hidden>{block.mark}</span> : <span role="img" aria-label={block.done ? t('تم', 'Done') : t('لم يتم', 'Not done')} className="pt-1">{block.done ? <SquareCheck aria-hidden size={18} /> : <Square aria-hidden size={18} />}</span>}<span className="min-w-0"><InlineText text={block.text} />{margin(block)}</span></div>
        </div>,
      );
    } else if (block.t === 'code') out.push(<div key={key} {...attrs(block)}>{chooser(block)}<code className="pr-code">{block.text}</code>{margin(block)}</div>);
    else if (block.t === 'quote') out.push(<div key={key} {...attrs(block)} dir="auto">{chooser(block)}<div className="pr-quote"><InlineText text={block.text} />{margin(block)}</div></div>);
    else out.push(<div key={key} {...attrs(block, 'pr-block--para')} dir="auto">{chooser(block)}<InlineText text={block.text} />{margin(block)}</div>);
    out.push(bar(block));
  }
  return <div ref={root} className="pr-rich" onMouseUp={(event) => { if (!(event.target as Element).closest('button')) dragged(); }}>{out}</div>;
}

/** A long text by its parts: section names on the side (above, on a phone), the text beside them. */
export function SectionNames({ list, current, onOpen }: { list: Section[]; current?: string | null; onOpen: (section: Section) => void }) {
  const { t } = useWords();
  return (
    <nav aria-label={t('أقسام النص', 'Parts of the text')} className="flex flex-col">
      {list.map((section) => (
        <button key={section.from} type="button" aria-current={current === section.title ? 'true' : undefined} onClick={() => onOpen(section)}
          className={`min-h-10 rounded-lg px-2 py-1.5 text-start text-base leading-6 text-brand-earth hover:bg-brand-sand/50 focus-visible:outline-2 focus-visible:outline-brand-copper ${current === section.title ? 'bg-brand-sand font-bold' : ''}`}>
          <bdi>{section.title}</bdi>
        </button>
      ))}
    </nav>
  );
}
export { sections };
