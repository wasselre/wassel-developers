// Replay: the Reader runs on AI answers that were KEPT earlier, with no network. On only when READER_REPLAY_DIR is set; without it nothing here does anything.
// The folder holds cases.json = [{kind, id, files: [md5 of each uploaded file, in order], instr?, first?}] and answers/ = the kept answers.
// The Reader finds a kept answer by the md5 of the whole request (words + picture bytes), see reader/*/ai.mjs. So replay = its run folder already holds the answers.
import fs from 'node:fs'; import path from 'node:path'; import { createHash } from 'node:crypto'; import { createRequire, syncBuiltinESMExports } from 'node:module';
const need = createRequire(import.meta.url);
export const replayDir = () => process.env.READER_REPLAY_DIR || null;
export const md5 = (f) => createHash('md5').update(fs.readFileSync(f)).digest('hex');
/** the kept case of these uploaded files, or an error: in replay no other file can be read */
export function replayCase(kind, files) {
  const want = files.map(md5).join(), c = JSON.parse(fs.readFileSync(path.join(replayDir(), 'cases.json'), 'utf8')).find((x) => x.kind === kind && x.files.join() === want);
  if (!c) throw new Error('replay: there are no kept answers for this file'); return c;
}
/** puts the kept answers of one case into the run folder, where the Reader looks before it asks */
export function seedAnswers(run, id) {
  const from = path.join(replayDir(), 'answers'), to = path.join(run, 'answers'); fs.mkdirSync(to, { recursive: true }); let n = 0;
  for (const f of fs.readdirSync(from)) if (f.startsWith(id + '-')) { fs.copyFileSync(path.join(from, f), path.join(to, f)); n++; } return n;
}
/** any try to connect throws and is written to network-tries.txt in the run folder */
export function blockNetwork(run) {
  const no = (what) => () => { fs.appendFileSync(path.join(run, 'network-tries.txt'), what + '\n'); throw new Error(`replay: no network (${what})`); };
  const net = need('node:net'), tls = need('node:tls'), http = need('node:http'), https = need('node:https'), dns = need('node:dns'), udp = need('node:dgram');
  net.connect = net.createConnection = net.Socket.prototype.connect = no('net'); tls.connect = no('tls'); http.request = http.get = no('http'); https.request = https.get = no('https');
  dns.lookup = no('dns'); dns.promises.lookup = no('dns'); udp.createSocket = no('udp'); syncBuiltinESMExports(); globalThis.fetch = no('fetch'); globalThis.WebSocket = undefined;
}
// loaded with --import in each Reader program (see pipeline.mjs)
if (process.env.READER_REPLAY_CHILD === '1') { if (process.env.ANTHROPIC_API_KEY || process.env.PAID) throw new Error('replay: a key or PAID is set'); blockNetwork(process.env.BOOK); }
