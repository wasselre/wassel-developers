import type { Variant } from './workflow.js';
export interface MediaProbe {kind:'image'|'video';mime:string;width:number;height:number;duration?:number;codec?:string;audioCodec?:string;bytes:number}
const text = (b:Uint8Array,start:number,n:number) => String.fromCharCode(...b.subarray(start,start+n));
/** Measure original bytes; never trust uploaded dimensions or filename extensions. */
export function probeMedia(b:Uint8Array): MediaProbe {
  const v = new DataView(b.buffer,b.byteOffset,b.byteLength), bytes=b.length;
  if (bytes >= 33 && [137,80,78,71,13,10,26,10].every((x,i)=>b[i]===x) && v.getUint32(8)===13 && text(b,12,4)==='IHDR') {
    return {kind:'image',mime:'image/png',width:v.getUint32(16),height:v.getUint32(20),bytes};
  }
  if (bytes > 4 && b[0]===255 && b[1]===216) {
    let i=2;
    while(i+4<bytes) {
      if(b[i]!==255) throw new Error('Invalid JPEG marker.');
      while(b[i]===255) i++;
      const marker=b[i++]!;
      if(marker===217||marker===218) break;
      if(marker===1||(marker>=208&&marker<=215)) continue;
      if(i+2>bytes)throw new Error('Truncated JPEG.');
      const length=v.getUint16(i); if(length<2||i+length>bytes) throw new Error('Truncated JPEG.');
      if([192,193,194].includes(marker)) {if(length<8)throw new Error('Truncated JPEG frame.');return {kind:'image',mime:'image/jpeg',height:v.getUint16(i+3),width:v.getUint16(i+5),bytes};}
      i+=length;
    }
    throw new Error('JPEG dimensions unavailable.');
  }
  if(bytes>=16 && text(b,4,4)==='ftyp') {
    let width=0,height=0,duration=0,codec='',audioCodec=''; let rotated=false;
    type Box={type:string;p:number;stop:number};
    function boxes(start:number,end:number):Box[] {
      const result:Box[]=[];
      for(let i=start;i+8<=end;) {
        let size=v.getUint32(i),header=8; const type=text(b,i+4,4);
        if(size===1) { if(i+16>end) throw Error('Truncated MP4.'); const big=v.getBigUint64(i+8); if(big>BigInt(Number.MAX_SAFE_INTEGER)) throw Error('MP4 too large.');size=Number(big);header=16; }
        if(size===0) size=end-i;
        if(size<header || i+size>end) throw Error('Invalid MP4 box.');
        const p=i+header, stop=i+size;result.push({type,p,stop});i=stop;
      }
      return result;
    }
    const top=boxes(0,bytes),moov=top.find(x=>x.type==='moov');
    if(!moov||!top.some(x=>x.type==='mdat'&&x.stop>x.p))throw Error('MP4 movie or media data missing.');
    const movie=boxes(moov.p,moov.stop),mvhd=movie.find(x=>x.type==='mvhd');
    if(!mvhd)throw Error('MP4 duration unavailable.');
    const version=b[mvhd.p],t=mvhd.p+(version===1?20:12);
    if(![0,1].includes(version!)||t+(version===1?12:8)>mvhd.stop)throw Error('Invalid MP4 duration.');
    duration=(version===1?Number(v.getBigUint64(t+4)):v.getUint32(t+4))/v.getUint32(t);
    let videoTracks=0;
    for(const track of movie.filter(x=>x.type==='trak')) {
      const children=boxes(track.p,track.stop),mdia=children.find(x=>x.type==='mdia');if(!mdia)continue;
      const metadata=boxes(mdia.p,mdia.stop),handler=metadata.find(x=>x.type==='hdlr');
      if(!handler||handler.p+12>handler.stop)continue;
      const kind=text(b,handler.p+8,4);if(!['vide','soun'].includes(kind))continue;
      const minf=metadata.find(x=>x.type==='minf'),stbl=minf&&boxes(minf.p,minf.stop).find(x=>x.type==='stbl'),stsd=stbl&&boxes(stbl.p,stbl.stop).find(x=>x.type==='stsd');
      if(!stsd||stsd.p+16>stsd.stop||v.getUint32(stsd.p+4)!==1)throw Error('Unsupported MP4 sample descriptions.');
      const sampleCodec=text(b,stsd.p+12,4);
      if(kind==='soun'){audioCodec=sampleCodec;continue;}
      videoTracks++;const tkhd=children.find(x=>x.type==='tkhd');
      if(!tkhd||tkhd.stop-tkhd.p<84)throw Error('MP4 dimensions unavailable.');
      width=v.getUint32(tkhd.stop-8)/65536;height=v.getUint32(tkhd.stop-4)/65536;const matrix=tkhd.stop-44;
      rotated=v.getInt32(matrix)===0&&Math.abs(v.getInt32(matrix+4))===65536;codec=sampleCodec;
    }
    if(videoTracks!==1)throw Error('Export one video track per MP4.');
    if(rotated) [width,height]=[height,width];
    if(!width||!height||!Number.isFinite(duration)||duration<=0||!codec) throw Error('Video metadata unavailable. Export an H.264 MP4.');
    return {kind:'video',mime:'video/mp4',width,height,duration,codec,...(audioCodec?{audioCodec}:{}),bytes};
  }
  throw new Error('Use JPEG, PNG, or an H.264 MP4 export.');
}
/** Conservative Alkhoyool export contract, stricter than some Meta placements. */
export function mediaPreflight(m:MediaProbe,variant:Variant,carousel=false):{errors:string[];warnings:string[]} {
  const errors:string[]=[],warnings:string[]=[]; const ratio=m.width/m.height;
  if(!Number.isFinite(ratio)||m.width<=0||m.height<=0) errors.push('Invalid dimensions.');
  if(m.kind==='image'&&m.bytes>30*1024*1024) errors.push('Images must be no larger than 30 MB.');
  if(m.kind==='video'&&m.bytes>100*1024*1024) errors.push('This upload lane supports videos up to 100 MB; export a smaller file.');
  if(m.width<1080) errors.push('Export at least 1080 pixels wide.');
  if(variant==='vertical'&&Math.abs(ratio-9/16)>0.01) errors.push('Stories/Reels need a separate 9:16 design.');
  if(variant==='feed' && (carousel ? Math.abs(ratio-1)>0.01 : ratio<0.79||ratio>1.01)) errors.push(carousel?'Carousel feed cards must be square.':'Feed needs a square or 4:5 design.');
  if(m.kind==='video'&&(!['avc1','avc3'].includes(m.codec??'')||!m.duration||m.duration<1||m.duration>90)) errors.push('Use an H.264 MP4 between 1 and 90 seconds for this combined placement lane.');
  if(m.kind==='video'&&m.audioCodec&&m.audioCodec!=='mp4a')errors.push('Export AAC audio in the MP4, or omit audio.');
  if(carousel&&m.kind!=='image') errors.push('Use image cards for this carousel lane.');
  warnings.push(variant==='vertical'?'Review top/bottom safe areas, subtitles and interface overlays.':'Review legibility and feed cropping.');
  if(m.kind==='video') warnings.push('Confirm music/voice rights and review the exported audio.');
  return {errors,warnings};
}
