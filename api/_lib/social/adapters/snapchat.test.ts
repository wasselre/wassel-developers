import { createDecipheriv } from 'node:crypto';
import { describe, expect, it } from 'vitest';
import { runSocialAdapterContract } from './contract.test';
import { snapchatMediaId, snapchatProfileId, syntheticSnapchatOrganic } from './fakes/snapchat';
import { createSnapchatOrganicAdapter, createSnapchatOrganicThrottle } from './snapchat';
import { AdapterNotEnabled } from './types';

runSocialAdapterContract('snapchat', syntheticSnapchatOrganic);

describe('Snapchat Public Profile media and publishing', () => {
  it('encrypts media with AES-256-CBC and completes ADD, FINALIZE, then Spotlight', async () => {
    const f = syntheticSnapchatOrganic();
    await expect(f.adapter.publish(f.post, f.ctx)).resolves.toMatchObject({ state: 'confirmed', externalId: f.externalId });
    expect(f.requests.map(request => request.url.split('/').at(-1))).toEqual(['media', 'multipart-upload', 'multipart-upload', 'spotlights']);
    const created = f.requests[0]!.body!;
    const upload = f.requests[1]!.form!;
    expect(upload.get('action')).toBe('ADD');
    expect(upload.get('part_number')).toBe('1');
    const encrypted = Buffer.from(await (upload.get('file') as Blob).arrayBuffer());
    const decipher = createDecipheriv('aes-256-cbc', Buffer.from(String(created.key), 'base64'), Buffer.from(String(created.iv), 'base64'));
    expect(Buffer.concat([decipher.update(encrypted), decipher.final()]).toString()).toBe('synthetic video bytes');
    expect(f.requests[2]?.form?.get('action')).toBe('FINALIZE');
    expect(f.checkpoints.map(([, status]) => status)).toEqual(['MEDIA_CREATED', 'UPLOAD_ATTEMPTED', 'MEDIA_UPLOADED', 'PUBLISH_ATTEMPTED', 'SUCCESS']);
  });
  it('confirms a Story without inventing a Story object id', async () => {
    const f = syntheticSnapchatOrganic();
    f.post.placement = 'story';
    const result = await f.adapter.publish(f.post, f.ctx);
    expect(result).toMatchObject({ state: 'confirmed', providerStatus: 'SUCCESS' });
    expect(result.externalId).toBeUndefined();
    const story = f.requests.at(-1);
    expect(story?.url).toBe(`https://businessapi.snapchat.com/v1/public_profiles/${snapchatProfileId}/stories`);
    expect(story?.body).toEqual({ media_id: snapchatMediaId });
    expect(story?.body).not.toHaveProperty('story_id');
  });
  it('refuses Arabic or emoji overlay text before any provider request', async () => {
    const arabic = syntheticSnapchatOrganic();
    arabic.post.data = { ...arabic.post.data, captions: [{ text: 'نص عربي', center_y: 0.5 }] };
    await expect(arabic.adapter.publish(arabic.post, arabic.ctx)).resolves.toMatchObject({ state: 'unknown', detail: expect.stringContaining('Arabic and emoji') });
    expect(arabic.requests).toHaveLength(0);
    const emoji = syntheticSnapchatOrganic();
    emoji.post.data = { ...emoji.post.data, link: 'https://example.com', link_sticker_text: 'Visit ✨', link_sticker_placement: { center_x: 0.5, center_y: 0.5 } };
    await expect(emoji.adapter.publish(emoji.post, emoji.ctx)).resolves.toMatchObject({ state: 'unknown', detail: expect.stringContaining('Arabic and emoji') });
    expect(emoji.requests).toHaveLength(0);
  });
  it('never creates media or a publication twice after an unclear publication answer', async () => {
    const f = syntheticSnapchatOrganic();
    f.useUnclearPublication();
    await expect(f.adapter.publish(f.post, f.ctx)).resolves.toMatchObject({ state: 'unknown', externalId: snapchatMediaId });
    expect(f.publishCalls()).toBe(1);
    expect(f.publicationCalls()).toBe(1);
    const requests = f.requests.length;
    await expect(f.adapter.publish(f.post, f.ctx)).resolves.toMatchObject({ state: 'unknown' });
    expect(f.requests).toHaveLength(requests);
  });
  it('requires the allowlist separately from the capability switch', async () => {
    const f = syntheticSnapchatOrganic();
    const adapter = createSnapchatOrganicAdapter({
      enabled: () => true, allowlisted: () => false, transport: f.transport, readMedia: f.readMedia,
      permit: f.permit, resolveAccount: async () => ({ externalId: snapchatProfileId, token: 'synthetic' }),
    });
    await expect(adapter.publish(f.post, f.ctx)).rejects.toBeInstanceOf(AdapterNotEnabled);
    expect(() => adapter.limits()).toThrow(AdapterNotEnabled);
    expect(f.requests).toHaveLength(0);
  });
  it('spaces calls at 50 ms per app and 100 ms per token', async () => {
    let time = 0;
    const waits: number[] = [];
    const throttle = createSnapchatOrganicThrottle(() => time, async ms => { waits.push(ms); time += ms; });
    await throttle('token-a');
    await throttle('token-a');
    await throttle('token-b');
    expect(waits).toEqual([100, 50]);
  });
});
