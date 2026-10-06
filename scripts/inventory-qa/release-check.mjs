// Explicit, owner-locked Alkhoyool release checks. Credentials are never printed.
import { readFileSync, readdirSync } from "node:fs";
import { resolve } from "node:path";
import { pathToFileURL } from "node:url";
import { execFileSync } from "node:child_process";
import { randomUUID, createHash } from "node:crypto";
const mode = process.argv[2];
const args = Object.fromEntries(
  Array.from({ length: (process.argv.length - 3) / 2 }, (_, i) => [
    process.argv[3 + i * 2],
    process.argv[4 + i * 2],
  ]),
);
const root = execFileSync("git", ["rev-parse", "--show-toplevel"], {
  encoding: "utf8",
}).trim();
const config = JSON.parse(
  readFileSync(resolve(root, "config/isolation.json"), "utf8"),
);
if (
  config.application !== "alkhoyool-os" ||
  config.supabaseProjectRef !== "bcarvwvdwybriatohjoz"
)
  throw Error("Wrong project binding");
const branch = execFileSync("git", ["branch", "--show-current"], {
  encoding: "utf8",
}).trim();
const owner = JSON.parse(
  readFileSync(
    resolve(root, "../../alkhoyool-sessions/.release.lock/owner.json"),
    "utf8",
  ),
);
if (owner.branch !== branch)
  throw Error("This branch does not own the release lock");
const envFile = args["--env-file"];
if (!envFile || !args["--pg-module"] || !args["--ca"])
  throw Error("Supply independent --env-file, --pg-module and --ca paths");
