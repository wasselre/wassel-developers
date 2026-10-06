import { Readable } from 'node:stream';
import type { IncomingMessage, ServerResponse } from 'node:http';
import { beforeEach, describe, expect, it, vi } from 'vitest';
vi.mock('./maqsam',()=>({assertMaqsamConfigured:vi.fn(),MaqsamError:class extends Error {constructor(public status:number,message:string){super(message);}}}));
import { maqsamHttp, requestBody } from './maqsamHttp';
const res = () => ({statusCode:0,setHeader:vi.fn(),end:vi.fn()});
function req(chunks:string[],parsed?:unknown) { return Object.assign(Readable.from(chunks),{method:'POST',url:'/api/maqsam/session',headers:{'content-type':'application/json'},...(parsed===undefined?{}:{body:parsed})}) as unknown as IncomingMessage; }
beforeEach(()=>vi.clearAllMocks());
describe('Node request adapter',()=>{
  it.each([false,true])('accepts raw Vite and parsed Vercel JSON (parsed=%s)',async parsed=>{
    const response=res(); const handler=vi.fn(requestBody);
    await maqsamHttp(req(parsed?[]:['{"phone":"0500000001"}'],parsed?{phone:'0500000001'}:undefined),response as unknown as ServerResponse,['POST'],handler);
    expect(response.statusCode).toBe(200); expect(response.end).toHaveBeenCalledWith('{"phone":"0500000001"}');
  });
  it.each([false,true])('rejects oversized input before invoking the action (parsed=%s)',async parsed=>{
    const response=res();const handler=vi.fn();const value='x'.repeat(9000);
    await maqsamHttp(req(parsed?[]:[value],parsed?{value}:undefined),response as unknown as ServerResponse,['POST'],handler);
    expect(response.statusCode).toBe(413);expect(handler).not.toHaveBeenCalled();
  });
});
