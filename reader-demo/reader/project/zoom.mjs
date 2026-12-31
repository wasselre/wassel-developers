// free: node zoom.mjs <pdf> <page> <out> <px width of the crop> x0 y0 x1 y1  (shares of the page): draws only that part, sharp if the page is vector
import path from 'node:path';import{openPdf,drawJpeg}from'./pdf.mjs';
const[f,p,o,W,...b]=process.argv.slice(2),[x0,y0,x1,y1]=b.map(Number),c=await drawJpeg(await openPdf(f),+p,g=>{const v0=g.getViewport({scale:1}),s=+W/((x1-x0)*v0.width);return[g.getViewport({scale:s,offsetX:-x0*v0.width*s,offsetY:-y0*v0.height*s}),+W,Math.round((y1-y0)*v0.height*s)]},88,o,path.basename(f),null,true);console.log(o,c.width,c.height)
