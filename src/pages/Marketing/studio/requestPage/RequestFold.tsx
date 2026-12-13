/**
 * A finished part of the request in one line: its name, the start of its text and its state, with the whole of it one
 * press away. A part with nothing in it is the same line, quiet and with nothing to open (P13.S4.5).
 */
import type { ReactNode } from 'react';
import { ChevronDown } from 'lucide-react';

export function RequestFold({ title, start, tools, empty, children }: {
  title: string;
  /** The first words of its text, cut to the line. */
  start?: string;
  tools?: ReactNode;
  /** Said instead of the text when there is none. */
  empty?: string;
  children?: ReactNode;
}) {
  if (empty) return <div className="rp-fold rp-fold--empty"><h3>{title}</h3><span className="rp-fold__start">{empty}</span>{tools}</div>;
  return (
    <details className="rp-fold">
      <summary><h3>{title}</h3><span className="rp-fold__start" dir="auto">{start}</span>{tools}<ChevronDown aria-hidden="true" /></summary>
      <div className="rp-fold__body">{children}</div>
    </details>
  );
}

/** A read-only text under its name, with its own lines kept. */
export function RequestText({ label, text }: { label: string; text: string }) {
  return <div className="rp-text"><dt>{label}</dt><dd dir="auto">{text}</dd></div>;
}
