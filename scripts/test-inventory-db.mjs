import assert from "node:assert/strict";
import { createInventoryDatabase, ids } from "./inventory-qa/database.mjs";
process.on("uncaughtException", (error) => {
  console.error(
    error.message,
    error.where ?? "",
    error.detail ?? "",
    `position=${error.position ?? ""}`,
  );
  process.exit(1);
});
const packagePath = process.argv[2];
if (!packagePath)
  throw new Error(
    "Supply the absolute path to an installed @electric-sql/pglite dist/index.js. No live credentials are used.",
  );
const db = await createInventoryDatabase(packagePath);
const action = async (
  kind,
  transaction = null,
  payload = {},
  unit = ids.unit,
) =>
  (
    await db.query(
      "SELECT public.alkhoyool_inventory_action($1,$2,$3,$4) result",
      [
        kind,
        unit,
        transaction,
        {
          template_json: {
            type: "doc",
            content: [
              {
                type: "paragraph",
                content: [{ type: "text", text: "Fixture {{unit_number}}" }],
              },
            ],
          },
          ...payload,
        },
      ],
    )
  ).rows[0].result;
const data = async (id) =>
  (await db.query("SELECT data FROM records WHERE id=$1", [id])).rows[0].data;
const payload = {
  client_id: ids.client,
  sales_rep: ids.user,
  offer_amount: 1000000,
  agreed_price: 1000000,
  reservation_amount: 10000,
  valid_until: new Date(Date.now() + 86400000).toISOString(),
  expires_at: new Date(Date.now() + 86400000).toISOString(),
  terms: "Fixture terms",
};
let checks = 0;
const check = (label, test) => {
  assert.ok(test, label);
  checks++;
  console.log(`PASS ${label}`);
};
const deny = async (label, fn) => {
  await assert.rejects(fn);
  checks++;
  console.log(`PASS ${label}`);
};
check(
  "Construction progress is separate from commercial availability",
  (await data(ids.unit2)).unit_status === "available" &&
    (await data(ids.unit2)).construction_status === "under_construction",
);
const priorTask = crypto.randomUUID();
await db.query("INSERT INTO records(id,model_id,data) VALUES($1,$2,$3)", [
  priorTask,
  ids.followups,
  {
    client_id: ids.client,
    followup_type: ["follow_up_call_after_visit"],
    followup_status: "open",
  },
]);
const a = (await action("draft_offer", null, payload)).transaction_id;
check(
  "Draft offer does not hold inventory",
  (await data(ids.unit)).unit_status === "available",
);
check(
  "Draft does not supersede existing sales follow-ups",
  (await data(priorTask)).followup_status === "open",
);
await deny("Stale draft edit is refused", () =>
  action("draft_offer", a, { ...payload, expected_version: 0 }),
);
await action("issue_offer", a);
check(
  "Issued offer advances existing sales follow-ups",
  (await data(priorTask)).followup_status === "cancelled",
);
check(
  "Project totals include Under Offer as open",
  (await data(ids.project)).inventory_counts.open === 2 &&
    (await data(ids.project)).inventory_counts.under_offer === 1,
);
check(
  "Issue marks Under Offer; list price unchanged",
  (await data(ids.unit)).unit_status === "under_offer" &&
    (await data(ids.unit)).total_price === 1000000,
);
const b = (await action("draft_offer", null, payload)).transaction_id;
await action("issue_offer", b);
await action("reject_offer", a);
check(
  "Reject one offer retains other active offer",
  (await data(ids.unit)).unit_status === "under_offer",
);
await action("accept_offer", b);
check(
  "Accepting offer never records a sale",
  (await data(ids.unit)).unit_status === "under_offer",
);
const r1 = (
  await action("draft_reservation", null, { ...payload, offer_id: b })
).transaction_id;
const r2 = (await action("draft_reservation", null, payload)).transaction_id;
await action("confirm_reservation", r1);
check(
  "Reservation confirmation holds the unit",
  (await data(ids.unit)).unit_status === "reserved",
);
check(
  "Project totals reflect reservation",
  (await data(ids.project)).inventory_counts.reserved === 1 &&
    (await data(ids.project)).inventory_counts.open === 1,
);
await db.exec(
  "BEGIN; SELECT set_config('alkhoyool.inventory_action','on',true)",
);
await deny("Unique index rejects duplicate array-form unit references", () =>
  db.query("INSERT INTO records(id,model_id,data) VALUES($1,$2,$3)", [
    crypto.randomUUID(),
    ids.reservations,
    { unit_id: [ids.unit], reservation_status: "confirmed" },
  ]),
);
await db.exec("ROLLBACK");
await deny("Second reservation is refused", () =>
  action("confirm_reservation", r2),
);
await deny("Offers cannot overwrite Reserved", () => action("issue_offer", a));
await deny("Management cannot overwrite Reserved", () =>
  action("block", null, { notes: "Fixture" }),
);
await action("cancel_reservation", r1);
check(
  "Cancellation returns to remaining active offer",
  (await data(ids.unit)).unit_status === "under_offer",
);
await action("block", null, { notes: "Management fixture" });
await action("reject_offer", b);
check(
  "Offer rejection preserves management hold",
  (await data(ids.unit)).unit_status === "blocked",
);
await action("unblock", null, { notes: "Release fixture" });
check(
  "Unblock with no offers restores Available",
  (await data(ids.unit)).unit_status === "available",
);
const discount = (
  await action("draft_offer", null, { ...payload, offer_amount: 900000 })
).transaction_id;
await action("issue_offer", discount);
check(
  "Discount beyond configured limit waits for approval",
  (await data(discount)).offer_status === "pending_approval" &&
    (await data(ids.unit)).unit_status === "available",
);
await action("approve_offer", discount);
check(
  "Approval issues discounted offer",
  (await data(discount)).offer_status === "sent" &&
    (await data(ids.unit)).unit_status === "under_offer",
);
const discountedReservation = (
  await action("draft_reservation", null, { ...payload, agreed_price: 900000 })
).transaction_id;
check(
  "Agreed price remains separate from offered/list price",
  (await data(discountedReservation)).agreed_price === 900000,
);
await deny("Reservation cannot bypass discount approval", () =>
  action("confirm_reservation", discountedReservation),
);
await db.exec(
  `BEGIN; SELECT set_config('alkhoyool.inventory_action','on',true); UPDATE records SET data=data||jsonb_build_object('valid_until',now()-interval '1 hour') WHERE id='${discount}'; COMMIT;`,
);
await action("expire");
check(
  "Offer expiry releases unit",
  (await data(discount)).offer_status === "expired" &&
    (await data(ids.unit)).unit_status === "available",
);
const expiring = (await action("draft_reservation", null, payload))
  .transaction_id;
