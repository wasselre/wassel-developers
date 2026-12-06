# Legal

Anyone can ask Legal; Legal keeps every version of an agreement, clears one exact version, and
the signatory decides execution. The signed copy is uploaded once and locked, duties get an owner
and a Riyadh date, restricted matters stay with named people, and Legal approves the standard
purchase terms Procurement's exemption reads. Built from the workspace build plan
(https://claude.ai/artifact/XswjJHnCv4WRV2FAmhAeTY, tab "Legal"; owner, 2026-11-09).

Migrations `supabase/migrations/*_legal_foundations.sql` (keys, roles, tables, locks, the file
rule), `*_legal_functions.sql` (every checked function), `*_legal_fixes_r12.sql` (corrections
from the release reviews: signed agreements stand, amendments, decisions about this agreement,
papers uploaded for Legal), `*_legal_fixes_r16.sql` (one amendment at a time, Finance decisions
that approved, papers marked at upload, Today's counts), `*_legal_fixes_r18.sql` (no cancelling
once the sender has Legal's answer, settled issues after signing, the upload mark's rule) and
`*_legal_fixes_r27.sql` (a newer send updates the open request's text). Database checks:
`scripts/test-legal-database.mjs` (run with the unit tests by `scripts/legal-database.test.mjs`).
Client: `src/lib/legal` (`api.ts`, `labels.ts`); screens: `src/pages/Legal`; local preview with
synthetic data: `legal-preview.html` (`?section=agreements&as=lead|reviewer|signatory|member&lang=en`).

Not in v1: e-signature, online drafting or clause libraries, government filings, notices to anyone
outside the company, automatic reading of legal files by AI. No `/api` path, cron, worker or
outbound request: screens call the checked database functions only.

## What it holds

| Table | Holds | Rule |
| --- | --- | --- |
| `app_legal_requests` | A question to Legal, from anyone or from a handoff Legal took on: its origin (workspace, record, version), requester, reviewer, status, the summary released to the requester | A retry with the same request key returns the same request |
| `app_legal_agreements`, `app_legal_versions` | Agreements, each numbered version's file, its SHA-256 fingerprint (worked out on the uploader's device), its redline base, its price with VAT | A version is never edited; a new one voids the earlier clearance for signing |
| `app_legal_issues` | Clause issues on a version and their resolution | Clearing outright waits until none is open |
| `app_legal_clearances` | Cleared, cleared with conditions, or changes required, on one exact pack | Never edited; a new decision supersedes |
| `app_legal_decision_links` | The business and Finance decisions on one version (an answered handoff, or recorded by hand) | Signing waits until both exist for the current version |
| `app_legal_executions` | The signatory's decision on the exact pack | Any later change to text, party or annex voids it and returns the agreement to review |
| `app_legal_signed_copies` | The signed copy, its fingerprint, who checked it | Waits in reconciliation; once verified, locked (no replace, no delete); a correction is a new copy with a reason |
| `app_legal_obligations` | Duties with an owner, a Riyadh due date and evidence | Reminders appear on Today only |
| `app_legal_matters`, `app_legal_matter_people` | Restricted matters and who may see them | A project or party named on one grants nothing |
| `app_legal_standard_terms` | Standard purchase terms, versioned | One approved at a time; approved ones only retire |
| `app_legal_holds` | Legal holds on a supplier or agreement, sent to Finance | Lifting is a new version |
| `app_legal_notes`, `app_legal_files`, `app_legal_log` | Private notes, every Legal file on the row it hangs on, every change | Notes and the log are never edited |

**The pack.** What a clearance and a signature are about: the current version's file and
fingerprint, its annexes and their fingerprints, the other side (party or name), and the sending
record's version. A clearance and a signatory's decision each store the pack's SHA-256; the person
deciding sends the pack they saw, and a change in between is refused (`pack_changed`). A clearance
stops counting for signing the moment the pack changes, and the agreement shows "In review" again.

**Signing.** The signatory decides only when Legal cleared the exact pack and the business and
Finance decisions exist on the current version. Never by whoever cleared it (`own_clearance`), nor
by whoever recorded one of those decisions by hand, or the outside evidence behind a linked handoff
answered by hand (`evidence_by_self`, owner ruling D-2). A refusal needs a reason and stands until
the pack changes.

**Decisions linked from a handoff** must be answered decisions of another workspace about this
agreement: for an agreement that came from a record, a handoff about that same record; for one
made in Legal, a handoff whose payload names its other side. Legal's own `legal_hold` never counts
(`decision_invalid`). A Finance decision counts only when Finance approved
(`app_private.legal_finance_approves`: `proc_funding` reserved, `proc_order_issued` committed,
`pm_repair_cost` approved, posted or paid, or an approval recorded by hand while Finance was not set
up). A decision a signatory used cannot be replaced (`link_in_use`). Linking one needs seeing that
handoff: Finance's answers are seen by holders of the type's keys (Finance's receiving key, or the
sending workspace's keys, e.g. Procurement's for `proc_funding`), and no Legal role holds those, so a
Legal reviewer without them records Finance's decision by hand, with who decided, the date and what
was seen (R18-B-4).

**A signed agreement stands.** Once a signed copy is verified, a new version, an annex, a change of
the other side or of signing, cancelling, a new clearance and new decisions are refused
(`agreement_signed`); the title, kind, owner and reviewer may still be corrected. A change is an
amendment: a new agreement that names the signed one (`amends_id`) and starts from its other side
and owner. One amendment is open at a time (`amendment_open`): finish or cancel it before starting
another; the form keeps one request key, so a second click returns the same amendment, and the new
amendment opens in the list. A newer version a sender sends about a signed agreement opens an
amendment the same way (or joins the open one), and the sender's earlier answer keeps the signed
copy. A signed agreement takes no new clause issue (`agreement_signed`; `can.raise_issue`); its
open issues can still be settled (resolved or risk accepted), but none is reopened or rewritten.

**Signed copy.** Uploaded after the signatory accepted the pack; it waits in reconciliation until
someone other than its uploader checks every page, every signature and that it matches the cleared
version (`four_eyes_required`). Marked incomplete, it keeps waiting with what is missing. Verified,
it is locked by trigger (`signed_copy_locked`) and its file cannot be deleted (foreign key); other
copies of the same pack still waiting are settled as rejected. A correction is a new copy that
names the verified one, with a reason, and is checked again. A copy of a cancelled agreement is
not checked (`agreement_cancelled`).

## Access

Every section and action has its own key (kind `legal`), checked by the database in every
function and by the browser for what it shows (`src/lib/legal/pageGrants.ts`, `useCanAccessPage`,
`useHas`). System owners pass every check and can open everything, matters and files included
(ruling 6); the screens say so and promise no legal privilege.

| Key | Scoped | Opens | Seeded to |
| --- | --- | --- | --- |
| `legal.today.view` | | Today | Everyone (Member), every working role |
| `legal.requests.create` | | Ask Legal | Everyone (Member), every working role |
| `legal.requests.view` | yes (own: raised by you or given to you) | Requests | Member own, reviewer own, lead all, signatory own |
| `legal.triage` | | Take on handoffs, assign reviewers, ask for missing facts, close | Lead |
| `legal.agreements.view` | yes (own: the ones you review or own) | Agreements; also the receiving key of `pm_agreement_review`, `proc_legal`, `hr_terms_review` and the sending key of `legal_hold` | Reviewer own, lead all, signatory all |
| `legal.review` | | Upload versions, redlines and annexes, record issues and private notes, release a summary on your request | Reviewer, lead |
| `legal.clear` | | Clear a version or ask for changes (answers the handoff); evidence key of `legal_hold` | Lead |
| `legal.execution.decide` | | The signatory's decision | Signatory |
| `legal.evidence.verify` | | Verify, mark incomplete or reject signed copies | Lead |
| `legal.obligations.view` | yes (own: yours) | Obligations | Reviewer own, lead all, signatory own |
| `legal.obligations.manage` | | Add and waive duties | Lead |
| `legal.matters.view` | | Open the matters you are named on | Reviewer, lead |
| `legal.matters.manage` | | Create matters; as a matter's lead, choose its people | Lead |
| `legal.holds.manage` | | Place and lift legal holds | Lead |
| `legal.standard_terms.view` / `.approve` | | Standard terms; add and approve them | Reviewer, lead, signatory / lead |
| `legal.history.view` | | The change history in each detail | Lead |
| `legal.settings` | | Settings and the workspace switch | Manager |

The Manager holds every key. The roles seeded are Legal reviewer, Legal lead and Signatory; a lead
does not sign unless also a signatory, a reviewer neither clears nor signs, a signatory does not
clear. The default Member role may ask Legal and follow its own requests (plan); change it in
Settings → Workspaces → Legal → Roles.

Rules that are not role settings:

- **Whoever may ask Legal follows their own requests**, with or without `legal.requests.view`.
- **A requester sees only what Legal released**: the summary, and the decision on the agreement
  Legal made from their request (its conditions or the changes asked for). Private notes, the
  change history and other people's files stay on the staff side.
- **Restricted matters open only to their named people** who hold a matters key, whatever else the
  role says; to anyone else `app_legal_matter_get` answers `not_found`. Only a matter's leads choose
  its people, and a matter keeps one lead.
- **A duty's owner sees and closes it** (an assignee completes their own step); only a holder of
  `legal.obligations.manage` waives one.
- **Standard terms are approved by someone other than whoever added them** (`own_draft`; system
  owners excepted).
- **Switched off** (Settings, with a reason), nothing in Legal changes (`workspace_off`) and
  handoffs to Legal go the evidence path on the sending side (docs/shared-groundwork.md).

## Handoffs

| Type | Direction | Payload | Legal's answer |
| --- | --- | --- | --- |
| `proc_legal` | Procurement → Legal | `{order_id \| agreement_id, version, supplier_party_id, total, terms_file_id, standard_terms_version?}` | `cleared {clearance_id, version, legal_version_no, agreement_id}`, `cleared_with_conditions {…, conditions}` or `changes_required {…, notes}`; `version` is the sending record's version |
| `pm_agreement_review` | Property management → Legal | The agreement's id and version (Property management decides; `number`, `title` and `terms_file_id` are read when present) | As above; once the signed copy is verified the answer is updated with `signed_copy {id, file_id, sha256, verified_at}` |
| `pm_contract_request_review` | Property management → Legal | `{request_id, version, number, title, note, terms_file_id?}`: a contract request's version for an owner not yet in the system, taken on as a management agreement (`20261205140000_pm_contract_requests.sql`) | As above |
| `hr_terms_review` | HR → Legal | `{case_id, terms_id, terms_version}` only (no terms text) | As above |
| `legal_hold` | Legal → Finance | `{party_id, agreement_id?, reason, state: 'on'}`; lifting sends version 2 with `state: 'lifted'` and the lift reason | Finance answers `hold_applied` / `hold_lifted` |

- **Who sees them** (owner decision D-6): a role sees a Legal handoff by the scope at which it holds
  `legal.agreements.view`: 'all' every one of the four types, 'own' only those the person worked
  on. Taking a new one on therefore needs `legal.agreements.view` at 'all' (the Legal lead and the
  Manager); a reviewer at 'own' works from the Legal request and agreement given to them.
- **Intake** (`app_legal_intake`, `legal.triage`): taking a handoff on makes a request (its
  requester is the sender) and an agreement; a newer version of the same source joins the request
  already working on it and the agreement goes back to review. The file the sender put in the
  payload is kept as the request's origin file. Order terms and employment terms are cleared, not
  signed here; management and supplier agreements are signed.
- **Answering** happens inside Legal's own functions (clearance, signed-copy verification), never in
  a records save. The sender of a handoff never answers it (`own_handoff`, shared groundwork).
- **Refusing** (`app_legal_intake_refuse`, code `not_for_legal`) is for a misdirected handoff.
- **Closing** a request, or **cancelling** an agreement, that came from a handoff still waiting
  refuses that handoff with the reason (`closed_by_legal`, `cancelled_by_legal`), so the sender is
  told: the form says the sending workspace reads it. Someone who may not answer the sender (they
  sent it, or their receiving reach does not cover it) is refused in Legal's words
  (`handoff_colleague`), and a colleague does it.
- Once Legal has answered the sender with a clearance (or the sender recorded an outside approval
  while Legal was off), the agreement is not cancelled (`answered_to_sender`; `can.cancel_blocked`):
  the sender's own gate rests on that answer. The sender changes or withdraws its work; a newer
  version from it reopens the agreement. After "changes required" Legal may still cancel.
- A new request with no due date gets one from the usual answer time in Settings (0 sets none).
- A newer version that joins the open request also replaces its text with the newer send's question
  or note (the terms in words), so Legal reads the current terms; a send with neither keeps the text.
  Each line of the text reads in its own direction (Arabic and English lines together).
- Legal advice never travels in a payload or an answer: only ids, versions, conditions and the
  changes asked for, which are written for the sender to read.
- **A hold always names a supplier on the shared list**, because Finance holds payments per
  supplier: a hold on an agreement carries that agreement's other side, and an agreement whose other
  side is only a typed name cannot be held until it is set (`hold_party_required`).
- **HR terms** are read through HR's own `app_hr_terms_for_review(handoff)` (the request and the
  agreement show them on demand); HR decides who reads them and until when. Legal keeps no copy.

