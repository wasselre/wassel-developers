// No Edge Function is activated before independent Auth and secrets are verified.
export function setupOnlyHandler(_handler: (request: Request) => Response | Promise<Response>) {
  return (_request: Request): Response => Response.json(
    { error: 'This Edge Function is disabled during foundation setup.' },
    { status: 503, headers: { 'Access-Control-Allow-Origin': '*', 'Content-Type': 'application/json' } },
  );
}
