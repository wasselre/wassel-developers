# WhatsApp Business screens recorded on a DuoPlus phone

Board step G3, recorded 2026-11-30. The robot's screen table (`screens.mjs`) was built from guesses; this records which parts are now real.

## How they were recorded

- **Phone:** a DuoPlus cloud phone, Android 15, English (en-GB), on a Saudi mobile proxy. It already held a company WhatsApp Business account, which was kept signed in.
- **Start screens:** reached through WhatsApp's own Settings → account switcher → "Add WhatsApp Business account". This opens the same terms and number screens as a fresh install, without removing the existing account. "Agree and continue" was tapped with the owner's yes. No number was typed and Next was never tapped, so no SMS was sent. The flow was then cancelled.
- **After-sign-up screens:** read on the existing account (home, ⋮ menu, Settings, Linked devices, scanner, pairing-code screen). Nothing was linked and no code was typed.
- **Versions:** the build installed on the phone in October 2026, then 2.26.45.80 after a Google Play update. The old build refused to add an account until it was updated.
- **Tools:** each screen is a DuoPlus `get_ui_state` answer read through `lib/duoplusAgent.mjs`. Screenshots were never requested.
- **Personal data:** removed before saving. Chat rows were dropped, phone numbers and emails masked, and the business and linked-device names replaced. `test/recorded-screens.node.mjs` fails if a number, an email or Arabic text appears in a fixture.

## Which way each screen was reached

| How | Screens | What a fresh phone may show differently |
|---|---|---|
| WhatsApp's "Add account" (Settings → account switcher), not a fresh install's first run | `welcome` (titled "Add an account"), `phone_entry` | A first run is titled "Welcome to WhatsApp Business" and may ask for notifications first. The button and field ids should match, but that is unproven until a fresh install is recorded. |
| The existing signed-in account, read-only | `backup_setup`, `update_required` (both), `home`, `menu`, `settings`, `linked_devices`, `link_scanner`, `pairing_entry` | A brand-new account may show the backup offer at a different point and may have no chats; the robot's checks don't depend on either. |
| Not recorded: needs a **fresh phone** | the first-run welcome page, `permission_prompt` (notifications) | — |
| Not recorded: needs a **fresh phone and the Saudi SIM** (a number that gets the SMS) | `confirm_number`, `code_entry`, `code_wrong`, `code_expired`, `pin_entry`, `pin_wrong`, `restore_backup`, `profile`, `business_details`, and the order of screens right after a new sign-up | — |

## What is real now

| Screen (`screens.mjs`) | Fixture(s) in `fixtures/recorded/` | What the recording showed |
|---|---|---|
| `welcome` | `welcome.add-account*.json` | `eula_accept` as guessed; "AGREE AND CONTINUE" before 2.26.45.80, "Agree and continue" from it |
| `phone_entry` | `phone-entry.json` | `registration_cc` (prefilled "Saudi Arabia, plus 966"), `registration_phone`, `registration_submit` (frame) around "Next" (`button_view`) |
| `update_required` | `update-required.hard.json`, `update-required.warning.json` | Hard stop `software_too_old_title` + DOWNLOAD; warning dialog "needs to be updated in 2 …" with Cancel/Update |
| `backup_setup` (new) | `backup-setup.json` | "Back up your messages and media"; NOT NOW is `gdrive_new_user_setup_not_now_btn` |
| `home` | `home.json` | `menuitem_overflow` ("More options") and `fab` ("New chat") |
| `menu` | `menu*.json` | Rows are plain texts without [clickable]; from 2.26.45.80 Settings and Events are buttons `menuitem_settings`, `menuitem_events` |
| `settings` (new) | `settings.json` | Linked devices row `settings_linked_devices_row` |
| `linked_devices` | `linked-devices*.json` | `link_device_button`; "1 of 4 devices linked." |
| `link_scanner` | `link-scanner*.json` | Camera hint OK (`ok`) and "Link with phone number instead" (`bottom_banner`) |
| `pairing_entry` | `pairing-entry*.json` | "Enter code"; eight boxes described "Enter 8-character code, 1 of 8" … "8 of 8", no ids; `enter_code_description` |

Changed in the robot because of them: `device.mjs` reads DuoPlus's text listing; the pairing, home, linked-devices and scanner matchers use the real ids; the backup offer is answered NOT NOW; the scanner's OK is tapped first; the first code box is tapped before typing; Settings → Linked devices works; the ⋮ menu's Linked devices row is tapped by position (section below).

## What DuoPlus's gateway really does

- `get_ui_state` returns the elements as a text listing in `message` (`result_text` empty), cut to about 50 characters per text, with no bounds. Other fields: `current_app`, `snapshot_id`, `captured_at`, `snapshot_age_ms`, `snapshot_cached`.
- **CLICK_ELEMENT on a pop-up menu row taps the middle of the menu**, whichever row is named (by text, resource id or `element_order`). In the 9-row menu "Settings" and "Linked devices" both opened "Lists"; in a 3-row menu "Settings" opened row 2. So the robot never taps a menu row as an element. Since 30 Nov it taps "Linked devices" by position instead (`device.tapAt`, below); without that it hands the order to a person at screen `menu`.
- CLICK_COORDINATE (0–1000 scale) is exact: a position click opened Settings and Linked devices from the menu. Without bounds the robot cannot compute one.
- KEYBOARD_OPERATION `tab` was refused while the menu was open; `enter` did nothing.
- CLICK_ELEMENT by resource id worked everywhere outside pop-up menus. OPEN_APP, PAGE_BACK, GO_TO_HOME and SLIDE_PAGE `{ "direction": "up" }` answered SUCCEEDED.
- The phone listed `http_status` 1 when on; the gateway answered `ready` within two minutes of power-on.

