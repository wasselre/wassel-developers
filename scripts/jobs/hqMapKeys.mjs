// The two public map keys HQ's sales map uses (docs/hq/sales.md, «الخريطة»): Esri's (VITE_ARCGIS_API_KEY) and Google's
// (VITE_GOOGLE_MAPS_API_KEY), the same keys as the company app's (cloudbuild/app.yaml). Both are optional: without
// them HQ says the map is not available. They are browser keys, limited to Wassel's own addresses in each account, so
// hq.wassel.re must be on both keys' allowed sites. Never printed: only whether each is set.
//
// The Cloud Run image build (cloudbuild/hq.yaml) reads them from Secret Manager itself and passes them in as
// HQ_BUILD_ARCGIS_KEY and HQ_BUILD_MAPS_KEY. A build on a person's machine names the secrets instead, in
// HQ_ARCGIS_KEY_SECRET and HQ_MAPS_KEY_SECRET (projects/<project>/secrets/<name>/versions/<n|latest>), and they are
// read with gcloud. A key given neither way is built empty, so a key in a local .env never reaches HQ by accident.
export const MAP_KEYS = [
  { env: 'VITE_ARCGIS_API_KEY', given: 'HQ_BUILD_ARCGIS_KEY', secret: 'HQ_ARCGIS_KEY_SECRET', label: 'Esri map key' },
  { env: 'VITE_GOOGLE_MAPS_API_KEY', given: 'HQ_BUILD_MAPS_KEY', secret: 'HQ_MAPS_KEY_SECRET', label: 'Google map key' },
];
export const SECRET_VERSION = /^projects\/[a-z0-9-]+\/secrets\/[A-Za-z0-9_-]+\/versions\/(latest|[0-9]+)$/;

/**
 * The map keys for the build's environment, and a line for each saying how it was set (never its value).
 * read(secretVersion) returns the secret's value; it is called only for a named, well-formed secret.
 */
export function hqMapKeys(env, read) {
  const keys = {};
  const said = [];
  for (const key of MAP_KEYS) {
    const given = env[key.given];
    const secret = env[key.secret]?.trim();
    if (given !== undefined && secret) throw Error(`${key.label}: give ${key.given} or ${key.secret}, not both`);
    if (secret) {
      if (!SECRET_VERSION.test(secret)) throw Error(`${key.label}: ${key.secret} must be projects/<project>/secrets/<name>/versions/<n|latest>`);
      let value;
      try { value = String(read(secret)).trim(); } catch { throw Error(`${key.label}: the secret ${secret} can't be read`); }
      if (!value) throw Error(`${key.label}: the secret ${secret} is empty`);
      keys[key.env] = value;
      said.push(`${key.label} read from Secret Manager`);
    } else {
      keys[key.env] = (given ?? '').trim();
      said.push(`${key.label} ${keys[key.env] ? 'given by the image build' : 'not set: HQ shows the map as not available'}`);
    }
  }
  return { keys, said };
}
