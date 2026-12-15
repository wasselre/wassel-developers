// The business profile customers see on an official number (docs/whatsapp/workspace.md "Business profile").
// It lives at Meta: read it, save it, and upload a new picture through Meta's Resumable Upload API. Nothing of it is
// stored here. Built to Meta's published spec, not observed live.
import { HaberchatError } from '../whatsappTypes.js';
import { cloudAppId } from '../../../src/lib/isolation/whatsappCloud.js';
import { checkedProfile, classifyGraphError, GraphInputError, PICTURE_MAX_BYTES, PICTURE_TYPES, profileRequest, profileUpdateRequest,
  uploadBytesRequest, uploadStartRequest, type BusinessProfile, type GraphRequest } from './graph.js';
import { cloudLineBySession } from './lines.js';
import { refusalFor } from './send.js';
import { tokenForLine } from './token.js';

async function lineAndToken(session: string): Promise<{ phoneNumberId: string; token: string }> {
  const line = await cloudLineBySession(session);
  if (!line) throw new HaberchatError(404, 'No official line has this name');
  if (!line.open) throw new HaberchatError(409, 'Open the line before changing its profile');
  const token = await tokenForLine(line);
  if (!token) throw new HaberchatError(503, 'This official line has no token', { code: 'NO_TOKEN' });
  return { phoneNumberId: line.phoneNumberId, token };
}

async function call(request: GraphRequest): Promise<unknown> {
  let response: Response;
  try {
    response = await fetch(request.url, { ...request.init, signal: AbortSignal.timeout(15_000) });
  } catch {
    throw new HaberchatError(503, 'Meta did not answer in time. Try again in a moment.', { code: 'META_UNAVAILABLE' });
  }
  const body = await response.json().catch(() => null);
  if (!response.ok) {
    const refusal = refusalFor(classifyGraphError(response.status, body));
    throw new HaberchatError(refusal.status, refusal.message, { code: refusal.code });
  }
  return body;
}

const str = (value: unknown): string => (typeof value === 'string' ? value : '');

/** Meta answers `{ data: [profile] }`. */
export function profileFrom(body: unknown): BusinessProfile {
  const row = ((body as { data?: unknown[] } | null)?.data?.[0] ?? {}) as Record<string, unknown>;
  return {
    about: str(row.about),
    address: str(row.address),
    description: str(row.description),
    email: str(row.email),
    websites: Array.isArray(row.websites) ? row.websites.filter((w): w is string => typeof w === 'string') : [],
    vertical: str(row.vertical),
    profile_picture_url: typeof row.profile_picture_url === 'string' && row.profile_picture_url.startsWith('https://') ? row.profile_picture_url : null,
  };
}

export async function readProfile(session: string): Promise<BusinessProfile> {
  const { phoneNumberId, token } = await lineAndToken(session);
  return profileFrom(await call(profileRequest({ token }, phoneNumberId)));
}

export interface ProfilePicture { type: string; bytes: Uint8Array }

/** Saves the fields (and a new picture, when given), then reads the profile back as Meta now holds it. */
export async function saveProfile(session: string, input: Partial<BusinessProfile>, picture: ProfilePicture | null = null): Promise<BusinessProfile> {
  let profile: ReturnType<typeof checkedProfile>;
  try {
    profile = checkedProfile(input);
    if (picture) {
      if (!(PICTURE_TYPES as readonly string[]).includes(picture.type)) throw new GraphInputError('The picture must be JPEG or PNG.');
      if (picture.bytes.byteLength < 1 || picture.bytes.byteLength > PICTURE_MAX_BYTES) throw new GraphInputError('The picture must be at most 3 MB.');
    }
  } catch (err) {
    if (err instanceof GraphInputError) throw new HaberchatError(400, err.message, { code: 'PROFILE_INVALID' });
    throw err;
  }
  const { phoneNumberId, token } = await lineAndToken(session);
  let handle: string | null = null;
  if (picture) {
    const app = cloudAppId();
    if (!app) throw new HaberchatError(503, 'The picture cannot be uploaded: this deployment has no Meta app id', { code: 'NO_APP_ID' });
    const started = (await call(uploadStartRequest({ token }, app, picture.bytes.byteLength, picture.type))) as { id?: unknown } | null;
    const uploaded = (await call(uploadBytesRequest({ token }, str(started?.id), picture.bytes))) as { h?: unknown } | null;
    handle = str(uploaded?.h) || null;
    if (!handle) throw new HaberchatError(502, 'Meta did not accept the picture', { code: 'PICTURE_REFUSED' });
  }
  await call(profileUpdateRequest({ token }, phoneNumberId, profile, handle));
  return profileFrom(await call(profileRequest({ token }, phoneNumberId)));
}
