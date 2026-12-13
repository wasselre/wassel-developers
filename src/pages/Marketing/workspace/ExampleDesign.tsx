/**
 * The drawing the phone shows while a post has no design yet (Saad, 13 Dec 2026: the phone never leaves the home page). It
 * is our own calm building in the app's colours, with its name on it. It is drawn in the page, not a file: nothing here
 * can be opened, saved, sent or counted as a design. The page says beside the phone that it is an example.
 */
const FLOORS = 6, ACROSS = 4;

export function ExampleDesign({ words }: { words: string }) {
  // Words and building stand in the middle of the picture, so a story, a post or a wide picture only trims sky and ground.
  return (
    <svg className="mw-example" viewBox="0 0 1080 1350" preserveAspectRatio="xMidYMid slice" aria-hidden="true">
      <rect className="mw-example__sky" width="1080" height="1350" />
      <circle className="mw-example__sun" cx="800" cy="560" r="82" />
      <rect className="mw-example__ground" y="1090" width="1080" height="260" />
      <path className="mw-example__side" d="M670 680 l150 46 v364 h-150 z" />
      <rect className="mw-example__wall" x="300" y="560" width="370" height="530" />
      {Array.from({ length: FLOORS * ACROSS }, (_, i) => (
        <rect key={i} className="mw-example__window" data-lit={i % 5 === 2 || undefined} x={328 + (i % ACROSS) * 84} y={592 + Math.floor(i / ACROSS) * 82} width="58" height="48" rx="4" />
      ))}
      <text className="mw-example__words" x="540" y="486" textAnchor="middle">{words}</text>
    </svg>
  );
}
