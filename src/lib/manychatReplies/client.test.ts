import { describe,it,expect,vi } from 'vitest';
vi.mock('@/lib/supabase',()=>({supabase:null}));
import { activeReply,validateReplyIntent } from './client';
const intent={requestId:'10000000-0000-4000-8000-000000000001',contactId:'123',text:'  مرحبًا\nReply.  '};
describe('ManyChat operator reply intent',()=>{
  it('preserves the exact operator text and immutable one-contact request',()=>{
    expect(validateReplyIntent(intent).text).toBe(intent.text);expect(Object.isFrozen(validateReplyIntent(intent))).toBe(true);
  });
  it('rejects bulk recipients, URLs, contact replacement and invalid text',()=>{
    expect(()=>validateReplyIntent({...intent,recipients:['123','456']} as typeof intent)).toThrow('invalid_reply');
    expect(()=>validateReplyIntent({...intent,contactId:'https://example.test'})).toThrow();
    for(const text of ['', ' ', 'x'.repeat(4097), 'x\0y'])expect(()=>validateReplyIntent({...intent,text})).toThrow();
  });
  it('uncertain sends remain active instead of permitting a new send',()=>{
    expect(activeReply('uncertain')).toBe(true);expect(activeReply('attempting')).toBe(true);
    expect(activeReply('confirmed')).toBe(false);expect(activeReply('blocked')).toBe(false);
  });
});
