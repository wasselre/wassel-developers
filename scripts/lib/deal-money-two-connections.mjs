// Two people at the same moment (docs/sales/deal-money.md): each pair of actions on two connections of a real Postgres,
// ROUNDS times (20), each of the two starting first in turn. Never a deadlock, and no riyal lost, doubled or over the line.
// Run by scripts/test-deal-money-database.mjs with DEAL_MONEY_POSTGRES; GitHub's checks have one connection and skip it.
import assert from 'node:assert/strict';

export async function twoConnections({ db, test, P, act, inv, collect, asUser, scalar, setData, dayFrom, today, withPayment, confirmed, requested, moveTo, lines, instalments, inB }) {
  const one = db.another(), two = db.another(), hold = db.another();
  const on = (c, user, sql, args) => (async () => {
    await c.exec(`RESET ROLE; SELECT set_config('test.auth_uid','${user}',false); SET ROLE authenticated;`);
    return Object.values((await c.query(sql, args)).rows[0])[0];
  })();
  const money2 = (c, user, action, tx, p) => on(c, user, 'select public.app_deal_money_action($1,$2,$3)', [action, tx, JSON.stringify(p)]);
  const coll2 = (c, user, action, tx, p) => on(c, user, 'select public.app_collection_action($1,$2,$3)', [action, tx, JSON.stringify(p)]);
  const inv2 = (c, user, action, u, tx, p) => on(c, user, 'select public.app_inventory_action($1,$2,$3,$4)', [action, u, tx, JSON.stringify(p)]);
  const tally = {};
  /** Both at once: a third connection holds the units, so both are waiting when it lets go; which starts first alternates. */
  let round = 0;
  const both = async (name, held, f, g) => {
    await hold.exec('BEGIN'); for (const u of held) await hold.query('select 1 from records where id=$1 for update', [u]);
    const first = round++ % 2 === 0;
    const run = (h) => h().then((v) => ({ ok: true, v }), (e) => ({ ok: false, code: e.code, m: e.message }));
    let a, b; if (first) { a = run(f); await new Promise((r) => setTimeout(r, round % 3 * 8)); b = run(g); } else { b = run(g); await new Promise((r) => setTimeout(r, round % 3 * 8)); a = run(f); }
    await new Promise((r) => setTimeout(r, 25)); await hold.exec('COMMIT');
    const out = await Promise.all([a, b]);
    for (const o of out) if (!o.ok) assert.match(String(o.code), /^(WS\d+|P0001)$/, `${name}: ${o.code} ${o.m}`);
    const k = out.map((o) => (o.ok ? 'done' : /^\w+/.exec(o.m)[0])).join(' + '); (tally[name] ??= {})[k] = (tally[name][k] ?? 0) + 1;
    return out;
  };
  const N = Number(process.env.ROUNDS || 20), num = (x) => Number(x ?? 0);
  const placed = async (tx) => { const l = await lines(tx); for (const x of l) assert.ok(num(x.paid) <= num(x.amount), `an instalment holds ${x.paid} of ${x.amount}`);
    return l.flatMap((x) => x.payments.filter((p) => !p.voided_at)); };
  const movedOn = async (tx) => (await placed(tx)).filter((p) => p.method === 'deal_move').reduce((s, p) => s + num(p.amount), 0);
  const ask1 = async (a, kind, amount, extra = {}) => (await act(P.asker, 'request', a.tx, { kind, amount, reason: 'r', request_id: crypto.randomUUID(), ...extra })).step_id;
  const cancelled = async (amount = 1000) => { const a = await withPayment(); await inv(P.manager, 'cancel_reservation', a.u, a.tx, { reason: 'x', money: { kind: 'refund', amount, request_id: crypto.randomUUID() } }); return a; };
  const bOpen = async (a) => { const b = await confirmed({ c: a.c }); await instalments(b); b.line = (await lines(b.tx))[0].id; return b; };

  await test('two opposite moves approved at the same moment: no deadlock, one lock order', async () => {
    for (let i = 0; i < N; i++) {
      const a = await withPayment(), b = await withPayment({ c: a.c });
      // Each is asked while the other is open, then both are closed; the approvals lock the same two deals from both ends.
      await inv(P.manager, 'cancel_reservation', a.u, a.tx, { reason: 'x', money: { kind: 'refund', amount: 1000, request_id: crypto.randomUUID() } });
      const ab = await ask1(a, 'move', 5000, moveTo(b, 5000));
      await setData(a.tx, { reservation_status: 'confirmed' }); await inv(P.manager, 'cancel_reservation', b.u, b.tx, { reason: 'x', money: { kind: 'refund', amount: 1000, request_id: crypto.randomUUID() } });
      const ba = await ask1(b, 'move', 5000, moveTo(a, 5000));
      if (i % 2) await setData(b.tx, { reservation_status: 'confirmed' });
      const before = num((await inB(a.tx)).paid) + num((await inB(b.tx)).paid);
      await both('opposite moves', [a.u, b.u], () => money2(one, P.approver, 'approve', a.tx, { step_id: ab, target_reservation_id: b.tx }), () => money2(two, P.approver, 'approve', b.tx, { step_id: ba, target_reservation_id: a.tx }));
      const [x, y] = [await inB(a.tx), await inB(b.tx)];
      assert.equal(num(x.paid) - num(x.moved_in) + num(y.paid) - num(y.moved_in), before, 'no money appeared or went');
    }
  });
  await test('a move against a payment recorded on the same instalment: never more than its amount, every riyal placed once', async () => {
    for (let i = 0; i < N; i++) {
      const a = await cancelled(), b = await bOpen(a), s = await ask1(a, 'move', 40000, moveTo(b, 40000));
      const [m, p] = await both('move + payment', [b.u], () => money2(one, P.approver, 'approve', a.tx, { step_id: s, target_reservation_id: b.tx }),
        () => coll2(two, P.manager, 'payment_record', b.tx, { instalment_id: b.line, amount: 50000, paid_on: today, method: 'bank_transfer', reference: 'IN-9', request_id: crypto.randomUUID() }));
      assert.ok(m.ok, m.m); assert.equal(await movedOn(b.tx), 40000);
      assert.equal((await placed(b.tx)).reduce((t, q_) => t + num(q_.amount), 0), p.ok ? 90000 : 40000);
      assert.equal(num((await inB(b.tx)).paid), 20000 + (p.ok ? 90000 : 40000));
    }
  });
  await test('a move against a schedule saved at the same moment: placed once, on the schedule that won', async () => {
    for (let i = 0; i < N; i++) {
      const a = await cancelled(), b = i % 2 ? await bOpen(a) : await confirmed({ c: a.c }), s = await ask1(a, 'move', 40000, moveTo(b, 40000));
      const now = await asUser(P.manager, () => scalar('select public.app_deal_schedule($1)', [b.tx])), later = await dayFrom(90);
      const [m, q_] = await both('move + schedule', [b.u], () => money2(one, P.approver, 'approve', a.tx, { step_id: s, target_reservation_id: b.tx }),
        () => coll2(two, P.manager, 'schedule_save', b.tx, { source: 'manual', ...(now.schedule ? { expected_version: now.schedule.version } : {}),
          rows: now.lines?.length ? now.lines.map((l, n) => ({ id: l.id, due_date: l.due_date, amount: n ? 750000 : 30000, label_en: 'x' })) : [{ due_date: today, amount: 30000, label_en: 'One' }, { due_date: later, amount: 750000, label_en: 'Two' }] }));
      assert.ok(m.ok, m.m);
      const has = (await asUser(P.manager, () => scalar('select public.app_deal_schedule($1)', [b.tx]))).lines?.length;
      if (has) assert.equal(await movedOn(b.tx), 40000, `schedule ${q_.ok ? 'saved' : q_.m}`);
      assert.equal(num((await inB(b.tx)).paid), 60000);
    }
  });
  await test('one request approved twice, one refund paid twice: once each', async () => {
    for (let i = 0; i < N; i++) {
      const a = await cancelled(), s = await ask1(a, 'refund', 50000);
      const x = await both('approve twice', [a.u], () => money2(one, P.approver, 'approve', a.tx, { step_id: s }), () => money2(two, P.manager2, 'approve', a.tx, { step_id: s }));
      assert.equal(x.filter((o) => o.ok).length, 1);
      const y = await both('pay twice', [a.u], () => money2(one, P.payer, 'pay', a.tx, { step_id: s, paid_on: today, method: 'bank_transfer', reference: 'O-1' }), () => money2(two, P.owner, 'pay', a.tx, { step_id: s, paid_on: today, method: 'bank_transfer', reference: 'O-2' }));
      assert.equal(y.filter((o) => o.ok).length, 1); assert.equal(num((await inB(a.tx)).refunded), 50000);
    }
  });
  await test('two requests that fit alone but not together: one', async () => {
    for (let i = 0; i < N; i++) {
      const a = await cancelled(), r = () => ({ kind: 'refund', amount: 70000, reason: 'r', request_id: crypto.randomUUID() });
      const x = await both('ask twice', [a.u], () => money2(one, P.asker, 'request', a.tx, r()), () => money2(two, P.manager, 'request', a.tx, r()));
      assert.equal(x.filter((o) => o.ok).length, 1);
    }
  });
  await test('two deals moving into one at the same moment: never more than it needs', async () => {
    for (let i = 0; i < N; i++) {
      const a = await cancelled(), a2 = await withPayment({ c: a.c }); await inv(P.manager, 'cancel_reservation', a2.u, a2.tx, { reason: 'x', money: { kind: 'refund', amount: 1000, request_id: crypto.randomUUID() } });
      const b = await requested({ c: a.c, receipt: false }); await setData(b.tx, { agreed_price: 50000 });
      const s = await ask1(a, 'move', 30000, moveTo(b, 30000)), s2 = await ask1(a2, 'move', 30000, moveTo(b, 30000));
      const x = await both('two into one', [b.u], () => money2(one, P.approver, 'approve', a.tx, { step_id: s, target_reservation_id: b.tx }), () => money2(two, P.manager2, 'approve', a2.tx, { step_id: s2, target_reservation_id: b.tx }));
      assert.equal(x.filter((o) => o.ok).length, 1); assert.equal(num((await inB(b.tx)).moved_in), 30000);
    }
  });
  await test('a move approved while its deal is cancelled, and a move reversed while its money is paid on: nothing lost', async () => {
    for (let i = 0; i < N; i++) {
      const a = await cancelled(), b = await bOpen(a), s = await ask1(a, 'move', 40000, moveTo(b, 40000));
      const [m, c] = await both('move + cancel target', [b.u], () => money2(one, P.approver, 'approve', a.tx, { step_id: s, target_reservation_id: b.tx }),
        () => inv2(two, P.manager, 'cancel_reservation', b.u, b.tx, { reason: 'x', money: { kind: 'refund', amount: 1000, request_id: crypto.randomUUID() } }));
      const x = await inB(a.tx), y = await inB(b.tx);
      assert.equal(num(y.moved_in), m.ok ? 40000 : 0); assert.equal(num(x.moved ?? x.moved_out ?? (m.ok ? 40000 : 0)), m.ok ? 40000 : 0); assert.ok(c.ok || m.ok);
      if (m.ok && c.ok) {
        const r = await both('reverse + refund there', [b.u], () => money2(one, P.manager2, 'reverse', a.tx, { step_id: s, reason: 'wrong' }), () => money2(two, P.asker, 'request', b.tx, { kind: 'refund', amount: 50000, reason: 'r', request_id: crypto.randomUUID() }));
        assert.equal(r.filter((o) => o.ok).length, 1, r.map((o) => o.m).join(' / '));
      }
    }
  });
  await test('a payment while its deal is cancelled: recorded before, or refused; never on a closed deal unseen', async () => {
    for (let i = 0; i < N; i++) {
      const a = await cancelled(), b = await bOpen(a);
      const [p, c] = await both('payment + cancel', [b.u], () => coll2(one, P.manager, 'payment_record', b.tx, { instalment_id: b.line, amount: 50000, paid_on: today, method: 'bank_transfer', reference: 'IN-9', request_id: crypto.randomUUID() }),
        () => inv2(two, P.manager, 'cancel_reservation', b.u, b.tx, { reason: 'x', money: { kind: 'refund', amount: 20000, request_id: crypto.randomUUID() } }));
      assert.ok(c.ok, c.m); const y = await inB(b.tx);
      assert.deepEqual([num(y.paid), num(y.available)], p.ok ? [70000, 50000] : [20000, 0]);
      if (!p.ok) assert.match(p.m, /reservation_closed/);
    }
  });
  await test('one payment reversed and the same line waived, or paid again, at the same moment', async () => {
    for (let i = 0; i < N; i++) {
      const d = await withPayment({}, 60000);
      await both('void + pay', [d.u], () => coll2(one, P.manager, 'payment_void', d.tx, { payment_id: d.payment, reason: 'r' }), () => coll2(two, P.manager2, 'payment_record', d.tx, { instalment_id: d.line, amount: 50000, paid_on: today, method: 'bank_transfer', reference: 'IN-9', request_id: crypto.randomUUID() }));
      await both('waive + cancel', [d.u], () => coll2(one, P.manager, 'waive', d.tx, { instalment_id: d.line, reason: 'r' }), () => inv2(two, P.manager2, 'cancel_reservation', d.u, d.tx, { reason: 'x', money: { kind: 'refund', amount: 1000, request_id: crypto.randomUUID() } }));
      await placed(d.tx);
    }
  });
  await test('a refused reversal recorded again by two people, or twice by one: counted once', async () => {
    for (let i = 0; i < N; i++) {
      const d = await withPayment({}, 60000);
      await collect(P.manager, 'payment_void', d.tx, { payment_id: d.payment, reason: 'r' });
      await inv(P.manager, 'cancel_reservation', d.u, d.tx, { reason: 'x', money: { kind: 'refund', amount: 1000, request_id: crypto.randomUUID() } });
      await act(P.approver, 'refuse_reversal', d.tx, { payment_id: d.payment, reason: 'It did arrive' });
      const p = (request) => ({ instalment_id: d.line, amount: 60000, paid_on: today, method: 'bank_transfer', reference: 'IN-1', request_id: request }), one_ = crypto.randomUUID();
      const x = await both(i % 2 ? 'record again, one person twice' : 'record again, two people', [d.u], () => coll2(one, P.manager, 'payment_record', d.tx, p(one_)),
        () => coll2(two, i % 2 ? P.manager : P.manager2, 'payment_record', d.tx, p(i % 2 ? one_ : crypto.randomUUID())));
      // The deal is closed and nothing is refused on it any more, so the second is refused, also when one person pressed twice.
      assert.equal(x.filter((o) => o.ok).length, 1); assert.match(x.find((o) => !o.ok).m, /reservation_closed/);
      assert.equal((await placed(d.tx)).length, 1); assert.equal(num((await inB(d.tx)).paid), 80000);
      // Nothing is left to record again: the card's button follows this status.
      const back = (await asUser(P.manager, () => scalar('select public.app_deal_money($1)', [d.tx]))).reversed_payments;
      assert.deepEqual(back.map((r) => r.status), ['replaced']);
      await assert.rejects(collect(P.manager, 'payment_record', d.tx, p(crypto.randomUUID())), /reservation_closed|record_again/); await db.exec('RESET ROLE');
    }
  });
  console.log(JSON.stringify(tally, null, 1)); await one.close(); await two.close(); await hold.close();
}