What other workspaces call:

- `app_private.legal_standard_terms_current() → {id, version, sha256, approved_at} | null`:
  Procurement's exemption (an order on that exact version within Procurement's limit setting, which
  starts empty, skips Legal). Retiring the current terms returns null: every order comes to Legal.
- `app_private.legal_reviews_handoff(handoff uuid) → boolean`: available to HR's read rules if HR
  wants to narrow "the reviewer gets access to that case only" to the assigned reviewer (or a
  holder of `legal.clear` who sees the request) until Legal answers.

## Files

- Every Legal file sits in `app_legal_files` on the row it hangs on: a request, an agreement, a
  version (the version file, its redline, its annexes), a signed copy, a decision's evidence, a
  matter, a duty's evidence, the standard terms. One read rule on `public.files`
  (`app_files_follow_legal`, through `app_private.file_legal_visible`; restricted files included,
  call recordings never) opens it to whoever sees that row:
  a request's files to its Legal staff (a requester sees what they added), an agreement's to who
  sees the agreement, a matter's to its named people, a duty's to who sees the duty, the standard
  terms to holders of their keys. A verified signed copy of a Property management agreement also
  opens to whoever sees that agreement in Property management (`pm_entity_visible`), so Property
  management shows it as a link from the handoff's answer.
- Every Legal attach marks the attacher's own upload `confidentiality = 'restricted'` (reach
  named), so Legal files never open through anything else they are attached to; before it is
  attached a new upload opens only to its uploader. A file someone else uploaded keeps its own label.
