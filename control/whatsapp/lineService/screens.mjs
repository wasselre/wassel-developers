// The WhatsApp Business screens the automation knows, and the controls it uses on each.
//
// RECORDED 2026-11-30 (board step G3) on a real DuoPlus cloud phone (Android 15, English): the screens marked
// `recorded: true` and the controls marked RECORDED below come from DuoPlus get_ui_state answers, saved without
// personal data in `fixtures/recorded/` (WhatsApp Business 2.26.45.80 and the older build that phone had before).
// The start screens were reached through WhatsApp's own "Add account", so no number was registered.
//
// RECORDED 2026-12-06 (runs 4–6, fresh WhatsApp Business 2.26.45.80, a real Saudi number): every screen from the second
// notification prompt and the verification-method sheet to the profile set-up, the Tools tab, the camera prompt,
// "Logging in…" and the device name (fixtures/recorded/*, made by fixtures/tools/import-recordings.mjs).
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
  // Recorded 6 Dec 2026 (run 5, after switching between missed call, SMS and voice call within minutes): "Login not
  // available right now / For security reasons, we can't log you in right now", one button "Contact Us". The robot
  // stops, never retries and never taps Contact Us; a person decides what happens to the number.
  { name: 'login_blocked', recorded: true, when: [[{ resourceId: id('custom_registration_block_screen_body') }], [{ text: 'Login not available right now' }]] },
  // Recorded twice: the hard stop ("This version of WhatsApp Business became out of date", DOWNLOAD) and the
  // warning dialog ("This version of WhatsApp needs to be updated in 2 …", Cancel / Update). Both go to a person:
  // an app that expires in days would take the client's line down with it.
  {
    name: 'update_required',
    recorded: true,
    when: [[{ resourceId: id('software_too_old_title') }], [{ text: 'update WhatsApp' }], [{ text: 'out of date' }], [{ text: 'needs to be updated' }], [{ text: 'Update required' }]],
  },
  // Recorded 6 Dec 2026: the "Choose how to verify" sheet (Missed call / Receive SMS / Voice call, Continue). It must
  // come before `too_many_attempts`: once SMS was used, its row reads "Try again in 24 hours", which is not a refusal
  // of the whole number (run 5's recording was misread as too_many_attempts).
  { name: 'verify_method', recorded: true, when: [[{ resourceId: id('request_otp_code_bottom_sheet_title') }], [{ text: 'Choose how to verify' }]] },
  // Recorded 6 Dec 2026: "Couldn't send an SMS to your number" (OK / Try another way). The robot never switches method.
  { name: 'sms_failed', recorded: true, when: [[{ text: "Couldn't send an SMS" }], [{ text: 'Couldn’t send an SMS' }]] },
  // Recorded 16 Dec 2026 (robot test B run 4, after Continue): "You recently connected — Please wait 22 hours, 42 minutes
  // before trying again, or verify another way." [OK] [Try another way] (android:id/button2 and button1). The number is
  // rate-limited for SMS; the Arabic words are WhatsApp's usual ones (not recorded).
  { name: 'wait_limit', recorded: true, when: [[{ text: 'You recently connected' }], [{ text: 'Please wait' }, { text: 'before trying again' }],
    [{ text: 'اتصلت مؤخر' }], [{ text: 'يرجى الانتظار' }, { resourceId: 'android:id/button1' }], [{ text: 'يُرجى الانتظار' }, { resourceId: 'android:id/button1' }]] },
  { name: 'too_many_attempts', when: [[{ text: 'too many times' }], [{ text: 'Try again in' }], [{ text: 'wait before requesting' }]] },
  { name: 'code_wrong', when: [[{ text: 'code you entered is incorrect' }], [{ text: 'Wrong code' }], [{ text: 'invalid code' }]] },
  { name: 'code_expired', when: [[{ text: 'code has expired' }], [{ text: 'code expired' }]] },
  { name: 'pin_wrong', when: [[{ text: 'Wrong PIN' }], [{ text: 'PIN is incorrect' }]] },
  // Recorded 6 Dec 2026: "Is this the correct number?" with Edit / Yes (android:id/button1).
  { name: 'confirm_number', recorded: true, when: [[{ text: 'Is this OK' }, { resourceId: 'android:id/button1' }], [{ text: 'correct number' }, { resourceId: 'android:id/button1' }]] },
  // Recorded 6 Dec 2026 on a fresh install, right after Agree: Android 15 asks "Allow WhatsApp Business to send you
  // notifications?" (ALLOW / DON'T ALLOW). The robot denies it; the line runs through the gateway, not notifications.
  // The second time Android asks, DON'T ALLOW has another id (`permission_deny_and_dont_ask_again_button`, run 4).
  {
    name: 'permission_prompt',
    recorded: true,
    when: [
      [{ resourceId: 'com.android.permissioncontroller:id/permission_deny_button' }],
      [{ resourceId: 'com.android.permissioncontroller:id/permission_deny_and_dont_ask_again_button' }],
      [{ text: 'Not now' }, { text: 'contacts' }],
    ],
  },
  // Recorded 6 Dec 2026 (run 5) after Next: "Allow access … to verify automatically with a missed call" (Continue /
  // Verify another way). The robot never grants call permissions: it picks SMS through "Verify another way".
  { name: 'missed_call_offer', recorded: true, when: [[{ contentDesc: 'registering with a missed call' }], [{ text: 'verify automatically with a missed call' }]] },
  // Recorded 6 Dec 2026 (run 6) right after the code: "Allow access" to Contacts and Media (Continue / Skip). Skipped.
  { name: 'allow_access', recorded: true, when: [[{ text: 'Allow access' }, { text: 'Contacts' }], [{ contentDesc: 'permissions' }, { resourceId: id('secondary_button') }]] },
  // After sign-up WhatsApp offers Google storage backup; the phone has no Google account for it, so: NOT NOW.
  { name: 'backup_setup', recorded: true, when: [[{ resourceId: id('gdrive_new_user_setup_not_now_btn') }], [{ text: 'Back up your messages and media' }]] },
  // Recorded through "Add account" (title "Add an account"); a fresh install shows the same button.
  { name: 'welcome', recorded: true, when: [[{ resourceId: id('eula_accept') }], [{ text: 'Agree and continue' }]] },
  // The country code box came prefilled "Saudi Arabia, plus 966" behind the Saudi proxy and SIM.
  { name: 'phone_entry', recorded: true, when: [[{ resourceId: id('registration_cc') }, { resourceId: id('registration_phone') }]] },
  { name: 'pin_entry', when: [[{ text: 'Two-step verification' }, { text: 'PIN' }], [{ resourceId: id('verify_pin_input') }]] },
  // Recorded 6 Dec 2026 (run 6): the code box `verify_sms_code_input`. A number that had WhatsApp on another phone
  // is asked for the code WhatsApp sent there ("Use your other phone to confirm moving WhatsApp…").
  // Recorded 16 Dec 2026 (robot test B run 3): BEFORE the SMS is sent, WhatsApp now asks "Verifying your number — We'll
  // send you a 6-digit code by SMS to … [Continue] [Verify another way]". Its headline is the code screen's, so it must
  // come first: the SMS goes out only after Continue (run 3 waited for a code that was never sent).
  { name: 'sms_send_offer', recorded: true, when: [[{ text: "We'll send you a 6-digit code" }, { resourceId: id('primary_button') }], [{ text: 'We’ll send you a 6-digit code' }, { resourceId: id('primary_button') }],
    // Any language (Arabic included): the same four ids. The missed-call and allow-access screens carry the same ids
    // plus a list of permissions (bullet_title), so a screen with that list is never this one (unless below).
    [{ resourceId: id('headline') }, { resourceId: id('description') }, { resourceId: id('primary_button') }, { resourceId: id('secondary_button') }]],
    unless: [{ resourceId: id('bullet_title') }, { resourceId: id('verify_sms_code_input') }] },
  // The title "Verifying your number" alone is NOT enough (16 Dec 2026, run 3: the pre-SMS screen has it too): the code
  // box, or WhatsApp's own words for a code already sent ("waiting to automatically detect the 6-digit code sent…", run 2).
  { name: 'code_entry', recorded: true, when: [[{ resourceId: id('verify_sms_code_input') }], [{ text: 'Enter 6-digit code' }], [{ text: 'Waiting to automatically detect' }], [{ text: '6-digit code sent' }]],
    unless: [{ resourceId: id('primary_button') }] },
  // Recorded 6 Dec 2026 (run 6): "Restore a backup" (Cancel / Continue), WhatsApp's own pop-up. Cancel.
  { name: 'restore_backup', recorded: true, when: [[{ text: 'Restore backup' }, { text: 'Skip' }], [{ resourceId: id('perform_restore') }], [{ resourceId: id('permission_title') }, { text: 'Restore a backup' }]] },
  // Recorded 6 Dec 2026 (run 6): the business profile screens are drawn with Jetpack Compose, so their ids have no
  // package prefix (`biz_name_field`, `next_button`, `skip_button`, `done_button`) and most rows are bare Views.
  { name: 'profile', recorded: true, when: [[{ resourceId: id('registration_name') }], [{ resourceId: 'biz_name_field' }], [{ text: 'Business name' }, { text: 'Next' }]] },
  { name: 'business_details', recorded: true, when: [[{ text: 'Business category' }], [{ text: 'Business type' }], [{ contentDesc: 'Other business' }]] },
  { name: 'business_hours', recorded: true, when: [[{ text: 'Add your business hours' }]] },
  { name: 'select_hours', recorded: true, when: [[{ text: 'Select hours' }, { text: 'Open 24 hours' }]] },
  { name: 'profile_picture', recorded: true, when: [[{ text: 'Add a profile picture' }]] },
  { name: 'find_you', recorded: true, when: [[{ text: 'More ways to find you' }]] },
  { name: 'description', recorded: true, when: [[{ text: 'Add a business description' }], [{ resourceId: 'description_field' }]] },
  { name: 'profile_preview', recorded: true, when: [[{ text: 'Preview your profile' }], [{ resourceId: 'done_button' }]] },
  { name: 'email', recorded: true, when: [[{ resourceId: id('register_email_skip') }]] },
  { name: 'catalogue', recorded: true, when: [[{ resourceId: id('onboarding_decline_button') }], [{ text: 'Create a catalogue' }]] },
  // Recorded 6 Dec 2026 while linking: the progress pop-up after the pairing code, then the optional device name.
  { name: 'logging_in', recorded: true, when: [[{ resourceId: id('progress_dialog_message'), text: 'Logging in' }]] },
  { name: 'device_name', recorded: true, when: [[{ resourceId: id('save_device_name_btn') }]] },
  // "Enter code": eight separate boxes described "Enter 8-character code, 1 of 8" … "8 of 8", with no resource id.
  { name: 'pairing_entry', recorded: true, when: [[{ resourceId: id('enter_code_description') }], [{ contentDesc: 'Enter 8-character code' }]] },
  // Recorded 6 Dec 2026: the camera permission WhatsApp asks for when the scanner's OK is tapped (Not now / Continue).
  // Not now goes back to Linked devices. It must come before `link_scanner` and `linked_devices`.
  { name: 'camera_permission', recorded: true, when: [[{ text: 'To link a device' }, { resourceId: id('cancel') }]] },
  { name: 'link_scanner', recorded: true, when: [[{ resourceId: id('bottom_banner') }, { text: 'Link with phone number instead' }], [{ text: 'Scan QR code' }]] },
  // "LINK A DEVICE" before the update, "Link a device" after it; the same id both times.
  { name: 'linked_devices', recorded: true, when: [[{ resourceId: id('link_device_button') }], [{ text: 'Linked devices' }, { text: 'Link a device' }]] },
  // Settings also lists "Linked devices" and is titled "Settings", so it must come before the menu.
  { name: 'settings', recorded: true, when: [[{ resourceId: id('settings_linked_devices_row') }]] },
  // The ⋮ menu: "Settings" is a text row before 2.26.45.80 and a [Settings] button (menuitem_settings) from it.
  { name: 'menu', recorded: true, when: [[{ text: 'Linked devices' }, { text: 'Settings' }], [{ text: 'Linked devices' }, { resourceId: id('menuitem_settings') }]] },
  // The Chats tab: the ⋮ button and the New chat button.
  { name: 'home', recorded: true, when: [[{ resourceId: id('menuitem_overflow') }, { resourceId: id('fab') }]] },
  // Recorded 6 Dec 2026: after the catalogue offer WhatsApp opens the Tools tab (no New chat button). The robot treats
  // it as home and taps the Chats tab.
  { name: 'tools_tab', recorded: true, when: [[{ resourceId: id('business_settings_catalog_stub') }], [{ resourceId: id('business_tools_meta_one') }]] },
];

