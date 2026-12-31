// free: node render.mjs <pdf> <outprefix> <long px> [pages]
// a page with a lost picture is noted in <outprefix>-warnings.json ; a page that cannot be drawn does not stop the others, but the run ends with code 1
import fs from 'node:fs';import path from 'node:path';import{openPdf,drawJpeg}from'./pdf.mjs';
const[f,o,L,P]=process.argv.slice(2),d=await openPdf(f),name=path.basename(f);console.log(name,d.numPages,'pages');
for(const i of P?P.split(',').map(Number):Array.from({length:d.numPages},(_,i)=>i+1)){const n=`${o}-${String(i).padStart(2,'0')}.jpg`;if(fs.existsSync(n)){console.log(i,'kept');continue}let v0;
try{await drawJpeg(d,i,p=>{v0=p.getViewport({scale:1});const v=p.getViewport({scale:+L/Math.max(v0.width,v0.height)});return[v,Math.round(v.width),Math.round(v.height)]},86,n,name,`${o}-warnings.json`);console.log(i,Math.round(v0.width)+'x'+Math.round(v0.height))}catch(e){console.error(i,'ERROR',e.message);process.exitCode=1}}
