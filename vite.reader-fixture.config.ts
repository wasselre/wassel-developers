/**
 * Local-only fixture server for the project reader's hourly-limit journey (reader-quota-preview.html).
 * The ordinary app config plus one plugin that swaps the reader's database calls and AI route for
 * synthetic in-browser stand-ins (src/dev/readerQuota/stub*.ts). Nothing reaches a database or provider.
 *   npx vite --config vite.reader-fixture.config.ts --port <port> --strictPort
 */
import { defineConfig, mergeConfig, type ConfigEnv, type Plugin, type UserConfig } from 'vite';
import base from './vite.config';

const here = decodeURIComponent(new URL('./src/dev/readerQuota/', import.meta.url).pathname);
const stubs: [string, string][] = [['/src/lib/reader/data.ts', `${here}stubData.ts`], ['/src/lib/reader/api.ts', `${here}stubApi.ts`]];

function readerFixtureStubs(): Plugin {
  return {
    name: 'reader-fixture-stubs',
    enforce: 'pre',
    async resolveId(source, importer, options) {
      if (!importer || importer.startsWith(here) || !/(^|\/)(data|api)(\.ts)?$/.test(source)) return null;
      const resolved = await this.resolve(source, importer, { ...options, skipSelf: true });
      const id = resolved?.id.split('?')[0];
      return id ? stubs.find(([end]) => id.endsWith(end))?.[1] ?? null : null;
    },
  };
}

export default defineConfig((env: ConfigEnv) => mergeConfig((base as (e: ConfigEnv) => UserConfig)(env), { plugins: [readerFixtureStubs()] }));