const env = Object.fromEntries(
  readFileSync(envFile, "utf8")
    .split(/\r?\n/)
    .filter((l) => /^[A-Z_]+=/.test(l))
    .map((l) => {
      const i = l.indexOf("=");
      return [l.slice(0, i), l.slice(i + 1).replace(/^['"]|['"]$/g, "")];
    }),
);
const pg = await import(pathToFileURL(args["--pg-module"]).href);
const Client = pg.default.Client;
const connect = async () => {
  const db = new Client({
    host: `db.${config.supabaseProjectRef}.supabase.co`,
    user: "postgres",
    password: env.ALKHOYOOL_DB_PASSWORD,
    database: "postgres",
    port: 5432,
    ssl: { rejectUnauthorized: true, ca: readFileSync(args["--ca"], "utf8") },
    connectionTimeoutMillis: 10000,
    statement_timeout: 30000,
  });
  await db.connect();
  return db;
};
const db = await connect();
const checked = (result, label) => {
  if (result.error) throw Error(`${label}: ${result.error.message}`);
  return result.data;
};
async function liveCheck() {
  if (!args["--runtime-env"] || !args["--pdf"])
    throw Error(
      "Live check requires independent --runtime-env and a synthetic --pdf",
    );
  const runtime = Object.fromEntries(
    readFileSync(args["--runtime-env"], "utf8")
      .split(/\r?\n/)
      .filter((l) => /^[A-Z_]+=/.test(l))
      .map((l) => {
        const i = l.indexOf("=");
        return [l.slice(0, i), l.slice(i + 1).replace(/^['"]|['"]$/g, "")];
      }),
  );
  const url = `https://${config.supabaseProjectRef}.supabase.co`;
  if (runtime.VITE_SUPABASE_URL !== url)
    throw Error("Runtime points outside Alkhoyool");
  const { createClient } = await import(
    pathToFileURL(
      resolve(root, "node_modules/@supabase/supabase-js/dist/index.mjs"),
    ).href
  );
  const client = createClient(url, runtime.VITE_SUPABASE_ANON_KEY, {
    auth: { persistSession: false, autoRefreshToken: false },
  });
  const anon = createClient(url, runtime.VITE_SUPABASE_ANON_KEY, {
    auth: { persistSession: false },
  });
  const login = checked(
    await client.auth.signInWithPassword({
      email: env.ALKHOYOOL_ADMIN_EMAIL,
      password: env.ALKHOYOOL_ADMIN_PASSWORD,
    }),
    "Administrator sign-in",
  );
  const actor = (
    await db.query("SELECT id FROM users WHERE auth_uid=$1 AND is_active", [
      login.user.id,
    ])
  ).rows[0].id;
  const claims = JSON.stringify({
    sub: login.user.id,
    role: "authenticated",
    aal: "aal1",
  });
  const fixture = {
    project: randomUUID(),
    unit: randomUUID(),
    client: randomUUID(),
  };
  const transactions = [];
  const template = {
    type: "doc",
    content: [
      {
        type: "paragraph",
        content: [
          {
            type: "text",
            text: "Disposable Alkhoyool release verification only",
          },
        ],
      },
    ],
  };
  let fileId, storagePath, first, second;
  const action = async (name, tx = null, payload = {}) =>
    checked(
      await client.rpc("alkhoyool_inventory_action", {
        p_action: name,
        p_unit: fixture.unit,
        p_transaction: tx,
        p_payload: payload,
      }),
      name,
    );
  try {
    await db.query("BEGIN");
    await db.query("SELECT set_config('request.jwt.claims',$1,true)", [claims]);
    await db.query("SET LOCAL ROLE authenticated");
    for (const [name, id, data] of [
      [
        "all_projects",
        fixture.project,
        {
          project_name: "Disposable inventory release verification",
          construction_progress: 40,
        },
      ],
      [
        "units",
        fixture.unit,
        {
          project_id: fixture.project,
          unit_number: "101",
          unit_status: "available",
          total_price: 1000000,
          unit_area: 150,
        },
      ],
      [
        "clients",
        fixture.client,
        {
          client_name: "Disposable release verification",
          phone_number: "+15555550127",
          client_owner: actor,
        },
      ],
    ])
      await db.query(
        "SELECT public.record_save((SELECT id FROM models WHERE name=$1),$2,$3,$4)",
        [name, id, data, actor],
      );
    await db.query("COMMIT");
    console.log("Disposable release fixture IDs:", JSON.stringify(fixture));
    for (let i = 0; i < 2; i++)
      transactions.push(
        (
          await action("draft_reservation", null, {
            client_id: fixture.client,
            sales_rep: actor,
            agreed_price: 1000000,
            reservation_amount: 10000,
            payment_status: "paid",
            expires_at: new Date(Date.now() + 86400000).toISOString(),
          })
        ).transaction_id,
      );
    first = await connect();
    second = await connect();
    for (const connection of [first, second]) {
      await connection.query("BEGIN");
      await connection.query(
        "SELECT set_config('request.jwt.claims',$1,true)",
        [claims],
      );
      await connection.query("SET LOCAL ROLE authenticated");
    }
    await first.query("SELECT public.alkhoyool_inventory_action($1,$2,$3,$4)", [
      "confirm_reservation",
      fixture.unit,
      transactions[0],
      { language: "en", template_json: template },
    ]);
    const competing = second
      .query("SELECT public.alkhoyool_inventory_action($1,$2,$3,$4)", [
        "confirm_reservation",
        fixture.unit,
        transactions[1],
        { language: "ar", template_json: template },
      ])
      .then(
        () => ({ allowed: true }),
        (error) => ({ allowed: false, message: error.message }),
      );
    await new Promise((r) => setTimeout(r, 250));
    const waiting = (
      await db.query(
        "SELECT wait_event_type FROM pg_stat_activity WHERE pid=$1",
        [second.processID],
      )
    ).rows[0]?.wait_event_type;
    if (waiting !== "Lock")
      throw Error("Competing connection did not contend on a database lock");
    await first.query("COMMIT");
    const competingResult = await competing;
    await second.query("ROLLBACK");
    if (
      competingResult.allowed ||
      !competingResult.message.includes("not open for sale")
    )
      throw Error("Competing reservation was not refused correctly");
    const count = (
      await db.query(
        "SELECT count(*)::int n FROM records WHERE data->>'unit_id'=$1 AND data->>'reservation_status'='confirmed'",
        [fixture.unit],
      )
    ).rows[0].n;
    if (count !== 1)
      throw Error("Reservation race did not leave exactly one hold");
    console.log(
      "Two-connection reservation race passed: real lock contention, exactly one confirmation.",
    );
    const snapshot = checked(
      await client.rpc("alkhoyool_inventory_snapshot"),
      "Authenticated snapshot",
    );
    const doc = snapshot.documents.find(
      (d) => d.transaction_id === transactions[0],
    );
    if (!doc || doc.snapshot.unit_number !== "101")
      throw Error("Reservation snapshot missing or wrong");
    const denied = await anon.rpc("alkhoyool_inventory_snapshot");
    if (!denied.error) throw Error("Anonymous snapshot access allowed");
    const bytes = readFileSync(args["--pdf"]);
    if (bytes.subarray(0, 5).toString() !== "%PDF-")
      throw Error("Supply a real synthetic PDF");
    fileId = randomUUID();
    storagePath = `${login.user.id}/${fileId}.pdf`;
    checked(
      await client.storage
        .from("wassel-files")
        .upload(storagePath, bytes, {
          contentType: "application/pdf",
          upsert: false,
        }),
      "Private upload",
    );
    const model = (
      await db.query("SELECT id FROM models WHERE name='reservations'")
    ).rows[0].id;
    checked(
      await client
        .from("files")
        .insert({
          id: fileId,
          model_id: model,
          record_id: transactions[0],
          uploaded_by_user_id: actor,
          original_name: "Disposable inventory release verification.pdf",
          mime_type: "application/pdf",
          size_bytes: bytes.length,
          storage_bucket: "wassel-files",
          storage_path: storagePath,
          kind: "pdf",
        })
        .select("id")
        .single(),
      "File metadata",
    );
    checked(
      await client.rpc("alkhoyool_inventory_attach_document", {
        p_document: doc.id,
        p_file: fileId,
      }),
      "Preserve issued PDF",
    );
    const signed = checked(
      await client.storage
        .from("wassel-files")
        .createSignedUrl(storagePath, 120),
      "Private signing",
    );
    const downloaded = await fetch(signed.signedUrl);
    if (!downloaded.ok) throw Error("Signed download failed");
    const hash = (b) => createHash("sha256").update(b).digest("hex");
    if (hash(bytes) !== hash(Buffer.from(await downloaded.arrayBuffer())))
      throw Error("Saved PDF retrieval bytes differ");
    if (
      !(
        await anon.storage
          .from("wassel-files")
          .createSignedUrl(storagePath, 120)
      ).error
    )
      throw Error("Anonymous private signing allowed");
    if (
      !(
        await client.storage
          .from("wassel-files")
          .upload(storagePath, bytes, {
            contentType: "application/pdf",
            upsert: true,
          })
      ).error
    )
      throw Error("Issued PDF replacement allowed");
    if (
      !(await client.storage.from("wassel-files").remove([storagePath])).error
    )
      throw Error("Issued PDF deletion allowed");
    if (
      !(
        await client
          .from("files")
          .update({ storage_path: storagePath + ".changed" })
          .eq("id", fileId)
      ).error
    )
      throw Error("Issued PDF metadata redirection allowed");
    console.log(
      "Actual Storage upload, attachment, private signed retrieval, immutable bytes/metadata and anonymous denial passed.",
    );
    await action("cancel_reservation", transactions[0]);
    console.log(
      "Actual Data API cancellation and status reconciliation passed.",
    );
  } finally {
    for (const connection of [first, second])
      if (connection) {
        await connection.query("ROLLBACK").catch(() => {});
        await connection.end();
      }
    await db.query("ROLLBACK");
    await db.query("BEGIN");
    await db.query(
      "DELETE FROM alkhoyool_inventory_documents WHERE unit_id=$1",
      [fixture.unit],
    );
    await db.query("DELETE FROM alkhoyool_inventory_events WHERE unit_id=$1", [
      fixture.unit,
    ]);
    await db.query("COMMIT");
    if (storagePath)
      checked(
        await client.storage.from("wassel-files").remove([storagePath]),
        "Fixture storage cleanup",
      );
    if (fileId)
      checked(
        await client.from("files").delete().eq("id", fileId),
        "Fixture metadata cleanup",
      );
    await db.query("BEGIN");
    await db.query("SELECT set_config('alkhoyool.inventory_action','on',true)");
    await db.query(
      "DELETE FROM records WHERE id=ANY($1::uuid[]) OR (model_id=(SELECT id FROM models WHERE name='followups') AND data->>'client_id'=$2)",
      [transactions, fixture.client],
    );
    for (const id of [fixture.unit, fixture.client, fixture.project])
      await db.query("DELETE FROM records WHERE id=$1", [id]);
    await db.query("COMMIT");
    const ids = [...Object.values(fixture), ...transactions];
    if (
      (
        await db.query(
          "SELECT count(*)::int n FROM records WHERE id=ANY($1::uuid[])",
          [ids],
        )
      ).rows[0].n !== 0
    )
      throw Error("Fixture cleanup incomplete");
    await client.auth.signOut({ scope: "local" });
    console.log("Disposable release fixtures and storage removed.");
  }
}
try {
  if (mode === "--dry-run") {
    const migration = readdirSync(resolve(root, "supabase/migrations")).find(
      (x) => x.endsWith("_alkhoyool_inventory_commercial.sql"),
    );
    if (!migration) throw Error("Missing migration");
    await db.query("BEGIN; SET LOCAL lock_timeout='5s'");
    await db.query(
      readFileSync(resolve(root, "supabase/migrations", migration), "utf8"),
    );
    await db.query(
      readFileSync(resolve(root, "scripts/verify-inventory.sql"), "utf8"),
    );
    console.log(
      "Real PostgreSQL migration dry run and full foundation workflows passed; schema and fixtures rolled back.",
    );
  } else if (mode === "--verify") {
    const result = await db.query(
      readFileSync(resolve(root, "scripts/verify-inventory.sql"), "utf8"),
    );
    console.log(result.at(-1).rows[0].verification);
  } else if (mode === "--live-check") {
    await liveCheck();
  } else {
    throw Error("Use --dry-run, --verify or --live-check");
  }
} catch (error) {
  await db.query("ROLLBACK").catch(() => {});
  console.error(error.code ?? "", error.message, error.where ?? "");
  process.exitCode = 1;
} finally {
  await db.end();
}
