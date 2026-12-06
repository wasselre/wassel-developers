// The WhatsApp Business screens the automation knows, and the controls it uses on each.
//
// RECORDED 2026-11-30 (board step G3) on a real DuoPlus cloud phone (Android 15, English): the screens marked
// `recorded: true` and the controls marked RECORDED below come from DuoPlus get_ui_state answers, saved without
// personal data in `fixtures/recorded/` (WhatsApp Business 2.26.45.80 and the older build that phone had before).
// The start screens were reached through WhatsApp's own "Add account", so no number was registered.
//
// ASSUMED — confirm with a recording: every screen without `recorded: true` and every control without RECORDED.
// They need a number that receives the SMS code (the code, PIN, Restore backup, profile and business screens),
// a fresh install (the notification permission prompt), or a refusal WhatsApp only shows to some numbers
// (banned, too many attempts). The phone's locale is set to English when the proxy is initialized
// (`initProxy` `locale.language`), so English labels are what the screen shows. An unknown screen is never
// tapped blindly: the order goes to a Wassel person ("needs help").
//
// DuoPlus limit found while recording: CLICK_ELEMENT on a row of a pop-up menu (WhatsApp's ⋮ menu) taps the
// middle of the menu, whichever row is named, by text, resource id or element_order, and get_ui_state gives no
// bounds. The menu rows are listed without [clickable], so `hasControl` refuses them and they are never tapped
// by element. Instead the runner taps the "Linked devices" row by its position (`device.tapAt`): the device reads
// the row's real bounds from a uiautomator dump and sends CLICK_COORDINATE, which was exact when recorded. A dump
// that does not show exactly that row hands the order to a person at screen `menu`.

export const WA_BUSINESS = 'com.whatsapp.w4b';
const id = (name) => `${WA_BUSINESS}:id/${name}`;

/**
 * Each screen: `when` is a list of alternatives; one alternative matches when all its parts match a node.
 * A part is { resourceId } (exact), { text } (case-insensitive substring), or { contentDesc } (substring).
 * Order matters: the first screen that matches wins, so dialogs and refusals come before the screens behind them.
 * DuoPlus cuts long texts to about 50 characters ("…became out of da..."), so a text part should be an early phrase.
 */
export const SCREENS = [
  { name: 'banned', when: [[{ text: 'not allowed to use WhatsApp' }], [{ text: 'This account can no longer use WhatsApp' }], [{ text: 'is banned' }]] },
  // Recorded twice: the hard stop ("This version of WhatsApp Business became out of date", DOWNLOAD) and the
  // warning dialog ("This version of WhatsApp needs to be updated in 2 …", Cancel / Update). Both go to a person:
  // an app that expires in days would take the client's line down with it.
  {
    name: 'update_required',
    recorded: true,
    when: [[{ resourceId: id('software_too_old_title') }], [{ text: 'update WhatsApp' }], [{ text: 'out of date' }], [{ text: 'needs to be updated' }], [{ text: 'Update required' }]],
  },
  { name: 'too_many_attempts', when: [[{ text: 'too many times' }], [{ text: 'Try again in' }], [{ text: 'wait before requesting' }]] },
  { name: 'code_wrong', when: [[{ text: 'code you entered is incorrect' }], [{ text: 'Wrong code' }], [{ text: 'invalid code' }]] },
  { name: 'code_expired', when: [[{ text: 'code has expired' }], [{ text: 'code expired' }]] },
  { name: 'pin_wrong', when: [[{ text: 'Wrong PIN' }], [{ text: 'PIN is incorrect' }]] },
  { name: 'confirm_number', when: [[{ text: 'Is this OK' }, { resourceId: 'android:id/button1' }], [{ text: 'correct number' }, { resourceId: 'android:id/button1' }]] },
  // Recorded 6 Dec 2026 on a fresh install, right after Agree: Android 15 asks "Allow WhatsApp Business to send you
  // notifications?" (ALLOW / DON'T ALLOW). The robot denies it; the line runs through the gateway, not notifications.
  { name: 'permission_prompt', recorded: true, when: [[{ resourceId: 'com.android.permissioncontroller:id/permission_deny_button' }], [{ text: 'Not now' }, { text: 'contacts' }]] },
  // After sign-up WhatsApp offers Google storage backup; the phone has no Google account for it, so: NOT NOW.
  { name: 'backup_setup', recorded: true, when: [[{ resourceId: id('gdrive_new_user_setup_not_now_btn') }], [{ text: 'Back up your messages and media' }]] },
  // Recorded through "Add account" (title "Add an account"); a fresh install shows the same button.
  { name: 'welcome', recorded: true, when: [[{ resourceId: id('eula_accept') }], [{ text: 'Agree and continue' }]] },
  // The country code box came prefilled "Saudi Arabia, plus 966" behind the Saudi proxy and SIM.
  { name: 'phone_entry', recorded: true, when: [[{ resourceId: id('registration_cc') }, { resourceId: id('registration_phone') }]] },
  { name: 'pin_entry', when: [[{ text: 'Two-step verification' }, { text: 'PIN' }], [{ resourceId: id('verify_pin_input') }]] },
  { name: 'code_entry', when: [[{ resourceId: id('verify_sms_code_input') }], [{ text: 'Verifying your number' }], [{ text: 'Enter 6-digit code' }]] },
  { name: 'restore_backup', when: [[{ text: 'Restore backup' }, { text: 'Skip' }], [{ resourceId: id('perform_restore') }]] },
  { name: 'profile', when: [[{ resourceId: id('registration_name') }], [{ text: 'Business name' }, { text: 'Next' }]] },
  { name: 'business_details', when: [[{ text: 'Business category' }], [{ text: 'Business type' }]] },
  // "Enter code": eight separate boxes described "Enter 8-character code, 1 of 8" … "8 of 8", with no resource id.
  { name: 'pairing_entry', recorded: true, when: [[{ resourceId: id('enter_code_description') }], [{ contentDesc: 'Enter 8-character code' }]] },
  { name: 'link_scanner', recorded: true, when: [[{ resourceId: id('bottom_banner') }, { text: 'Link with phone number instead' }], [{ text: 'Scan QR code' }]] },
  // "LINK A DEVICE" before the update, "Link a device" after it; the same id both times.
  { name: 'linked_devices', recorded: true, when: [[{ resourceId: id('link_device_button') }], [{ text: 'Linked devices' }, { text: 'Link a device' }]] },
  // Settings also lists "Linked devices" and is titled "Settings", so it must come before the menu.
  { name: 'settings', recorded: true, when: [[{ resourceId: id('settings_linked_devices_row') }]] },
  // The ⋮ menu: "Settings" is a text row before 2.26.45.80 and a [Settings] button (menuitem_settings) from it.
  { name: 'menu', recorded: true, when: [[{ text: 'Linked devices' }, { text: 'Settings' }], [{ text: 'Linked devices' }, { resourceId: id('menuitem_settings') }]] },
  // The Chats tab: the ⋮ button and the New chat button.
  { name: 'home', recorded: true, when: [[{ resourceId: id('menuitem_overflow') }, { resourceId: id('fab') }]] },
];

