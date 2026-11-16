// The WhatsApp Business screens the automation knows, and the controls it uses on each.
//
// ASSUMED — confirm with DuoPlus: every resource id and English label below. They come from WhatsApp
// Business's public registration and Linked-devices screens as Wassel's people have used them, not from a
// recording of a DuoPlus phone. The phone's locale is set to English when the proxy is initialized
// (`initProxy` `locale.language`), so English labels are what the screen should show. Recordings from a real
// DuoPlus phone (owner step: a DuoPlus account) replace `scripts/*.json` and adjust this table; until then an
// unknown screen is never tapped blindly — the order goes to a Wassel person ("needs help").

export const WA_BUSINESS = 'com.whatsapp.w4b';
const id = (name) => `${WA_BUSINESS}:id/${name}`;

/**
 * Each screen: `when` is a list of alternatives; one alternative matches when all its parts match a node.
 * A part is { resourceId } (exact), { text } (case-insensitive substring), or { contentDesc } (substring).
 * Order matters: the first screen that matches wins, so dialogs and refusals come before the screens behind them.
 */
export const SCREENS = [
  { name: 'banned', when: [[{ text: 'not allowed to use WhatsApp' }], [{ text: 'This account can no longer use WhatsApp' }], [{ text: 'is banned' }]] },
  { name: 'update_required', when: [[{ text: 'out of date' }], [{ text: 'update WhatsApp' }], [{ text: 'Update required' }]] },
  { name: 'too_many_attempts', when: [[{ text: 'too many times' }], [{ text: 'Try again in' }], [{ text: 'wait before requesting' }]] },
  { name: 'code_wrong', when: [[{ text: 'code you entered is incorrect' }], [{ text: 'Wrong code' }], [{ text: 'invalid code' }]] },
  { name: 'code_expired', when: [[{ text: 'code has expired' }], [{ text: 'code expired' }]] },
  { name: 'pin_wrong', when: [[{ text: 'Wrong PIN' }], [{ text: 'PIN is incorrect' }]] },
  { name: 'confirm_number', when: [[{ text: 'Is this OK' }, { resourceId: 'android:id/button1' }], [{ text: 'correct number' }, { resourceId: 'android:id/button1' }]] },
  { name: 'permission_prompt', when: [[{ resourceId: 'com.android.permissioncontroller:id/permission_deny_button' }], [{ text: 'Not now' }, { text: 'contacts' }]] },
  { name: 'welcome', when: [[{ resourceId: id('eula_accept') }], [{ text: 'Agree and continue' }]] },
  { name: 'phone_entry', when: [[{ resourceId: id('registration_cc') }, { resourceId: id('registration_phone') }]] },
  { name: 'pin_entry', when: [[{ text: 'Two-step verification' }, { text: 'PIN' }], [{ resourceId: id('verify_pin_input') }]] },
  { name: 'code_entry', when: [[{ resourceId: id('verify_sms_code_input') }], [{ text: 'Verifying your number' }], [{ text: 'Enter 6-digit code' }]] },
  { name: 'restore_backup', when: [[{ text: 'Restore backup' }, { text: 'Skip' }], [{ resourceId: id('perform_restore') }]] },
  { name: 'profile', when: [[{ resourceId: id('registration_name') }], [{ text: 'Business name' }, { text: 'Next' }]] },
  { name: 'business_details', when: [[{ text: 'Business category' }], [{ text: 'Business type' }]] },
  { name: 'pairing_entry', when: [[{ text: 'Enter code' }, { resourceId: id('enter_code_boxes') }], [{ text: 'Enter code shown on' }]] },
  { name: 'link_scanner', when: [[{ text: 'Link with phone number instead' }], [{ text: 'Scan QR code' }]] },
  { name: 'linked_devices', when: [[{ text: 'Linked devices' }, { text: 'Link a device' }]] },
  { name: 'menu', when: [[{ text: 'Linked devices' }, { text: 'Settings' }]] },
  { name: 'home', when: [[{ contentDesc: 'More options' }, { text: 'Chats' }], [{ resourceId: id('menuitem_overflow') }]] },
];