/** The controls the automation acts on. RECORDED ones were seen on the phone; the rest are ASSUMED. */
export const CONTROLS = {
  agree: { resourceId: id('eula_accept') }, // RECORDED
  agreeText: { text: 'Agree and continue' }, // RECORDED (all capitals before 2.26.45.80)
  countryCode: { resourceId: id('registration_cc') }, // RECORDED
  phoneNumber: { resourceId: id('registration_phone') }, // RECORDED
  next: { resourceId: id('registration_submit') }, // RECORDED: the clickable frame around the Next button
  nextText: { text: 'Next' }, // RECORDED: the button itself (id button_view)
  dialogOk: { resourceId: 'android:id/button1' }, // RECORDED on WhatsApp's own dialogs (Update, "Yes" on the number check)
  permissionDeny: { resourceId: 'com.android.permissioncontroller:id/permission_deny_button' }, // RECORDED (DON'T ALLOW)
  permissionDenyAgain: { resourceId: 'com.android.permissioncontroller:id/permission_deny_and_dont_ask_again_button' }, // RECORDED (run 4)
  notNow: { text: 'Not now' },
  backupNotNow: { resourceId: id('gdrive_new_user_setup_not_now_btn') }, // RECORDED
  verifyAnotherWay: { resourceId: id('secondary_button'), text: 'Verify another way' }, // RECORDED (missed-call offer)
  smsMethod: { text: 'Receive SMS' }, // RECORDED: a row label; DuoPlus taps the row it sits in (run 5)
  methodContinue: { resourceId: id('continue_button') }, // RECORDED
  keepWaiting: { resourceId: 'android:id/aerr_wait' }, // ASSUMED: Android's own "isn't responding" pop-up, "Wait"
  closeCrashed: { resourceId: 'android:id/aerr_close' }, // ASSUMED: Android's own "keeps stopping" pop-up, "Close app"
  dialogEdit: { resourceId: 'android:id/button2' }, // RECORDED: "Edit" on "Is this the correct number?"
  confirmedNumber: { resourceId: id('confirm_phone_number_text_view') }, // RECORDED: the number on that screen
  sendSms: { resourceId: id('primary_button') }, // RECORDED 16 Dec 2026: "We'll send you a 6-digit code by SMS"
  smsTryAnotherWay: { resourceId: 'android:id/button1' }, // RECORDED (sms-failed, wait_limit: "Try another way", any language); only with the call fallback
  sendOtherWay: { resourceId: id('secondary_button') }, // RECORDED 16 Dec 2026, same screen
  codeInput: { resourceId: id('verify_sms_code_input') }, // RECORDED
  codeHelp: { resourceId: id('fallback_methods_entry_button') }, // RECORDED: "Didn't receive code?"
  otherPhoneCode: { resourceId: id('verify_wa_old_content_title') }, // RECORDED: the code was sent to WhatsApp on another phone
  pinInput: { resourceId: id('verify_pin_input') },
  skip: { text: 'Skip' },
  permissionsSkip: { resourceId: id('secondary_button'), text: 'Skip' }, // RECORDED ("Allow access" contacts and media)
  restoreCancel: { resourceId: id('cancel'), text: 'Cancel' }, // RECORDED ("Restore a backup")
  businessName: { resourceId: id('registration_name') },
  businessNameField: { resourceId: 'biz_name_field' }, // RECORDED (no package prefix)
  profileNext: { resourceId: 'next_button' }, // RECORDED (no package prefix)
  categoryOther: { contentDesc: 'Other business' }, // RECORDED: a CheckBox
  profileSkip: { resourceId: 'skip_button' }, // RECORDED: picture, "More ways to find you", description
  profileDone: { resourceId: 'done_button' }, // RECORDED: profile preview
  emailSkip: { resourceId: id('register_email_skip') }, // RECORDED
  catalogueNotNow: { resourceId: id('onboarding_decline_button') }, // RECORDED
  chatsTab: { contentDesc: 'Chats' }, // RECORDED: the bottom bar's Chats tab
  moreOptions: { resourceId: id('menuitem_overflow') }, // RECORDED (content description "More options")
  linkedDevices: { text: 'Linked devices' }, // RECORDED label; see the pop-up menu limit above
  // RECORDED: the ⋮ menu row (TextView, id `title`, in both builds). Tapped by position only (`device.tapAt`),
  // matched exactly on both fields in the uiautomator dump.
  linkedDevicesRow: { text: 'Linked devices', resourceId: id('title') },
  settingsLinkedDevices: { resourceId: id('settings_linked_devices_row') }, // RECORDED
  linkDevice: { resourceId: id('link_device_button') }, // RECORDED
  scannerOk: { resourceId: id('ok') }, // RECORDED: the hint over the camera; tapping it asks for the camera, so it is avoided
  linkWithNumber: { resourceId: id('bottom_banner') }, // RECORDED: "Link with phone number instead"
  cameraNotNow: { resourceId: id('cancel'), text: 'Not now' }, // RECORDED: back to Linked devices
  pairingFirstBox: { contentDesc: 'Enter 8-character code, 1 of 8' }, // RECORDED
  saveDeviceName: { resourceId: id('save_device_name_btn') }, // RECORDED: the name is optional
  resendSms: { text: 'Resend SMS' },
  wrongNumber: { contentDesc: 'Wrong number?' }, // RECORDED 16 Dec 2026 on the send screen; seen in a picture of the code screen. Not used (replay/README.md)
};

