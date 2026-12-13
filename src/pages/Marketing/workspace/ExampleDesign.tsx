/**
 * The drawing the phone shows while a post has no design yet (Saad, 13 Dec 2026: the phone never leaves the home page). It
 * is our own calm building in the app's colours, with its name on it. It is drawn in the page, not a file: nothing here
 * can be opened, saved, sent or counted as a design. The page says beside the phone that it is an example.
 */
const FLOORS = 6, ACROSS = 4, WIDE = 1080;

export function ExampleDesign({ words, tall = false }: { words: string; /** A story or a Reel: 9:16. Else a post in the feed, 4:5. */ tall?: boolean }) {
  const high = tall ? 1920 : 1350, ground = high * 0.84;
  const wall = { x: 216, w: 454, h: high * 0.46 }, top = ground - wall.h, window = { w: wall.w / ACROSS, h: wall.h / FLOORS };
  return (
    <svg className="mw-example" viewBox={`0 0 ${WIDE} ${high}`} aria-hidden="true">
      <rect className="mw-example__sky" width={WIDE} height={high} />
      <circle className="mw-example__sun" cx="864" cy={high * 0.32} r="104" />
      <rect className="mw-example__ground" y={ground} width={WIDE} height={high - ground} />
      <path className="mw-example__side" d={`M${wall.x + wall.w} ${top + wall.h * 0.22} l216 ${high * 0.04} V${ground} h-216 z`} />
      <rect className="mw-example__wall" x={wall.x} y={top} width={wall.w} height={wall.h} />
      {Array.from({ length: FLOORS * ACROSS }, (_, i) => (
        <rect key={i} className="mw-example__window" data-lit={i % 5 === 2 || undefined} x={wall.x + (i % ACROSS) * window.w + window.w * 0.2} y={top + Math.floor(i / ACROSS) * window.h + window.h * 0.22}
          width={window.w * 0.6} height={window.h * 0.5} rx="4" />
      ))}
      <text className="mw-example__words" x={WIDE / 2} y={high * 0.17} textAnchor="middle">{words}</text>
    </svg>
  );
}
