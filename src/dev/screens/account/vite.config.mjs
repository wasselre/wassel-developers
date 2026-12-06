/** Local real-component checks only: the production Vite configuration never loads these aliases. */
import { defineConfig } from 'vite';
import { fileURLToPath } from 'node:url';
import appConfig from '../../../../vite.config.ts';

export default defineConfig(async (env) => {
  if (env.command !== 'serve') throw new Error('The synthetic account configuration is serve-only.');
  const base = await (typeof appConfig === 'function' ? appConfig(env) : appConfig);
  const previous = base.resolve?.alias ?? {};
  const aliases = Array.isArray(previous) ? previous : Object.entries(previous).map(([find, replacement]) => ({ find, replacement }));
  return { ...base, cacheDir: base.cacheDir ?? fileURLToPath(new URL('../../../../dist/.vite-account', import.meta.url)), resolve: { ...base.resolve, alias: [
    { find: /^@\/lib\/auth$/, replacement: fileURLToPath(new URL('./auth.ts', import.meta.url)) },
    { find: /^@\/lib\/health\/report$/, replacement: fileURLToPath(new URL('./health.ts', import.meta.url)) },
    ...aliases,
  ] } };
});