/** The controls the automation acts on. RECORDED ones were seen on the phone; the rest are ASSUMED. */
export const CONTROLS = {
  agree: { resourceId: id('eula_accept') }, // RECORDED
  agreeText: { text: 'Agree and continue' }, // RECORDED (all capitals before 2.26.45.80)
  countryCode: { resourceId: id('registration_cc') }, // RECORDED
  phoneNumber: { resourceId: id('registration_phone') }, // RECORDED
  next: { resourceId: id('registration_submit') }, // RECORDED: the clickable frame around the Next button
  nextText: { text: 'Next' }, // RECORDED: the button itself (id button_view)
  dialogOk: { resourceId: 'android:id/button1' }, // RECORDED on WhatsApp's own dialogs (Update); ASSUMED on the number check
  permissionDeny: { resourceId: 'com.android.permissioncontroller:id/permission_deny_button' }, // RECORDED (DON'T ALLOW)
  notNow: { text: 'Not now' },
  backupNotNow: { resourceId: id('gdrive_new_user_setup_not_now_btn') }, // RECORDED
  codeInput: { resourceId: id('verify_sms_code_input') },
  pinInput: { resourceId: id('verify_pin_input') },
  skip: { text: 'Skip' },
  businessName: { resourceId: id('registration_name') },
  moreOptions: { resourceId: id('menuitem_overflow') }, // RECORDED (content description "More options")
  linkedDevices: { text: 'Linked devices' }, // RECORDED label; see the pop-up menu limit above
  // RECORDED: the ⋮ menu row (TextView, id `title`, in both builds). Tapped by position only (`device.tapAt`),
  // matched exactly on both fields in the uiautomator dump.
  linkedDevicesRow: { text: 'Linked devices', resourceId: id('title') },
  settingsLinkedDevices: { resourceId: id('settings_linked_devices_row') }, // RECORDED
  linkDevice: { resourceId: id('link_device_button') }, // RECORDED
  scannerOk: { resourceId: id('ok') }, // RECORDED: the hint over the camera; tapped before the link below
  linkWithNumber: { resourceId: id('bottom_banner') }, // RECORDED: "Link with phone number instead"
  pairingFirstBox: { contentDesc: 'Enter 8-character code, 1 of 8' }, // RECORDED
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
