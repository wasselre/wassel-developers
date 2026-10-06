import { isolatedHandler } from '../_lib/isolation.js';

// Ordinary call-event webhook authentication/payloads have no verified contract.
// Use authenticated Calls API reconciliation. This route stays outside the allowlist.
export const config = { runtime: 'edge' };
async function handler(): Promise<Response> {
  return Response.json({ error: 'Maqsam webhooks are disabled. Use authenticated call sync.' }, { status: 503 });
}
export default isolatedHandler(handler);
