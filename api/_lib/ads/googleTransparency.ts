export interface GoogleTransparencySourceRow {
  customer_id: string;
  month: string;
  google_spend: number | string;
  impressions: number | string;
  clicks: number | string;
  currency: string;
}

export interface GoogleTransparencyRow {
  customerId: string;
  month: string;
  googleSpend: number;
  wasselFee: number;
  impressions: number;
  clicks: number;
  currency: string;
}

export function buildGoogleTransparency(rows: GoogleTransparencySourceRow[]): GoogleTransparencyRow[] {
  const accounts = new Map<string, GoogleTransparencyRow>();
  for (const row of rows) {
    if (!/^\d+$/.test(row.customer_id) || !/^\d{4}-\d{2}$/.test(row.month) || !/^[A-Z]{3}$/.test(row.currency)) throw new Error('Invalid Google transparency row.');
    const key = `${row.customer_id}:${row.month}:${row.currency}`;
    const current = accounts.get(key) ?? { customerId: row.customer_id, month: row.month, googleSpend: 0, wasselFee: 0, impressions: 0, clicks: 0, currency: row.currency };
    current.googleSpend += Number(row.google_spend);
    current.impressions += Number(row.impressions);
    current.clicks += Number(row.clicks);
    if (![current.googleSpend, current.impressions, current.clicks].every(Number.isFinite) || current.googleSpend < 0 || current.impressions < 0 || current.clicks < 0) throw new Error('Invalid Google transparency amount.');
    accounts.set(key, current);
  }
  return [...accounts.values()].map(row => ({ ...row, wasselFee: Math.round(row.googleSpend * 30) / 100 }))
    .sort((a, b) => a.month.localeCompare(b.month) || a.customerId.localeCompare(b.customerId));
}
