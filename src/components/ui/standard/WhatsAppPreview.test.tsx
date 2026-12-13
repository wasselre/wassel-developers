import { act } from 'react';
import { create, type ReactTestInstance, type ReactTestRenderer } from 'react-test-renderer';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { useAppStore } from '@/stores/appStore';
import { DevicePreview } from './DevicePreview';
import { PostWithComments } from './PostWithComments';
import { WhatsAppPreview, withSamples } from './WhatsAppPreview';

let view: ReactTestRenderer | null = null;
const text = (node: ReactTestInstance): string => node.children.map((child) => (typeof child === 'string' ? child : text(child))).join('');
const draw = async (element: JSX.Element) => { await act(async () => { view = create(element); }); return view!.root; };
beforeEach(() => { useAppStore.setState({ language: 'en' }); });
afterEach(async () => { await act(async () => view?.unmount()); view = null; useAppStore.setState({ language: 'ar' }); });

describe('the WhatsApp chat', () => {
  const message = { header: { type: 'text' as const, text: 'Open day' }, body: 'Hello {{1}}, your visit is on {{2}}. *See you there*', footer: 'Reply STOP to opt out', buttons: [{ text: 'Book a visit' }] };

  it('shows the whole template with its sample values, and marks a value still missing', async () => {
    expect(withSamples('{{1}} and {{ 2 }}', ['Ahmad', ' '])).toBe('Ahmad and {{ 2 }}');
    const root = await draw(<DevicePreview label="x"><WhatsAppPreview business={{ name: 'Waha Homes' }} message={message} samples={['Ahmad']} /></DevicePreview>);
    for (const part of ['Open day', 'Hello Ahmad', '{{2}}', 'Reply STOP to opt out', 'Book a visit']) expect(text(root)).toContain(part);
    expect(root.findAllByType('p').map(text).join('')).not.toContain('*');
    expect(root.findAllByType('button')).toHaveLength(0);
  });

  it('draws the approved-name tick only when the page says Meta approved it, and no reply nobody gave', async () => {
    const tick = (root: ReactTestInstance) => root.findAllByProps({ className: 'chat-approved' }).length;
    const root = await draw(<WhatsAppPreview business={{ name: 'Waha Homes' }} message={message} />);
    expect(tick(root)).toBe(0);
    expect(root.findAllByProps({ className: 'chat-short' })).toHaveLength(0);
    await act(async () => { view!.update(<WhatsAppPreview business={{ name: 'Waha Homes', nameApproved: true }} message={message} />); });
    expect(tick(root)).toBe(1);
  });
});

describe('comments on a post', () => {
  const account = { name: 'Waha Homes', handle: 'waha.homes' };
  const toggle = (root: ReactTestInstance, label: string) => root.findAllByProps({ role: 'switch' }).find((node) => text(root.findByProps({ htmlFor: node.props.id })) === label);

  it('says there are none, and fills the place with a labelled sample only when asked', async () => {
    const root = await draw(<PostWithComments label="x" post={{ kind: 'feed', platform: 'instagram', account }} />);
    expect(toggle(root, 'Show sample comments')).toBeUndefined();
    await act(async () => { toggle(root, 'Comments')!.props.onClick(); });
    expect(text(root)).toContain('No comments yet.');
    expect(text(root)).not.toContain('customer_one');
    await act(async () => { toggle(root, 'Show sample comments')!.props.onClick(); });
    expect(text(root)).toContain('customer_one');
    expect(text(root)).toContain('Our own examples, not from customers.');
    expect(text(root.findByProps({ className: 'standard-post__told' }))).toContain('Sample comments, not from customers');
  });

  it('never offers the sample beside real comments', async () => {
    const root = await draw(<PostWithComments label="x" post={{ kind: 'feed', platform: 'instagram', account, comments: [{ name: 'A reader', text: 'Is it ready?' }] }} />);
    await act(async () => { toggle(root, 'Comments')!.props.onClick(); });
    expect(text(root)).toContain('Is it ready?');
    expect(toggle(root, 'Show sample comments')).toBeUndefined();
  });
});
