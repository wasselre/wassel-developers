import { readFileSync } from "node:fs";
import { pathToFileURL } from "node:url";

export const ids = Object.fromEntries(
  [
    "user",
    "auth",
    "units",
    "projects",
    "offers",
    "reservations",
    "clients",
    "portfolio",
    "followups",
    "project",
    "unit",
    "unit2",
    "client",
    "pointer",
  ].map((k, i) => [
    k,
    `00000000-0000-4000-8000-${String(i + 1).padStart(12, "0")}`,
  ]),
);
export async function createInventoryDatabase(packagePath) {
  const { PGlite } = await import(pathToFileURL(packagePath).href);
  const db = new PGlite();
  await db.exec(`
    CREATE ROLE anon; CREATE ROLE authenticated; CREATE SCHEMA auth; CREATE SCHEMA alkhoyool_private;
    GRANT USAGE ON SCHEMA public,alkhoyool_private,auth TO authenticated;
    CREATE FUNCTION auth.uid() RETURNS uuid LANGUAGE sql STABLE AS $$ SELECT nullif(current_setting('request.jwt.sub',true),'')::uuid $$;
    CREATE TABLE public.models(id uuid PRIMARY KEY,name text, schema jsonb,is_hardcoded boolean DEFAULT false);
    CREATE TABLE public.users(id uuid PRIMARY KEY,auth_uid uuid,is_active boolean,name_ar text,name_en text,profile_id uuid);
    CREATE TABLE public.records(id uuid PRIMARY KEY,model_id uuid REFERENCES models(id),data jsonb,created_at timestamptz DEFAULT now(),updated_at timestamptz DEFAULT now(),created_by_user_id uuid,version integer DEFAULT 1);
    CREATE TABLE public.files(id uuid PRIMARY KEY,mime_type text,record_id uuid,uploaded_by_user_id uuid,storage_path text,storage_bucket text DEFAULT 'wassel-files');
    CREATE SCHEMA storage; CREATE TABLE storage.objects(id uuid DEFAULT gen_random_uuid(),bucket_id text,name text,metadata jsonb);
    CREATE TABLE public.wassel_documents(file_id uuid,content_json jsonb);
    CREATE TABLE public.document_templates(id uuid,file_id uuid,model_id uuid,is_active boolean);
    GRANT SELECT ON public.records,public.models TO authenticated;
    CREATE FUNCTION alkhoyool_private.is_foundation_administrator() RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER AS $$ SELECT EXISTS(SELECT 1 FROM public.users WHERE auth_uid=auth.uid() AND is_active AND profile_id='ed8349bc-e083-46cb-9bcb-34727fb7fb78') $$;
    CREATE TABLE public.record_save_blocks(record_id uuid,mode text,blocked_until timestamptz);
    CREATE TABLE public.session_save_blocks(session_id text,mode text,blocked_until timestamptz);
    CREATE FUNCTION public._pp_fmt(n numeric) RETURNS text LANGUAGE sql IMMUTABLE AS $$ SELECT n::text $$;
  `);
  await db.exec(
    readFileSync(new URL("./rollup-dependencies.sql", import.meta.url), "utf8"),
  );
  await db.exec(
    readFileSync(new URL("./foundation.sql", import.meta.url), "utf8"),
  );
  const modelNames = {
    units: "units",
    projects: "all_projects",
    offers: "offer_prices",
    reservations: "reservations",
    clients: "clients",
    portfolio: "our_projects",
    followups: "followups",
  };
  for (const [key, name] of Object.entries(modelNames)) {
    const fields =
      name === "units"
        ? [{ id: "status", name: "unit_status", type: "dropdown", options: [] }]
        : name === "offer_prices"
          ? [
              {
                id: "offer-status",
                name: "offer_status",
                type: "dropdown",
                options: [],
              },
            ]
          : [];
    if (name === "all_projects")
      for (const kind of [
        "units_count",
        "units_available_count",
        "units_reserved_count",
        "units_sold_count",
      ])
        fields.push({
          id: kind,
          name: kind,
          type: "number",
          is_rollup: true,
          rollup_kind: kind,
        });
    await db.query("INSERT INTO models(id,name,schema) VALUES($1,$2,$3)", [
      ids[key],
      name,
      { sections: [{ id: "main", fields }] },
    ]);
  }
  await db.query("INSERT INTO users VALUES($1,$2,true,$3,$4,$5)", [
    ids.user,
    ids.auth,
    "مندوب تجريبي",
    "Fixture representative",
    "ed8349bc-e083-46cb-9bcb-34727fb7fb78",
  ]);
  for (const [id, model, data] of [
    [
      ids.project,
      ids.projects,
      {
        project_name: "مشروع تجريبي · Fixture Project",
        construction_status: "under_construction",
        handover_date: "2027-06-01",
        construction_progress: 40,
      },
    ],
    [
      ids.unit,
      ids.units,
      {
        project_id: ids.project,
        unit_number: 101,
        total_price: 1000000,
        unit_area: 150,
        bedrooms: 3,
        building_number: "A",
        unit_status: "available",
        unit_type: "apartment",
        floor: "1",
      },
    ],
    [
      ids.unit2,
      ids.units,
      {
        project_id: ids.project,
        unit_number: 102,
        total_price: 1200000,
        unit_area: 180,
        bedrooms: 4,
        building_number: "A",
        unit_status: "under_construction",
        unit_type: "apartment",
        floor: "2",
      },
    ],
    [ids.client, ids.clients, { client_name: "عميل تجريبي · Fixture client" }],
    [ids.pointer, ids.portfolio, { project: ids.project }],
  ])
    await db.query("INSERT INTO records(id,model_id,data) VALUES($1,$2,$3)", [
      id,
      model,
      data,
    ]);
  await db.query("SELECT set_config('request.jwt.sub',$1,false)", [ids.auth]);
  await db.exec(
    readFileSync(
      new URL(
        "../../supabase/migrations/20261006043230_alkhoyool_inventory_commercial.sql",
        import.meta.url,
      ),
      "utf8",
    ),
  );
  return db;
}
