import {describe,it,expect} from 'vitest';
import {validVoiceUrl} from './client';
describe('trusted receiving URL',()=>{
 const valid='https://portal.mq.maqsam.com/autologin?auth_token=token&continue_path=%2Fphone%2Fdialer';
 it('accepts the account-specific idle dialer only',()=>{expect(validVoiceUrl(valid)).toBe(true);for(const bad of [valid.replace('portal.mq.maqsam.com','attacker.example'),valid.replace('continue_path=%2Fphone%2Fdialer','continue_path=%2Fphone%2Fdialer%23autodial%3D966500000001'),valid+'&phone=966500000001',valid+'#autodial=966500000001',valid.replace('https://','https://user@'),'/autologin'])expect(validVoiceUrl(bad)).toBe(false);});
});
