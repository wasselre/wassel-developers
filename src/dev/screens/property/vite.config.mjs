import {realpathSync} from 'node:fs';
import {fileURLToPath} from 'node:url';
import {defineConfig} from 'vite';
import appConfig from '../../../../vite.config.ts';
export default defineConfig(async env=>{
 if(env.command!=='serve')throw new Error('Property fixtures are serve-only.');
 const base=await(typeof appConfig==='function'?appConfig(env):appConfig);
 // Ignored isolated stages share installed dependencies. Permit only the original PDF worker directory.
 return {...base,server:{...base.server,fs:{...base.server?.fs,allow:[...(base.server?.fs?.allow??[fileURLToPath(new URL('../../../../',import.meta.url))]),realpathSync(fileURLToPath(new URL('../../../../node_modules/pdfjs-dist/build',import.meta.url)))]}},cacheDir:base.cacheDir ?? fileURLToPath(new URL('../../../../dist/.vite-property',import.meta.url))};
});