/** A part or selector matches a node when every field it names matches (resource id exact, texts as substrings). */
function partMatches(node, part) {
  let named = false;
  if (part.resourceId !== undefined) { named = true; if (node.resourceId !== part.resourceId) return false; }
  if (part.text !== undefined) { named = true; if (!node.text.toLowerCase().includes(part.text.toLowerCase())) return false; }
  if (part.contentDesc !== undefined) { named = true; if (!node.contentDesc.toLowerCase().includes(part.contentDesc.toLowerCase())) return false; }
  return named;
}

/** Whether any node matches this selector, clickable or not (a row label the robot taps by its text). */
export function hasNode(nodes, selector) {
  return Array.isArray(nodes) && nodes.some((node) => partMatches(node, selector));
}

/** The name of the screen these nodes show, or 'unknown'. */
export function classify(nodes) {
  if (!Array.isArray(nodes) || nodes.length === 0) return 'unknown';
  for (const screen of SCREENS) {
    if (Array.isArray(screen.unless) && screen.unless.some((part) => nodes.some((node) => partMatches(node, part)))) continue;
    if (screen.when.some((parts) => parts.every((part) => nodes.some((node) => partMatches(node, part))))) return screen.name;
  }
  return 'unknown';
}

/** Is a control on this screen? Used before every tap: a missing control means the screen is not what we think. */
export function hasControl(nodes, selector) {
  return Array.isArray(nodes) && nodes.some((node) => partMatches(node, selector) && node.clickable !== false);
}

