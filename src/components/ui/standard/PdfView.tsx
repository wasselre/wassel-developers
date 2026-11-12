import { useCallback, useEffect, useRef, useState, type RefObject } from 'react';
import * as pdfjsLib from 'pdfjs-dist';
import type { PDFDocumentProxy, PDFPageProxy } from 'pdfjs-dist';
import { IconButton } from './Button';
import { icons } from './icons';
import { standardDirection, useStandardLanguage } from './language';
import { Num } from './Num';
import { FailedState, LoadingShapes } from './States';
import { userFacingMessage } from './UserFacingError';
import './tokens.css';
import './PdfView.css';

// The worker is bundled as a Vite asset, the same way the app's PdfViewer loads it (pdf.js v6, ESM worker).
pdfjsLib.GlobalWorkerOptions.workerSrc = new URL(
  'pdfjs-dist/build/pdf.worker.min.mjs',
  import.meta.url,
).toString();

const TEXT = {
  ar: {
    pages: (current: number, total: number) => `صفحة ${current} من ${total}`,
    page: (number: number, total: number) => `الصفحة ${number} من ${total}`,
    zoomIn: 'تكبير',
    zoomOut: 'تصغير',
    zoom: 'حجم العرض',
    loading: (name: string) => `جارٍ فتح ${name}`,
    failed: 'تعذّر عرض الملف هنا. الملف ما زال محفوظاً: أعد المحاولة أو نزّله.',
  },
  en: {
    pages: (current: number, total: number) => `Page ${current} of ${total}`,
    page: (number: number, total: number) => `Page ${number} of ${total}`,
    zoomIn: 'Zoom in',
    zoomOut: 'Zoom out',
    zoom: 'View size',
    loading: (name: string) => `Opening ${name}`,
    failed: 'The file could not be shown here. It is still saved: try again or download it.',
  },
} as const;

const MIN_ZOOM = 0.5;
const MAX_ZOOM = 3;
const ZOOM_STEP = 0.25;
/** The pages area's padding on each side plus a page's border, so a page at 100% fits the width. */
const PAGE_INSET = 34;
const MAX_PAGE_WIDTH = 900;

export interface PdfViewProps {
  url: string;
  /** The file's name, for the loading line read by screen readers. */
  name: string;
}

type Load =
  | { status: 'loading' }
  | { status: 'failed'; reason: unknown; attempt: number }
  | { status: 'ready'; doc: PDFDocumentProxy };

type LoadingTask = ReturnType<typeof pdfjsLib.getDocument>;

function isCancelled(reason: unknown) {
  return typeof reason === 'object' && reason !== null && (reason as { name?: string }).name === 'RenderingCancelledException';
}

/**
 * P9.4: a PDF drawn page by page on canvas with pdf.js inside the file preview, with the standard toolbar (44 px zoom
 * buttons, the page count and the view size), loading shapes while it opens (S2) and the failed state with
 * "إعادة المحاولة" when it cannot load or draw (S3), never a technical message. Pages are drawn as they near the
 * view. There is no text layer, so nothing sits misaligned over the drawing; each page is named for screen readers.
 * Load it lazily (React.lazy) so pdf.js only arrives when a PDF opens.
 */
