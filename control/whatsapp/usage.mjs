const GIB = 1073741824;

function number(value, name) {
  const result = typeof value === 'number' ? value : Number(value);
  if (!Number.isFinite(result) || result < 0) throw new Error(`${name} must be a non-negative number`);
  return result;
}

export function usageRowsForPhone(phone, answer, { trafficUnit = 'unknown' } = {}) {
  if (!phone?.id || !phone.company) throw new Error('A phone id and company are required for usage');
  if (!['unknown', 'bytes', 'gb'].includes(trafficUnit)) throw new Error('Usage traffic unit must be unknown, bytes or gb');
  if (!Array.isArray(answer?.usage)) throw new Error('DataImpulse usage response has no usage array');
  return answer.usage.map(entry => {
    if (!/^\d{4}-\d{2}-\d{2}$/.test(entry?.d_usage ?? '')) throw new Error('DataImpulse returned an invalid usage day');
    const raw = number(entry.traffic, 'traffic');
    const bytes = trafficUnit === 'bytes' ? raw : trafficUnit === 'gb' ? raw * GIB : null;
    return {
      phone: phone.id,
      company: phone.company,
      day: entry.d_usage,
      proxy_raw: raw,
      proxy_unit: trafficUnit,
      proxy_bytes: bytes,
      request_count: entry.request === undefined ? null : number(entry.request, 'request'),
    };
  });
}

export function planUsageAlerts(rows, settings = {}) {
  const expected = settings.expected_proxy_gb_per_day ?? settings.expectedProxyGbPerDay;
  if (!Number.isFinite(expected) || expected <= 0) return [];
  return rows.filter(row => Number.isFinite(row.proxy_bytes) && row.proxy_bytes / GIB >= expected * 2)
    .map(row => ({
      kind: 'whatsapp_proxy_usage_high', company: row.company, phone: row.phone,
      detail: { day: row.day, proxy_gb: row.proxy_bytes / GIB, expected_proxy_gb: expected, threshold: expected * 2 },
    }));
}

export function planUsagePush(rows) {
  const groups = new Map();
  for (const row of rows) {
    const key = `${row.company}:${row.day}`;
    if (!groups.has(key)) groups.set(key, { company: row.company, day: row.day, lines: [] });
    groups.get(key).lines.push({
      phone: row.phone, proxy_raw: row.proxy_raw, proxy_unit: row.proxy_unit, proxy_bytes: row.proxy_bytes,
    });
  }
  return [...groups.values()].map(payload => {
    const units = new Set(payload.lines.map(line => line.proxy_unit));
    const oneUnit = units.size === 1 ? [...units][0] : 'mixed';
    const bytesKnown = payload.lines.every(line => Number.isFinite(line.proxy_bytes));
    const proxyBytes = bytesKnown ? payload.lines.reduce((sum, line) => sum + line.proxy_bytes, 0) : null;
    const rawKnown = units.size === 1;
    return {
      company: payload.company,
      day: payload.day,
      proxy_unit: oneUnit,
      proxy_raw: rawKnown ? payload.lines.reduce((sum, line) => sum + line.proxy_raw, 0) : null,
      proxy_bytes: proxyBytes,
      proxy_gb: proxyBytes === null ? null : proxyBytes / GIB,
      lines: payload.lines,
    };
  });
}

export async function collectUsage({ db, client, phones = [], settings = {} }) {
  if (!client?.usage) throw new Error('A DataImpulse client is required');
  const trafficUnit = settings.traffic_unit ?? 'unknown';
  const rows = [];
  for (const phone of phones) {
    if (!phone.company || !phone.proxy_subuser_id) continue;
    const answer = await client.usage(phone.proxy_subuser_id, settings.period ?? 'month');
    const phoneRows = usageRowsForPhone(phone, answer, { trafficUnit });
    for (const row of phoneRows) {
      if (db?.query) {
        await db.query(
          `INSERT INTO public.wa_usage_daily(phone, company, day, proxy_bytes, proxy_raw, proxy_unit, request_count)
           VALUES ($1, $2, $3, $4, $5, $6, $7)
           ON CONFLICT (phone, day) DO UPDATE SET
             company = excluded.company, proxy_bytes = excluded.proxy_bytes,
             proxy_raw = excluded.proxy_raw, proxy_unit = excluded.proxy_unit,
             request_count = excluded.request_count, updated_at = now()`,
          [row.phone, row.company, row.day, row.proxy_bytes, row.proxy_raw, row.proxy_unit, row.request_count],
        );
      }
      rows.push(row);
    }
  }
  const alerts = planUsageAlerts(rows, settings);
  if (db?.query) {
    for (const alert of alerts) {
      await db.query(
        `INSERT INTO public.wa_ops_alerts(kind, company, phone, detail)
         SELECT $1, $2, $3, $4::text::jsonb
         WHERE NOT EXISTS (
           SELECT 1 FROM public.wa_ops_alerts
            WHERE kind = $1 AND phone = $3 AND detail ->> 'day' = $5 AND resolved_at IS NULL
         )`,
        [alert.kind, alert.company, alert.phone, JSON.stringify(alert.detail), alert.detail.day],
      );
    }
  }
  return { rows, alerts, push: planUsagePush(rows) };
}
