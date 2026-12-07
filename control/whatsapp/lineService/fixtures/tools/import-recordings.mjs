// Turns the 6 Dec 2026 recordings (D:\wassel-dammam\wa-line-recordings\recordings, made by rec.mjs with the robot's own
// device code) into fixtures without personal data. Run once by hand:
//   node control/whatsapp/lineService/fixtures/tools/import-recordings.mjs <recordings folder>
// Phone numbers are masked, Arabic names and addresses replaced, chat rows dropped. The test
// (test/recorded-screens.node.mjs) fails if a number, an email or Arabic text is left.
import { readFileSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const OUT = join(dirname(fileURLToPath(import.meta.url)), '..', 'recorded');
const SOURCE = process.argv[2];
if (!SOURCE) throw new Error('Give the recordings folder');

// recording file → [fixture name, screen, how it was reached, replacement for Arabic text]
const MAP = [
  ['10-run4-handover', 'permission.notifications-again', 'permission_prompt', 'run 4: Android asked again after a reboot; DON\'T ALLOW has the "don\'t ask again" id'],
  ['13-after-next', 'confirm-number', 'confirm_number', 'run 4: Next on the number screen'],
  ['30-run5-handover', 'missed-call-offer', 'missed_call_offer', 'run 5: Next, then the missed-call offer'],
  ['31-verify-another-way', 'verify-method', 'verify_method', 'run 5: "Verify another way" on the missed-call offer'],
  ['33-after-continue', 'sms-failed', 'sms_failed', 'run 5: Receive SMS, Continue'],
  ['34-try-another-way', 'verify-method.sms-used', 'verify_method', 'run 5: "Try another way" after the SMS failed; SMS reads "Try again in 24 hours"'],
  ['35-after-voice-call', 'login-blocked', 'login_blocked', 'run 5: voice call chosen after SMS and missed call, minutes apart'],
  ['50-run6-code-screen', 'code-entry.other-phone', 'code_entry', 'run 6: the number had WhatsApp on another phone; the code went there'],
  ['51-after-code', 'allow-access', 'allow_access', 'run 6: right after the code was accepted'],
  ['52-after-skip-permissions', 'restore-backup', 'restore_backup', 'run 6: Skip on "Allow access"'],
  ['53-after-restore-cancel', 'profile', 'profile', 'run 6: Cancel on "Restore a backup"', 'Test business'],
  ['54-after-profile-next', 'business-category', 'business_details', 'run 6: Next on the business name'],
  ['55-after-category', 'business-hours', 'business_hours', 'run 6: "Other business" and Next'],
  ['56-after-hours', 'select-hours', 'select_hours', 'run 6: Next on business hours'],
  ['57-after-select-hours', 'profile-picture', 'profile_picture', 'run 6: Next on select hours'],
  ['58-after-picture-skip', 'find-you', 'find_you', 'run 6: Skip on the profile picture', 'Test address'],
  ['59-after-findyou-skip', 'description', 'description', 'run 6: Skip on "More ways to find you"', 'Test description'],
  ['60-after-description-skip', 'profile-preview', 'profile_preview', 'run 6: Skip on the description', 'Test business'],
  ['61-after-done', 'email', 'email', 'run 6: Done on the profile preview'],
  ['62-after-email-skip', 'catalogue', 'catalogue', 'run 6: Skip on the email'],
  ['63-after-catalogue-notnow', 'tools-tab', 'tools_tab', 'run 6: Not now on the catalogue offer'],
  ['71-chats-tab', 'home.run6', 'home', 'run 6: the Chats tab from the Tools tab; chat rows removed'],
  ['72-camera-permission', 'camera-permission', 'camera_permission', 'run 6: OK on the scanner hint'],
  ['73-after-camera-notnow', 'linked-devices.run6', 'linked_devices', 'run 6: Not now on the camera permission'],
  ['74-scanner-again', 'link-scanner.run6', 'link_scanner', 'run 6: Link a device again'],
  ['75-after-link-with-number', 'pairing-entry.run6', 'pairing_entry', 'run 6: "Link with phone number instead" while the hint was up'],
  ['76-after-logging-in', 'device-name', 'device_name', 'run 6: after "Logging in…" ended'],
];
const CHAT_ROW = /id:com\.whatsapp\.w4b:id\/(conversations_row_\w+|single_msg_tv|contact_photo|contact_row_container|contact_selector)\b/;

function clean(message, arabic = 'Test text') {
  return message.split('\n').filter((line) => !CHAT_ROW.test(line)).join('\n')
    .replace(/"[^"\n]*[\u0600-\u06FF][^"\n]*"/g, `"${arabic}"`)
    .replace(/\[[^\]\n]*[\u0600-\u06FF][^\]\n]*\]/g, '[Test text]')
    .replace(/\+?966[\d ]{8,13}\d/g, '+966 5x xxx xxxx')
    .replace(/\b\d{2} \d{3} \d{4}\b/g, '5x xxx xxxx');
}

function fixture({ screen, recordedAt, reachedBy, answer }) {
  return {
    label: 'recorded from a real DuoPlus cloud phone; personal data removed',
    screen,
    recordedOn: recordedAt.slice(0, 10),
    device: 'DuoPlus cloud phone sCNkG, Android 15, English (en-GB), DataImpulse Saudi proxy',
    whatsappBusiness: '2.26.45.80, fresh install',
    reachedBy,
    removed: 'phone numbers masked, Arabic names and addresses replaced, chat rows dropped',
    answer,
  };
}

for (const [file, name, screen, reachedBy, arabic] of MAP) {
  const raw = JSON.parse(readFileSync(join(SOURCE, `${file}.json`), 'utf8'));
  const answer = {
    success: raw.answer.success, lang: raw.answer.lang, current_app: raw.answer.current_app,
    result_text: '', message: clean(raw.answer.message, arabic),
  };
  writeFileSync(join(OUT, `${name}.json`), `${JSON.stringify(fixture({ screen, recordedAt: raw.recordedAt, reachedBy, answer }), null, 2)}\n`);
}

// "Logging in…" was read during the linking run (70-link-device-run.json keeps parsed nodes, not the raw answer):
// the listing is rebuilt from those nodes in DuoPlus's format.
const run = JSON.parse(readFileSync(join(SOURCE, '70-link-device-run.json'), 'utf8'));
const logging = run.screens.find((item) => item.nodes.some((node) => /Logging in/.test(node.text)));
const lines = logging.nodes.map((node) => `  - "${node.text}" (${node.className}) id:${node.resourceId}`);
writeFileSync(join(OUT, 'logging-in.json'), `${JSON.stringify(fixture({
  screen: 'logging_in', recordedAt: logging.at, reachedBy: 'run 6: the pairing code typed; rebuilt from the run log\'s parsed nodes',
  answer: { success: true, lang: 'en', current_app: logging.app, result_text: '', message: `Current screen interactive elements:\n\n[Text Information]\n${lines.join('\n')}` },
}), null, 2)}\n`);
console.log(`${MAP.length + 1} fixtures written`);
