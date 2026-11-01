-- Detailed project and unit fields, grouped by the document that proves them.
-- Field names are the product's own: no official Saudi field list was found. Legal
-- values stay apart from marketing areas, identifiers stay text, and Hijri dates stay
-- as printed, because a value copied from a document must read exactly as printed.
-- Additive model configuration: no records, no storage and no access rules change.
BEGIN;
SET LOCAL lock_timeout = '5s';

-- Later product migrations add model fields through these, so each one stays short.
CREATE OR REPLACE FUNCTION app_private.model_add_fields(p_model text, p_section_en text, p_section_ar text, p_fields jsonb)
RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp
AS $$
DECLARE
  model_row public.models; sections jsonb; section jsonb; section_index integer; field jsonb; prepared jsonb;
BEGIN
  SELECT * INTO model_row FROM public.models WHERE name = p_model FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'No model named %', p_model; END IF;
  sections := model_row.schema->'sections';
  SELECT (ordinality - 1)::integer, value INTO section_index, section
    FROM jsonb_array_elements(sections) WITH ORDINALITY WHERE value->>'label_en' = p_section_en;
  IF NOT FOUND THEN
    section_index := jsonb_array_length(sections);
    section := jsonb_build_object('id', gen_random_uuid()::text, 'label_ar', p_section_ar, 'label_en', p_section_en,
      'order', section_index, 'is_base', false, 'fields', '[]'::jsonb);
    sections := sections || jsonb_build_array(section);
  END IF;
  FOR field IN SELECT value FROM jsonb_array_elements(p_fields) LOOP
    CONTINUE WHEN EXISTS (SELECT 1 FROM jsonb_array_elements(sections) s, LATERAL jsonb_array_elements(s->'fields') f
                           WHERE f->>'name' = field->>'name')
              OR EXISTS (SELECT 1 FROM jsonb_array_elements(section->'fields') f WHERE f->>'name' = field->>'name');
    prepared := field || jsonb_build_object('id', gen_random_uuid()::text, 'section_id', section->>'id',
      'order', jsonb_array_length(section->'fields'), 'required', coalesce((field->>'required')::boolean, false),
      'show_in_table', coalesce((field->>'show_in_table')::boolean, false));
    IF field ? 'table_columns' THEN
      prepared := jsonb_set(prepared, '{table_columns}', (SELECT jsonb_agg(c || jsonb_build_object('id', gen_random_uuid()::text))
        FROM jsonb_array_elements(field->'table_columns') c));
    END IF;
    IF field ? 'options' THEN
      prepared := jsonb_set(prepared, '{options}', (SELECT jsonb_agg(o || jsonb_build_object('id', gen_random_uuid()::text))
        FROM jsonb_array_elements(field->'options') o));
    END IF;
    section := jsonb_set(section, '{fields}', (section->'fields') || jsonb_build_array(prepared));
  END LOOP;
  sections := jsonb_set(sections, ARRAY[section_index::text], section);
  UPDATE public.models SET schema = jsonb_set(schema, '{sections}', sections), updated_at = now() WHERE id = model_row.id;
END $$;

CREATE OR REPLACE FUNCTION app_private.model_add_members(p_model text, p_field text, p_key text, p_members jsonb)
RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp
AS $$
DECLARE
  model_row public.models; sections jsonb; section_index integer; field_index integer; members jsonb; member jsonb;
  match_key text := CASE p_key WHEN 'options' THEN 'value' ELSE 'name' END;
BEGIN
  IF p_key NOT IN ('options', 'table_columns') THEN RAISE EXCEPTION 'Unknown member list %', p_key; END IF;
  SELECT * INTO model_row FROM public.models WHERE name = p_model FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'No model named %', p_model; END IF;
  sections := model_row.schema->'sections';
  SELECT (s.ordinality - 1)::integer, (f.ordinality - 1)::integer, f.value->p_key
    INTO section_index, field_index, members
    FROM jsonb_array_elements(sections) WITH ORDINALITY s,
         LATERAL jsonb_array_elements(s.value->'fields') WITH ORDINALITY f
   WHERE f.value->>'name' = p_field;
  IF NOT FOUND OR jsonb_typeof(members) IS DISTINCT FROM 'array' THEN
    RAISE EXCEPTION 'Field %.% has no %', p_model, p_field, p_key;
  END IF;
  FOR member IN SELECT value FROM jsonb_array_elements(p_members) LOOP
    CONTINUE WHEN EXISTS (SELECT 1 FROM jsonb_array_elements(members) m WHERE m->>match_key = member->>match_key);
    members := members || jsonb_build_array(member || jsonb_build_object('id', gen_random_uuid()::text));
  END LOOP;
  sections := jsonb_set(sections, ARRAY[section_index::text, 'fields', field_index::text, p_key], members);
  UPDATE public.models SET schema = jsonb_set(schema, '{sections}', sections), updated_at = now() WHERE id = model_row.id;
END $$;

