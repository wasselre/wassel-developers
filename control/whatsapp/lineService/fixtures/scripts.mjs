// SYNTHETIC SCRIPTS, NOT RECORDED FROM A DEVICE. They replay a whole setup so the runner's steps can be tested.
// Screens recorded on a real DuoPlus phone (fixtures/recorded/, 2026-11-30) are mirrored here with their real
// resource ids: welcome, number, backup offer, home, Linked devices, the scanner and the pairing-code screen.
// The rest (number check, code, PIN, Restore backup, profile, business) are still guesses until a number that
// gets the SMS is recorded. The ⋮ menu's "Linked devices" row is tapped by position (`tapAt`), as on a real
// DuoPlus phone (see screens.mjs, test/recorded-screens.node.mjs and test/menu-position.node.mjs).
export const SYNTHETIC_LABEL = 'synthetic script, not recorded from a device';

const W = 'com.whatsapp.w4b:id/';
const t = (text, extra = {}) => ({ text, ...extra });
const r = (name, extra = {}) => ({ resourceId: `${W}${name}`, ...extra });

const screens = {
  launcher: { app: 'com.android.launcher3', nodes: [t('Phone'), t('Chrome')], on: { 'open:com.whatsapp.w4b': 'welcome' } },
  welcome: { nodes: [t('Welcome to WhatsApp Business'), r('eula_accept', { text: 'Agree and continue' })], on: { [`tap:${W}eula_accept`]: 'notifications' } },
  notifications: {
    app: 'com.google.android.permissioncontroller',
    nodes: [t('Allow WhatsApp Business to send you notifications?'), { resourceId: 'com.android.permissioncontroller:id/permission_deny_button', text: "Don't allow" }],
    on: { 'tap:com.android.permissioncontroller:id/permission_deny_button': 'phone_entry' },
  },
  phone_entry: {
    nodes: [t('Enter your phone number'), r('registration_cc'), r('registration_phone'), r('registration_submit', { text: 'Next' })],
    on: { [`tap:${W}registration_submit`]: 'confirm' },
  },
  confirm: { nodes: [t('Is this OK, or would you like to edit the number?'), r('confirm_phone_number_text_view', { text: '+966 5x xxx xxxx' }), { resourceId: 'android:id/button1', text: 'OK' }, { resourceId: 'android:id/button2', text: 'Edit' }], on: { 'tap:android:id/button1': 'code_entry' } },
  code_entry: {
    nodes: [t('Verifying your number'), r('verify_sms_code_input'), t('Resend SMS', { clickable: false })],
    on: { 'type=123456': 'verifying', 'type=000000': 'code_wrong', 'type=222222': 'pin_screen_after_code', 'type=333333': 'code_expired' },
  },
  verifying: { nodes: [t('Verifying your number'), r('verify_sms_code_input')], on: { wait: { to: 'restore', after: 2 } } },
  code_wrong: { nodes: [t('The code you entered is incorrect. Please try again.'), { resourceId: 'android:id/button1', text: 'OK' }], on: { 'tap:android:id/button1': 'code_entry_again' } },
  code_entry_again: { nodes: [t('Verifying your number'), r('verify_sms_code_input')], on: { 'type=123456': 'verifying' } },
  code_expired: { nodes: [t('This code has expired. Request a new one.'), t('Resend SMS')], on: { 'tap:Resend SMS': 'code_entry_new' } },
  code_entry_new: { nodes: [t('Verifying your number'), r('verify_sms_code_input'), t('Resend SMS', { clickable: false })], on: { 'type=123456': 'verifying' } },
  pin_screen_after_code: { nodes: [t('Two-step verification'), t('Enter your 6-digit PIN'), r('verify_pin_input')], on: { 'type=654321': 'restore', 'type=111111': 'pin_wrong' } },
  pin_wrong: { nodes: [t('Wrong PIN. Try again.'), { resourceId: 'android:id/button1', text: 'OK' }], on: { 'tap:android:id/button1': 'pin_screen_after_code' } },
  restore: { nodes: [t('Restore backup'), t('Skip'), t('Restore')], on: { 'tap:Skip': 'profile' } },
  profile: { nodes: [t('Profile info'), r('registration_name'), r('registration_submit', { text: 'Next' })], on: { [`tap:${W}registration_submit`]: 'business' } },
  business: { nodes: [t('Business category'), t('Next')], on: { 'tap:Next': 'backup' } },
  backup: {
    nodes: [t('Back up your messages and media'), r('gdrive_new_user_setup_btn', { text: 'DONE' }), r('gdrive_new_user_setup_not_now_btn', { text: 'NOT NOW' })],
    on: { [`tap:${W}gdrive_new_user_setup_not_now_btn`]: 'home' },
  },
  home: { nodes: [t('Chats'), r('menuitem_overflow', { contentDesc: 'More options' }), r('fab', { contentDesc: 'New chat' })], on: { [`tap:${W}menuitem_overflow`]: 'menu' } },
  menu: { nodes: [t('New group'), t('Linked devices'), t('Settings')], on: { 'tapAt:Linked devices': 'linked_empty' } },
  linked_empty: { nodes: [t('Linked devices'), r('link_device_button', { text: 'Link a device' }), t('Use WhatsApp on Web, Desktop, or other devices.')], on: { [`tap:${W}link_device_button`]: 'scanner' } },
  // As recorded on 6 Dec 2026: "Link with phone number instead" works while the hint is up; OK asks for the camera.
  scanner: { nodes: [t('Scan QR code'), r('ok', { text: 'OK' }), r('bottom_banner', { text: 'Link with phone number instead' })], on: { [`tap:${W}bottom_banner`]: 'pairing', [`tap:${W}ok`]: 'scanner_ready' } },
  scanner_ready: { nodes: [t('Scan QR code'), r('bottom_banner', { text: 'Link with phone number instead' })], on: { [`tap:${W}bottom_banner`]: 'pairing' } },
  pairing: {
    nodes: [t('Enter code'), r('enter_code_description', { text: 'To get your code: Go to WhatsApp on the web or on ...' }), { contentDesc: 'Enter 8-character code, 1 of 8' }, { contentDesc: 'Enter 8-character code, 2 of 8' }],
    on: { 'type=ABCD1234': 'pairing_wait' },
  },
  pairing_wait: { nodes: [t('Enter code'), r('enter_code_description'), t('Logging in…')], on: { wait: { to: 'linked_one', after: 1 } } },
  linked_one: { nodes: [t('Linked devices'), r('link_device_button', { text: 'Link a device' }), t('Device status'), t('Active now')], on: {} },
  banned: { nodes: [t('This account is not allowed to use WhatsApp due to spam.'), t('Support')], on: {} },
  update: { nodes: [t('This version of WhatsApp Business is out of date.'), t('Update')], on: {} },
  survey: { nodes: [t('Rate your experience'), t('Maybe later')], on: {} },
};

/** One phone that goes through every setup screen. */
export function setupScript(overrides = {}) {
  return { label: SYNTHETIC_LABEL, phoneId: 'SYN1', start: 'launcher', screens: { ...structuredClone(screens), ...overrides } };
}

/** The number is banned as soon as WhatsApp sees it. */
export function bannedScript() {
  return setupScript({ confirm: { ...structuredClone(screens.confirm), on: { 'tap:android:id/button1': 'banned' } } });
}

/** WhatsApp shows a screen the table does not know right after the number is confirmed. */
export function unexpectedScript() {
  return setupScript({ confirm: { ...structuredClone(screens.confirm), on: { 'tap:android:id/button1': 'survey' } } });
}

/** WhatsApp needs an update before it registers anything. */
export function updateScript() {
  return setupScript({ welcome: { ...structuredClone(screens.welcome), on: { [`tap:${W}eula_accept`]: 'update' } } });
}