/**
 * The words a text box must show (label, description or id) to take a value the robot holds, English and Arabic. A box
 * that does not say what it wants is not typed into: a business name in an e-mail box is a wrong answer (review 17).
 */
const BOX_WORDS = {
  country_code: /country|\bcc\b|calling code|رمز البلد|رمز الدولة|الدولة|البلد/u,
  phone_number: /phone|mobile|number|رقم|هاتف|جوال|الجوال/u,
  code: /code|digit|otp|verif|رمز|كود|التحقق/u,
  pin: /\bpin\b|digit|code|رمز|الرقم السري/u,
  business_name: /name|business|اسم|النشاط/u,
  pairing_code: /code|pair|link|رمز|ربط/u,
};
export function boxFits(node, value) {
  if (!/EditText/.test(node?.className ?? '')) return false;
  if (value === undefined) return true;
  const words = [node.text, node.contentDesc, node.hint, String(node.resourceId ?? '').replace(/^.*:id\//, '').replace(/_/g, ' ')]
    .filter(Boolean).join(' ').toLowerCase();
  // "Country code" says code too: a box for the number never takes a secret or a name.
  if (['code', 'pin', 'pairing_code', 'business_name'].includes(value) && BOX_WORDS.country_code.test(words)) return false;
  return BOX_WORDS[value]?.test(words) ?? false;
}

/** Is every control this selector matches a text box for `value` (and is there one)? Typing taps it first, so nothing else may be. */
export function isTextBox(nodes, selector, value) {
  const hits = Array.isArray(nodes) && selector && !selector.byPosition ? nodes.filter((node) => partMatches(node, selector)) : [];
  return hits.length > 0 && hits.every((node) => boxFits(node, value));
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
