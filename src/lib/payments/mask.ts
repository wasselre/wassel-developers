/**
 * Personal data on a payment account paper is never shown whole (docs/payments-documents.md). This mirrors the
 * database's app_private.payment_doc_masked, which masks every read the app gets; the server uses it for anything it
 * might write about a paper, and tests hold the two to the same answers.
 *   ID number   first digit and last two   1•••••••17
 *   IBAN        country and last four      SA•• •••• 2345
 *   mobile      first two and last two     05••••••71
 *   birth date  hidden                     ••••-••-••
 *   holder      first word, or first letter for one word (a freelancer's own name)   شركة •••
 *   a person's address (owner, signatory): only the city and country stay
 */
import type { DocType } from './documentTypes';

const dots = (n: number) => '•'.repeat(Math.max(n, 1));

export function maskValue(type: DocType | string, key: string, value: string): string {
  if (key === 'id') return `${value.slice(0, 1)}${dots(value.length - 3)}${value.slice(-2)}`;
  if (key === 'iban') return `${value.slice(0, 2)}•• •••• ${value.slice(-4)}`;
  if (key === 'mobile') return `${value.slice(0, 2)}${dots(value.length - 4)}${value.slice(-2)}`;
  if (key === 'date_of_birth') return '••••-••-••';
  if (key === 'holder') { const v = value.trim(); return /\s/.test(v) ? `${v.split(/\s+/)[0]} •••` : `${v.slice(0, 1)}•••`; }
  if ((type === 'owner_address' || type === 'signatory_address') && key !== 'city' && key !== 'country') return '•••';
  return value;
}

export function maskDetails(type: DocType | string, details: Record<string, unknown>): Record<string, string> {
  const out: Record<string, string> = {};
  for (const [key, value] of Object.entries(details)) if (typeof value === 'string') out[key] = maskValue(type, key, value);
  return out;
}