export default function PdfView({ url, name }: PdfViewProps) {
  const language = useStandardLanguage();
  const text = TEXT[language];
  const [load, setLoad] = useState<Load>({ status: 'loading' });
  const [zoom, setZoom] = useState(1);
  const [current, setCurrent] = useState(1);
  const [width, setWidth] = useState(0);
  const scrollRef = useRef<HTMLDivElement | null>(null);
  const task = useRef<LoadingTask | null>(null);
  const failures = useRef(0);

  const fail = useCallback((reason: unknown) => {
    failures.current += 1;
    setLoad({ status: 'failed', reason, attempt: failures.current });
  }, []);

  /** Opens the document; it rejects when opening fails, so the failed state's retry can say so. */
  const open = useCallback(() => {
    void task.current?.destroy();
    const next = pdfjsLib.getDocument({ url });
    task.current = next;
    setLoad({ status: 'loading' });
    setCurrent(1);
    return next.promise.then(
      (doc) => {
        if (task.current === next) setLoad({ status: 'ready', doc });
      },
      (reason: unknown) => {
        if (task.current !== next) return;
        fail(reason);
        throw reason;
      },
    );
  }, [url, fail]);

  useEffect(() => {
    failures.current = 0;
    open().catch(() => undefined);
    return () => {
      const last = task.current;
      task.current = null;
      void last?.destroy();
    };
  }, [open]);

  const ready = load.status === 'ready';

  // The page width follows the pages area, so a page fits a phone at 100%.
  useEffect(() => {
    const element = scrollRef.current;
    if (!element || !ready) return;
    const measure = () => setWidth(element.clientWidth);
    measure();
    if (typeof ResizeObserver !== 'undefined') {
      const observer = new ResizeObserver(measure);
      observer.observe(element);
      return () => observer.disconnect();
    }
    if (typeof window === 'undefined') return;
    window.addEventListener('resize', measure);
    return () => window.removeEventListener('resize', measure);
  }, [ready]);

  // The centred page, for "صفحة 1 من 3".
  const onScroll = useCallback(() => {
    const element = scrollRef.current;
    if (!element) return;
    const middle = element.scrollTop + element.clientHeight / 2;
    for (const page of element.querySelectorAll<HTMLElement>('[data-page]')) {
      if (page.offsetTop <= middle && page.offsetTop + page.offsetHeight >= middle) {
        setCurrent(Number(page.dataset.page));
        break;
      }
    }
  }, []);

  const pageWidth = Math.max(0, Math.min(width - PAGE_INSET, MAX_PAGE_WIDTH)) * zoom;
  const change = (step: number) => setZoom((value) => Math.min(MAX_ZOOM, Math.max(MIN_ZOOM, +(value + step).toFixed(2))));

  return (
    <div className="standard-pdf" dir={standardDirection(language)} data-status={load.status}>
      {load.status === 'ready' && (
        <div className="standard-pdf__toolbar">
          <span className="standard-pdf__label"><Num>{text.pages(current, load.doc.numPages)}</Num></span>
          <div className="standard-pdf__zoom" role="group" aria-label={text.zoom}>
            <IconButton label={text.zoomOut} icon={<icons.zoomOut />} disabled={zoom <= MIN_ZOOM} onClick={() => change(-ZOOM_STEP)} />
            <span className="standard-pdf__label standard-pdf__zoom-value"><Num>{`${Math.round(zoom * 100)}%`}</Num></span>
            <IconButton label={text.zoomIn} icon={<icons.zoomIn />} disabled={zoom >= MAX_ZOOM} onClick={() => change(ZOOM_STEP)} />
          </div>
        </div>
      )}
      <div ref={scrollRef} className="standard-pdf__pages" onScroll={ready ? onScroll : undefined}>
        {load.status === 'loading' && <LoadingShapes variant="cards" rows={1} label={text.loading(name)} />}
        {load.status === 'failed' && (
          <FailedState message={userFacingMessage(load.reason, text.failed)} attempt={load.attempt} onRetry={open} />
        )}
        {load.status === 'ready' && pageWidth > 0 && Array.from({ length: load.doc.numPages }, (_, index) => (
          <PdfPage
            key={index + 1}
            doc={load.doc}
            number={index + 1}
            label={text.page(index + 1, load.doc.numPages)}
            width={pageWidth}
            scrollRef={scrollRef}
            onFailed={fail}
          />
        ))}
      </div>
    </div>
  );
}

interface PdfPageProps {
  doc: PDFDocumentProxy;
  number: number;
  label: string;
  /** The page's drawn width in CSS pixels, zoom included. */
  width: number;
  scrollRef: RefObject<HTMLDivElement | null>;
  onFailed: (reason: unknown) => void;
}

/** One page: its size is reserved at once, and it is drawn when it nears the view and again when the width changes. */
function PdfPage({ doc, number, label, width, scrollRef, onFailed }: PdfPageProps) {
  const wrapRef = useRef<HTMLDivElement | null>(null);
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const [page, setPage] = useState<PDFPageProxy | null>(null);
  const [visible, setVisible] = useState(false);
  const [drawn, setDrawn] = useState(false);

  useEffect(() => {
    let cancelled = false;
    doc.getPage(number).then(
      (proxy) => { if (!cancelled) setPage(proxy); },
      (reason: unknown) => { if (!cancelled) onFailed(reason); },
    );
    return () => { cancelled = true; };
  }, [doc, number, onFailed]);

  useEffect(() => {
    const element = wrapRef.current;
    const root = scrollRef.current;
    if (!element || !root || typeof IntersectionObserver === 'undefined') {
      setVisible(true);
      return;
    }
    const observer = new IntersectionObserver(
      (entries) => {
        if (entries.some((entry) => entry.isIntersecting)) {
          setVisible(true);
          observer.disconnect();
        }
      },
      { root, rootMargin: '600px 0px' },
    );
    observer.observe(element);
    return () => observer.disconnect();
  }, [scrollRef]);

  useEffect(() => {
    const canvas = canvasRef.current;
    if (!visible || !page || !canvas || width <= 0) return;
    const base = page.getViewport({ scale: 1 });
    const density = Math.min((typeof window !== 'undefined' && window.devicePixelRatio) || 1, 2);
    const viewport = page.getViewport({ scale: (width / base.width) * density });
    const context = canvas.getContext('2d');
    if (!context) {
      onFailed(new Error('canvas unavailable'));
      return;
    }
    canvas.width = Math.floor(viewport.width);
    canvas.height = Math.floor(viewport.height);
    let cancelled = false;
    const render = page.render({ canvas, canvasContext: context, viewport });
    render.promise.then(
      () => { if (!cancelled) setDrawn(true); },
      (reason: unknown) => { if (!cancelled && !isCancelled(reason)) onFailed(reason); },
    );
    return () => {
      cancelled = true;
      render.cancel();
    };
  }, [visible, page, width, onFailed]);

  const base = page?.getViewport({ scale: 1 });
  const ratio = base ? base.height / base.width : 1.414;
  return (
    <div
      ref={wrapRef}
      className="standard-pdf__page"
      data-page={number}
      data-drawn={drawn || undefined}
      style={{ inlineSize: `${width}px`, blockSize: `${width * ratio}px` }}
    >
      {/* Canvas text follows the element's direction; a PDF page is drawn left to right whatever the app's language. */}
      <canvas ref={canvasRef} className="standard-pdf__canvas" dir="ltr" role="img" aria-label={label} />
    </div>
  );
}
