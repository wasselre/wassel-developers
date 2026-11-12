import { loadEnv } from 'vite';
import { validateProjectEnv } from './validate-project-env.mjs';

// Fails closed: a deployment that does not name its project, or names another's,
// neither builds nor starts. Local work uses the fake values in .env.example.
const { ref } = validateProjectEnv({ ...loadEnv('production', process.cwd(), ''), ...process.env });
// Worker packages start through this check. Only the combined AI worker's entry may start
// (worker/src/aiWorker.ts, which runs only lanes whose own capability is on); the generic worker
// and the runner stay off.
const WORKER_ENTRIES = new Set(['ai-worker']);
if (process.argv.includes('--worker')) {
  const entry = process.argv.find((a) => a.startsWith('--entry='))?.slice('--entry='.length);
  if (!entry || !WORKER_ENTRIES.has(entry)) throw new Error('Workers are disabled during setup.');
  console.log(`Isolation check passed for worker entry ${entry} (project ${ref}).`);
  process.exit(0);
}
console.log(`Isolation check passed (project ${ref}).`);
