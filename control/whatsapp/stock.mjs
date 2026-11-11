const DAY = 86_400_000;

function nonNegativeInteger(value, fallback, name) {
  const result = value ?? fallback;
  if (!Number.isSafeInteger(result) || result < 0) throw new Error(`${name} must be a non-negative integer`);
  return result;
}

export function planStock({ phones = [], settings = {}, now = new Date() } = {}) {
  const target = nonNegativeInteger(settings.stock_target ?? settings.stockTarget, 3, 'stock_target');
  const leadDays = nonNegativeInteger(settings.renewal_lead_days ?? settings.renewalLeadDays, 7, 'renewal_lead_days');
  const actions = [];
  const stock = phones.filter(phone => phone.state === 'stock').length;
  const missing = Math.max(0, target - stock);
  if (missing > 0) {
    const unitPrice = settings.stock_unit_price_usd;
    actions.push({
      type: 'purchase', provider: 'duoplus', quantity: missing,
      duration: String(settings.purchase_duration ?? '30'), os: settings.stock_os ?? '12A',
      estimatedPriceUsd: Number.isFinite(unitPrice) ? unitPrice * missing : null,
      priceCeilingUsd: settings.stock_price_ceiling_usd ?? null,
      apply: false,
    });
  }
  const current = now instanceof Date ? now : new Date(now);
  for (const phone of phones) {
    if (phone.state !== 'in_use' || !phone.renew_on) continue;
    const renewal = new Date(`${phone.renew_on}T00:00:00Z`);
    if (Number.isNaN(renewal.getTime())) throw new Error(`Invalid renew_on date for ${phone.duoplus_id}`);
    if (renewal.getTime() - current.getTime() > leadDays * DAY) continue;
    const unitPrice = settings.renewal_unit_price_usd;
    actions.push({
      type: 'renewal', provider: 'duoplus', phone: phone.id ?? null, duoplus_id: phone.duoplus_id,
      image_ids: [phone.duoplus_id], duration: String(settings.renewal_duration ?? '30'),
      renew_on: phone.renew_on,
      estimatedPriceUsd: Number.isFinite(unitPrice) ? unitPrice : null,
      priceCeilingUsd: settings.renewal_price_ceiling_usd ?? null,
      apply: false,
    });
  }
  return actions;
}

export async function reservePhone(db, orderId, company = null) {
  if (typeof orderId !== 'string' || !/^[0-9a-f-]{36}$/i.test(orderId)) throw new Error('A company order UUID is required');
  if (!db?.transaction) throw new Error('reservePhone requires a transactional database client');
  return db.transaction(async tx => {
    const available = await tx.query(
      `SELECT id FROM public.wa_phones
        WHERE state = 'stock'
        ORDER BY created_at, id
        FOR UPDATE SKIP LOCKED
        LIMIT 1`,
    );
    const phone = available.rows[0];
    if (!phone) return null;
    await tx.query('SELECT control_private.wa_phone_move($1, $2, $3)', [phone.id, 'stock', 'reserved']);
    const reserved = await tx.query(
      `UPDATE public.wa_phones
          SET line_order_id = $2, company = $3, power_mode = 'always_on', updated_at = now()
        WHERE id = $1 AND state = 'reserved'
        RETURNING *`,
      [phone.id, orderId, company],
    );
    return reserved.rows[0] ?? null;
  });
}