/** The controls the automation acts on. Same caveat as above. */
export const CONTROLS = {
  agree: { resourceId: id('eula_accept') },
  agreeText: { text: 'Agree and continue' },
  countryCode: { resourceId: id('registration_cc') },
  phoneNumber: { resourceId: id('registration_phone') },
  next: { resourceId: id('registration_submit') },
  nextText: { text: 'Next' },
  dialogOk: { resourceId: 'android:id/button1' },
  permissionDeny: { resourceId: 'com.android.permissioncontroller:id/permission_deny_button' },
  notNow: { text: 'Not now' },
  codeInput: { resourceId: id('verify_sms_code_input') },
  pinInput: { resourceId: id('verify_pin_input') },
  skip: { text: 'Skip' },
  businessName: { resourceId: id('registration_name') },
  moreOptions: { contentDesc: 'More options' },
  linkedDevices: { text: 'Linked devices' },
  linkDevice: { text: 'Link a device' },
  linkWithNumber: { text: 'Link with phone number instead' },
  resendSms: { text: 'Resend SMS' },
};

function partMatches(node, part) {
  if (part.resourceId !== undefined) return node.resourceId === part.resourceId;
  if (part.text !== undefined) return node.text.toLowerCase().includes(part.text.toLowerCase());
  if (part.contentDesc !== undefined) return node.contentDesc.toLowerCase().includes(part.contentDesc.toLowerCase());
  return false;
}

/** The name of the screen these nodes show, or 'unknown'. */
export function classify(nodes) {
  if (!Array.isArray(nodes) || nodes.length === 0) return 'unknown';
  for (const screen of SCREENS) {
    if (screen.when.some((parts) => parts.every((part) => nodes.some((node) => partMatches(node, part))))) return screen.name;
  }
  return 'unknown';
}

/** Is a control on this screen? Used before every tap: a missing control means the screen is not what we think. */
export function hasControl(nodes, selector) {
  return Array.isArray(nodes) && nodes.some((node) => partMatches(node, selector) && node.clickable !== false);
}

// ITU-T E.164 country calling codes, longest first when matched. A number whose code is not here goes to a person.
const CALLING_CODES = (
  '1 7 20 27 30 31 32 33 34 36 39 40 41 43 44 45 46 47 48 49 51 52 53 54 55 56 57 58 60 61 62 63 64 65 66 81 82 84 86 90 91 92 93 94 95 98 '
  + '211 212 213 216 218 220 221 222 223 224 225 226 227 228 229 230 231 232 233 234 235 236 237 238 239 240 241 242 243 244 245 246 248 249 '
  + '250 251 252 253 254 255 256 257 258 260 261 262 263 264 265 266 267 268 269 290 291 297 298 299 350 351 352 353 354 355 356 357 358 359 '
  + '370 371 372 373 374 375 376 377 378 380 381 382 383 385 386 387 389 420 421 423 500 501 502 503 504 505 506 507 508 509 590 591 592 593 '
  + '594 595 596 597 598 599 670 672 673 674 675 676 677 678 679 680 681 682 683 685 686 687 688 689 690 691 692 850 852 853 855 856 880 886 '
  + '960 961 962 963 964 965 966 967 968 970 971 972 973 974 975 976 977 992 993 994 995 996 998'
).split(' ').filter(Boolean).sort((a, b) => b.length - a.length);

/** '+966551234567' → { countryCode: '966', national: '551234567' }, or null for an unknown code. */
export function splitE164(phone) {
  const digits = /^\+([1-9]\d{7,14})$/.exec(phone ?? '')?.[1];
  if (!digits) return null;
  const code = CALLING_CODES.find((candidate) => digits.startsWith(candidate));
  if (!code || digits.length - code.length < 4) return null;
  return { countryCode: code, national: digits.slice(code.length) };
}
