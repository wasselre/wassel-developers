import { describe, expect, it } from 'vitest';
import { createRequestOwner, type RequestOutcome, type RequestOwner, type RequestTicket } from './requestIdentity';

function deferred<Value>() {
  let resolve!: (value: Value) => void;
  let reject!: (error: unknown) => void;
  const promise = new Promise<Value>((res, rej) => { resolve = res; reject = rej; });
  return { promise, resolve, reject };
}

function mustBegin<Key>(owner: RequestOwner<Key>, key: Key): RequestTicket<Key> {
  const ticket = owner.begin(key);
  if (!ticket) throw new Error('The mounted scope refused a current request');
  return ticket;
}

async function read<Key, Value>(owner: RequestOwner<Key>, key: Key, promise: Promise<Value>): Promise<RequestOutcome<Value>> {
  const ticket = owner.begin(key);
  return ticket ? owner.run(ticket, () => promise) : { status: 'stale' };
}

describe('the newest request owns the visible identity', () => {
  it('keeps the second project when the first project answers last', async () => {
    const owner = createRequestOwner<string>();
    const a = deferred<string>(), b = deferred<string>();
    let visible: { key: string; value: string } | null = null;
    const show = async (key: string, promise: Promise<string>) => {
      const outcome = await read(owner, key, promise);
      if (outcome.status === 'ok') visible = { key, value: outcome.value };
    };
    owner.activate('project-a');
    const first = show('project-a', a.promise);
    owner.activate('project-b');
    const second = show('project-b', b.promise);
    b.resolve('B prices');
    await second;
    a.resolve('A prices');
    await first;
    expect(visible).toEqual({ key: 'project-b', value: 'B prices' });
  });

  it('ignores an obsolete failure without hiding the current failure', async () => {
    const owner = createRequestOwner<string>();
    const a = deferred<string>(), b = deferred<string>();
    owner.activate('rule-a');
    const old = read(owner, 'rule-a', a.promise);
    owner.activate('rule-b');
    const current = read(owner, 'rule-b', b.promise);
    b.reject(new Error('B could not be read'));
    await expect(current).resolves.toEqual({ status: 'error', error: new Error('B could not be read') });
    a.reject(new Error('A could not be read'));
    await expect(old).resolves.toEqual({ status: 'stale' });
  });

  it('serializes competing refreshes of the same record too', async () => {
    const owner = createRequestOwner<string>();
    const old = deferred<number>(), latest = deferred<number>();
    owner.activate('rule-a');
    const oldResult = read(owner, 'rule-a', old.promise);
    const latestResult = read(owner, 'rule-a', latest.promise);
    latest.resolve(2);
    old.resolve(1);
    await expect(latestResult).resolves.toEqual({ status: 'ok', value: 2 });
    await expect(oldResult).resolves.toEqual({ status: 'stale' });
  });

  it('invalidates reads and action completions when the surface unmounts', async () => {
    const owner = createRequestOwner<string>();
    const pending = deferred<string>();
    owner.activate('project-a');
    const ticket = mustBegin(owner, 'project-a');
    let navigated = false;
    const completion = owner.run(ticket, () => pending.promise).then((outcome) => {
      if (outcome.status === 'ok') navigated = true;
      return outcome;
    });
    owner.invalidate();
    pending.resolve('saved');
    await expect(completion).resolves.toEqual({ status: 'stale' });
    expect(navigated).toBe(false);
  });

  it('does not start a request from a stale action handler', async () => {
    const owner = createRequestOwner<string>();
    owner.activate('rule-a');
    const ticket = mustBegin(owner, 'rule-a');
    owner.activate('rule-b');
    let called = false;
    const outcome = await owner.run(ticket, async () => { called = true; return 'changed'; });
    expect(outcome).toEqual({ status: 'stale' });
    expect(called).toBe(false);
  });

  it('refuses an old callback that attempts a new begin after another project is current', async () => {
    const owner = createRequestOwner<string>();
    const a = deferred<string>(), b = deferred<string>();
    let visible: { key: string; value: string } | null = null;
    let pending: RequestTicket<string> | null = null;
    let calls = 0;
    const show = async (key: string, promise: Promise<string>) => {
      const ticket = owner.begin(key);
      if (!ticket) return { status: 'stale' } as const;
      pending = ticket; visible = null;
      const outcome = await owner.run(ticket, () => { calls += 1; return promise; });
      if (outcome.status === 'ok') visible = { key, value: outcome.value };
      if (pending === ticket) pending = null;
      return outcome;
    };
    owner.activate('project-a');
    const first = show('project-a', a.promise);
    owner.activate('project-b');
    const second = show('project-b', b.promise);
    const bTicket = pending;
    if (!bTicket) throw new Error('The current project did not start');
    b.resolve('B prices');
    await second;
    expect(visible).toEqual({ key: 'project-b', value: 'B prices' });
    expect(pending).toBeNull();
    await expect(show('project-a', a.promise)).resolves.toEqual({ status: 'stale' });
    expect(calls).toBe(2);
    expect(visible).toEqual({ key: 'project-b', value: 'B prices' });
    expect(pending).toBeNull();
    expect(owner.owns(bTicket)).toBe(true);
    a.resolve('A prices');
    await first;
    expect(visible).toEqual({ key: 'project-b', value: 'B prices' });
  });

  it('keeps a write current while a same-project read returns its pre-commit snapshot', async () => {
    const reads = createRequestOwner<string>(), actions = createRequestOwner<string>();
    const approval = deferred<number>(), precommit = deferred<string>(), authoritative = deferred<string>();
    reads.activate('project-a'); actions.activate('project-a');
    let visible = 'not approved', acknowledgement = '';
    const writeTicket = mustBegin(actions, 'project-a');
    const write = actions.run(writeTicket, () => approval.promise).then(async (outcome) => {
      if (outcome.status !== 'ok') return;
      acknowledgement = `Approved version ${outcome.value}`;
      const refreshed = await reads.run(mustBegin(reads, 'project-a'), () => authoritative.promise);
      if (refreshed.status === 'ok') visible = refreshed.value;
    });
    const background = reads.run(mustBegin(reads, 'project-a'), () => precommit.promise).then((outcome) => {
      if (outcome.status === 'ok') visible = outcome.value;
    });
    precommit.resolve('not approved from the background read');
    await background;
    expect(visible).toBe('not approved from the background read');
    expect(actions.owns(writeTicket)).toBe(true);
    approval.resolve(3);
    authoritative.resolve('approved version 3');
    await write;
    expect(acknowledgement).toBe('Approved version 3');
    expect(visible).toBe('approved version 3');
  });

  it('keeps a write failure current across an unrelated same-project read', async () => {
    const reads = createRequestOwner<string>(), actions = createRequestOwner<string>();
    const approval = deferred<number>(), backgroundRead = deferred<string>();
    reads.activate('project-a'); actions.activate('project-a');
    const writeTicket = mustBegin(actions, 'project-a');
    const write = actions.run(writeTicket, () => approval.promise);
    const background = reads.run(mustBegin(reads, 'project-a'), () => backgroundRead.promise);
    backgroundRead.resolve('read finished');
    await background;
    const failure = new Error('approval failed');
    approval.reject(failure);
    await expect(write).resolves.toEqual({ status: 'error', error: failure });
  });
});
