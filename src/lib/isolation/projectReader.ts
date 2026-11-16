// The project reader (Projects & Inventory V1, owner-approved 16 November 2026): a person
// uploads a developer's price list, plan or brochure on a project page; the browser reads
// what code can (pdf.js text, drawings, Excel) and sends only the pages it cannot read, as
// pictures, to /api/projects-reader, which asks Claude through the metered client.
//
// The route is reviewed and always served. What gates a model call is the company's own
// switch (`app_reader_settings.is_enabled`, off by default, Settings in the Projects &
// Inventory workspace), the AI budget and the plan's `document_reader` feature. The only
// outbound request it may make is one POST to the Messages API.

export const projectReaderCapability = {
  enabled: true,
  apiPaths: ['/api/projects-reader'],
  apiOrigin: 'https://api.anthropic.com',
  messagesPath: '/v1/messages',
  /** Reading values off a picture: chosen by the owner's model test (16 Nov): every printed area and code right. */
  readModel: 'claude-opus-5-5',
  /** Mapping a spreadsheet's columns: Haiku read all 1,323 test units right, at a fortieth of the cost. */
  sheetModel: 'claude-haiku-5-5',
  credentialEnvironmentVariable: 'APP_ANTHROPIC_API_KEY',
} as const;

type Capability = Pick<typeof projectReaderCapability, 'enabled' | 'apiPaths' | 'apiOrigin' | 'messagesPath'>;

export function projectReaderPathEnabled(path: string, config: Capability = projectReaderCapability): boolean {
  return config.enabled && (config.apiPaths as readonly string[]).includes(path);
}

/** Server-only exception: one POST to the Messages API, no query and no credentials in the URL. */
export function permitsProjectReaderModel(url: URL, method: string, config: Capability = projectReaderCapability): boolean {
  if (!config.enabled || method !== 'POST') return false;
  if (url.origin !== config.apiOrigin || url.username || url.password || url.hash || url.search) return false;
  return url.pathname === config.messagesPath;
}
