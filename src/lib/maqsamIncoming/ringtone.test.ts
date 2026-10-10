import {afterEach,describe,it,expect,vi} from 'vitest';
import {armRingtone,resetRingtone,soundReady,startRingtone,stopRingtone} from './ringtone';
let started=0,stopped=0;
class FakeAudio {
 state='suspended';currentTime=0;destination={};
 async resume(){this.state='running';}
 async close(){this.state='closed';}
 createOscillator(){return {frequency:{value:0},connect:vi.fn(),disconnect:vi.fn(),onended:null,start:()=>{started++;},stop:()=>{stopped++;}};}
 createGain(){return {gain:{setValueAtTime:vi.fn(),linearRampToValueAtTime:vi.fn()},connect:vi.fn(),disconnect:vi.fn()};}
}
afterEach(async()=>{await resetRingtone();vi.useRealTimers();vi.unstubAllGlobals();started=0;stopped=0;});
describe('foreground call ringtone',()=>{
 it('never claims audio ready before a user gesture',()=>{expect(soundReady()).toBe(false);expect(startRingtone()).toBe(false);});
 it('rings repeatedly only after arming, then stops immediately on mute',async()=>{vi.useFakeTimers();vi.stubGlobal('window',{AudioContext:FakeAudio,dispatchEvent:vi.fn()});await armRingtone();expect(soundReady()).toBe(true);expect(startRingtone()).toBe(true);const first=started;vi.advanceTimersByTime(3000);expect(started).toBe(first+4);stopRingtone();const after=started;vi.advanceTimersByTime(10000);expect(started).toBe(after);expect(stopped).toBeGreaterThan(0);});
 it('requires a new unlock after logout/reset',async()=>{vi.stubGlobal('window',{AudioContext:FakeAudio,dispatchEvent:vi.fn()});await armRingtone();await resetRingtone();expect(soundReady()).toBe(false);expect(startRingtone()).toBe(false);});
});
