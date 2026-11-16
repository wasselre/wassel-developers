import { useEffect, useMemo, useState } from 'react';
import type { RowSource } from '@/lib/reader/rows';
import { Num } from '@/components/ui/standard/Num';
import type { ReaderText } from './readerText';

/**
 * Where a value came from (owner's point 4): a close-up of the spot on the page, marked, and the
 * whole page on a tap. A spreadsheet cell shows its row as printed; a box the AI gave without text
 * to confirm it is drawn dashed and called approximate.
 */
export function Evidence({ source, picture, t }: { source: RowSource; picture: Blob | null; t: ReaderText }) {
  const [whole, setWhole] = useState(false);
  /** The page's height over its width, from the picture once loaded; the close-up needs it to centre the spot. */
  const [aspect, setAspect] = useState(1.414);
  const url = useMemo(() => (picture ? URL.createObjectURL(picture) : null), [picture]);
  useEffect(() => () => { if (url) URL.revokeObjectURL(url); }, [url]);
  const place = source.sheet ? t.sheetRow(source.sheet, source.page ?? 0) : source.page ? t.page(source.page) : '';
  const box = source.box;
  // The close-up frames the spot about five times its size, never less than a sixth of the page.
  const span = box ? Math.min(1, Math.max(0.16, 5 * Math.max(box.x1 - box.x0, box.y1 - box.y0))) : 1;
  const zoom = 1 / span;
  const cx = box ? (box.x0 + box.x1) / 2 : 0.5;
  const cy = box ? (box.y0 + box.y1) / 2 : 0.5;
  const mark = box && (
    <span
      className={`reader-evidence__mark${source.approximate ? ' reader-evidence__mark--approximate' : ''}`}
      style={{ left: `${box.x0 * 100}%`, top: `${box.y0 * 100}%`, width: `${(box.x1 - box.x0) * 100}%`, height: `${(box.y1 - box.y0) * 100}%` }}
    />
  );
  return (
    <figure className="reader-evidence" style={{ margin: 0 }}>
      <figcaption className="reader__note">
        {source.fileName}{place ? ' · ' : ''}<Num>{place}</Num>
      </figcaption>
      {url ? (
        <button
          type="button"
          className={`reader-evidence__frame${whole || !box ? ' reader-evidence__frame--whole' : ''}`}
          onClick={() => setWhole(!whole)}
          aria-label={whole ? t.closeUp : t.wholePage}
          disabled={!box}
        >
          <span
            className="reader-evidence__canvas"
            style={whole || !box ? undefined : { width: `${zoom * 100}%`, left: `${(0.5 - cx * zoom) * 100}%`, top: `${(0.5 - (cy * zoom * aspect) / 0.75) * 100}%` }}
          >
            <img src={url} alt="" onLoad={(e) => { const i = e.currentTarget; if (i.naturalWidth) setAspect(i.naturalHeight / i.naturalWidth); }} />
            {mark}
          </span>
        </button>
      ) : source.route !== 'sheet' ? <p className="reader__note">{t.noPicture}</p> : null}
      {source.route === 'ai' && box && <p className="reader__note">{t.approximate}</p>}
      {!box && url && <p className="reader__note">{t.noSpot}</p>}
      {source.printed && (
        <p className="reader-evidence__printed" dir="auto">
          <span className="reader__note">{t.printed}: </span>{source.printed}
        </p>
      )}
    </figure>
  );
}
