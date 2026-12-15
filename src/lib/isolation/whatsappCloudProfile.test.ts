import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { cloudAppId, cloudProfilePhoneNumberId, GRAPH_VERSION, permitsWhatsAppCloud, whatsappCloudCapability, whatsappCloudPathEnabled, type CloudBinding } from './whatsappCloud';

const PHONE = '1417581324770534';
const APP = '123456789012345';
const on: CloudBinding = { ...whatsappCloudCapability, inboundEnabled: true, sendingEnabled: true, businessProfileEnabled: true };
const off: CloudBinding = { ...on, businessProfileEnabled: false };
const graph = (path: string) => new URL(`https://graph.facebook.com/${GRAPH_VERSION}/${path}`);

beforeEach(() => { vi.stubEnv('APP_PROJECT_REF', 'fakeverifywhatsap001'); vi.stubEnv('VITE_WA_CLOUD_APP_ID', APP); });
afterEach(() => { vi.unstubAllEnvs(); });

describe('the business profile egress', () => {
  it('names the number of a profile path, and nothing else', () => {
    expect(cloudProfilePhoneNumberId(graph(`${PHONE}/whatsapp_business_profile`), on)).toBe(PHONE);
    expect(cloudProfilePhoneNumberId(graph(`${PHONE}/messages`), on)).toBeNull();
    expect(cloudProfilePhoneNumberId(new URL(`https://evil.example/${GRAPH_VERSION}/${PHONE}/whatsapp_business_profile`), on)).toBeNull();
  });

  it('reads with fields and saves with no query, only while the switch is on', () => {
    expect(permitsWhatsAppCloud(graph(`${PHONE}/whatsapp_business_profile?fields=about,address,vertical`), 'GET', on)).toBe(true);
    expect(permitsWhatsAppCloud(graph(`${PHONE}/whatsapp_business_profile`), 'POST', on)).toBe(true);
    expect(permitsWhatsAppCloud(graph(`${PHONE}/whatsapp_business_profile?fields=about&access_token=x`), 'GET', on)).toBe(false);
    expect(permitsWhatsAppCloud(graph(`${PHONE}/whatsapp_business_profile`), 'DELETE', on)).toBe(false);
    expect(permitsWhatsAppCloud(graph(`${PHONE}/whatsapp_business_profile`), 'POST', off)).toBe(false);
  });

  it('starts a picture upload only on this deployment\'s own app, for a JPEG or PNG under the limit', () => {
    expect(cloudAppId()).toBe(APP);
    expect(permitsWhatsAppCloud(graph(`${APP}/uploads?file_name=profile.jpg&file_length=1024&file_type=image/jpeg`), 'POST', on)).toBe(true);
    expect(permitsWhatsAppCloud(graph(`999999999999/uploads?file_name=profile.jpg&file_length=1024&file_type=image/jpeg`), 'POST', on)).toBe(false);
    expect(permitsWhatsAppCloud(graph(`${APP}/uploads?file_name=x.pdf&file_length=1024&file_type=application/pdf`), 'POST', on)).toBe(false);
    expect(permitsWhatsAppCloud(graph(`${APP}/uploads?file_name=profile.jpg&file_length=1024&file_type=image/jpeg`), 'POST', off)).toBe(false);
    expect(permitsWhatsAppCloud(graph('upload:MTphdHRhY2htZW50Ojk4'), 'POST', on)).toBe(true);
    expect(permitsWhatsAppCloud(graph('upload:MTphdHRhY2htZW50Ojk4?x=1'), 'POST', on)).toBe(false);
    // GET asks where an interrupted upload stopped (Resumable Upload API); it never starts one.
    expect(permitsWhatsAppCloud(graph('upload:MTphdHRhY2htZW50Ojk4'), 'GET', on)).toBe(true);
    expect(permitsWhatsAppCloud(graph(`${APP}/uploads?file_name=profile.jpg&file_length=1024&file_type=image/jpeg`), 'GET', on)).toBe(false);
    expect(permitsWhatsAppCloud(graph('upload:MTphdHRhY2htZW50Ojk4'), 'DELETE', on)).toBe(false);
    // Up to Meta's largest media limit, a 100 MB PDF, and no further.
    expect(permitsWhatsAppCloud(graph(`${APP}/uploads?file_name=sample.pdf&file_length=104857600&file_type=application/pdf`), 'POST', on)).toBe(true);
    expect(permitsWhatsAppCloud(graph(`${APP}/uploads?file_name=sample.pdf&file_length=1048576000&file_type=application/pdf`), 'POST', on)).toBe(false);
  });

  it('refuses an upload when the deployment has no app id', () => {
    vi.stubEnv('VITE_WA_CLOUD_APP_ID', '');
    expect(permitsWhatsAppCloud(graph(`${APP}/uploads?file_name=profile.jpg&file_length=1024&file_type=image/jpeg`), 'POST', on)).toBe(false);
  });

  it('serves the profile route only with the switch and an official line route on', () => {
    expect(whatsappCloudPathEnabled('/api/whatsapp/cloud-profile', on)).toBe(true);
    expect(whatsappCloudPathEnabled('/api/whatsapp/cloud-profile', off)).toBe(false);
    expect(whatsappCloudPathEnabled('/api/whatsapp/cloud-profile', { ...on, inboundEnabled: false, sendingEnabled: false })).toBe(false);
  });
});
