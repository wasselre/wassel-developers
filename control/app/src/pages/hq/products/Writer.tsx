// The box people write in: @ or + anywhere opens one search to mention a person or link a product, goal, plan (or one
// part of it), document or discussion. The box shows names; what is stored are links that follow the thing they name.
import { useEffect, useId, useRef, useState, type KeyboardEvent } from 'react';
import { AtSign, Plus } from 'lucide-react';
import { Button } from '@/components/ui/standard/Button';
import { TextField } from '@/components/ui/standard/Field';
import { pr, type Found } from '../../../data/products';
import { addToken, linkText, type Token } from './markdown';
import { useArea, useWords } from './parts';
import { docName, fullName, nameOf, stepWords } from './words';

export type Written = { text: string; tokens: Token[] };
export const EMPTY: Written = { text: '', tokens: [] };
type Choice = { key: string; group: string; name: string; note: string; shown: string; stored: string };

/** The word being typed after @ or +, when the cursor stands in one. */
export function openWord(text: string, at: number): { start: number; query: string; people: boolean } | null {
  const m = /(?:^|[\s(،,«"])([@+])([^\n@+]{0,40})$/.exec(text.slice(0, at));
  if (!m) return null;
  // A finished name followed by more words is no longer a search.
  if (/\s{2,}$|[.:؛;!?؟،,]$/.test(m[2]!) || m[2]!.split(/\s+/).length > 4) return null;
  if (m[1] === '+' && /^[\s\d]/.test(m[2]!)) return null;
  return { start: at - m[2]!.length - 1, query: m[2]!, people: m[1] === '@' };
}

export function Writer({ label, value, onChange, rows = 3, hideLabel, error, hint, onSend, autoFocus, maxLength, placeholder, optional, required }: {
  label: string; value: Written; onChange: (next: Written) => void; rows?: number; hideLabel?: boolean; error?: string; hint?: string; onSend?: () => void; autoFocus?: boolean; maxLength?: number; placeholder?: string;
  optional?: boolean; required?: boolean;
}) {
  const { source } = useArea();
  const { t, language } = useWords();
  const box = useRef<HTMLTextAreaElement | HTMLInputElement>(null);
  const listId = useId();
  const [word, setWord] = useState<ReturnType<typeof openWord>>(null);
  const [found, setFound] = useState<Found | null>(null);
  const [at, setAt] = useState(0);
  const [shut, setShut] = useState<number | null>(null);
  const query = word?.query.trim() ?? '';
  const active = word !== null && shut !== word.start;

  useEffect(() => {
    if (!active) { setFound(null); return undefined; }
    let current = true;
    const timer = setTimeout(() => { pr<Found>(source, 'find', { q: query }).then((next) => { if (current) { setFound(next); setAt(0); } }).catch(() => { if (current) setFound(null); }); }, 120);
    return () => { current = false; clearTimeout(timer); };
  }, [active, query, source]);

  const choices: Choice[] = !active || !found ? [] : [
    ...found.people.map((p) => ({ key: `p${p.id}`, group: t('أشخاص', 'People'), name: p.name, note: '', shown: `@${p.name}`, stored: linkText('person', p.id, p.name) })),
    ...(word?.people && query === '' ? [] : [
      ...found.goals.map((g) => ({ key: `g${g.id}`, group: t('أهداف', 'Goals'), name: g.title, note: `${t(...stepWords[g.step])}${g.product ? ` · ${fullName(g.product, language)}` : ''}`, shown: `+${g.title}`, stored: linkText('goal', g.id, g.title) })),
      ...found.products.slice(0, 8).map((p) => ({ key: `r${p.id}`, group: t('منتجات', 'Products'), name: fullName(p, language), note: '', shown: `+${nameOf(p, language)}`, stored: linkText('product', p.id, nameOf(p, language)) })),
      ...found.docs.flatMap((d) => [
        { key: `d${d.id}`, group: t('خطط ومستندات', 'Plans and documents'), name: docName(d.title, language), note: d.goalTitle ?? fullName(d.product, language), shown: `+${docName(d.title, language)}`, stored: linkText('doc', d.id, d.title) },
        ...d.parts.filter((part) => query.length > 1 && part.includes(query)).slice(0, 4).map((part) => ({ key: `d${d.id}#${part}`, group: t('خطط ومستندات', 'Plans and documents'), name: `${docName(d.title, language)} › ${part}`, note: t('قسم منه', 'One part'), shown: `+${docName(d.title, language)} › ${part}`, stored: linkText('doc', d.id, d.title, part) })),
      ]),
      ...found.discussions.map((d) => ({ key: `t${d.id}`, group: t('نقاشات', 'Discussions'), name: d.title, note: d.goalTitle ?? fullName(d.product, language), shown: `+${d.title}`, stored: linkText('discussion', d.id, d.title) })),
    ]),
  ];

  const track = () => { const node = box.current; if (node) setWord(openWord(node.value, node.selectionStart ?? node.value.length)); };
  const choose = (choice: Choice) => {
    const node = box.current; if (!node || !word) return;
    const tokens = [...value.tokens];
    const shown = addToken(tokens, choice.shown, choice.stored);
    const end = node.selectionStart ?? node.value.length;
    const next = `${value.text.slice(0, word.start)}${shown} ${value.text.slice(end)}`;
    onChange({ text: next, tokens });
    setWord(null);
    const place = word.start + shown.length + 1;
    requestAnimationFrame(() => { node.focus(); node.setSelectionRange(place, place); });
  };
  const insert = (sign: '@' | '+') => {
    const node = box.current; if (!node) return;
    const place = node.selectionStart ?? value.text.length;
    const before = value.text.slice(0, place);
    const next = `${before}${before && !/\s$/.test(before) ? ' ' : ''}${sign}`;
    onChange({ ...value, text: next + value.text.slice(place) });
    setShut(null);
    requestAnimationFrame(() => { node.focus(); node.setSelectionRange(next.length, next.length); track(); });
  };
  const keys = (event: KeyboardEvent<HTMLInputElement | HTMLTextAreaElement>) => {
    if (choices.length > 0) {
      if (event.key === 'ArrowDown' || event.key === 'ArrowUp') { event.preventDefault(); setAt((now) => (now + (event.key === 'ArrowDown' ? 1 : choices.length - 1)) % choices.length); return; }
      if ((event.key === 'Enter' || event.key === 'Tab') && !event.nativeEvent.isComposing) { event.preventDefault(); choose(choices[at]!); return; }
      if (event.key === 'Escape') { event.preventDefault(); event.stopPropagation(); setShut(word!.start); return; }
    }
    if (event.key === 'Enter' && (event.metaKey || event.ctrlKey) && onSend) { event.preventDefault(); onSend(); }
  };

  let group = '';
  return (
    <div className="relative flex flex-col gap-1">
      <div role="presentation" onKeyUp={track} onClick={track}>
        <TextField label={label} hideLabel={hideLabel} textarea rows={rows} value={value.text} error={error} hint={hint} autoFocus={autoFocus} maxLength={maxLength} placeholder={placeholder} optional={optional} required={required} dir="auto"
          inputRef={box} aria-describedby={choices.length > 0 ? listId : undefined}
          onChange={(text) => { onChange({ ...value, text }); setTimeout(track, 0); }} onKeyDown={keys} onBlur={() => setTimeout(() => { if (document.activeElement !== box.current) setWord(null); }, 200)} />
      </div>
      <div className="flex items-center gap-1">
        <Button tone="quiet" icon={<AtSign aria-hidden="true" size={18} />} onClick={() => insert('@')}>{t('ذكر شخص', 'Mention')}</Button>
        <Button tone="quiet" icon={<Plus aria-hidden="true" size={18} />} onClick={() => insert('+')}>{t('ربط', 'Link')}</Button>
      </div>
      {active && found && (
        <div id={listId} role="listbox" aria-label={t('نتائج البحث', 'Search results')} className="absolute inset-x-0 top-full z-30 -mt-10 max-h-72 overflow-y-auto rounded-xl border border-brand-earth/25 bg-white p-1 shadow-lg">
          {choices.length === 0 && <p className="m-0 px-3 py-3 text-base text-brand-earth">{t('لا نتائج. جرّب كلمة أخرى.', 'Nothing found. Try another word.')}</p>}
          {choices.map((choice, index) => {
            const head = choice.group !== group; group = choice.group;
            return (
              <div key={choice.key}>
                {head && <p className="m-0 px-3 pb-1 pt-2 text-sm font-bold text-brand-earth">{choice.group}</p>}
                <button type="button" role="option" aria-selected={index === at} tabIndex={-1} onMouseDown={(event) => event.preventDefault()} onClick={() => choose(choice)}
                  className={`flex min-h-11 w-full flex-col items-start justify-center rounded-lg px-3 py-1.5 text-start text-base text-brand-shade ${index === at ? 'bg-brand-sand' : 'hover:bg-brand-sand/50'}`}>
                  <bdi className="font-bold">{choice.name}</bdi>{choice.note && <bdi className="text-sm text-brand-earth">{choice.note}</bdi>}
                </button>
              </div>
            );
          })}
        </div>
      )}
    </div>
  );
}
