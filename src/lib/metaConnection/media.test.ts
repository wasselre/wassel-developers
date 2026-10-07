import {describe,it,expect} from 'vitest';
import {probeMedia,mediaPreflight} from './media';
const box=(type:string,data:Uint8Array)=>{const result=new Uint8Array(data.length+8);new DataView(result.buffer).setUint32(0,result.length);result.set([...type].map(c=>c.charCodeAt(0)),4);result.set(data,8);return result;};
const join=(...parts:Uint8Array[])=>{const result=new Uint8Array(parts.reduce((n,p)=>n+p.length,0));let offset=0;for(const p of parts){result.set(p,offset);offset+=p.length;}return result;};
function mp4(rotation=false,audio='mp4a',codec='avc1',version=0){
 const mvhd=new Uint8Array(version===1?112:100),m=new DataView(mvhd.buffer),t=version===1?20:12;mvhd[0]=version;m.setUint32(t,1000);if(version===1)m.setBigUint64(t+4,2000n);else m.setUint32(t+4,2000);
 const track=(handler:string,sample:string)=>{const h=new Uint8Array(24);h.set([...handler].map(c=>c.charCodeAt(0)),8);const tk=new Uint8Array(84),v=new DataView(tk.buffer);v.setUint32(76,1080*65536);v.setUint32(80,1920*65536);v.setInt32(40,rotation?0:65536);v.setInt32(44,rotation?65536:0);const stsd=new Uint8Array(16),s=new DataView(stsd.buffer);s.setUint32(4,1);s.setUint32(8,8);stsd.set([...sample].map(c=>c.charCodeAt(0)),12);return box('trak',join(box('tkhd',tk),box('mdia',join(box('hdlr',h),box('minf',box('stbl',box('stsd',stsd)))))));};
 return join(box('ftyp',new Uint8Array(8)),box('moov',join(box('mvhd',mvhd),track('soun',audio),track('vide',codec))),box('mdat',new Uint8Array(1)));
}
describe('actual-byte format inspection',()=>{
 it.each([0,1])('reads MP4 duration version %s and selects the video rather than audio track',version=>{expect(probeMedia(mp4(false,'mp4a','avc1',version))).toMatchObject({width:1080,height:1920,duration:2,codec:'avc1',audioCodec:'mp4a'});});
 it('accounts for rotation matrices',()=>{expect(probeMedia(mp4(true))).toMatchObject({width:1920,height:1080});});
 it('rejects truncated MP4 boxes and movie-only files',()=>{const bytes=mp4();expect(()=>probeMedia(bytes.subarray(0,bytes.length-1))).toThrow();expect(()=>probeMedia(box('ftyp',new Uint8Array(8)))).toThrow();});
 it('rejects incompatible codecs and audio without blocking valid silent video',()=>{expect(mediaPreflight(probeMedia(mp4(false,'alac')),'vertical').errors.join(' ')).toContain('AAC');expect(mediaPreflight(probeMedia(mp4(false,'mp4a','hvc1')),'vertical').errors.join(' ')).toContain('H.264');});
 it('measures JPEG frames and rejects incomplete frame headers',()=>{const bytes=new Uint8Array([255,216,255,192,0,8,8,7,128,4,56,3,255,217]);expect(probeMedia(bytes)).toMatchObject({kind:'image',width:1080,height:1920});const invalid=new Uint8Array([255,216,255,192,0,2,0,0,0]);expect(()=>probeMedia(invalid)).toThrow('Truncated');});
 it('rejects forged PNG signatures',()=>{const bytes=new Uint8Array(33);bytes.set([137,80,78,71],0);bytes.set([73,72,68,82],12);expect(()=>probeMedia(bytes)).toThrow();});
});
