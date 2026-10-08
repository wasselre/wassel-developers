import { readFileSync } from 'node:fs';
import { parseEnv } from 'node:util';
import { randomUUID } from 'node:crypto';
import { CollectorStore } from './cloud-store.mjs';
import { ReplyBrowser } from '../manychat-replies/browser.mjs';
import { installReplyRehearsalBarrier } from './normal-reply.mjs';
import { InboxTransport } from './transport.mjs';
import { activityChanged } from './cloud-runner.mjs';
const env = parseEnv(readFileSync(process.argv[2], 'utf8'));
if (env.MANYCHAT_BROWSER_LEASE_PROTOCOL !== 'postgres-v1') throw new Error('Lease protocol required.');
const store = new CollectorStore(env), token = randomUUID();
const started = Date.now();
const timing = stage => console.log(JSON.stringify({ stage, elapsedMs: Date.now() - started }));
let acquired = false;
for (let attempt = 0; attempt < 10 && !acquired; attempt++) {
  acquired = await store.lease(token, 'acquire');
  if (!acquired) await new Promise(resolve => setTimeout(resolve, 250));
}
if (!acquired) throw new Error('Browser busy; source probe deferred.');
let browser, closed = true;
try {
  browser = new ReplyBrowser(env); const page = await browser.open();
  timing('connected');
  const barrier = await installReplyRehearsalBarrier(page);
  const transport = new InboxTransport(page, { timeoutMs: 10000, maxAttempts: 1 });
  await transport.initialize();
  timing('initialized');
  const response = await transport.read('threads');
  timing('inventory');
  const contacts = await store.contacts(response.threads.map(thread => String(thread.user_id)));
  const changed = response.threads.filter(thread => activityChanged(contacts.get(String(thread.user_id)), thread));
  let events = 0, newEvents = 0;
  for (const thread of changed.slice(0, 3)) {
    const id = String(thread.user_id), channel = thread.channels.find(channel => channel.enabled)?.type;
    const known = await store.known(id, channel);
    const history = await transport.read('messages', { user_id: id, type: channel, limit: '50' });
    events += history.messages.length;
    newEvents += history.messages.filter(event => !known.includes(String(event.message_id))).length;
  }
  console.log(JSON.stringify({ status: 'source_ready', accountId: '1569714', threads: response.threads.length,
    changedThreads: changed.length, sampledSourceEvents: events, sampledNotYetMirroredEvents: newEvents,
    sourceWritesBlocked: true, blockedWriteRequests: barrier.blocked.length, customerMessagesSent: 0 }));
  timing('source_read_finished');
} catch { console.error('ManyChat source probe failed; sensitive details withheld.'); process.exitCode = 1; }
finally {
  try { await browser?.close(); } catch { closed = false; }
  if (closed) { await new Promise(resolve => setTimeout(resolve, 3000)); await store.lease(token, 'release'); }
  else throw new Error('Browser release unconfirmed; shared lease retained.');
  timing('lease_released');
}