- Legal keeps those papers (`app_private.file_keep(file, 'legal')`, from the attach guard): they
  never travel through another workspace's handoff or a bank verification, whoever names them. Only
  a file uploaded for Legal counts: Legal's upload form marks it right after upload
  (`app_legal_upload_mark`, table `app_legal_uploads`: the uploader's own file from the last 15
  minutes, on no record or folder, in no handoff and kept by no workspace, by anyone not removed
  from Legal while Legal is on; a refused mark leaves the stored file unmarked), and at attach it must
  still be on no record or folder and kept by no other workspace (`app_private.legal_fresh_upload`).
  Any other file attached to Legal keeps its own label and stays its workspace's, like a file a
  workspace sent Legal or one someone else uploaded.
- Files a sending workspace names in a handoff (`terms_file_id`) open to Legal through the shared
  rule `app_files_follow_groundwork`; Legal also keeps the file as the request's origin file.
- Attaching follows the shared rule (`app_private.file_attachable`): a file the attacher uploaded
  or can already open (`file_not_yours` otherwise). The one exception is the file a sending
  workspace put in a handoff Legal takes on, which the intake function attaches after checking it
  is in that payload. Checked person by person: `app_private.file_visible_now` gives exactly what
  the person's own query on `files` finds (scenario L17).
