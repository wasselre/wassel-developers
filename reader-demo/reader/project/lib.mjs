import{createRequire}from'node:module';import fs from 'node:fs';import path from 'node:path';import{openPdf,drawJpeg}from'./pdf.mjs';const rq=createRequire(import.meta.url),{loadImage}=rq('@napi-rs/canvas');export const{z}=rq('zod');
export const PACK=process.env.SET_FILES+'/';
export const FLOOR=['basement','ground','first','second','third','fourth_or_higher','roof_or_annex','unknown'];
const docs={};let chain=Promise.resolve();
/** part of a PDF page (shares x0 y0 x1 y1) drawn new, long side L px, kept as a file. A picture that could not be drawn is noted in crop-warnings.json beside it */
export const crop=(pdf,p,b,L,out)=>{const r=chain.then(async()=>{if(!fs.existsSync(out))await drawJpeg(docs[pdf]??=await openPdf(PACK+pdf),p,g=>{const v0=g.getViewport({scale:1}),w=(b[2]-b[0])*v0.width,h=(b[3]-b[1])*v0.height,s=L/Math.max(w,h);return[g.getViewport({scale:s,offsetX:-b[0]*v0.width*s,offsetY:-b[1]*v0.height*s}),Math.round(w*s),Math.round(h*s)]},88,out,pdf,path.join(path.dirname(out),'crop-warnings.json'),true);return out});chain=r.catch(()=>{});return r};
export const pic=async(f,label)=>{const jpeg=fs.readFileSync(f),m=await loadImage(jpeg);return{label:`${label} ${m.width} x ${m.height} pixels:`,jpeg,width:m.width,height:m.height}};
export const typ=s=>String(s??'').normalize('NFKC').replace(/[\s"'«»:.]/g,'').toUpperCase()||null;
