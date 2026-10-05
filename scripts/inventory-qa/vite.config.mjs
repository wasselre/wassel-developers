// Isolated UI acceptance harness. No credentials, production data, or remote APIs.
import { defineConfig } from "vite";
import react from "@vitejs/plugin-react";
import { resolve, basename } from "node:path";
import { mkdirSync, writeFileSync } from "node:fs";
import { createInventoryDatabase, ids } from "./database.mjs";
const packagePath = process.env.INVENTORY_QA_PGLITE;
if (!packagePath)
  throw new Error(
    "Set INVENTORY_QA_PGLITE to an installed PGlite dist/index.js.",
  );
const db = await createInventoryDatabase(packagePath);
const files = new Map();
const blobs = new Map();
const output = process.env.INVENTORY_QA_OUTPUT;
if (output) mkdirSync(output, { recursive: true });
const json = (res, data) => {
  res.setHeader("Content-Type", "application/json");
  res.end(JSON.stringify(data));
};
const body = async (req) => {
  const chunks = [];
  for await (const c of req) chunks.push(c);
  return Buffer.concat(chunks);
};
export default defineConfig({
  plugins: [
    react(),
    {
      name: "inventory-local-qa",
      apply: "serve",
      configureServer(server) {
        server.middlewares.use(async (req, res, next) => {
          const url = new URL(req.url, "http://localhost");
          if (!url.pathname.startsWith("/.inventory-qa/")) return next();
          try {
            if (url.pathname === "/.inventory-qa/bootstrap") {
              const models = (await db.query("SELECT * FROM models")).rows.map(
                (m) => ({
                  ...m,
                  label_ar: m.name,
                  label_en: m.name,
                  is_system: false,
                  icon: "Building2",
                  color: "#4c3c70",
                  card_config: {},
                  maps_config: {},
                  schema: {
                    ...m.schema,
                    sections: m.schema.sections.map((s) => ({
                      ...s,
                      label_ar: s.label_ar ?? "بيانات",
                      label_en: s.label_en ?? "Details",
                    })),
                  },
                }),
              );
              const unit = models.find((m) => m.name === "units");
              const fields = [
                ["project_id", "lookup"],
                ["unit_number", "text"],
                ["building_number", "text"],
                ["total_price", "currency"],
                ["unit_area", "number"],
                ["bedrooms", "number"],
              ].map(([name, type]) => ({
                id: name,
                name,
                type,
                label_ar: name,
                label_en: name,
                lookup_model_id: ids.projects,
                lookup_display_field: "project_name",
              }));
              fields.push(
                {
                  id: "type",
                  name: "unit_type",
                  type: "dropdown",
                  options: [
                    {
                      id: "apt",
                      value: "apartment",
                      label_ar: "شقة",
                      label_en: "Apartment",
                    },
                  ],
                },
                {
                  id: "floor",
                  name: "floor",
                  type: "dropdown",
                  options: ["1", "2"].map((value) => ({
                    id: value,
                    value,
                    label_ar: value,
                    label_en: value,
                  })),
                },
              );
              unit.schema.sections[0].fields.push(...fields);
              models
                .find((m) => m.name === "all_projects")
                .schema.sections[0].fields.push(
                  {
                    id: "name",
                    name: "project_name",
                    type: "text",
                    label_ar: "اسم المشروع",
                    label_en: "Project name",
                  },
                  {
                    id: "construction",
                    name: "construction_status",
                    type: "dropdown",
                    options: [
                      {
                        id: "uc",
                        value: "under_construction",
                        label_ar: "قيد الإنشاء",
                        label_en: "Under construction",
                      },
                    ],
                  },
                );
              json(res, {
                models,
                records: (await db.query("SELECT * FROM records")).rows,
                users: (await db.query("SELECT * FROM users")).rows,
                ids,
              });
              return;
            }
            if (url.pathname === "/.inventory-qa/rpc") {
              const { name, args = {} } = JSON.parse(
                (await body(req)).toString(),
              );
              let result;
              if (name === "alkhoyool_inventory_action")
                result = await db.query(
                  "SELECT public.alkhoyool_inventory_action($1,$2,$3,$4) result",
                  [
                    args.p_action,
                    args.p_unit ?? null,
                    args.p_transaction ?? null,
                    args.p_payload ?? {},
                  ],
                );
              else if (name === "alkhoyool_inventory_snapshot")
                result = await db.query(
                  "SELECT public.alkhoyool_inventory_snapshot() result",
                );
              else if (name === "alkhoyool_inventory_attach_document")
                result = await db.query(
                  "SELECT public.alkhoyool_inventory_attach_document($1,$2) result",
                  [args.p_document, args.p_file],
                );
              else
                throw new Error(
                  "RPC is outside local acceptance scope: " + name,
                );
              json(res, { data: result.rows[0].result, error: null });
              return;
            }
            if (
              url.pathname === "/.inventory-qa/files" &&
              req.method === "POST"
            ) {
              const row = JSON.parse((await body(req)).toString());
              files.set(row.id, row);
              await db.query(
                "INSERT INTO files(id,mime_type,record_id,uploaded_by_user_id,storage_path) VALUES($1,$2,$3,$4,$5)",
                [
                  row.id,
                  row.mime_type,
                  row.record_id,
                  row.uploaded_by_user_id,
                  row.storage_path,
                ],
              );
              if (output && blobs.has(row.storage_path))
                writeFileSync(
                  resolve(output, basename(row.original_name)),
                  blobs.get(row.storage_path),
                );
              json(res, { data: row, error: null });
              return;
            }
            if (url.pathname === "/.inventory-qa/files") {
              json(res, { data: [...files.values()], error: null });
              return;
            }
            if (
              url.pathname === "/.inventory-qa/capture" &&
              req.method === "PUT"
            ) {
              const bytes = await body(req);
              if (output)
                writeFileSync(
                  resolve(output, basename(url.searchParams.get("name"))),
                  bytes,
                );
              json(res, { data: { size: bytes.length }, error: null });
              return;
            }
            if (
              url.pathname === "/.inventory-qa/blob" &&
              req.method === "PUT"
            ) {
              blobs.set(url.searchParams.get("path"), await body(req));
              json(res, { data: {}, error: null });
              return;
            }
            if (url.pathname === "/.inventory-qa/blob") {
              const blob = blobs.get(url.searchParams.get("path"));
              if (!blob) throw new Error("Fixture file missing");
              res.setHeader("Content-Type", "application/pdf");
              res.end(blob);
              return;
            }
            throw new Error("Unsupported fixture endpoint");
          } catch (error) {
            json(res, { data: null, error: { message: error.message } });
          }
        });
      },
    },
  ],
  resolve: {
    alias: [
      {
        find: "@/lib/supabase",
        replacement: resolve("scripts/inventory-qa/supabase.ts"),
      },
      { find: "@", replacement: resolve("src") },
    ],
    dedupe: ["react", "react-dom"],
  },
  define: { __BUILD_VERSION__: JSON.stringify("inventory-local-qa") },
  server: { host: "127.0.0.1", port: 5185, strictPort: true },
});
