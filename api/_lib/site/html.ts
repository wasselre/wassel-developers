/** Escaping for the public site's pages. Every value from the database passes through one of these. */
export function esc(value: unknown): string {
  return String(value ?? '').replace(/[&<>"']/g, (c) => `&#${c.charCodeAt(0)};`);
}

/** Text with line breaks kept. */
export function escLines(value: string): string {
  return esc(value).replace(/\r?\n/g, '<br>');
}

/** Paragraphs from text: blank lines separate them. */
export function paragraphs(value: string): string {
  return value.split(/\r?\n\s*\r?\n/).map((p) => p.trim()).filter(Boolean).map((p) => `<p>${escLines(p)}</p>`).join('');
}

/** JSON inside a <script> element: nothing in it can close the element. */
export function jsonScript(value: unknown): string {
  return JSON.stringify(value).replace(/</g, '\\u003c').replace(/>/g, '\\u003e').replace(/&/g, '\\u0026').replace(/\u2028/g, '\\u2028').replace(/\u2029/g, '\\u2029');
}

/** Only https links leave a page; anything else becomes nothing. */
export function safeUrl(value: string | undefined | null): string {
  return value && /^https:\/\/[^\s"'<>]+$/.test(value) ? value : '';
}
