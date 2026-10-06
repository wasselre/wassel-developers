-- Owner-approved additive model configuration; no records, RLS or storage writes.
-- Resolve models by slug, preserve current schemas under row locks, fail atomically.
DO $legal_fields$
DECLARE
  specification jsonb := $specification$[
  {
    "model": "all_projects",
    "sections": [
      {
        "label_ar": "الأرض والصكوك والمباني",
        "label_en": "Land, titles and buildings",
        "fields": [
          {
            "name": "project_parcels",
            "label_ar": "القطع والمخططات والصكوك الأم",
            "label_en": "Parcels, plans and parent titles",
            "type": "table",
            "width": "full",
            "required": false,
            "show_in_table": false,
            "table_columns": [
              {
                "name": "parcel_reference",
                "label_ar": "مرجع القطعة",
                "label_en": "Parcel reference",
                "type": "text"
              },
              {
                "name": "plan_number",
                "label_ar": "رقم المخطط",
                "label_en": "Plan number",
                "type": "text"
              },
              {
                "name": "parcel_number",
                "label_ar": "رقم القطعة",
                "label_en": "Parcel number",
                "type": "text"
              },
              {
                "name": "parent_title_number",
                "label_ar": "رقم الصك الأم",
                "label_en": "Parent title number",
                "type": "text"
              },
              {
                "name": "parent_title_date_hijri",
                "label_ar": "تاريخ الصك الأم (هجري)",
                "label_en": "Parent title date (Hijri)",
                "type": "text"
              },
              {
                "name": "land_area_m2",
                "label_ar": "مساحة الأرض (م²)",
                "label_en": "Land area (m²)",
                "type": "number"
              }
            ],
            "table_storage": "inline"
          },
          {
            "name": "project_buildings",
            "label_ar": "هويات المباني",
            "label_en": "Building identities",
            "type": "table",
            "width": "full",
            "required": false,
            "show_in_table": false,
            "table_columns": [
              {
                "name": "building_reference",
                "label_ar": "مرجع المبنى",
                "label_en": "Building reference",
                "type": "text"
              },
              {
                "name": "property_number",
                "label_ar": "رقم العقار",
                "label_en": "Official property number",
                "type": "text"
              },
              {
                "name": "parcel_reference",
                "label_ar": "مرجع القطعة",
                "label_en": "Parcel reference",
                "type": "text"
              },
              {
                "name": "land_area_m2",
                "label_ar": "مساحة أرض المبنى (م²)",
                "label_en": "Building land area (m²)",
                "type": "number"
              }
            ],
            "table_storage": "inline"
          }
        ]
      },
      {
        "label_ar": "الرخص والقرارات والشهادات",
        "label_en": "Permits and certificates",
        "fields": [
          {
            "name": "building_permits",
            "label_ar": "رخص البناء",
            "label_en": "Building permits",
            "type": "table",
            "width": "full",
            "required": false,
            "show_in_table": false,
            "table_columns": [
              {
                "name": "permit_number",
                "label_ar": "رقم الرخصة",
                "label_en": "Permit number",
                "type": "text"
              },
              {
                "name": "issue_date_hijri",
                "label_ar": "تاريخ الإصدار (هجري)",
                "label_en": "Issue date (Hijri)",
                "type": "text"
              },
              {
                "name": "parcel_reference",
                "label_ar": "مرجع القطعة",
                "label_en": "Parcel reference",
                "type": "text"
              },
              {
                "name": "building_reference",
                "label_ar": "مرجع المبنى",
                "label_en": "Building reference",
                "type": "text"
              },
              {
                "name": "notes",
                "label_ar": "ملاحظات",
                "label_en": "Notes",
                "type": "textarea"
              }
            ],
            "table_storage": "inline"
          },
          {
            "name": "building_permit_files",
            "label_ar": "مستندات رخص البناء",
            "label_en": "Building permit documents",
            "type": "attachment",
            "width": "full",
            "required": false,
            "show_in_table": false
          },
          {
            "name": "survey_reports",
            "label_ar": "القرارات المساحية",
            "label_en": "Survey reports",
            "type": "table",
            "width": "full",
            "required": false,
            "show_in_table": false,
            "table_columns": [
              {
                "name": "report_number",
                "label_ar": "رقم القرار المساحي",
                "label_en": "Survey report number",
                "type": "text"
              },
              {
                "name": "balady_reference",
                "label_ar": "مرجع بلدي",
                "label_en": "Balady reference",
                "type": "text"
              },
              {
                "name": "issue_date_hijri",
                "label_ar": "تاريخ الإصدار (هجري)",
                "label_en": "Issue date (Hijri)",
                "type": "text"
              },
              {
                "name": "parcel_reference",
                "label_ar": "مرجع القطعة",
                "label_en": "Parcel reference",
                "type": "text"
              },
              {
                "name": "notes",
                "label_ar": "ملاحظات",
                "label_en": "Notes",
                "type": "textarea"
              }
            ],
            "table_storage": "inline"
          },
          {
            "name": "survey_report_files",
            "label_ar": "مستندات القرارات المساحية",
            "label_en": "Survey report documents",
            "type": "attachment",
            "width": "full",
            "required": false,
            "show_in_table": false
          },
          {
            "name": "occupancy_certificates",
            "label_ar": "شهادات الإشغال",
            "label_en": "Occupancy certificates",
            "type": "table",
            "width": "full",
            "required": false,
            "show_in_table": false,
            "table_columns": [
              {
                "name": "certificate_number",
                "label_ar": "رقم الشهادة",
                "label_en": "Certificate number",
                "type": "text"
              },
              {
                "name": "issue_date_hijri",
                "label_ar": "تاريخ الإصدار (هجري)",
                "label_en": "Issue date (Hijri)",
                "type": "text"
              },
              {
                "name": "permit_number",
                "label_ar": "رقم رخصة البناء",
                "label_en": "Building permit number",
                "type": "text"
              },
              {
                "name": "parcel_reference",
                "label_ar": "مرجع القطعة",
                "label_en": "Parcel reference",
                "type": "text"
              },
              {
                "name": "building_reference",
                "label_ar": "مرجع المبنى",
                "label_en": "Building reference",
                "type": "text"
              },
              {
                "name": "notes",
                "label_ar": "ملاحظات",
                "label_en": "Notes",
                "type": "textarea"
              }
            ],
            "table_storage": "inline"
          },
          {
            "name": "occupancy_certificate_files",
            "label_ar": "مستندات شهادات الإشغال",
            "label_en": "Occupancy certificate documents",
            "type": "attachment",
            "width": "full",
            "required": false,
            "show_in_table": false
          }
        ]
      }
    ]
  },
  {
    "model": "units",
    "sections": [
      {
        "label_ar": "هوية الفرز",
        "label_en": "Subdivision identity",
        "fields": [
          {
            "name": "farz_unit_id",
            "label_ar": "الرقم الرسمي للوحدة (فرز)",
            "label_en": "Official subdivision unit ID",
            "type": "text",
            "width": "half",
            "required": false,
            "show_in_table": false
          },
          {
            "name": "farz_unit_label",
            "label_ar": "مسمى الوحدة في الفرز",
            "label_en": "Subdivision unit label",
            "type": "text",
            "width": "half",
            "required": false,
            "show_in_table": false
          },
          {
            "name": "farz_unit_type",
            "label_ar": "نوع الوحدة في الفرز",
            "label_en": "Subdivision unit type",
            "type": "text",
            "width": "half",
            "required": false,
            "show_in_table": false
          },
          {
            "name": "farz_report_number",
            "label_ar": "رقم محضر الفرز",
            "label_en": "Subdivision report number",
            "type": "text",
            "width": "half",
            "required": false,
            "show_in_table": false
          },
          {
            "name": "farz_request_number",
            "label_ar": "رقم طلب الفرز",
            "label_en": "Subdivision request number",
            "type": "text",
            "width": "half",
            "required": false,
            "show_in_table": false
          },
          {
            "name": "farz_report_date_hijri",
            "label_ar": "تاريخ محضر الفرز (هجري)",
            "label_en": "Subdivision report date (Hijri)",
            "type": "text",
            "width": "half",
            "required": false,
            "show_in_table": false
          },
          {
            "name": "parcel_reference",
            "label_ar": "مرجع القطعة",
            "label_en": "Parcel reference",
            "type": "text",
            "width": "half",
            "required": false,
            "show_in_table": false
          },
          {
            "name": "property_number",
            "label_ar": "رقم العقار الرسمي",
            "label_en": "Official building/property number",
            "type": "text",
            "width": "half",
            "required": false,
            "show_in_table": false
          },
          {
            "name": "farz_report_files",
            "label_ar": "مستندات الفرز",
            "label_en": "Subdivision documents",
            "type": "attachment",
            "width": "full",
            "required": false,
            "show_in_table": false
          }
        ]
      },
      {
        "label_ar": "المساحات المسجلة وحصص الملكية",
        "label_en": "Registered areas and ownership",
        "fields": [
          {
            "name": "registered_unit_area",
            "label_ar": "مساحة الوحدة المسجلة (م²)",
            "label_en": "Registered unit area (m²)",
            "type": "number",
            "width": "half",
            "required": false,
            "show_in_table": false
          },
          {
            "name": "registered_private_area",
            "label_ar": "المساحة الخاصة المسجلة (م²)",
            "label_en": "Registered private area (m²)",
            "type": "number",
            "width": "half",
            "required": false,
            "show_in_table": false
          },
          {
            "name": "registered_common_area",
            "label_ar": "المساحة المشتركة المسجلة (م²)",
            "label_en": "Registered common area (m²)",
            "type": "number",
            "width": "half",
            "required": false,
            "show_in_table": false
          },
          {
            "name": "registered_exclusive_common_area",
            "label_ar": "المساحة المشتركة الحصرية المسجلة (م²)",
            "label_en": "Registered exclusive common area (m²)",
            "type": "number",
            "width": "half",
            "required": false,
            "show_in_table": false
          },
          {
            "name": "ownership_land_share_area",
            "label_ar": "حصة الوحدة من الأرض (م²)",
            "label_en": "Unit land ownership share (m²)",
            "type": "number",
            "width": "half",
            "required": false,
            "show_in_table": false
          },
          {
            "name": "ownership_land_share_percent",
            "label_ar": "نسبة حصة الوحدة من الأرض (%)",
            "label_en": "Unit land ownership share (%)",
            "type": "number",
            "width": "half",
            "required": false,
            "show_in_table": false
          }
        ]
      },
      {
        "label_ar": "مستويات الوحدة",
        "label_en": "Unit levels",
        "fields": [
          {
            "name": "unit_levels",
            "label_ar": "المستويات التي تشملها الوحدة",
            "label_en": "Occupied unit levels",
            "type": "multiselect",
            "width": "full",
            "required": false,
            "show_in_table": false
          }
        ]
      }
    ]
  }
]$specification$::jsonb;
  model_spec jsonb; section_spec jsonb; field_spec jsonb; column_spec jsonb;
  model_id uuid; target_schema jsonb; original_schema jsonb; sections jsonb;
  section_index integer; existing_section jsonb; section_id text; new_field jsonb;
  fields jsonb; existing_field jsonb; columns jsonb; new_column jsonb;
  floor_options jsonb; required_option jsonb; options jsonb; existing_option jsonb;
  target_count integer; matching_count integer;
