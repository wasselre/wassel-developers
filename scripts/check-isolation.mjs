import { readFileSync } from 'node:fs';
import { loadEnv } from 'vite';
import { validateProjectEnv } from './validate-project-env.mjs';

const config = JSON.parse(readFileSync(new URL('../config/isolation.json', import.meta.url), 'utf8'));
validateProjectEnv({ ...loadEnv('production', process.cwd(), ''), ...process.env }, config.supabaseProjectRef);
if (process.argv.includes('--runtime') && !config.supabaseProjectRef) throw new Error('Bind the new Alkhoyool Supabase project before starting or deploying.');
if (process.argv.includes('--worker')) throw new Error('Workers are disabled during setup.');
console.log(`Isolation check passed (${config.supabaseProjectRef ? 'project bound' : 'source-only build'}).`);
