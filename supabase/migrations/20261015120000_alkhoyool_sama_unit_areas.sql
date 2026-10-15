-- SAMA (سما الخيول العربية) total unit areas from the developer's updated
-- price list «قائمة الأسعار الحصرية للمرحلة الأولى» (owner, 2026-10-15).
-- Only المساحة الإجمالية changed; prices, floors and layouts are unchanged.
-- Units 7–9 (building A3) are not on the list and keep their areas.
-- Each unit must still hold the previous list's area, so a hand edit made
-- since then stops the migration instead of being overwritten.
BEGIN;

DO $sama$
DECLARE
  v_units_model uuid := (SELECT id FROM public.models WHERE name = 'units');
  v_updated int;
BEGIN
  WITH area(id, code, old_area, new_area) AS (VALUES
    ('a509d74b-e49d-4d18-a2f7-7bafaf17a8ee'::uuid, 'A1-1',  312.07, 296),
    ('14f11331-89cd-409f-a413-277f073914f6'::uuid, 'A1-2',  207.07, 180),
    ('c37b6ccb-e9fb-4bfb-b015-aad328427586'::uuid, 'A1-3',  150.26, 178),
    ('3864216d-4be2-460b-adae-ffeb14bc9d06'::uuid, 'A2-4',  255,    247),
    ('327cba00-2a8e-4032-b29a-dd82ce9d8c1e'::uuid, 'A2-5',  224.48, 192),
    ('3270d827-afcd-4abf-9d59-b7b89071dc22'::uuid, 'A2-6',  158.63, 189),
    ('1a7758dc-4b65-4df3-a63c-8127800a1abf'::uuid, 'A4-10', 255,    247),
    ('e36bcdff-d118-4c7f-aafd-1a7a6e01955b'::uuid, 'A4-11', 224.48, 192),
    ('f0e699b4-1442-4445-963e-b8a33da58ef5'::uuid, 'A4-12', 158.63, 189),
    ('f4235a15-d5fc-4773-9210-32d6eecaf98a'::uuid, 'B5-13', 314,    330),
    ('4c52252a-f9e5-44ec-986b-cf6644b6f53c'::uuid, 'B5-14', 343,    402),
    ('ae068e11-79ad-43db-92ad-b64193d7c22e'::uuid, 'A6-15', 255,    247),
    ('2f198668-c9f4-4189-93f1-a60b5202f664'::uuid, 'A6-16', 224.48, 194),
    ('73499118-5f9f-48fa-b33d-d70c5bb04206'::uuid, 'A6-17', 158.63, 189)
  )
  UPDATE public.records r
     SET data = r.data || jsonb_build_object('total_area', a.new_area, 'source_total_area', a.new_area)
    FROM area a
   WHERE r.id = a.id
     AND r.model_id = v_units_model
     AND r.data->>'project_id' = '03254032-0754-4d2b-9739-d1a121eba74e'
     AND r.data->>'developer_unit_code' = a.code
     AND (r.data->>'total_area')::numeric = a.old_area;
  GET DIAGNOSTICS v_updated = ROW_COUNT;
  IF v_updated <> 14 THEN
    RAISE EXCEPTION 'SAMA unit areas: expected 14 units on the previous list, matched %', v_updated;
  END IF;
END
$sama$;

COMMIT;