## Still guessed (needs a number that receives the SMS, or a fresh install)

`confirm_number`, `code_entry`, `code_wrong`, `code_expired`, `pin_entry`, `pin_wrong`, `restore_backup`, `profile`, `business_details`, `permission_prompt` (fresh install only), `banned`, `too_many_attempts`. Typing an 8-character pairing code into the eight boxes in one INPUT_CONTENT is also unproven.

From the October 2026 sign-up of another company's number on a DuoPlus phone (written up, not recorded): WhatsApp offered SMS or a call for the code, asked for notifications, contacts and media access, and asked for business name, category and hours.

## The ⋮ menu: tapped by position (built 2026-11-30, not yet run on a phone)

At screen `menu` the runner calls `device.tapAt(CONTROLS.linkedDevicesRow)` (text "Linked devices", id `title`, as recorded in both builds). On a DuoPlus phone (`device.mjs`):

1. One fixed command through the OpenAPI ADB endpoint (`/api/v1/cloudPhone/command`, 10-second limit): `DuoPlusDumpUI /sdcard/wassel-ui.xml >/dev/null 2>&1; wm size; cat /sdcard/wassel-ui.xml; rm -f /sdcard/wassel-ui.xml` (`DuoPlusDumpUI2` on a 15pro phone, from the phone's list item `os`). It needs **ADB on** for the phone.
2. `positionOf()` needs exactly one element of WhatsApp Business with that text and id, bounds inside an upright screen; the screen size is `wm size` (an override size wins).
3. One `CLICK_COORDINATE` at the row's centre on DuoPlus's 0–1000 scale. The runner then reads the screen again as always: Linked devices continues; another screen (for example Lists) is unknown and goes to a person; a menu still up is tried three times at most.

Anything else hands the order to a person at screen `menu` with the reason: `screen_position_unavailable` (no OpenAPI client), `screen_position_unreadable` (ADB off, a refused command, or no size and dump), `control_missing`, `control_ambiguous`, `control_off_screen` or `screen_rotated`.

Tested on the recorded screens (`test/recorded-screens.node.mjs`, both menu builds) and through the real DuoPlus device code with a uiautomator dump built to the recorded menu's rows (`fixtures/menu-dump.txt`, **synthetic: no dump was recorded**, `test/menu-position.node.mjs`). Still unproven on a phone: that `DuoPlusDumpUI` captures the pop-up menu window while it is open, and its exact output.

## Open blockers for the link step

1. A gateway pairing code to type (a WAHA server).
2. A first live run of the position tap above (ADB on, the menu open).

## Run 6 and the screens the robot did not know (6 Dec 2026)

A fresh install on phone sCNkG, a real Saudi number, recorded with the robot's own device code (`rec.mjs`, outside the repo). Run 6 registered and linked the line, but about 15 screens and one "Link phone" click were done by hand. Each screen is now a fixture (`fixtures/tools/import-recordings.mjs` made them; numbers masked, Arabic names replaced, chat rows dropped) and the robot handles it:

| Screen (`screens.mjs`) | Fixture | What the robot does |
|---|---|---|
| `permission_prompt` (asked again) | `permission.notifications-again` | DON'T ALLOW, here `permission_deny_and_dont_ask_again_button` |
| `confirm_number` | `confirm-number` | Yes |
| `missed_call_offer` | `missed-call-offer` | "Verify another way" (never grants call permissions) |
| `verify_method` | `verify-method`, `verify-method.sms-used` | Receive SMS, Continue, **once**. If the sheet comes back, or SMS says "Try again in …", a person takes over. Run 5 switched method three times in minutes and WhatsApp blocked the login. This sheet used to be misread as `too_many_attempts` |
| `sms_failed` | `sms-failed` | Hands over (`sms_limited`); only with the call fallback on: "Try another way" once, then Voice call only (16 Dec 2026) |
| `wait_limit` | `wait-limit` | "You recently connected — Please wait N hours…": hands over as `sms_limited_wait_<h>h_<m>m`; with the call fallback: "Try another way" once, then Voice call only (run 4, 16 Dec 2026) |
| `login_blocked` | `login-blocked` | Hands over (`whatsapp_login_blocked`); HQ's automatic retry is refused for it |
| `code_entry` (code sent to the old phone) | `code-entry.other-phone` | Types the client's code; if the screen then asks for another code, the client is asked again (`second_code`) |
| `allow_access` | `allow-access` | Skip |
| `restore_backup` | `restore-backup` | Cancel |
| `profile` | `profile` | Types the company name into `biz_name_field` (no package prefix), `next_button` |
| `business_details` | `business-category` | Ticks "Other business" once, Next |
| `business_hours`, `select_hours` | `business-hours`, `select-hours` | Next |
| `profile_picture`, `find_you`, `description` | same names | Skip (`skip_button`) |
| `profile_preview` | `profile-preview` | Done (`done_button`) |
| `email` | `email` | Skip (`register_email_skip`) |
| `catalogue` | `catalogue` | Not now (`onboarding_decline_button`) |
| `tools_tab` | `tools-tab` | Counts as home; taps the Chats tab |
| `link_scanner` | `link-scanner.run6` | "Link with phone number instead" **first**; the OK is never tapped (it asks for the camera) |
| `camera_permission` | `camera-permission` | Not now (back to Linked devices), then the scanner again |
| `logging_in` | `logging-in` | Waits |
| `device_name` | `device-name` | Save (the name is optional) |

Outside the phone: the company now creates the gateway session itself when the order reaches `linking` (no "Link phone" click), and "already live" is success (the company moves the order to live when the gateway reports WORKING, often before the robot reports `checking_number`).
