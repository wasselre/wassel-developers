/** The portfolio import's file: its columns and a CSV reader (docs/property-management.md). */
import type { Row } from './api';

export const IMPORT_COLUMNS = ['key', 'building', 'building_number', 'unit_ref', 'unit_label', 'floor', 'area', 'bedrooms', 'owner_name', 'owner_phone',
  'owner_id_type', 'owner_id_number', 'owner_share', 'owner_since', 'tenant_name', 'tenant_phone', 'tenant_id_type', 'tenant_id_number', 'lease_number',
  'lease_start', 'lease_end', 'annual_rent', 'payment_cycle', 'deposit', 'ejar_number'] as const;

/** A CSV file to rows keyed by its header line. Quoted fields may hold commas and line breaks. */
export function parseCsv(textIn: string): Row[] {
  const rows: string[][] = [];
  let field = ''; let row: string[] = []; let quoted = false;
  const src = textIn.replace(/^﻿/, '');
  for (let i = 0; i < src.length; i += 1) {
    const c = src[i];
    if (quoted) {
      if (c === '"' && src[i + 1] === '"') { field += '"'; i += 1; } else if (c === '"') quoted = false; else field += c;
    } else if (c === '"') quoted = true;
    else if (c === ',') { row.push(field); field = ''; }
    else if (c === '\n' || c === '\r') { if (c === '\r' && src[i + 1] === '\n') i += 1; row.push(field); field = ''; if (row.some((x) => x.trim() !== '')) rows.push(row); row = []; }
    else field += c;
  }
  row.push(field); if (row.some((x) => x.trim() !== '')) rows.push(row);
  const [head, ...body] = rows;
  if (!head) return [];
  const keys = head.map((h) => h.trim().toLowerCase());
  return body.map((r) => Object.fromEntries(keys.map((k, i) => [k, (r[i] ?? '').trim()]).filter(([k, v]) => k && v !== '')));
}
