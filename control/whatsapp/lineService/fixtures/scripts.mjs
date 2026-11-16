// SYNTHETIC SCRIPTS, NOT RECORDED FROM A DEVICE. They replay the WhatsApp Business screens as screens.mjs
// expects them (ASSUMED — confirm with DuoPlus). Once the owner creates a DuoPlus account, recordings of a real
// phone (get_ui_state answers saved per step) replace these and the selector table is corrected to match.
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
  confirm: { nodes: [t('You entered the phone number: +966 55 123 4567. Is this OK, or would you like to edit the number?'), { resourceId: 'android:id/button1', text: 'OK' }, { resourceId: 'android:id/button2', text: 'Edit' }], on: { 'tap:android:id/button1': 'code_entry' } },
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
  business: { nodes: [t('Business category'), t('Next')], on: { 'tap:Next': 'home' } },
  home: { nodes: [t('WhatsApp Business'), t('Chats'), { contentDesc: 'More options' }], on: { 'tap:More options': 'menu' } },
  menu: { nodes: [t('New group'), t('Linked devices'), t('Settings')], on: { 'tap:Linked devices': 'linked_empty' } },
  linked_empty: { nodes: [t('Linked devices'), t('Link a device'), t('Use WhatsApp on Web, Desktop, or other devices.')], on: { 'tap:Link a device': 'scanner' } },
  scanner: { nodes: [t('Scan QR code'), t('Link with phone number instead')], on: { 'tap:Link with phone number instead': 'pairing' } },
  pairing: { nodes: [t('Enter code shown on the other device'), t('Enter code'), r('enter_code_boxes')], on: { 'type=ABCD1234': 'pairing_wait' } },
  pairing_wait: { nodes: [t('Enter code'), r('enter_code_boxes'), t('Logging in…')], on: { wait: { to: 'linked_one', after: 1 } } },
  linked_one: { nodes: [t('Linked devices'), t('Link a device'), t('Device status'), t('Active now')], on: {} },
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