REVOKE ALL ON FUNCTION app_private.model_add_fields(text, text, text, jsonb) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION app_private.model_add_members(text, text, text, jsonb) FROM PUBLIC, anon, authenticated;

-- Parcels: deed and survey report. Deed and surveyed areas are separate facts.
SELECT app_private.model_add_members('all_projects', 'project_parcels', 'table_columns', $json$[
  {"name":"ownership_document_type","label_ar":"نوع وثيقة الملكية","label_en":"Ownership document type","type":"text"},
  {"name":"register_number","label_ar":"رقم العقار في السجل العقاري","label_en":"Real estate register number","type":"text"},
  {"name":"block_number","label_ar":"رقم البلك","label_en":"Block number","type":"text"},
  {"name":"deed_area_m2","label_ar":"مساحة الصك (م²)","label_en":"Deed area (m²)","type":"number"},
  {"name":"surveyed_area_m2","label_ar":"المساحة حسب الرفع المساحي (م²)","label_en":"Surveyed area (m²)","type":"number"},
  {"name":"boundaries","label_ar":"الحدود والأطوال","label_en":"Boundaries and lengths","type":"text"},
  {"name":"encroachments","label_ar":"التعديات","label_en":"Encroachments","type":"text"}
]$json$::jsonb);

-- Buildings: national address, common-parts meter and owners' association.
SELECT app_private.model_add_members('all_projects', 'project_buildings', 'table_columns', $json$[
  {"name":"national_address","label_ar":"العنوان الوطني","label_en":"National address","type":"text"},
  {"name":"common_parts_meter","label_ar":"عداد الأجزاء المشتركة","label_en":"Common-parts meter","type":"text"},
  {"name":"owners_association_number","label_ar":"رقم جمعية الملاك","label_en":"Owners' association number","type":"text"}
]$json$::jsonb);

-- Building permits: what the printed permit states.
SELECT app_private.model_add_members('all_projects', 'building_permits', 'table_columns', $json$[
  {"name":"permit_type","label_ar":"نوع الرخصة","label_en":"Permit type","type":"text"},
  {"name":"permit_status","label_ar":"حالة الرخصة","label_en":"Permit status","type":"text"},
  {"name":"expiry_date_hijri","label_ar":"تاريخ الانتهاء (هجري)","label_en":"Expiry date (Hijri)","type":"text"},
  {"name":"building_use","label_ar":"استخدام المبنى","label_en":"Building use","type":"text"},
  {"name":"setbacks","label_ar":"الارتدادات","label_en":"Setbacks","type":"text"},
  {"name":"total_built_area_m2","label_ar":"مساحة البناء الكلي (م²)","label_en":"Total built area (m²)","type":"number"},
  {"name":"building_ratio_percent","label_ar":"نسبة البناء (٪)","label_en":"Building ratio (%)","type":"number"},
  {"name":"designer_office","label_ar":"المكتب المصمم","label_en":"Designer","type":"text"},
  {"name":"contractor","label_ar":"المقاول","label_en":"Contractor","type":"text"}
]$json$::jsonb);

-- Off-plan licence, escrow and advertising.
SELECT app_private.model_add_fields('all_projects', 'Off-plan sale and advertising', 'البيع على الخارطة والإعلان', $json$[
  {"name":"offplan_license_number","label_ar":"رقم ترخيص البيع على الخارطة","label_en":"Off-plan licence number","type":"text","width":"half"},
  {"name":"offplan_license_type","label_ar":"نوع الترخيص","label_en":"Licence type","type":"text","width":"half"},
  {"name":"escrow_account_reference","label_ar":"مرجع حساب الضمان","label_en":"Escrow account reference","type":"text","width":"half"},
  {"name":"escrow_bank","label_ar":"بنك حساب الضمان","label_en":"Escrow bank","type":"text","width":"half"},
  {"name":"project_consultant","label_ar":"الاستشاري الهندسي","label_en":"Engineering consultant","type":"text","width":"half"},
  {"name":"project_accountant","label_ar":"المحاسب القانوني","label_en":"Chartered accountant","type":"text","width":"half"},
  {"name":"construction_start_date","label_ar":"تاريخ بدء التنفيذ","label_en":"Construction start date","type":"date","width":"half"},
  {"name":"planned_delivery_date","label_ar":"تاريخ التسليم المخطط","label_en":"Planned delivery date","type":"date","width":"half"},
  {"name":"ad_license_number","label_ar":"رقم ترخيص الإعلان","label_en":"Advertising licence number","type":"text","width":"half"},
  {"name":"fal_license_number","label_ar":"رقم رخصة فال","label_en":"FAL licence number","type":"text","width":"half"}
]$json$::jsonb);

