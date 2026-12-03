import { describe, expect, it } from 'vitest';
import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';

/**
 * On a company's own Supabase stack (docs/cloud-run.md) the gateway's "verify sign-in token" switch is
 * one setting for every function, and it is off. So no function may rely on the gateway: each one is
 * switched off (setupOnlyHandler), or authenticates every caller itself. A new function must be added
 * here with how it does, or this fails.
 */
const root = join(process.cwd(), 'supabase', 'functions');
const config = readFileSync(join(process.cwd(), 'supabase', 'config.toml'), 'utf8');
const source = (name: string) => readdirSync(join(root, name)).filter(file => /\.(ts|mjs)$/.test(file) && !/\.test\./.test(file))
  .map(file => readFileSync(join(root, name, file), 'utf8')).join('\n');

const HOW: Record<string, { how: string; proof: RegExp }> = {
  'delete-user': { how: 'the caller\'s token, checked with getUser', proof: /auth\.getUser\(token\)/ },
  'invite-user': { how: 'the caller\'s token, checked with getUser', proof: /auth\.getUser\(token\)/ },
  'hatif-call': { how: 'the channel\'s HMAC signature or its URL secret', proof: /verifyHatifSignature|hatifSecretsEqual/ },
  'hatif-contact-sync': { how: 'the scheduler\'s secret', proof: /Bearer/ },
  'maqsam-auto-import': { how: 'the scheduler\'s secret', proof: /Bearer/ },
  'maqsam-incoming-alerts': { how: 'the user\'s token (getUser), the webhook secret or the scheduler secret, per action', proof: /auth\.getUser\(token\)[\s\S]*webhookSecret|webhookSecret[\s\S]*auth\.getUser\(token\)/ },
  inbox: { how: 'switched off', proof: /Deno\.serve\(setupOnlyHandler\(/ },
  'project-details-ai-v2': { how: 'switched off', proof: /Deno\.serve\(setupOnlyHandler\(/ },
};

describe('Edge Functions on a self-run stack, where the gateway checks no token', () => {
  const functions = readdirSync(root, { withFileTypes: true }).filter(entry => entry.isDirectory() && !entry.name.startsWith('_')).map(entry => entry.name);

  it('lists how every function authenticates', () => {
    expect(functions.sort()).toEqual(Object.keys(HOW).sort());
  });

  it.each(Object.entries(HOW))('%s authenticates by %s', (name, { proof }) => {
    expect(source(name)).toMatch(proof);
  });

  it('each function that relies on the hosted gateway today authenticates in its own code too', () => {
    const gatewayOff = new Set([...config.matchAll(/\[functions\.([a-z0-9-]+)\]\s*\nverify_jwt = false/g)].map(match => match[1]));
    const gatewayOn = functions.filter(name => !gatewayOff.has(name));
    expect(gatewayOn.sort()).toEqual(['inbox', 'maqsam-incoming-alerts', 'project-details-ai-v2']);
    for (const name of gatewayOn) expect(source(name)).toMatch(HOW[name].proof);
  });
});
