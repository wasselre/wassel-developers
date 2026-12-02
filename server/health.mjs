// Asks a running service's health address (docs/cloud-run.md): 200, {"ok":true}, and the commit
// it was built from when one is given. Used by the HQ image build (and the relay's, once that is merged).
//   node server/health.mjs <address> [expected commit]
const [address, commit = ''] = process.argv.slice(2);
for (let i = 0; i < 30; i++) {
  try {
    const res = await fetch(address);
    const body = await res.json();
    const ok = res.status === 200 && body.ok === true && (!commit || body.commit === commit.slice(0, 12));
    console.log(`${ok ? 'ok' : 'FAIL'} ${address} ${res.status} ${JSON.stringify(body)}`);
    process.exit(ok ? 0 : 1);
  } catch { await new Promise((resolve) => setTimeout(resolve, 1000)); /* Not listening yet. */ }
}
console.log(`FAIL ${address} never answered`);
process.exit(1);
