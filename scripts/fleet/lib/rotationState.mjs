import { chmodSync, mkdirSync, readFileSync, renameSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';

export function rotationStatePath(env = process.env) {
  return env.FLEET_ROTATION_STATE_FILE?.trim() || join(tmpdir(), 'wassel-fleet-anthropic-rotation-state.json');
}

export function rotationTime(value = new Date()) {
  const date = value instanceof Date ? value : new Date(value);
  if (!Number.isFinite(date.getTime())) throw new Error('Rotation evidence needs a valid timestamp.');
  return date.toISOString();
}

export function writeRotationState(path, state) {
  mkdirSync(dirname(path), { recursive: true, mode: 0o700 });
  const temporary = `${path}.${process.pid}.tmp`;
  try {
    writeFileSync(temporary, `${JSON.stringify(state, null, 2)}\n`, { mode: 0o600 });
    chmodSync(temporary, 0o600);
    renameSync(temporary, path);
    chmodSync(path, 0o600);
  } finally {
    rmSync(temporary, { force: true });
  }
  return state;
}

export function readRotationState(path) {
  let state;
  try {
    state = JSON.parse(readFileSync(path, 'utf8'));
  } catch (error) {
    const reason = error?.code === 'ENOENT' ? 'no move run is recorded' : 'the move-run state is unreadable';
    throw new Error(`Retirement refused: ${reason} at ${path}; run --rotate anthropic --yes first.`);
  }
  if (state?.version !== 1 || state.provider !== 'anthropic'
    || typeof state.newKey?.id !== 'string' || !state.newKey.id
    || !Number.isFinite(Date.parse(state.newKey.createdAt ?? ''))
    || !state.holders || typeof state.holders !== 'object' || Array.isArray(state.holders)) {
    throw new Error(`Retirement refused: the move-run state at ${path} is not valid Anthropic rotation evidence.`);
  }
  return state;
}

export function startRotationState({ path, workspaceId, newKey, now = () => new Date() }) {
  const createdAt = newKey.created_at ?? newKey.createdAt;
  if (!newKey.id || !Number.isFinite(Date.parse(createdAt ?? ''))) {
    throw new Error('The new Anthropic workspace key needs an id and created_at before holders can move.');
  }
  if (!workspaceId) throw new Error('Rotation evidence needs the fleet workspace id.');
  return writeRotationState(path, {
    version: 1,
    provider: 'anthropic',
    workspaceId,
    newKey: { id: newKey.id, createdAt: rotationTime(createdAt) },
    startedAt: rotationTime(now()),
    sharedWrites: [],
    holders: {},
  });
}

export function updateRotationState(path, update) {
  const state = readRotationState(path);
  const next = update(state) ?? state;
  return writeRotationState(path, next);
}

export function recordSharedWrite({ path, name, variableId, writtenAt }) {
  if (!name || !variableId) throw new Error(`Vercel did not return an id for shared variable ${name}; refusing to treat its write as confirmed.`);
  return updateRotationState(path, (state) => {
    state.sharedWrites = [...state.sharedWrites.filter((row) => row.name !== name), { name, variableId: String(variableId), writtenAt: rotationTime(writtenAt) }];
    return state;
  });
}

export function recordHolderWrite({ path, holder, name, variableId, writtenAt }) {
  const id = holder.kind === 'fly' ? 'ANTHROPIC_API_KEY' : variableId;
  if (!id) throw new Error(`Vercel did not return an id for ${name} on ${holder.id}; refusing to redeploy without confirmed write evidence.`);
  return updateRotationState(path, (state) => {
    const previous = state.holders[holder.id] ?? { id: holder.id, kind: holder.kind, writes: [] };
    state.holders[holder.id] = {
      ...previous,
      writes: [...previous.writes.filter((row) => row.name !== name), {
        name,
        ...(holder.kind === 'fly' ? {} : { variableId: String(id) }),
        writtenAt: rotationTime(writtenAt),
      }],
    };
    return state;
  });
}

export function recordHolderReady({ path, holder, deploymentId, releaseId, readyAt }) {
  if (!deploymentId && !releaseId) throw new Error(`${holder.id} did not return a deployment or release id.`);
  return updateRotationState(path, (state) => {
    if (!state.holders[holder.id]?.writes?.length) throw new Error(`${holder.id} has no recorded value write; readiness is not enough.`);
    state.holders[holder.id] = {
      ...state.holders[holder.id],
      ...(deploymentId ? { deploymentId: String(deploymentId) } : {}),
      ...(releaseId ? { releaseId: String(releaseId) } : {}),
      readyAt: rotationTime(readyAt),
    };
    return state;
  });
}
