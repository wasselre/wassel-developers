import { readFileSync, writeFileSync } from 'node:fs';
import assert from 'node:assert/strict';
const path = 'supabase/migrations/20261007111625_alkhoyool_reservation_documents.sql';
const baseline = readFileSync('supabase/migrations/20261006043230_alkhoyool_inventory_commercial.sql','utf8');
let action = baseline.match(/CREATE FUNCTION alkhoyool_private\.inventory_action[\s\S]*?END \$f\$;/)[0].replace('CREATE FUNCTION','CREATE OR REPLACE FUNCTION');
action=action.replace('DECLARE u public.records%ROWTYPE;','<<inventory_operation>>\nDECLARE u public.records%ROWTYPE;');
const replace = (before,after) => { assert.equal(action.split(before).length,2); action=action.replace(before,after); };
replace("   client:=alkhoyool_private.inventory_id(p_payload->'client_id');", "   IF p_transaction IS NOT NULL AND EXISTS(SELECT 1 FROM public.alkhoyool_inventory_documents WHERE transaction_id=p_transaction) THEN RAISE EXCEPTION 'Generated reservation is immutable; cancel it and create a new reservation'; END IF;\n   client:=alkhoyool_private.inventory_id(p_payload->'client_id');");
replace(' IF kind IS NOT NULL THEN',' IF kind IS NOT NULL AND NOT EXISTS(SELECT 1 FROM public.alkhoyool_inventory_documents WHERE transaction_id=new_tx_id AND alkhoyool_inventory_documents.kind=inventory_operation.kind) THEN');
action=action.replaceAll("status NOT IN ('available','under_offer')","status NOT IN ('available','under_offer','requested_reservation')");
action=action.replace("data->>'reservation_status'='confirmed' AND (data->>'expires_at')::timestamptz<=now()","data->>'reservation_status' IN ('draft','confirmed') AND (data->>'expires_at')::timestamptz<=now()");
const extract=(name)=>baseline.match(new RegExp(`CREATE FUNCTION alkhoyool_private\\.${name}[\\s\\S]*?END \\$f\\$;`))[0].replace('CREATE FUNCTION','CREATE OR REPLACE FUNCTION');
let guard=extract('inventory_guard');
guard=guard.replace("NEW.data->'management_hold' IS DISTINCT FROM OLD.data->'management_hold'","NEW.data->'management_hold' IS DISTINCT FROM OLD.data->'management_hold' OR NEW.data->'unit_stage' IS DISTINCT FROM OLD.data->'unit_stage'");
guard=guard.replace("NEW.data:=NEW.data||'{\"unit_status\":\"available\"}';","NEW.data:=(NEW.data-'unit_stage')||'{\"unit_status\":\"available\"}';");
let totals=extract('inventory_project_totals');
totals=totals.replaceAll("IN ('available','under_offer')","IN ('available','under_offer','requested_reservation')").replace("'under_offer',count(*)", "'requested_reservation',count(*) FILTER(WHERE data->>'unit_status'='requested_reservation'),'under_offer',count(*)");
const salesBaseline=readFileSync('supabase/migrations/20261007101311_alkhoyool_sales_process_stages.sql','utf8');
let sales=salesBaseline.match(/CREATE OR REPLACE FUNCTION alkhoyool_private\.sales_effects\(\)[\s\S]*?END \$\$;/)[0];
assert.ok(sales.includes("THEN 'تم الحجز' ELSE 'تم إنشاء طلب حجز'"));
sales=sales.replace("THEN 'تم الحجز' ELSE 'تم إنشاء طلب حجز'","THEN 'تم تأكيد الحجز' ELSE 'تم إنشاء طلب حجز'");
sales=sales.replace(" ELSIF n='financing'",` ELSIF n='reservations' AND NEW.data->>'reservation_status' IN ('cancelled','expired') AND (TG_OP='INSERT' OR OLD.data->>'reservation_status' IS DISTINCT FROM NEW.data->>'reservation_status') THEN
 status:=CASE
 WHEN EXISTS(SELECT 1 FROM records other WHERE other.model_id=NEW.model_id AND other.id<>NEW.id AND alkhoyool_private.sales_id(other.data->'client_id')=cid::text AND other.data->>'reservation_status'='confirmed' AND (other.data->>'expires_at')::timestamptz>now()) THEN 'تم تأكيد الحجز'
 WHEN EXISTS(SELECT 1 FROM records other WHERE other.model_id=NEW.model_id AND other.id<>NEW.id AND alkhoyool_private.sales_id(other.data->'client_id')=cid::text AND other.data->>'reservation_status'='draft' AND (other.data->>'expires_at')::timestamptz>now()) THEN 'تم إنشاء طلب حجز'
 WHEN NEW.data->>'reservation_status'='cancelled' THEN 'تم إلغاء الحجز' ELSE 'انتهت مدة الحجز' END;
 IF status IN ('تم إلغاء الحجز','انتهت مدة الحجز') THEN PERFORM alkhoyool_private.sales_cancel(cid,'["reservation_payment_follow_up"]','reservation_closed'); END IF;
 ELSIF n='financing'`);
writeFileSync(path,`-- Forward migration: generate requested reservations and frozen documents before manual confirmation.\n-- Client and unit stages/statuses update atomically through existing guarded actions.\n-- No live application here. Existing grants, locks and historical PDFs are preserved.\nBEGIN;\n${action}\n\n${guard}\n\n${totals}\n\n${sales}\n\n${readFileSync('scripts/reservation-qa/states.sql','utf8')}\n\n${readFileSync('scripts/reservation-qa/functions.sql','utf8')}\nCOMMIT;\n`);