-- Where a legal value came from. The document reader fills this later; people can too.
SELECT app_private.model_add_fields('all_projects', 'Document sources', 'مصادر المستندات', $json$[
  {"name":"document_sources","label_ar":"مصادر البيانات النظامية","label_en":"Where legal values came from","type":"table","width":"full","table_storage":"inline","table_columns":[
    {"name":"field_name","label_ar":"الحقل","label_en":"Field","type":"text"},
    {"name":"printed_label","label_ar":"التسمية كما وردت","label_en":"Label as printed","type":"text"},
    {"name":"document_type","label_ar":"نوع المستند","label_en":"Document type","type":"text"},
    {"name":"file_reference","label_ar":"مرجع الملف","label_en":"File reference","type":"text"},
    {"name":"page_number","label_ar":"الصفحة","label_en":"Page","type":"number"}
  ]}
]$json$::jsonb);

-- Unit title and sorting: deed, sorting certificate and disclosure statement.
SELECT app_private.model_add_fields('units', 'Unit title and legal notes', 'صك الوحدة والبيانات النظامية', $json$[
  {"name":"unit_deed_number","label_ar":"رقم صك الوحدة","label_en":"Unit deed number","type":"text","width":"half"},
  {"name":"unit_deed_date_hijri","label_ar":"تاريخ صك الوحدة (هجري)","label_en":"Unit deed date (Hijri)","type":"text","width":"half"},
  {"name":"unit_register_number","label_ar":"رقم الوحدة في السجل العقاري","label_en":"Unit register number","type":"text","width":"half"},
  {"name":"farz_certificate_number","label_ar":"رقم شهادة الفرز","label_en":"Sorting certificate number","type":"text","width":"half"},
  {"name":"common_parts_share_percent","label_ar":"الحصة في الأجزاء المشتركة (٪)","label_en":"Share of common parts (%)","type":"number","width":"half"},
  {"name":"common_share_basis","label_ar":"أساس الحصة","label_en":"Basis of the share","type":"dropdown","width":"half","options":[
    {"value":"area","label_ar":"المساحة","label_en":"Area"},
    {"value":"value_and_area","label_ar":"القيمة والمساحة","label_en":"Value and area"}
  ]},
  {"name":"electricity_meter","label_ar":"رقم عداد الكهرباء","label_en":"Electricity meter","type":"text","width":"half"},
  {"name":"unit_annexes","label_ar":"الملحقات","label_en":"Annexes","type":"textarea","width":"full"},
  {"name":"unit_contents","label_ar":"محتويات الوحدة","label_en":"Unit contents","type":"textarea","width":"full"},
  {"name":"unit_defects","label_ar":"العيوب","label_en":"Defects","type":"textarea","width":"full"},
  {"name":"unit_restrictions","label_ar":"القيود","label_en":"Restrictions","type":"textarea","width":"full"}
]$json$::jsonb);

-- Areas as a sale contract states them, kept apart from the registered and marketing areas.
SELECT app_private.model_add_fields('units', 'Contract areas', 'مساحات العقد', $json$[
  {"name":"contract_built_area","label_ar":"مساحة البناء في العقد (م²)","label_en":"Built area in the contract (m²)","type":"number","width":"half"},
  {"name":"built_area_includes_balconies","label_ar":"تشمل الشرفات","label_en":"Includes balconies","type":"checkbox","width":"half"},
  {"name":"contract_yard_area","label_ar":"مساحة الفناء في العقد (م²)","label_en":"Yard area in the contract (m²)","type":"number","width":"half"},
  {"name":"land_included_in_sale","label_ar":"الأرض ضمن البيع","label_en":"Land included in the sale","type":"checkbox","width":"half"}
]$json$::jsonb);

SELECT app_private.model_add_fields('units', 'Document sources', 'مصادر المستندات', $json$[
  {"name":"document_sources","label_ar":"مصادر البيانات النظامية","label_en":"Where legal values came from","type":"table","width":"full","table_storage":"inline","table_columns":[
    {"name":"field_name","label_ar":"الحقل","label_en":"Field","type":"text"},
    {"name":"printed_label","label_ar":"التسمية كما وردت","label_en":"Label as printed","type":"text"},
    {"name":"document_type","label_ar":"نوع المستند","label_en":"Document type","type":"text"},
    {"name":"file_reference","label_ar":"مرجع الملف","label_en":"File reference","type":"text"},
    {"name":"page_number","label_ar":"الصفحة","label_en":"Page","type":"number"}
  ]}
]$json$::jsonb);

-- The ministry separates a room with bathing fixtures from a toilet-only room.
SELECT app_private.model_add_fields('units', 'Layout', 'التخطيط', $json$[
  {"name":"toilet_rooms","label_ar":"دورات المياه","label_en":"Toilet rooms","type":"number","width":"half"}
]$json$::jsonb);

-- The owner's examples, taken literally until corrected.
SELECT app_private.model_add_members('units', 'unit_components', 'options', $json$[
  {"value":"ساونا","label_ar":"ساونا","label_en":"Sauna"},
  {"value":"دش-استحمام","label_ar":"دش استحمام","label_en":"Shower"}
]$json$::jsonb);

COMMIT;
