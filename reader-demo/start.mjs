// npm start
import { start } from './server/server.mjs';
for (const s of ['SIGINT', 'SIGTERM', 'SIGHUP', 'SIGBREAK']) process.on(s, () => process.exit(0)); // closing the server also ends the program that reads
await start().catch((e) => { console.error(e.code === 'EADDRINUSE' ? 'The port is in use. Set PORT to another number.' : e.message); process.exit(1); });
