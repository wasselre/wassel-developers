/**
 * Draw a signature with a finger, pen or mouse. Produces a transparent PNG
 * data URL (trimmed to the ink) for the reservation signature boxes.
 */
import { useEffect, useRef, useState } from 'react';
import { Eraser } from 'lucide-react';

export default function SignaturePad({ onChange, isAr = true, height = 180, label }: {
  onChange: (png: string | null) => void; isAr?: boolean; height?: number; label?: string;
}) {
  const canvas = useRef<HTMLCanvasElement>(null);
  const drawing = useRef(false);
  const last = useRef<{ x: number; y: number } | null>(null);
  const strokes = useRef(0);
  const [empty, setEmpty] = useState(true);

  useEffect(() => {
    const c = canvas.current!;
    const fit = () => {
      const ratio = window.devicePixelRatio || 1;
      const { width } = c.getBoundingClientRect();
      c.width = Math.round(width * ratio); c.height = Math.round(height * ratio);
      const ctx = c.getContext('2d')!;
      ctx.scale(ratio, ratio); ctx.lineCap = 'round'; ctx.lineJoin = 'round'; ctx.lineWidth = 2.4; ctx.strokeStyle = '#1f2a5a';
      strokes.current = 0; setEmpty(true); onChange(null);
    };
    fit();
    const observer = new ResizeObserver(() => { if (strokes.current === 0) fit(); });
    observer.observe(c);
    return () => observer.disconnect();
  }, [height]); // eslint-disable-line react-hooks/exhaustive-deps

  const point = (e: React.PointerEvent) => { const r = canvas.current!.getBoundingClientRect(); return { x: e.clientX - r.left, y: e.clientY - r.top }; };
  const down = (e: React.PointerEvent) => { e.preventDefault(); canvas.current!.setPointerCapture(e.pointerId); drawing.current = true; last.current = point(e); };
  const move = (e: React.PointerEvent) => {
    if (!drawing.current || !last.current) return;
    const ctx = canvas.current!.getContext('2d')!, p = point(e);
    ctx.beginPath(); ctx.moveTo(last.current.x, last.current.y); ctx.lineTo(p.x, p.y); ctx.stroke();
    last.current = p; strokes.current++;
  };
  const up = () => {
    if (!drawing.current) return;
    drawing.current = false; last.current = null;
    if (strokes.current >= 3) { setEmpty(false); onChange(trimmedPng(canvas.current!)); }
  };
  const clear = () => {
    const c = canvas.current!; c.getContext('2d')!.clearRect(0, 0, c.width, c.height);
    strokes.current = 0; setEmpty(true); onChange(null);
  };
  return <div>
    <div className="relative rounded-xl border-2 border-dashed border-sand bg-white">
      <canvas ref={canvas} aria-label={label ?? (isAr ? 'مساحة التوقيع' : 'Signature area')} role="img"
        style={{ width: '100%', height, touchAction: 'none', display: 'block' }}
        onPointerDown={down} onPointerMove={move} onPointerUp={up} onPointerLeave={up} onPointerCancel={up} />
      {empty && <span className="pointer-events-none absolute inset-0 flex items-center justify-center text-sm text-charcoal/35">{isAr ? 'وقّع هنا' : 'Sign here'}</span>}
      <span className="pointer-events-none absolute bottom-6 inset-x-6 border-b border-charcoal/15" />
    </div>
    <button type="button" onClick={clear} disabled={empty} className="mt-2 inline-flex items-center gap-1 text-xs text-charcoal/60 disabled:opacity-40">
      <Eraser size={13} />{isAr ? 'مسح التوقيع' : 'Clear'}
    </button>
  </div>;
}

/** The ink's bounding box with a small margin, as a PNG with a transparent background. */
function trimmedPng(c: HTMLCanvasElement): string {
  const ctx = c.getContext('2d')!;
  const { data, width, height } = ctx.getImageData(0, 0, c.width, c.height);
  let minX = width, minY = height, maxX = -1, maxY = -1;
  for (let y = 0; y < height; y++) for (let x = 0; x < width; x++) {
    if (data[(y * width + x) * 4 + 3]! > 0) { if (x < minX) minX = x; if (x > maxX) maxX = x; if (y < minY) minY = y; if (y > maxY) maxY = y; }
  }
  if (maxX < 0) return c.toDataURL('image/png');
  const pad = 8, w = Math.min(width, maxX - minX + pad * 2), h = Math.min(height, maxY - minY + pad * 2);
  const out = document.createElement('canvas'); out.width = w; out.height = h;
  out.getContext('2d')!.drawImage(c, Math.max(0, minX - pad), Math.max(0, minY - pad), w, h, 0, 0, w, h);
  return out.toDataURL('image/png');
}