- Versions, annexes, signed copies and the standard terms' files are part of the record: they are
  never removed, and their `files` rows cannot be deleted while Legal holds them (foreign keys).
  Working attachments can be taken off by whoever added them or Legal staff.

## Open

Left from the last review of this build (round R20, nits; the review limit was reached):

- R20-U-1: the cancel-blocked line and the `answered_to_sender` words say "Legal's answer" also when
  the sender's answer is an outside approval recorded while Legal was off. Neutral words to use:
  «لدى الجهة المرسِلة ردٌّ على هذه الاتفاقية وتبني عليه، فلا يمكن إلغاؤها هنا؛ …» / "The sending
  workspace already has an answer about this agreement and acts on it, so it cannot be cancelled
  here; …" (`labels.ts`, `AgreementDetail.tsx`; code only).
- R20-B-1: settling an issue on a signed agreement by a direct call that leaves out `severity` resets
  it to medium (`app_legal_issue_save` defaults `severity`); take the issue's own severity when none
  is given. The screen always sends it.
- R20-B-2: `upload()` in `src/lib/legal/api.ts` treats every failed mark as "not marked", not only a
  refusal; a network failure there leaves a paper uploaded for Legal unmarked, so it keeps its own
  label. Catch only refusals (a WS403 code) and surface anything else.
- Linking Finance's own answer needs a key that sees that handoff (see "Decisions linked from a
  handoff" above); no Legal role holds one, so Legal records Finance's decision by hand until the
  groundwork lets Legal's reviewers see answered Finance handoffs for linking.
