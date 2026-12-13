/**
 * The words that go on a design, drawn as a calm picture until there is a drawn design. Hand it to PostPreview as
 * `mediaSlot`, or put it in a card. It says «كلمات فقط» itself: it is not the finished design and never claims to be.
 */
import { useEffect, useRef, useState, type CSSProperties } from 'react';
import { Check } from 'lucide-react';
import { useStandardLanguage } from '@/components/ui/standard/language';
import type { PreviewFormat } from '@/components/ui/standard/PostPreview';
import '@/components/ui/standard/tokens.css';
import { wordsInk } from './wordsInk';
import './pieces.css';

const SHAPE: Record<PreviewFormat, number> = { '4:5': 4 / 5, '9:16': 9 / 16, '16:19': 16 / 19, '1:1': 1, '16:9': 16 / 9, '1.91:1': 1.91 };
const TEXT = {
  ar: { only: 'كلمات فقط', empty: 'لا كلمات بعد' },
  en: { only: 'Words only', empty: 'No words yet' },
} as const;

export interface WordsArtProps {
  /** The picture's shape; give PostPreview the same `format`. */
  format: PreviewFormat;
  headline?: string;
  subline?: string;
  /** The benefit lines, in order. Empty ones are left out. */
  lines?: string[];
  logoUrl?: string;
  /** The company's own colour as a hex code; without one, or with one that can't be read, the ground is sand. */
  color?: string;
  className?: string;
}

/** Steps the text down until all of it is on the picture: smaller, then one row a line, then the headline alone. */
function useFit() {
  const ref = useRef<HTMLDivElement>(null);
  const fit = useRef(() => {
    const page = ref.current, first = page?.firstElementChild as HTMLElement | null, last = page?.lastElementChild as HTMLElement | null;
    if (!page || !first || !last) return;
    const { paddingTop, paddingBottom } = getComputedStyle(page);
    const room = page.clientHeight - parseFloat(paddingTop) - parseFloat(paddingBottom);
    for (const step of ['', 'small', 'rows', 'head']) {
      page.dataset.fit = step;
      if (last.offsetTop + last.offsetHeight - first.offsetTop <= room + 1) return;
    }
  });
  useEffect(() => fit.current());
  useEffect(() => {
    if (!ref.current || typeof ResizeObserver === 'undefined') return undefined;
    // The picture's size, and its words' once the font or the logo has loaded.
    const watch = new ResizeObserver(() => fit.current());
    watch.observe(ref.current);
    void document.fonts?.ready.then(() => fit.current());
    return () => watch.disconnect();
  }, []);
  return ref;
}

function Logo({ url }: { url: string }) {
  const [failed, setFailed] = useState(false);
  return failed ? null : <span className="st-art__logo"><img src={url} alt="" onError={() => setFailed(true)} /></span>;
}

export function WordsArt({ format, headline, subline, lines = [], logoUrl, color, className = '' }: WordsArtProps) {
  const text = TEXT[useStandardLanguage()];
  const head = headline?.trim() ?? '', sub = subline?.trim() ?? '';
  const points = lines.map((line) => line.trim()).filter(Boolean);
  const any = Boolean(head || sub || points.length);
  const { ground, ink, plate } = wordsInk(color);
  const page = useFit();
  const style = { '--st-art-shape': SHAPE[format], ...(ground ? { '--st-art-ground': ground } : {}) } as CSSProperties;
  return (
    <div className={`st-art ${className}`.trim()} style={style} data-format={format} data-ink={ink} data-plate={plate || undefined}>
      {/* The words read in their own language's direction, whatever the app's language is. */}
      <div ref={page} className="st-art__page" dir="auto">
        {logoUrl && <Logo key={logoUrl} url={logoUrl} />}
        {any ? (
          <div className="st-art__words">
            {head && <strong className="st-art__head">{head}</strong>}
            {sub && <p className="st-art__sub">{sub}</p>}
            {points.length > 0 && <ul className="st-art__lines">{points.map((line, i) => <li key={i}><Check aria-hidden="true" /><span>{line}</span></li>)}</ul>}
          </div>
        ) : <p className="st-art__sub">{text.empty}</p>}
        {any && <span className="st-art__only"><bdi>{text.only}</bdi></span>}
      </div>
    </div>
  );
}
