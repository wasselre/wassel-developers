import {realpathSync} from 'node:fs';
import {fileURLToPath} from 'node:url';
import {defineConfig} from 'vite';
import appConfig from '../../../../vite.config.ts';
/** The use-of-space preview (scripts/product/rendered/space.mjs): the app's own Vite settings, serve-only. */
export default defineConfig(async env=>{
 if(env.command!=='serve')throw new Error('The use-of-space preview is serve-only.');
 const base=await(typeof appConfig==='function'?appConfig(env):appConfig);
 // As the property preview: ignored isolated stages share installed dependencies; permit only the PDF worker directory.
 return {...base,server:{...base.server,fs:{...base.server?.fs,allow:[...(base.server?.fs?.allow??[fileURLToPath(new URL('../../../../',import.meta.url))]),realpathSync(fileURLToPath(new URL('../../../../node_modules/pdfjs-dist/build',import.meta.url)))]}},cacheDir:base.cacheDir ?? fileURLToPath(new URL('../../../../dist/.vite-space',import.meta.url))};
});