BEGIN
  FOR model_spec IN SELECT value FROM jsonb_array_elements(specification) LOOP
    SELECT count(*) INTO target_count FROM public.models WHERE name = model_spec->>'model';
    IF target_count <> 1 THEN
      RAISE EXCEPTION 'Expected one model %, found %', model_spec->>'model', target_count;
    END IF;
    SELECT id, schema INTO model_id, target_schema FROM public.models
      WHERE name = model_spec->>'model' FOR UPDATE;
    original_schema := target_schema;
    IF jsonb_typeof(target_schema->'sections') IS DISTINCT FROM 'array' THEN
      RAISE EXCEPTION 'Malformed sections for model %', model_spec->>'model';
    END IF;
    sections := target_schema->'sections';
    IF EXISTS (
      SELECT 1 FROM jsonb_array_elements(sections) s
      WHERE jsonb_typeof(s->'fields') IS DISTINCT FROM 'array'
    ) THEN RAISE EXCEPTION 'Malformed fields for model %', model_spec->>'model'; END IF;
    IF EXISTS (
      SELECT 1 FROM jsonb_array_elements(sections) s,
      LATERAL jsonb_array_elements(s->'fields') f
      GROUP BY f->>'name' HAVING count(*) > 1
    ) THEN RAISE EXCEPTION 'Duplicate field names for model %', model_spec->>'model'; END IF;

    FOR section_spec IN SELECT value FROM jsonb_array_elements(model_spec->'sections') LOOP
      SELECT count(*) INTO matching_count FROM jsonb_array_elements(sections) s
        WHERE s->>'label_en' = section_spec->>'label_en';
      IF matching_count > 1 THEN RAISE EXCEPTION 'Duplicate legal section'; END IF;
      SELECT (ordinality - 1)::integer, value INTO section_index, existing_section
        FROM jsonb_array_elements(sections) WITH ORDINALITY
        WHERE value->>'label_en' = section_spec->>'label_en';
      IF NOT FOUND THEN
        section_index := jsonb_array_length(sections);
        existing_section := jsonb_build_object(
          'id', gen_random_uuid()::text, 'label_ar', section_spec->>'label_ar',
          'label_en', section_spec->>'label_en', 'order', section_index,
          'is_base', false, 'fields', '[]'::jsonb
        );
        sections := sections || jsonb_build_array(existing_section);
      END IF;
      section_id := existing_section->>'id';
      IF nullif(section_id, '') IS NULL OR coalesce((existing_section->>'is_mirrored')::boolean, false) THEN
        RAISE EXCEPTION 'Invalid legal section %', section_spec->>'label_en';
      END IF;
      fields := existing_section->'fields';

      FOR field_spec IN SELECT value FROM jsonb_array_elements(section_spec->'fields') LOOP
        SELECT f INTO existing_field FROM jsonb_array_elements(sections) s,
          LATERAL jsonb_array_elements(s->'fields') f WHERE f->>'name' = field_spec->>'name';
        -- Also include additions accumulated in this section.
        IF NOT FOUND THEN
          SELECT f INTO existing_field FROM jsonb_array_elements(fields) f
            WHERE f->>'name' = field_spec->>'name';
        END IF;

        options := NULL;
        IF field_spec->>'name' = 'unit_levels' THEN
          SELECT f->'options' INTO floor_options FROM jsonb_array_elements(sections) s,
            LATERAL jsonb_array_elements(s->'fields') f WHERE f->>'name' = 'floor' AND f->>'type' = 'dropdown';
          IF jsonb_typeof(floor_options) IS DISTINCT FROM 'array' THEN
            RAISE EXCEPTION 'Existing floor options are required for unit levels';
          END IF;
          SELECT coalesce(jsonb_agg((o - 'id') || jsonb_build_object('id', gen_random_uuid()::text)), '[]'::jsonb)
            INTO options FROM jsonb_array_elements(floor_options) o;
          FOR required_option IN SELECT value FROM jsonb_array_elements(
            '[{"value":"ملحق","label_ar":"ملحق","label_en":"Annex"},{"value":"قبو","label_ar":"قبو","label_en":"Basement"}]'::jsonb
          ) LOOP
            IF NOT EXISTS (SELECT 1 FROM jsonb_array_elements(options) o WHERE o->>'value' = required_option->>'value') THEN
              options := options || jsonb_build_array(required_option || jsonb_build_object('id', gen_random_uuid()::text));
            END IF;
          END LOOP;
        END IF;

        IF existing_field IS NOT NULL THEN
          IF existing_field->>'type' IS DISTINCT FROM field_spec->>'type' THEN
            RAISE EXCEPTION 'Incompatible field %.%', model_spec->>'model', field_spec->>'name';
          END IF;
          IF field_spec->>'type' = 'table' THEN
            IF jsonb_typeof(existing_field->'table_columns') IS DISTINCT FROM 'array' THEN
              RAISE EXCEPTION 'Missing columns for %', field_spec->>'name';
            END IF;
            FOR column_spec IN SELECT value FROM jsonb_array_elements(field_spec->'table_columns') LOOP
              IF (SELECT count(*) FROM jsonb_array_elements(existing_field->'table_columns') c
                  WHERE c->>'name' = column_spec->>'name' AND c->>'type' = column_spec->>'type') <> 1 THEN
                RAISE EXCEPTION 'Incompatible column %.%', field_spec->>'name', column_spec->>'name';
              END IF;
            END LOOP;
          END IF;
          IF options IS NOT NULL THEN
            IF jsonb_typeof(existing_field->'options') IS DISTINCT FROM 'array' THEN RAISE EXCEPTION 'Missing level options'; END IF;
            FOR required_option IN SELECT value FROM jsonb_array_elements(options) LOOP
              IF NOT EXISTS (SELECT 1 FROM jsonb_array_elements(existing_field->'options') o
                WHERE o->>'value' = required_option->>'value') THEN
                RAISE EXCEPTION 'Missing level option %', required_option->>'value';
              END IF;
            END LOOP;
          END IF;
          CONTINUE;
        END IF;

        new_field := field_spec || jsonb_build_object(
          'id', gen_random_uuid()::text, 'section_id', section_id, 'order', jsonb_array_length(fields)
        );
        IF field_spec->>'type' = 'table' THEN
          columns := '[]'::jsonb;
          FOR column_spec IN SELECT value FROM jsonb_array_elements(field_spec->'table_columns') LOOP
            new_column := column_spec || jsonb_build_object('id', gen_random_uuid()::text);
            columns := columns || jsonb_build_array(new_column);
          END LOOP;
          new_field := jsonb_set(new_field, '{table_columns}', columns);
        END IF;
        IF options IS NOT NULL THEN new_field := new_field || jsonb_build_object('options', options); END IF;
        fields := fields || jsonb_build_array(new_field);
      END LOOP;
      existing_section := jsonb_set(existing_section, '{fields}', fields);
      sections := jsonb_set(sections, ARRAY[section_index::text], existing_section);
    END LOOP;
    target_schema := jsonb_set(target_schema, '{sections}', sections);
    IF target_schema IS DISTINCT FROM original_schema THEN
      UPDATE public.models SET schema = target_schema, updated_at = now() WHERE id = model_id;
    END IF;
  END LOOP;
END
$legal_fields$;
