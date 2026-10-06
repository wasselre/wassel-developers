/** Verify the exact WAHA bytes before decoding JSON; Web Crypto performs the MAC comparison. */
export async function verifyWahaSignature(bytes: Uint8Array, secret: string, signature: string | null): Promise<boolean> {
  if (!secret || !signature || !/^[a-f0-9]{128}$/i.test(signature)) return false;
  const key = await crypto.subtle.importKey('raw', new TextEncoder().encode(secret), { name: 'HMAC', hash: 'SHA-512' }, false, ['verify']);
  const mac = Uint8Array.from(signature.match(/../g)!, part => parseInt(part, 16));
  return crypto.subtle.verify('HMAC', key, mac, bytes as Uint8Array<ArrayBuffer>);
}