await action("confirm_reservation", expiring);
await db.exec(
  `BEGIN; SELECT set_config('alkhoyool.inventory_action','on',true); UPDATE records SET data=data||jsonb_build_object('expires_at',now()-interval '1 hour') WHERE id='${expiring}'; COMMIT;`,
);
await action("expire");
check(
  "Reservation expiry releases unit",
  (await data(expiring)).reservation_status === "expired" &&
    (await data(ids.unit)).unit_status === "available",
);
await action("confirm_reservation", r2);
await action("sell", r2);
check(
  "Explicit sale marks Sold",
  (await data(ids.unit)).unit_status === "sold" &&
    (await data(r2)).reservation_status === "sold",
);
check(
  "Master project totals reflect explicit sale",
  (await data(ids.project)).inventory_counts.sold === 1 &&
    (await data(ids.project)).inventory_counts.open === 1,
);
await deny("Sold cannot be unblocked", () =>
  action("unblock", null, { notes: "Fixture" }),
);
await deny("Offer creation cannot overwrite Sold", () =>
  action("draft_offer", null, payload),
);
const docs = (await db.query("SELECT * FROM alkhoyool_inventory_documents"))
  .rows;
check(
  "Issued PDFs have immutable record snapshots",
  docs.length >= 4 &&
    docs.find((d) => d.transaction_id === b)?.snapshot.offer_amount === 1000000,
);
await db.query(
  'UPDATE records SET data=data||\'{"total_price":1100000,"unit_number":999}\' WHERE id=$1',
  [ids.unit],
);
const preserved = (
  await db.query(
    "SELECT snapshot,template_json FROM alkhoyool_inventory_documents WHERE transaction_id=$1",
    [b],
  )
).rows[0];
check(
  "Record edits preserve issued content and template",
  preserved.snapshot.unit_number === "101" &&
    preserved.snapshot.total_price === 1000000 &&
    preserved.template_json.content[0].content[0].text ===
      "Fixture {{unit_number}}",
);
const file = crypto.randomUUID();
await db.query(
  "INSERT INTO files(id,mime_type,record_id,uploaded_by_user_id,storage_path) VALUES($1,$2,$3,$4,$5)",
  [file, "application/pdf", b, ids.user, "fixture.pdf"],
);
await db.query("SELECT public.alkhoyool_inventory_attach_document($1,$2)", [
  docs.find((d) => d.transaction_id === b).id,
  file,
]);
// File metadata was frozen at attachment; exercise both metadata and object guards.
await deny("Issued file metadata cannot redirect to another object", () =>
  db.query("UPDATE files SET storage_path='replacement.pdf' WHERE id=$1", [
    file,
  ]),
);
await db.query("INSERT INTO storage.objects(bucket_id,name) VALUES($1,$2)", [
  "wassel-files",
  (await db.query("SELECT storage_path FROM files WHERE id=$1", [file])).rows[0]
    .storage_path,
]);
await deny("Issued storage object cannot be removed", () =>
  db.exec("DELETE FROM storage.objects"),
);
await deny("Issued document cannot be replaced", () =>
  db.query("SELECT public.alkhoyool_inventory_attach_document($1,$2)", [
    docs.find((d) => d.transaction_id === b).id,
    crypto.randomUUID(),
  ]),
);
check(
  "Internal sales follow-ups use established fields",
  (
    await db.query(
      "SELECT count(*) n FROM records WHERE model_id=$1 AND data->>'followup_status'='open' AND data ? 'scheduled_datetime'",
      [ids.followups],
    )
  ).rows[0].n > 0,
);
await deny("Generic status edits cannot bypass commercial workflow", () =>
  db.query(
    'UPDATE records SET data=data||\'{"unit_status":"available"}\' WHERE id=$1',
    [ids.unit],
  ),
);
await deny("Model reassignment cannot bypass transaction guard", () =>
  db.query("UPDATE records SET model_id=$1 WHERE id=$2", [ids.clients, b]),
);
await db.query("SELECT set_config('request.jwt.sub',$1,false)", [
  crypto.randomUUID(),
]);
await deny("Unknown account cannot call commercial actions", () =>
  action("block", null, { notes: "Fixture" }, ids.unit2),
);
await db.query("SELECT set_config('request.jwt.sub',$1,false)", [ids.auth]);
await db.exec("SET ROLE authenticated");
check(
  "Snapshot available to approved caller",
  !!(await db.query("SELECT public.alkhoyool_inventory_snapshot() result"))
    .rows[0].result,
);
await action("block", null, { notes: "Role boundary fixture" }, ids.unit2);
check(
  "Authenticated administrator can call guarded workflow",
  (await data(ids.unit2)).unit_status === "blocked",
);
await deny("Audit history is read-only to browser role", () =>
  db.query("DELETE FROM alkhoyool_inventory_events"),
);
await db.exec("RESET ROLE");
await db.exec("SET ROLE anon");
await deny("Anonymous role cannot call workflow", () =>
  action("unblock", null, { notes: "Denied fixture" }, ids.unit2),
);
await db.exec("RESET ROLE");
console.log(
  `${checks} database checks passed. Isolated PGlite fixtures with inspected Alkhoyool record_save, rollup and sales supersession functions; remaining foundation triggers/storage and multi-connection races require release verification.`,
);
await db.close();
