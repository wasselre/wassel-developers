import { describe, expect, it } from 'vitest';
import { buttonRoom, draftComponents, draftFrom, draftProblem, emptyDraft, type Draft } from './templateDraft';
import type { CloudTemplate } from '@/lib/whatsappCloud/data';

const draft = (patch: Partial<Draft>): Draft => ({ ...emptyDraft('102290129340398'), name: 'spring_offer', body: 'Hello {{1}}, see you soon.', examples: ['Sara'], ...patch });

describe('a template being written', () => {
  it('builds the parts Meta reviews: header, body with examples, footer, buttons with quick replies first', () => {
    expect(draftComponents(draft({
      category: 'MARKETING', header: 'TEXT', headerText: 'For {{1}}', headerExample: 'Malqa', footer: 'Wassel',
      buttons: [
        { kind: 'URL', text: 'See it', value: 'https://example.com/u/{{1}}', example: 'a-12' },
        { kind: 'QUICK_REPLY', text: 'Interested', value: '', example: '' },
        { kind: 'PHONE_NUMBER', text: 'Call', value: '+966 50 000 0000', example: '' },
        { kind: 'COPY_CODE', text: '', value: 'SPRING', example: '' },
      ],
    }))).toEqual([
      { type: 'HEADER', format: 'TEXT', text: 'For {{1}}', example: { header_text: ['Malqa'] } },
      { type: 'BODY', text: 'Hello {{1}}, see you soon.', example: { body_text: [['Sara']] } },
      { type: 'FOOTER', text: 'Wassel' },
      { type: 'BUTTONS', buttons: [
        { type: 'QUICK_REPLY', text: 'Interested' },
        { type: 'URL', text: 'See it', url: 'https://example.com/u/{{1}}', example: ['https://example.com/u/a-12'] },
        { type: 'PHONE_NUMBER', text: 'Call', phone_number: '+966500000000' },
        { type: 'COPY_CODE', example: 'SPRING' },
      ] },
    ]);
  });

  it("builds a verification-code template from Meta's own parts", () => {
    expect(draftComponents(draft({ category: 'AUTHENTICATION', securityNote: true, expiryMinutes: '10', copyText: '' }))).toEqual([
      { type: 'BODY', add_security_recommendation: true },
      { type: 'FOOTER', code_expiration_minutes: 10 },
      { type: 'BUTTONS', buttons: [{ type: 'OTP', otp_type: 'COPY_CODE' }] },
    ]);
  });

  it('names the first thing Meta would refuse', () => {
    expect(draftProblem(draft({}), false)).toBeNull();
    expect(draftProblem(draft({ header: 'IMAGE' }), false)).toMatch(/header file/);
    expect(draftProblem(draft({ header: 'IMAGE', headerFileKept: true, headerFileKind: 'IMAGE' }), false)).toBeNull();
    expect(draftProblem(draft({ body: '{{1}} is here', examples: ['Sara'] }), false)).toMatch(/starts or ends/);
    expect(draftProblem(draft({ body: 'Hi {{2}} there', examples: ['a', 'b'] }), false)).toMatch(/in order/);
    expect(draftProblem(draft({ examples: [''] }), true)).toBe('اكتب مثالاً لكل قيمة {{n}}؛ تراجع ميتا القالب بها.');
    expect(draftProblem(draft({ buttons: [{ kind: 'URL', text: 'Go', value: 'http://x.com', example: '' }] }), false)).toMatch(/https/);
    expect(draftProblem(draft({ buttons: [{ kind: 'PHONE_NUMBER', text: 'Call', value: '0500', example: '' }] }), false)).toMatch(/country code/);
    expect(draftProblem(draft({ category: 'AUTHENTICATION', expiryMinutes: '120' }), false)).toMatch(/1 to 90/);
  });

  it("keeps to Meta's button limits", () => {
    const two = draft({ category: 'UTILITY', buttons: [1, 2].map(() => ({ kind: 'URL' as const, text: 'x', value: 'https://a.b', example: '' })) });
    expect(buttonRoom(two)).toEqual({ QUICK_REPLY: true, URL: false, PHONE_NUMBER: true, COPY_CODE: false });
  });
});

describe('a template back into the form', () => {
  const template = {
    template_id: '1234567890123', waba_id: '102290129340398', name: 'spring_offer', language: 'ar', category: 'MARKETING', status: 'APPROVED',
    quality_score: null, rejected_reason: null, synced_at: '', header_file: '1234567890123/header.jpg',
    components: [{ type: 'HEADER', format: 'IMAGE' }, { type: 'BODY', text: 'Hi {{1}}, welcome.', example: { body_text: [['Sara']] } },
      { type: 'BUTTONS', buttons: [{ type: 'URL', text: 'See', url: 'https://example.com/u/{{1}}', example: ['https://example.com/u/a-12'] }] }],
  } as unknown as CloudTemplate;

  it('edits the same template, keeping its file, and the link example is its ending', () => {
    const edit = draftFrom(template, false);
    expect(edit).toMatchObject({ templateId: '1234567890123', header: 'IMAGE', headerFileKept: true, examples: ['Sara'] });
    expect(edit.buttons[0]).toMatchObject({ kind: 'URL', example: 'a-12' });
    expect(draftComponents(edit)).toEqual(expect.arrayContaining([{ type: 'BUTTONS', buttons: [{ type: 'URL', text: 'See', url: 'https://example.com/u/{{1}}', example: ['https://example.com/u/a-12'] }] }]));
  });

  it('copies into a new template that needs a new name and its own file', () => {
    expect(draftFrom(template, true)).toMatchObject({ templateId: null, name: 'spring_offer_copy', headerFileKept: true, copyFrom: '1234567890123' });
  });

  it('asks for a new file once the header changes kind (review M1)', () => {
    const edit = draftFrom(template, false);
    expect(draftProblem(edit, false)).toBeNull();
    expect(draftProblem({ ...edit, header: 'VIDEO' }, false)).toMatch(/header file/);
  });
});
