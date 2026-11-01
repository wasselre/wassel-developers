import { loadEnv } from 'vite';
import { validateProjectEnv } from './validate-project-env.mjs';

// Fails closed: a deployment that does not name its project, or names another's,
// neither builds nor starts. Local work uses the fake values in .env.example.
const { ref } = validateProjectEnv({ ...loadEnv('production', process.cwd(), ''), ...process.env });
if (process.argv.includes('--worker')) throw new Error('Workers are disabled during setup.');
console.log(`Isolation check passed (project ${ref}).`);
