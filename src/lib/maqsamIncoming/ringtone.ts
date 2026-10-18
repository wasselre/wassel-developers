let context:AudioContext|null=null;
let interval:ReturnType<typeof setInterval>|null=null;
const active=new Set<OscillatorNode>();
export function soundReady(){return context?.state==='running';}
function pulse(){
 if(!context||context.state!=='running')return false;
 const audio=context;
 for(const frequency of [440,480]){
  const oscillator=audio.createOscillator(),gain=audio.createGain();
  gain.gain.setValueAtTime(0,audio.currentTime);gain.gain.linearRampToValueAtTime(.025,audio.currentTime+.015);gain.gain.setValueAtTime(.025,audio.currentTime+.32);gain.gain.linearRampToValueAtTime(0,audio.currentTime+.36);
  oscillator.frequency.value=frequency;oscillator.connect(gain);gain.connect(audio.destination);active.add(oscillator);
  oscillator.onended=()=>{active.delete(oscillator);oscillator.disconnect();gain.disconnect();};oscillator.start();oscillator.stop(audio.currentTime+.38);
 }
 return true;
}
/** Call from an explicit user gesture. An earlier session's flag cannot unlock audio. silent: no test beep (unlocking on any click). */
export async function armRingtone({silent=false}:{silent?:boolean}={}){
 const Constructor=window.AudioContext||(window as Window & {webkitAudioContext?:typeof AudioContext}).webkitAudioContext;
 if(!Constructor)throw new Error('Sound is not supported on this device');
 context??=new Constructor();await context.resume();if(!soundReady())throw new Error('Allow sound on this device');if(!silent)pulse();window.dispatchEvent(new Event('maqsam-sound-ready'));
}
export function startRingtone(){stopRingtone();if(!pulse())return false;interval=setInterval(pulse,1500);return true;}
export function stopRingtone(){if(interval)clearInterval(interval);interval=null;for(const oscillator of active){try{oscillator.stop();}catch{/* already stopped */}}active.clear();}
export async function resetRingtone(){stopRingtone();const previous=context;context=null;await previous?.close().catch(()=>{});}
