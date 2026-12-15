import { describe, expect, it } from 'vitest';
import { fieldLabel, templateFields, templateLayout, templateSendComponents, templateShape, TemplateFileMissing, TemplateValuesChanged } from './templateParts';

const offer = [
  { type: 'HEADER', format: 'IMAGE' },
  { type: 'BODY', text: 'Hello {{1}}, units in {{2}} start at {{3}}.' },
  { type: 'BUTTONS', buttons: [
    { type: 'QUICK_REPLY', text: 'Interested' },
    { type: 'URL', text: 'See the unit', url: 'https://example.com/u/{{1}}' },
    { type: 'URL', text: 'Our site', url: 'https://example.com' },
    { type: 'PHONE_NUMBER', text: 'Call us' },
    { type: 'COPY_CODE', text: 'Copy offer code' },
  ] },
];

describe("a template's parts", () => {
  it('lists the values a sender fills, the body first so older lists keep their meaning', () => {
    const layout = templateLayout(offer);
    expect(layout).toMatchObject({ body: 3, headerText: 0, headerMedia: 'IMAGE', urlEndings: [1], coupon: 4, otp: null });
    expect(templateFields(layout).map((f) => f.kind)).toEqual(['body', 'body', 'body', 'url', 'coupon']);
    expect(fieldLabel({ kind: 'url', index: 1 }, true, layout)).toBe('نهاية رابط الزر 1');
  });

  it("builds Meta's send parts with the kept file, each link's ending and the offer code", () => {
    const parts = templateSendComponents(templateLayout(offer), ['Sara', 'Malqa', '900,000', 'a-12', 'SPRING'], { link: 'https://files.example/header.jpg' });
    expect(parts).toEqual([
      { type: 'header', parameters: [{ type: 'image', image: { link: 'https://files.example/header.jpg' } }] },
      { type: 'body', parameters: [{ type: 'text', text: 'Sara' }, { type: 'text', text: 'Malqa' }, { type: 'text', text: '900,000' }] },
      { type: 'button', sub_type: 'url', index: '1', parameters: [{ type: 'text', text: 'a-12' }] },
      { type: 'button', sub_type: 'copy_code', index: '4', parameters: [{ type: 'coupon_code', coupon_code: 'SPRING' }] },
    ]);
  });

  it('refuses to send a file header with no file kept', () => {
    expect(() => templateSendComponents(templateLayout(offer), [], null)).toThrow(TemplateFileMissing);
  });

  it('fills an authentication template from the code alone, in its body and its button', () => {
    const layout = templateLayout([{ type: 'BODY', text: '{{1}} is your verification code.' }, { type: 'BUTTONS', buttons: [{ type: 'OTP', otp_type: 'COPY_CODE' }] }]);
    expect(templateFields(layout)).toEqual([{ kind: 'code', index: 0 }]);
    expect(templateSendComponents(layout, ['482913'], null)).toEqual([
      { type: 'body', parameters: [{ type: 'text', text: '482913' }] },
      { type: 'button', sub_type: 'url', index: '0', parameters: [{ type: 'text', text: '482913' }] },
    ]);
  });

  it('takes a text header value after the body', () => {
    const layout = templateLayout([{ type: 'HEADER', format: 'TEXT', text: 'For {{1}}' }, { type: 'BODY', text: 'Hi {{1}}' }]);
    expect(templateSendComponents(layout, ['Sara', 'the Malqa project'], null)).toEqual([
      { type: 'header', parameters: [{ type: 'text', text: 'the Malqa project' }] },
      { type: 'body', parameters: [{ type: 'text', text: 'Sara' }] },
    ]);
  });

  it("reads a code template as Meta stores it after review: a URL button to Meta's own address (review MJ-1)", () => {
    const layout = templateLayout([{ type: 'BODY', text: '*{{1}}* is your verification code.' },
      { type: 'BUTTONS', buttons: [{ type: 'URL', text: 'Copy code', url: 'https://www.whatsapp.com/otp/code/?otp_type=COPY_CODE&code_expiration_minutes=10&code=otp{{1}}' }] }]);
    expect(templateFields(layout)).toEqual([{ kind: 'code', index: 0 }]);
    expect(templateSendComponents(layout, ['482913'], null)).toEqual([
      { type: 'body', parameters: [{ type: 'text', text: '482913' }] },
      { type: 'button', sub_type: 'url', index: '0', parameters: [{ type: 'text', text: '482913' }] },
    ]);
  });

  it('refuses a send whose template now takes more values than were saved, or an empty ending or code (review BW-2)', () => {
    const file = { link: 'https://files.example/header.jpg' };
    expect(() => templateSendComponents(templateLayout(offer), ['Sara', 'Malqa', '900,000'], file)).toThrow(TemplateValuesChanged);
    expect(() => templateSendComponents(templateLayout(offer), ['Sara', 'Malqa', '900,000', ' ', 'SPRING'], file)).toThrow(TemplateValuesChanged);
    // An empty body value is still Meta's to judge, as before.
    expect(() => templateSendComponents(templateLayout(offer), ['', 'Malqa', '900,000', 'a-12', 'SPRING'], file)).not.toThrow();
  });

  it('gives a different shape when a body value replaces a link ending, though the count is the same', () => {
    const before = templateLayout([{ type: 'BODY', text: 'Hi {{1}}, see it.' }, { type: 'BUTTONS', buttons: [{ type: 'URL', text: 'See', url: 'https://example.com/u/{{1}}' }] }]);
    const after = templateLayout([{ type: 'BODY', text: 'Hi {{1}}, units at {{2}} now.' }]);
    expect(templateFields(before)).toHaveLength(templateFields(after).length);
    expect(templateShape(before)).toBe('b1h0u1c0');
    expect(templateShape(after)).toBe('b2h0u0c0');
  });

  it('keeps the shape when only the wording, the header file or the order of the buttons changes', () => {
    const one = templateLayout([{ type: 'HEADER', format: 'IMAGE' }, { type: 'BODY', text: 'Hi {{1}}.' }, { type: 'BUTTONS', buttons: [{ type: 'QUICK_REPLY', text: 'Yes' }, { type: 'URL', text: 'See', url: 'https://example.com/u/{{1}}' }] }]);
    const two = templateLayout([{ type: 'HEADER', format: 'VIDEO' }, { type: 'BODY', text: 'Hello {{1}}, have a look.' }, { type: 'BUTTONS', buttons: [{ type: 'URL', text: 'Open', url: 'https://example.com/v/{{1}}' }, { type: 'PHONE_NUMBER', text: 'Call' }] }]);
    expect(templateShape(one)).toBe(templateShape(two));
  });
});
