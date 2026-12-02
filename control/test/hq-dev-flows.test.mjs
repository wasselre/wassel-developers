// The Wassel map (flows and stations) on PGlite with the full control chain (docs/hq/dev-space.md). Operators are synthetic.
import { PGlite } from '@electric-sql/pglite';
import { createHash } from 'node:crypto';
import { readFileSync, readdirSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

const MIGRATIONS = fileURLToPath(new URL('../supabase/migrations/', import.meta.url));
const OWNER = '00000000-0000-4000-8000-000000000701';
const PRODUCT = '00000000-0000-4000-8000-000000000702';
const OUTSIDER = '00000000-0000-4000-8000-000000000703';
const OLD_STAGE = '00000000-0000-4000-8000-0000000007a1';
const db = new PGlite();

async function as(user, sql, params = []) {
  await db.query(`SELECT set_config('test.auth_uid', $1, false), set_config('test.jwt', $2, false)`,
    [user ?? '', user ? JSON.stringify({ sub: user, aal: 'aal2' }) : '']);
  await db.exec(`SET ROLE ${user ? 'authenticated' : 'service_role'}`);
  try {
    return (await db.query(sql, params)).rows;
  } finally {
    await db.exec('RESET ROLE');
  }
}
const flows = async (user, op, args = {}) => (await as(user, 'SELECT public.hq_dev_flows($1, $2::jsonb) AS r', [op, JSON.stringify(args)]))[0].r;
const dev = async (user, op, args = {}) => (await as(user, 'SELECT public.hq_dev($1, $2::jsonb) AS r', [op, JSON.stringify(args)]))[0].r;
const connector = async (token, op, args = {}) => (await as(null, 'SELECT public.hq_dev_flows_connector($1, $2, $3::jsonb) AS r', [token, op, JSON.stringify(args)]))[0].r;
const fails = (promise, pattern) => expect(promise).rejects.toThrow(pattern);
const store = (name) => db.query(`INSERT INTO storage.objects(bucket_id, name) VALUES ('hq-dev', $1)`, [name]);
const audit = async (action) => (await db.query(`SELECT detail FROM public.fleet_audit WHERE action = $1 ORDER BY id DESC LIMIT 1`, [action])).rows[0]?.detail;

// The business map the flows are drafted from: two Property Management processes and one Sales process.
let pA; let pB; let pSales; let a1; let a2; let a3; let aNote; let b1; let b2; let s1;

beforeAll(async () => {
  await db.exec(`
    CREATE ROLE anon; CREATE ROLE authenticated; CREATE ROLE service_role;
    CREATE SCHEMA storage;
    CREATE TABLE storage.buckets(id text PRIMARY KEY,name text,public boolean,file_size_limit bigint,allowed_mime_types text[]);
    CREATE TABLE storage.objects(id uuid DEFAULT gen_random_uuid(),bucket_id text,name text);
    ALTER TABLE storage.objects ENABLE ROW LEVEL SECURITY;
    GRANT USAGE ON SCHEMA storage TO authenticated,anon,service_role;
    GRANT SELECT, INSERT, DELETE ON storage.objects TO authenticated;
    GRANT ALL ON storage.objects TO service_role;
    CREATE SCHEMA auth;
    CREATE TABLE auth.users(id uuid PRIMARY KEY, banned_until timestamptz, last_sign_in_at timestamptz);
    CREATE FUNCTION auth.uid() RETURNS uuid LANGUAGE sql STABLE AS
      $$ SELECT nullif(current_setting('test.auth_uid', true), '')::uuid $$;
    CREATE FUNCTION auth.jwt() RETURNS jsonb LANGUAGE sql STABLE AS
      $$ SELECT coalesce(nullif(current_setting('test.jwt', true), ''), '{}')::jsonb $$;
    GRANT USAGE ON SCHEMA public, auth TO anon, authenticated, service_role;
  `);
  const files = readdirSync(MIGRATIONS).filter((name) => name.endsWith('.sql')).sort();
  for (const file of files) {
    if (file.startsWith('20261127120000')) {
      await db.exec(`
        INSERT INTO auth.users VALUES ('${OWNER}'), ('${PRODUCT}'), ('${OUTSIDER}');
        INSERT INTO public.fleet_operators(user_id, email) VALUES ('${OWNER}', 'owner@example.test'),
          ('${PRODUCT}', 'product@example.test'), ('${OUTSIDER}', 'outsider@example.test');
        INSERT INTO public.fleet_operator_permissions(user_id, key) SELECT '${OWNER}', key FROM public.fleet_permission_catalog;
        INSERT INTO public.fleet_operator_permissions(user_id, key) VALUES ('${OUTSIDER}', 'hq.clients.view');
      `);
    }
    // A process that had reached a later stage before stages moved to flows.
    if (file.startsWith('20261202120000')) {
      await db.exec(`INSERT INTO public.hq_dev_processes(id, workspace, title, stage, created_by) VALUES ('${OLD_STAGE}', 'hr', 'Old stage', 'designing', 'test')`);
    }
    await db.exec(readFileSync(`${MIGRATIONS}${file}`, 'utf8'));
  }
  await db.exec(`INSERT INTO public.fleet_operator_permissions(user_id, key) VALUES ('${PRODUCT}', 'hq.dev.use')`);
  await db.exec(`UPDATE public.control_settings SET value = 'on' WHERE key = 'hq_require_aal2'`);

  pA = (await dev(OWNER, 'board.process_add', { workspace: 'property', title: 'Owner contracting', x: 0, y: 0 })).id;
  pB = (await dev(OWNER, 'board.process_add', { workspace: 'property', title: 'Rent collection', x: 1000, y: 0 })).id;
  pSales = (await dev(OWNER, 'board.process_add', { workspace: 'sales', title: 'Sales intake', x: 0, y: 0 })).id;
  a1 = (await dev(OWNER, 'board.step_add', { processId: pA, kind: 'start', title: 'Owner calls the office', x: 20, y: 80 })).id;
  a2 = (await dev(OWNER, 'board.step_add', { processId: pA, kind: 'step', title: 'Inspect the property', x: 240, y: 80, after: a1 })).id;
  a3 = (await dev(OWNER, 'board.step_add', { processId: pA, kind: 'decide', title: 'Enough to scope?', x: 460, y: 80, after: a2 })).id;
  aNote = (await dev(OWNER, 'board.step_add', { processId: pA, kind: 'note', title: 'A note is not a step', x: 460, y: 220 })).id;
  b1 = (await dev(OWNER, 'board.step_add', { processId: pB, kind: 'step', title: 'Build the schedule', x: 20, y: 80 })).id;
  b2 = (await dev(OWNER, 'board.step_add', { processId: pB, kind: 'step', title: 'Record the payment', x: 240, y: 80, after: b1 })).id;
  s1 = (await dev(OWNER, 'board.step_add', { processId: pSales, kind: 'step', title: 'Take the lead', x: 20, y: 80 })).id;
}, 120_000);

afterAll(async () => { await db.close(); });

describe('process stages after the Wassel map', () => {
  it('keeps the map’s two stages on processes and moved a later stage to mapped, logged', async () => {
    const old = (await db.query(`SELECT stage FROM public.hq_dev_processes WHERE id = $1`, [OLD_STAGE])).rows[0];
    expect(old.stage).toBe('mapped');
    const logged = (await db.query(`SELECT detail FROM public.fleet_audit WHERE action = 'hq_dev_process_stage' AND detail ->> 'process' = $1`, [OLD_STAGE])).rows[0];
    expect(logged.detail).toMatchObject({ from: 'designing', stage: 'mapped', via: 'migration' });
    const moved = await dev(PRODUCT, 'board.stage', { id: pA, stage: 'mapped' });
    expect(moved.stage).toBe('mapped');
    // The old work stages now belong to flows, and the refusal says so; anything else is simply invalid.
    await fails(dev(PRODUCT, 'board.stage', { id: pA, stage: 'building' }), /stage_moved_to_flows/);
    await fails(dev(PRODUCT, 'board.stage', { id: pA, stage: 'done' }), /invalid_stage/);
    await fails(db.query(`UPDATE public.hq_dev_processes SET stage = 'ready' WHERE id = $1`, [pA]), /hq_dev_processes_stage_check/);
    await dev(PRODUCT, 'board.stage', { id: pA, stage: 'mapping' });
  });
});

describe('flows', () => {
  let contract; let collection;

  it('refuses anyone without the development space', async () => {
    await fails(flows(OUTSIDER, 'flows.list', { workspace: 'property' }), /permission_required/);
    // Without a signed-in operator (here the service role, which HQ never uses) the function is not even granted.
    await fails(flows(null, 'flows.list', { workspace: 'property' }), /permission denied for function hq_dev_flows/);
    await fails(connector('hqd_' + '0'.repeat(64), 'flows.list', { workspace: 'property' }), /invalid_token/);
  });

  it('creates a flow covering processes, with starts, ends, handoffs and settings', async () => {
    collection = await flows(PRODUCT, 'flow.save', { workspace: 'property', title: 'Rent collection flow', processIds: [pB] });
    contract = await flows(PRODUCT, 'flow.save', {
      workspace: 'property', title: 'From owner request to management', summary: 'Drafted from the map only.',
      processIds: [pA, pB],
      starts: [{ text: 'Owner or their representative calls', stepId: a1 }, { text: 'Handed over', flowId: collection.id }],
      ends: [{ text: 'Management starts' }],
      handoffs: [{ text: 'Agreement terms to collection', flowId: collection.id, stepId: b1 }],
      settings: [{ name: 'Service list', detail: 'Each office lists its services' }, { name: 'Property types' }],
    });
    expect(contract).toMatchObject({ workspace: 'property', stage: 'drafting', version: 1 });
    expect(contract.processes.map((p) => p.id)).toEqual([pA, pB]);
    expect(contract.starts[0]).toMatchObject({ text: 'Owner or their representative calls', stepId: a1, stepTitle: 'Owner calls the office', processId: pA });
    expect(contract.starts[1]).toMatchObject({ flowId: collection.id, flowTitle: 'Rent collection flow' });
    expect(contract.handoffs[0]).toMatchObject({ flowId: collection.id, stepId: b1, stepTitle: 'Build the schedule' });
    expect(contract.settings).toEqual([{ name: 'Service list', detail: 'Each office lists its services' }, { name: 'Property types', detail: '' }]);
    const back = await flows(PRODUCT, 'flow.get', { id: collection.id });
    expect(back.handedFrom).toEqual([expect.objectContaining({ flowId: contract.id, text: 'Agreement terms to collection' })]);
    expect(await audit('hq_dev_flow_save')).toMatchObject({ flow: contract.id, new: true, via: 'app' });
  });

  it('checks what a flow points at and refuses a stale save', async () => {
    await fails(flows(PRODUCT, 'flow.save', { workspace: 'nowhere', title: 'X flow' }), /workspace_not_found/);
    await fails(flows(PRODUCT, 'flow.save', { id: contract.id, starts: [{ text: 'x', stepId: crypto.randomUUID() }] }), /step_not_found/);
    await fails(flows(PRODUCT, 'flow.save', { id: contract.id, handoffs: [{ text: 'to itself', flowId: contract.id }] }), /flow_not_found/);
    await fails(flows(PRODUCT, 'flow.save', { id: contract.id, starts: [{ stepId: a1 }] }), /invalid_starts/);
    await fails(flows(PRODUCT, 'flow.save', { id: contract.id, processIds: [crypto.randomUUID()] }), /process_not_found/);
    await fails(flows(PRODUCT, 'flow.save', { id: contract.id, settings: [{ detail: 'no name' }] }), /invalid_settings/);
    const saved = await flows(PRODUCT, 'flow.save', { id: contract.id, title: 'From the owner’s request to management', version: contract.version });
    expect(saved.version).toBe(2);
    await fails(flows(PRODUCT, 'flow.save', { id: contract.id, title: 'Stale', version: 1 }), /version_conflict/);
    expect(saved.starts).toHaveLength(2);
  });

  it('moves a flow through the work stages', async () => {
    const f = await flows(PRODUCT, 'flow.get', { id: contract.id });
    const moved = await flows(PRODUCT, 'flow.stage', { id: contract.id, stage: 'comparing', version: f.version });
    expect(moved).toMatchObject({ stage: 'comparing' });
    expect(moved.stageAt).toBeTruthy();
    await fails(flows(PRODUCT, 'flow.stage', { id: contract.id, stage: 'mapping' }), /invalid_stage/);
    await fails(flows(PRODUCT, 'flow.stage', { id: contract.id, stage: 'testing', version: f.version }), /version_conflict/);
    expect(await audit('hq_dev_flow_stage')).toMatchObject({ flow: contract.id, stage: 'comparing' });
    await flows(PRODUCT, 'flow.stage', { id: contract.id, stage: 'drafting' });
  });

  let request; let schedule; let stateNew; let stateDone; let stateDue; let station1; let station2; let station3;

  it('keeps records with states for the record and its items, some moved by time', async () => {
    request = await flows(PRODUCT, 'record.save', { flowId: contract.id, name: 'Management request', states: [
      { name: 'New' }, { name: 'Inspected' }, { name: 'Closed without agreement?', open: true },
    ] });
    expect(request.states.map((s) => [s.name, s.scope, s.by, s.open])).toEqual([['New', 'record', 'station', false], ['Inspected', 'record', 'station', false], ['Closed without agreement?', 'record', 'station', true]]);
    [stateNew, stateDone] = request.states.map((s) => s.id);
    await fails(flows(PRODUCT, 'record.save', { flowId: collection.id, name: 'Schedule', states: [{ name: 'Due', scope: 'item' }] }), /invalid_states/);
    schedule = await flows(PRODUCT, 'record.save', { flowId: collection.id, name: 'Payment schedule', itemName: 'Payment', states: [
      { name: 'Upcoming', scope: 'item' },
      { name: 'Claimed', scope: 'item', by: 'time', timeRule: 'Two weeks to a month before it is due' },
      { name: 'Late, in grace', scope: 'item', by: 'time', timeRule: 'On the due day', line: 'Late' },
      { name: 'Grace ended', scope: 'item', by: 'time', timeRule: 'A month after it is due', line: 'Late' },
      { name: 'Paid', scope: 'item', by: 'station', timeRule: 'ignored for a station' },
    ] });
    stateDue = schedule.states[1].id;
    expect(schedule.states[1]).toMatchObject({ scope: 'item', by: 'time', timeRule: 'Two weeks to a month before it is due' });
    expect(schedule.states[4]).toMatchObject({ by: 'station', timeRule: '' });
    await fails(flows(PRODUCT, 'record.save', { id: schedule.id, itemName: '' }), /item_name_required/);
    await fails(flows(PRODUCT, 'record.save', { id: request.id, states: [{ id: schedule.states[0].id, name: 'Not mine' }] }), /state_not_found/);
  });

  it('keeps a station: executor, role, place, steps covered, reads, checks, then, fields', async () => {
    station1 = await flows(PRODUCT, 'station.save', {
      flowId: contract.id, title: 'Open a management request', executor: 'user', role: 'Property manager', place: 'both',
      covers: [{ stepId: a1 }, { stepId: a2, coverage: 'partial', part: 'Receiving the request only' }],
      checks: [{ text: 'Warn about an open request with the same mobile', source: 'proposal' }],
      thenStates: [stateNew], thenNote: 'An inspection task', notify: 'Property manager',
      fields: [
        { name: 'Owner name', need: 'required', origin: 'typed', reason: 'Start of process 1', reasonStepId: a1 },
        { name: 'Representative name', need: 'conditional', condition: 'When a representative calls', origin: 'typed', reason: 'The start says owner or representative' },
        { name: 'Duplicate warning', need: 'optional', origin: 'wassel', proposal: true },
      ],
    });
    expect(station1).toMatchObject({ number: 1, executor: 'user', role: 'Property manager', place: 'both', thenNote: 'An inspection task', notify: 'Property manager' });
    expect(station1.covers).toEqual([
      expect.objectContaining({ stepId: a1, coverage: 'full', part: '', stepTitle: 'Owner calls the office', processId: pA }),
      expect.objectContaining({ stepId: a2, coverage: 'partial', part: 'Receiving the request only' }),
    ]);
    expect(station1.thenStates).toEqual([expect.objectContaining({ id: stateNew, name: 'New', record: 'Management request' })]);
    expect(station1.fields.map((f) => [f.sort, f.name, f.need])).toEqual([[1, 'Owner name', 'required'], [2, 'Representative name', 'conditional'], [3, 'Duplicate warning', 'optional']]);
    expect(station1.fields[0]).toMatchObject({ reasonStepId: a1, reasonStepTitle: 'Owner calls the office', reasonProcessId: pA });
    expect(station1.checks[0]).toEqual({ text: 'Warn about an open request with the same mobile', source: 'proposal', appMark: null, appNote: '', removedStep: null });

    station3 = await flows(PRODUCT, 'station.save', { flowId: contract.id, title: 'Hand over to operations', executor: 'system', runsWhen: 'When the agreement is signed',
      whatHappens: 'Operations and finance get the terms.', reads: [{ recordId: request.id, detail: 'Services and fees' }, { record: 'The lease', detail: 'Start date and rent' }] });
    expect(station3.number).toBe(2);
    // A station placed after the first one moves the hand-over to third.
    station2 = await flows(PRODUCT, 'station.save', { flowId: contract.id, after: station1.id, title: 'Owner negotiates', executor: 'external',
      covers: [{ stepId: a3 }], checks: [{ text: 'Every unit counted before closing', source: 'map', stepId: a2 }] });
    expect(station2.number).toBe(2);
    const f = await flows(PRODUCT, 'flow.get', { id: contract.id });
    expect(f.strip.map((s) => [s.number, s.executor])).toEqual([[1, 'user'], [2, 'external'], [3, 'system']]);
    expect(f.stations[2].reads).toEqual([
      expect.objectContaining({ recordId: request.id, record: 'Management request', detail: 'Services and fees', flowId: contract.id }),
      expect.objectContaining({ recordId: null, record: 'The lease', detail: 'Start date and rent' }),
    ]);
    expect(f.stations[1].checks[0]).toMatchObject({ source: 'map', stepId: a2, stepTitle: 'Inspect the property' });
    expect(f.roles).toEqual(['Property manager']);
    expect(f.fieldCounts).toMatchObject({ total: 3, required: 1, conditional: 1, optional: 1, proposals: 1 });
  });

  it('refuses stations and fields that break the rules', async () => {
    await fails(flows(PRODUCT, 'station.save', { flowId: contract.id, title: 'X station', executor: 'robot' }), /invalid_executor/);
    await fails(flows(PRODUCT, 'station.save', { flowId: contract.id, title: 'X station', executor: 'user', place: 'car' }), /invalid_place/);
    await fails(flows(PRODUCT, 'station.save', { id: station1.id, covers: [{ stepId: a2, coverage: 'partial' }] }), /part_required/);
    await fails(flows(PRODUCT, 'station.save', { id: station1.id, covers: [{ stepId: crypto.randomUUID() }] }), /step_not_found/);
    await fails(flows(PRODUCT, 'station.save', { id: station1.id, checks: [{ text: 'x', source: 'proposal', stepId: a1 }] }), /invalid_check\b/);
    await fails(flows(PRODUCT, 'station.save', { id: station1.id, checks: [{ text: 'x', source: 'maybe' }] }), /invalid_check\b/);
    await fails(flows(PRODUCT, 'station.save', { id: station1.id, thenStates: [stateDue] }), /state_not_found/);
    await fails(flows(PRODUCT, 'station.save', { id: station1.id, reads: [{ detail: 'no record' }] }), /invalid_reads/);
    await fails(flows(PRODUCT, 'station.save', { id: station1.id, fields: [{ name: 'No reason', need: 'required', origin: 'typed' }] }), /reason_required/);
    await fails(flows(PRODUCT, 'station.save', { id: station1.id, fields: [{ name: 'If', need: 'conditional', origin: 'typed', reason: 'x' }] }), /condition_required/);
    await fails(flows(PRODUCT, 'station.save', { id: station1.id, fields: [{ name: 'Both', need: 'optional', origin: 'typed', proposal: true, reasonStepId: a1 }] }), /invalid_proposal/);
    await fails(flows(PRODUCT, 'station.save', { id: station1.id, fields: [{ name: 'Where', need: 'optional', origin: 'telepathy', reason: 'x' }] }), /invalid_origin/);
    await fails(flows(PRODUCT, 'station.save', { id: station1.id, title: 'Stale', version: station1.version + 5 }), /version_conflict/);
    // Nothing above changed the station.
    const f = await flows(PRODUCT, 'flow.get', { id: contract.id });
    expect(f.stations[0].fields).toHaveLength(3);
    expect(f.stations[0].covers).toHaveLength(2);
  });

  it('keeps field ids when the list is saved again, and drops the ones left out', async () => {
    const [owner, rep] = station1.fields;
    const saved = await flows(PRODUCT, 'station.save', { id: station1.id, version: station1.version, fields: [
      { id: rep.id, name: 'Representative', version: rep.version }, { id: owner.id }, { name: 'Mobile', need: 'required', origin: 'typed', reason: 'To arrange the inspection' },
    ] });
    expect(saved.fields.map((f) => [f.sort, f.name])).toEqual([[1, 'Representative'], [2, 'Owner name'], [3, 'Mobile']]);
    expect(saved.fields[0].id).toBe(rep.id);
    expect(saved.fields[0].condition).toBe('When a representative calls');
    station1 = saved;
  });

  it('edits one field at a time, in place', async () => {
    const added = await flows(PRODUCT, 'field.save', { stationId: station1.id, after: station1.fields[0].id, name: 'Property location', need: 'required', origin: 'picked', originNote: 'A pin or the district', reason: 'For the inspection visit' });
    expect(added.sort).toBe(2);
    const changed = await flows(PRODUCT, 'field.save', { id: added.id, section: 'Property', version: added.version });
    expect(changed).toMatchObject({ section: 'Property', name: 'Property location', version: 2 });
    await fails(flows(PRODUCT, 'field.save', { id: added.id, name: 'Stale', version: 1 }), /version_conflict/);
    await fails(flows(PRODUCT, 'field.save', { stationId: station1.id, name: 'No need', origin: 'typed', reason: 'x' }), /invalid_need/);
    await flows(PRODUCT, 'field.delete', { id: station1.fields[0].id });
    const f = await flows(PRODUCT, 'flow.get', { id: contract.id });
    expect(f.stations[0].fields.map((x) => [x.sort, x.name])).toEqual([[1, 'Property location'], [2, 'Owner name'], [3, 'Mobile']]);
    station1 = f.stations[0];
  });

  it('shows which business steps no station covers yet', async () => {
    const f = await flows(PRODUCT, 'flow.get', { id: contract.id });
    const [covA, covB] = f.coverage;
    expect(covA.processId).toBe(pA);
    expect(covA.steps.map((s) => s.id)).not.toContain(aNote);
    expect(covA).toMatchObject({ total: 3, covered: 3 });
    expect(covA.steps.find((s) => s.id === a2).stations).toEqual([expect.objectContaining({ number: 1, coverage: 'partial', part: 'Receiving the request only' })]);
    expect(covB).toMatchObject({ processId: pB, total: 2, covered: 0 });
    // a2 is covered only in part: covered counts it, full does not (review BW-1).
    expect(f.coverageCounts).toEqual({ total: 5, covered: 3, full: 2, leftOut: 0 });
    // A step of a process the flow does not cover shows as touched.
    await flows(PRODUCT, 'station.save', { id: station3.id, covers: [{ stepId: s1, coverage: 'partial', part: 'Only the lead’s owner' }] });
    const again = await flows(PRODUCT, 'flow.get', { id: contract.id });
    expect(again.touches).toEqual([expect.objectContaining({ id: pSales, workspace: 'sales' })]);
    const list = await flows(PRODUCT, 'flows.list', { workspace: 'property' });
    expect(list.flows.map((x) => x.id)).toEqual([collection.id, contract.id]);
    expect(list.flows[1]).toMatchObject({ coverageCounts: { total: 5, covered: 3 }, questionCounts: { total: 0, open: 0 } });
    expect(list.uncovered).toEqual([]);
  });

  it('numbers questions per flow and links them to stations', async () => {
    const q1 = await flows(PRODUCT, 'question.save', { flowId: contract.id, text: 'Is a request closed when the owner stops?', stationIds: [station2.id, station1.id] });
    const q2 = await flows(PRODUCT, 'question.save', { flowId: contract.id, text: 'Is the invoice a tax invoice?', outsideMap: true, askOf: 'product' });
    expect([q1.number, q2.number]).toEqual([1, 2]);
    expect(q2).toMatchObject({ askOf: 'product', raisedStage: 'drafting', outsideMap: true });
    await fails(flows(PRODUCT, 'question.save', { id: q2.id, askOf: 'manager' }), /invalid_askOf/);
    expect(q1.stations).toEqual([1, 2]);
    await fails(flows(PRODUCT, 'question.save', { flowId: contract.id, text: 'Wrong station', stationIds: [crypto.randomUUID()] }), /invalid_stationIds/);
    const answered = await flows(PRODUCT, 'question.save', { id: q1.id, answer: 'Yes, closed with a reason.', version: q1.version });
    expect(answered).toMatchObject({ answer: 'Yes, closed with a reason.', answeredByEmail: 'product@example.test' });
    expect(answered.answeredAt).toBeTruthy();
    const f = await flows(PRODUCT, 'flow.get', { id: contract.id });
    expect(f.questionCounts).toEqual({ total: 2, open: 1 });
    expect(f.stations[0].questions).toEqual([1]);
    await flows(PRODUCT, 'question.delete', { id: q2.id });
    // Raised while comparing: the question keeps that stage.
    await flows(PRODUCT, 'flow.stage', { id: contract.id, stage: 'comparing' });
    const q3 = await flows(PRODUCT, 'question.save', { flowId: contract.id, text: 'A later question', askOf: 'operator' });
    expect(q3).toMatchObject({ number: 3, raisedStage: 'comparing', askOf: 'operator' });
    await flows(PRODUCT, 'flow.stage', { id: contract.id, stage: 'drafting' });
  });

  it('marks stations and fields against the app', async () => {
    const s = await flows(PRODUCT, 'mark.set', { kind: 'station', id: station1.id, mark: 'differs', note: 'The app asks for the unit first' });
    expect(s).toMatchObject({ appMark: 'differs', appNote: 'The app asks for the unit first' });
    const field = station1.fields[0];
    const fm = await flows(PRODUCT, 'mark.set', { kind: 'field', id: field.id, mark: 'missing', version: field.version });
    expect(fm).toMatchObject({ appMark: 'missing' });
    await fails(flows(PRODUCT, 'mark.set', { kind: 'field', id: field.id, mark: 'exists', version: field.version }), /version_conflict/);
    await fails(flows(PRODUCT, 'mark.set', { kind: 'station', id: station1.id, mark: 'maybe' }), /invalid_mark/);
    await fails(flows(PRODUCT, 'mark.set', { kind: 'flow', id: station1.id, mark: 'exists' }), /invalid_kind/);
    const cleared = await flows(PRODUCT, 'mark.set', { kind: 'station', id: station1.id, mark: null });
    expect(cleared).toMatchObject({ appMark: null, appNote: '' });
    expect(await audit('hq_dev_flow_mark')).toMatchObject({ station: station1.id, mark: null });
    // A check is marked by its station and its place in the station's checks; extras say what only the app has.
    const s2 = (await flows(PRODUCT, 'flow.get', { id: contract.id })).stations[1];
    const checked = await flows(PRODUCT, 'mark.set', { kind: 'check', id: s2.id, index: 1, mark: 'missing', note: 'Nothing counts the units', version: s2.version });
    expect(checked.checks[0]).toMatchObject({ text: 'Every unit counted before closing', appMark: 'missing', appNote: 'Nothing counts the units' });
    await fails(flows(PRODUCT, 'mark.set', { kind: 'check', id: s2.id, index: 2, mark: 'exists' }), /invalid_index/);
    await fails(flows(PRODUCT, 'mark.set', { kind: 'check', id: s2.id, index: 1, mark: 'exists', version: s2.version }), /version_conflict/);
    const extras = await flows(PRODUCT, 'station.save', { id: s2.id, appExtras: 'The app also asks for a deposit here' });
    expect(extras.appExtras).toBe('The app also asks for a deposit here');
    // Saving the checks again keeps a mark passed back, and drops one left out.
    const kept = await flows(PRODUCT, 'station.save', { id: s2.id, checks: [{ text: 'Every unit counted before closing', source: 'map', stepId: a2, appMark: 'missing', appNote: 'x' }] });
    expect(kept.checks[0]).toMatchObject({ appMark: 'missing', appNote: 'x' });
    await fails(flows(PRODUCT, 'station.save', { id: s2.id, checks: [{ text: 'y', source: 'map', appMark: 'maybe' }] }), /invalid_mark/);
    const unmarked = await flows(PRODUCT, 'mark.set', { kind: 'check', id: s2.id, index: 1, mark: null });
    expect(unmarked.checks[0].appMark).toBeNull();
    expect(unmarked.checks[0].appNote).toBe('');
    expect(await audit('hq_dev_flow_mark')).toMatchObject({ station: s2.id, check: 1, mark: null });
  });

  it('opens a development ticket from a station about its steps in the flow’s workspace', async () => {
    const t = await flows(PRODUCT, 'station.ticket', { stationId: station3.id, title: 'Hand-over has no screen' });
    expect(t).toMatchObject({ workspace: 'property', title: 'Hand-over has no screen', problem: 'Hand-over has no screen' });
    // Its only step is in Sales, outside the flow's workspace, so the ticket has no step target, only the station.
    expect(t.targets).toEqual([]);
    expect(t.stations).toEqual([expect.objectContaining({ id: station3.id, number: 3, flowId: contract.id })]);
    const t2 = await flows(PRODUCT, 'station.ticket', { stationId: station1.id, title: 'Capture the representative', problem: 'Nowhere to type it.', checkText: 'Open a request as a representative.' });
    expect(t2.targets.map((x) => x.id).sort()).toEqual([a1, a2].sort());
    expect(t2.checkText).toBe('Open a request as a representative.');
    const read = await dev(PRODUCT, 'ticket.get', { id: t2.id });
    expect(read.stations).toEqual([expect.objectContaining({ id: station1.id, flowTitle: 'From the owner’s request to management' })]);
    // Saving the ticket's targets from the ticket page keeps its station.
    await dev(PRODUCT, 'ticket.save', { id: t2.id, targets: [{ kind: 'step', id: a1 }] });
    expect((await dev(PRODUCT, 'ticket.get', { id: t2.id })).stations).toHaveLength(1);
    const linked = await flows(PRODUCT, 'station.link_ticket', { stationId: station2.id, number: t2.number });
    expect(linked.tickets).toEqual([expect.objectContaining({ id: t2.id, number: t2.number })]);
    const salesTicket = await dev(PRODUCT, 'ticket.save', { workspace: 'sales', title: 'Sales thing', problem: 'x' });
    await fails(flows(PRODUCT, 'station.link_ticket', { stationId: station2.id, ticketId: salesTicket.id }), /invalid_ticketId/);
    const unlinked = await flows(PRODUCT, 'station.link_ticket', { stationId: station2.id, ticketId: t2.id, remove: true });
    expect(unlinked.tickets).toEqual([]);
    const f = await flows(PRODUCT, 'flow.get', { id: contract.id });
    expect(f.tickets).toEqual({ open: 2, total: 2 });
  });

  it('keeps one screen idea per station: a picture or an HTML mockup', async () => {
    const reserve = async (name) => (await dev(PRODUCT, 'files.reserve', { name })).path;
    const p1 = await reserve('idea.png');
    await store(p1);
    const pic = await flows(PRODUCT, 'station.file', { stationId: station1.id, role: 'picture', path: p1, name: 'idea.png', mime: 'image/png', size: 2048 });
    expect(pic).toMatchObject({ ownerKind: 'station', ownerId: station1.id, role: 'picture', replaced: [] });
    const p2 = await reserve('idea.html');
    await store(p2);
    await fails(flows(PRODUCT, 'station.file', { stationId: station1.id, role: 'picture', path: p2, name: 'idea.html', mime: 'text/html', size: 900 }), /invalid_mime/);
    await fails(flows(PRODUCT, 'station.file', { stationId: station1.id, role: 'video', path: p2, name: 'idea.html', mime: 'text/html', size: 900 }), /invalid_role/);
    await fails(flows(OWNER, 'station.file', { stationId: station1.id, role: 'mockup', path: p2, name: 'idea.html', mime: 'text/html', size: 900 }), /invalid_path/);
    const mock = await flows(PRODUCT, 'station.file', { stationId: station1.id, role: 'mockup', path: p2, name: 'idea.html', mime: 'text/html', size: 900 });
    expect(mock.replaced).toEqual([p1]);
    const read = (await flows(PRODUCT, 'flow.get', { id: contract.id })).stations[0];
    expect(read.screenFile).toMatchObject({ id: mock.id, role: 'mockup', path: p2 });
    // An HQ upload path is refused from the connector and a connector path from HQ.
    await fails(flows(PRODUCT, 'station.file', { stationId: station1.id, role: 'picture', path: `api/${crypto.randomUUID()}/x.png`, name: 'x.png', mime: 'image/png', size: 10 }), /invalid_path/);
    // Deleting the file clears the station's screen idea.
    const gone = await dev(PRODUCT, 'file.delete', { id: mock.id });
    expect(gone.path).toBe(p2);
    expect((await flows(PRODUCT, 'flow.get', { id: contract.id })).stations[0].screenFile).toBeNull();
  });

  it('reorders stations and renumbers them', async () => {
    const order = await flows(PRODUCT, 'stations.order', { flowId: contract.id, ids: [station3.id] });
    expect(order.map((x) => [x.number, x.id])).toEqual([[1, station3.id], [2, station1.id], [3, station2.id]]);
    await fails(flows(PRODUCT, 'stations.order', { flowId: contract.id, ids: [station3.id, station3.id] }), /invalid_ids/);
    await fails(flows(PRODUCT, 'stations.order', { flowId: collection.id, ids: [station3.id] }), /invalid_ids/);
    await flows(PRODUCT, 'stations.order', { flowId: contract.id, ids: [station1.id, station2.id, station3.id] });
  });

  it('forgets deleted states, stations and records where others pointed at them', async () => {
    // Dropping the "New" state removes it from the station's "then".
    await flows(PRODUCT, 'record.save', { id: request.id, states: [{ id: stateDone, name: 'Inspected' }] });
    let f = await flows(PRODUCT, 'flow.get', { id: contract.id });
    expect(f.stations[0].thenStates).toEqual([]);
    // Deleting a station takes it out of its questions and renumbers the rest.
    const deleted = await flows(PRODUCT, 'station.delete', { id: station2.id });
    expect(deleted).toMatchObject({ deleted: station2.id, paths: [] });
    f = await flows(PRODUCT, 'flow.get', { id: contract.id });
    expect(f.stations.map((s) => s.number)).toEqual([1, 2]);
    expect(f.questions[0].stationIds).toEqual([station1.id]);
    // Deleting a record keeps a reader's words but drops the link.
    await flows(PRODUCT, 'record.delete', { id: request.id });
    f = await flows(PRODUCT, 'flow.get', { id: contract.id });
    expect(f.stations[1].reads[0]).toMatchObject({ recordId: null, record: 'Management request', detail: 'Services and fees' });
  });

  it('deletes a flow with its stations and files, and other flows forget it', async () => {
    const path = (await dev(PRODUCT, 'files.reserve', { name: 'p.png' })).path;
    await store(path);
    const st = await flows(PRODUCT, 'station.save', { flowId: collection.id, title: 'Payment schedule', executor: 'system' });
    await flows(PRODUCT, 'station.file', { stationId: st.id, role: 'picture', path, name: 'p.png', mime: 'image/png', size: 10 });
    const done = await flows(PRODUCT, 'flow.delete', { id: collection.id });
    expect(done).toEqual({ deleted: collection.id, paths: [path] });
    const f = await flows(PRODUCT, 'flow.get', { id: contract.id });
    expect(f.handoffs[0]).toMatchObject({ text: 'Agreement terms to collection', flowId: null, stepId: b1 });
    expect(f.starts[1]).toMatchObject({ text: 'Handed over', flowId: null });
    expect((await db.query(`SELECT count(*)::int AS n FROM public.hq_dev_files WHERE owner_id = $1`, [st.id])).rows[0].n).toBe(0);
    expect(await audit('hq_dev_flow_delete')).toMatchObject({ flow: collection.id });
  });

  it('shows flows on the process list and the overview', async () => {
    const rows = await dev(PRODUCT, 'board.list', { workspace: 'property' });
    expect(rows.find((r) => r.id === pA).flows).toEqual([{ id: contract.id, title: 'From the owner’s request to management', stage: 'drafting' }]);
    const overview = (await dev(PRODUCT, 'board.overview')).find((w) => w.key === 'property');
    expect(Object.keys(overview.stages).sort()).toEqual(['mapped', 'mapping']);
    expect(overview).toMatchObject({ flows: 1, uncovered: 0, flowStages: expect.objectContaining({ drafting: 1, ready: 0 }) });
    const sales = await flows(PRODUCT, 'flows.list', { workspace: 'sales' });
    expect(sales.uncovered).toEqual([expect.objectContaining({ id: pSales })]);
  });

  it('answers the connector the same way, as the token’s operator', async () => {
    const token = (await as(PRODUCT, `SELECT public.hq_dev_token_create('Flows test', 30) AS r`))[0].r.token;
    const created = await connector(token, 'flow.save', { workspace: 'sales', title: 'Sales intake flow', processIds: [pSales] });
    expect(created.createdByEmail).toBe('product@example.test');
    expect(await audit('hq_dev_flow_save')).toMatchObject({ flow: created.id, via: 'connector' });
    const st = await connector(token, 'station.save', { flowId: created.id, title: 'Take the lead', executor: 'user', covers: [{ stepId: s1 }] });
    // The connector stores under api/, never in HQ's reserved up/ slots.
    const apiPath = `api/${crypto.randomUUID()}/m.html`;
    await store(apiPath);
    const file = await connector(token, 'station.file', { stationId: st.id, role: 'mockup', path: apiPath, name: 'm.html', mime: 'text/html', size: 50 });
    expect(file.role).toBe('mockup');
    await db.exec(`DELETE FROM public.fleet_operator_permissions WHERE user_id = '${PRODUCT}' AND key = 'hq.dev.use'`);
    await fails(connector(token, 'flows.list', { workspace: 'sales' }), /invalid_token/);
    await db.exec(`INSERT INTO public.fleet_operator_permissions(user_id, key) VALUES ('${PRODUCT}', 'hq.dev.use')`);
    const hash = createHash('sha256').update(token).digest('hex');
    expect((await db.query(`SELECT count(*)::int AS n FROM public.hq_dev_tokens WHERE token_hash = $1`, [hash])).rows[0].n).toBe(1);
  });

  it('keeps every flow table closed to the browser', async () => {
    for (const table of ['hq_dev_flows', 'hq_dev_flow_stations', 'hq_dev_flow_fields', 'hq_dev_flow_records', 'hq_dev_flow_states',
      'hq_dev_flow_questions', 'hq_dev_flow_processes', 'hq_dev_flow_station_steps', 'hq_dev_ticket_stations']) {
      await fails(as(PRODUCT, `SELECT * FROM public.${table}`), /permission denied/);
    }
    await fails(as(PRODUCT, `SELECT control_private.hq_flows_run($1, 'app', 'flows.list', '{"workspace":"property"}')`, [PRODUCT]), /permission denied/);
  });
});

describe('after review round 1', () => {
  let flow; let gone; let keep; let st;

  beforeAll(async () => {
    gone = (await dev(OWNER, 'board.step_add', { processId: pB, kind: 'step', title: 'Step that will be removed', x: 460, y: 80 })).id;
    keep = (await dev(OWNER, 'board.step_add', { processId: pB, kind: 'decide', title: 'Dispute?', x: 680, y: 80 })).id;
    flow = await flows(PRODUCT, 'flow.save', { workspace: 'property', title: 'Collection, second draft', processIds: [pB],
      starts: [{ text: 'From the removed step', stepId: gone }], handoffs: [{ text: 'Nowhere yet', stepId: gone }] });
    st = await flows(PRODUCT, 'station.save', { flowId: flow.id, title: 'Record a payment', executor: 'user',
      covers: [{ stepId: gone }, { stepId: b1, coverage: 'partial', part: 'The first payment only' }],
      checks: [{ text: 'No partial payment', source: 'map', stepId: gone }, { text: 'A receipt', source: 'proposal' }],
      fields: [{ name: 'Amount', need: 'required', origin: 'wassel', reasonStepId: gone }, { name: 'Method', need: 'required', origin: 'picked', reason: 'Matching' }] });
  });

  it('keeps a deleted business step visible where the flow used it, and later saves still work (REL-1)', async () => {
    await dev(OWNER, 'step.delete', { id: gone });
    const f = await flows(PRODUCT, 'flow.get', { id: flow.id });
    expect(f.starts[0]).toMatchObject({ text: 'From the removed step', removedStep: 'Step that will be removed' });
    expect(f.starts[0].stepId).toBeUndefined();
    const s = f.stations[0];
    expect(s.covers[0]).toMatchObject({ stepId: null, stepTitle: 'Step that will be removed', removed: true });
    expect(s.checks[0]).toMatchObject({ text: 'No partial payment', removedStep: 'Step that will be removed' });
    expect(s.fields[0]).toMatchObject({ name: 'Amount', reasonStepId: null, reasonStepRemoved: 'Step that will be removed' });
    // Saving again what was read (as HQ does) works; the field keeps its removed step as its reason.
    const again = await flows(PRODUCT, 'station.save', { id: s.id, version: s.version, title: 'Record the payment',
      checks: s.checks.map((c) => ({ text: c.text, source: c.source, ...(c.removedStep ? { removedStep: c.removedStep } : {}) })) });
    expect(again.checks[0].removedStep).toBe('Step that will be removed');
    const field = await flows(PRODUCT, 'field.save', { id: s.fields[0].id, name: 'Amount received' });
    expect(field).toMatchObject({ name: 'Amount received', reasonStepRemoved: 'Step that will be removed' });
    const saved = await flows(PRODUCT, 'flow.save', { id: f.id, version: f.version, summary: 'Changed after the map changed',
      starts: f.starts.map((x) => ({ text: x.text, ...(x.removedStep ? { removedStep: x.removedStep } : {}) })) });
    expect(saved.starts[0].removedStep).toBe('Step that will be removed');
    // Giving the field another step replaces the removed one.
    expect((await flows(PRODUCT, 'field.save', { id: s.fields[0].id, reasonStepId: b2 })).reasonStepRemoved).toBeNull();
  });

  it('tells a step left out on purpose from a forgotten one, and partial from full (BW-1, BW-2)', async () => {
    await fails(flows(PRODUCT, 'question.save', { flowId: flow.id, text: 'Unknown step?', stepIds: [crypto.randomUUID()] }), /step_not_found/);
    const q = await flows(PRODUCT, 'question.save', { flowId: flow.id, text: 'Who decides on a dispute? Left for later.', stepIds: [keep] });
    expect(q.steps).toEqual([expect.objectContaining({ stepId: keep, stepTitle: 'Dispute?' })]);
    const f = await flows(PRODUCT, 'flow.get', { id: flow.id });
    const cov = f.coverage[0];
    expect(cov.steps.find((x) => x.id === keep).questions).toEqual([q.number]);
    expect(f.coverageCounts).toMatchObject({ covered: 1, full: 0, leftOut: 1 });
    // A question citing a step that is later deleted forgets it.
    const tmp = (await dev(OWNER, 'board.step_add', { processId: pB, kind: 'step', title: 'Temporary', x: 900, y: 80 })).id;
    const q2 = await flows(PRODUCT, 'question.save', { flowId: flow.id, text: 'About the temporary step', stepIds: [tmp, keep] });
    await dev(OWNER, 'step.delete', { id: tmp });
    expect((await flows(PRODUCT, 'flow.get', { id: flow.id })).questions.find((x) => x.id === q2.id).stepIds).toEqual([keep]);
  });

  it('keeps comparison marks when a station is saved again without them (BW-5) and counts the comparison (BW-4)', async () => {
    let s = (await flows(PRODUCT, 'flow.get', { id: flow.id })).stations[0];
    s = await flows(PRODUCT, 'mark.set', { kind: 'check', id: s.id, index: 2, mark: 'missing', note: 'No receipt today' });
    const method = s.fields.find((x) => x.name === 'Method');
    await flows(PRODUCT, 'mark.set', { kind: 'field', id: method.id, mark: 'differs', note: 'A free text box' });
    // Claude rewrites the station from its own words: checks without marks, fields without ids.
    const again = await flows(PRODUCT, 'station.save', { id: s.id, whatHappens: 'Rewritten',
      checks: [{ text: 'A receipt', source: 'proposal' }, { text: 'A new check', source: 'proposal' }],
      fields: [{ name: 'Method', need: 'required', origin: 'picked', reason: 'Matching' }] });
    expect(again.checks[0]).toMatchObject({ text: 'A receipt', appMark: 'missing', appNote: 'No receipt today' });
    expect(again.checks[1].appMark).toBeNull();
    expect(again.fields).toEqual([expect.objectContaining({ id: method.id, name: 'Method', appMark: 'differs' })]);
    const f = await flows(PRODUCT, 'flow.get', { id: flow.id });
    expect(f.markCounts).toEqual({ stations: { total: 1, marked: 0, missing: 0, differs: 0 }, fields: { total: 1, marked: 1, missing: 0, differs: 1 },
      checks: { total: 2, marked: 1, missing: 1, differs: 0 } });
    await fails(flows(PRODUCT, 'mark.set', { kind: 'check', id: s.id, index: 1e20, mark: 'exists' }), /invalid_index/);
    await fails(flows(PRODUCT, 'station.link_ticket', { stationId: s.id, number: 1e20 }), /ticket_not_found/);
  });

  it('lists each flow’s records for other flows to read from (BW-3)', async () => {
    await flows(PRODUCT, 'record.save', { flowId: flow.id, name: 'Payment schedule' });
    const list = await flows(PRODUCT, 'flows.list', { workspace: 'property' });
    expect(list.flows.find((x) => x.id === flow.id).recordList).toEqual([expect.objectContaining({ name: 'Payment schedule' })]);
  });

  it('takes stations as ticket targets in save_ticket, and the ticket page keeps them', async () => {
    const s = (await flows(PRODUCT, 'flow.get', { id: flow.id })).stations[0];
    const t = await dev(PRODUCT, 'ticket.save', { workspace: 'property', title: 'Receipt missing', problem: 'x', targets: [{ kind: 'step', id: b1 }, { kind: 'station', id: s.id }] });
    expect(t.targets.map((x) => x.id)).toEqual([b1]);
    expect(t.stations).toEqual([expect.objectContaining({ id: s.id })]);
    const edited = await dev(PRODUCT, 'ticket.save', { id: t.id, targets: [{ kind: 'step', id: b2 }] });
    expect(edited.stations).toHaveLength(1);
    const cleared = await dev(PRODUCT, 'ticket.save', { id: t.id, targets: [{ kind: 'station', id: s.id }] });
    expect(cleared.targets).toEqual([]);
    // A station of another workspace is refused before the ticket is saved, so no ticket number is used up (REL-5).
    const before = (await db.query(`SELECT max(number)::int AS n FROM public.hq_dev_tickets`)).rows[0].n;
    await fails(dev(PRODUCT, 'ticket.save', { workspace: 'sales', title: 'Wrong place', problem: 'x', targets: [{ kind: 'station', id: s.id }] }), /invalid_targets/);
    await fails(dev(PRODUCT, 'ticket.save', { id: (await dev(PRODUCT, 'ticket.save', { workspace: 'sales', title: 'Sales ticket', problem: 'x' })).id, targets: [{ kind: 'station', id: s.id }] }), /invalid_targets/);
    expect((await db.query(`SELECT max(number)::int AS n FROM public.hq_dev_tickets`)).rows[0].n).toBe(before + 1);
    await fails(dev(PRODUCT, 'ticket.save', { id: t.id, targets: [{ kind: 'station', id: 'nope' }] }), /invalid_targets/);
  });

  it('reports flows that were started or changed stage in the week (the Thursday demo)', async () => {
    const week = await dev(PRODUCT, 'workspace.week', { workspace: 'property' });
    expect(week.flowChanges).toEqual(expect.arrayContaining([expect.objectContaining({ id: flow.id, new: true, stage: 'drafting' })]));
    expect(week.ticketsDone).toBeDefined();
  });
});

describe('after the first deployed review', () => {
  it('counts a start or end box of the map as placed when the flow itself starts, ends or hands off there (DBW-1)', async () => {
    const proc = (await dev(OWNER, 'board.process_add', { workspace: 'property', title: 'Handover keys', x: 2000, y: 0 })).id;
    const begin = (await dev(OWNER, 'board.step_add', { processId: proc, kind: 'start', title: 'Contract signed', x: 20, y: 80 })).id;
    const work = (await dev(OWNER, 'board.step_add', { processId: proc, kind: 'step', title: 'Hand over the keys', x: 240, y: 80 })).id;
    const end = (await dev(OWNER, 'board.step_add', { processId: proc, kind: 'start', title: 'Tenant moved in', x: 460, y: 80 })).id;
    const flow = await flows(PRODUCT, 'flow.save', { workspace: 'property', title: 'Key handover', processIds: [proc],
      starts: [{ text: 'The contract is signed', stepId: begin }] });
    let f = await flows(PRODUCT, 'flow.get', { id: flow.id });
    const steps = f.coverage[0].steps;
    expect(steps.find((s) => s.id === begin).points).toEqual(['start']);
    expect(steps.find((s) => s.id === end).points).toEqual([]);
    expect(f.coverage[0]).toMatchObject({ total: 3, covered: 1, full: 1, leftOut: 0 });
    // A plain work step named as a start is still work: only a station places it.
    await flows(PRODUCT, 'flow.save', { id: f.id, version: f.version, ends: [{ text: 'Keys handed over', stepId: work }],
      handoffs: [{ text: 'To the tenancy', stepId: end }] });
    f = await flows(PRODUCT, 'flow.get', { id: flow.id });
    expect(f.coverage[0].steps.find((s) => s.id === work).points).toEqual([]);
    expect(f.coverage[0].steps.find((s) => s.id === end).points).toEqual(['handoff']);
    expect(f.coverageCounts).toMatchObject({ total: 3, covered: 2, full: 2 });
    await flows(PRODUCT, 'station.save', { flowId: f.id, title: 'Hand over', executor: 'user', covers: [{ stepId: work }] });
    expect((await flows(PRODUCT, 'flow.get', { id: flow.id })).coverageCounts).toMatchObject({ total: 3, covered: 3, full: 3, leftOut: 0 });
  });

  it('refuses a second flow with the same name in a workspace, on create and on rename (DBW-3)', async () => {
    const one = await flows(PRODUCT, 'flow.save', { workspace: 'property', title: 'Deposit refund' });
    await fails(flows(PRODUCT, 'flow.save', { workspace: 'property', title: '  deposit REFUND ' }), /flow_exists/);
    await fails(flows(PRODUCT, 'flow.save', { workspace: 'property', title: 'Deposit   refund' }), /flow_exists/);
    const token = (await as(PRODUCT, `SELECT public.hq_dev_token_create('Duplicate names', 30) AS r`))[0].r.token;
    await fails(connector(token, 'flow.save', { workspace: 'property', title: 'Deposit refund' }), /flow_exists/);
    const two = await flows(PRODUCT, 'flow.save', { workspace: 'property', title: 'Deposit refund, disputes' });
    await fails(flows(PRODUCT, 'flow.save', { id: two.id, version: two.version, title: 'Deposit Refund' }), /flow_exists/);
    // Saving a flow under its own name again is fine.
    expect((await flows(PRODUCT, 'flow.save', { id: one.id, version: one.version, title: 'Deposit refund', summary: 'Same name' })).summary).toBe('Same name');
  });
});
