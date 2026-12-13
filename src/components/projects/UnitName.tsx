import './UnitName.css';

/** "Unit 105", "Building A", "JAW2-A05": what must stay on one line. The rest (a project's name, " · ") may break. */
const WHOLE = /((?:Unit|وحدة|Building|مبنى) \S+|\S*\d\S*)/;

/** A text with a unit's name or code in it (lib/projects/unitTitle.ts), where the space can be narrow. */
export function UnitName({ text }: { text: string }) {
  return <bdi dir="auto">{text.split(WHOLE).map((part, index) => (index % 2 ? <span key={index} className="unit-name-part">{part}</span> : part))}</bdi>;
}
