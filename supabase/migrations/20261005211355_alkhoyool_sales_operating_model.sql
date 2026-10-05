-- Prepared for coordinated review; not applied to shared resources.
BEGIN;
-- Included by generate-sales-migration.mjs in the CLI-created migration.
-- Internal functions are private. Public wrappers execute as the caller and
-- private implementations enforce identity/authorization before any mutation.
CREATE TABLE public.alk_sales_agents (
 user_id uuid PRIMARY KEY REFERENCES public.users(id), role text NOT NULL CHECK(role IN ('agent','manager')),
 available boolean NOT NULL DEFAULT true, daily_limit integer NOT NULL DEFAULT 40 CHECK(daily_limit BETWEEN 1 AND 1000),
 project_ids uuid[] NOT NULL DEFAULT '{}'
);
CREATE TABLE public.alk_sales_policy (
 id boolean PRIMARY KEY DEFAULT true CHECK(id), config jsonb NOT NULL, catalog jsonb NOT NULL
);
CREATE TABLE public.alk_sales_project_mappings (
 signal text NOT NULL CHECK(signal IN ('form','campaign','ad')), value text NOT NULL CHECK(length(trim(value))>0),
 project_id uuid NOT NULL REFERENCES public.records(id), PRIMARY KEY(signal,value,project_id)
);
CREATE TABLE public.alk_sales_allocations (
 task_id uuid PRIMARY KEY REFERENCES public.records(id) ON DELETE RESTRICT,
 agent_id uuid REFERENCES public.users(id), working_day date NOT NULL, reason text NOT NULL,
 project_id uuid, allocated_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX ON public.alk_sales_allocations(working_day,agent_id);
CREATE TABLE public.alk_sales_events (event_key text PRIMARY KEY, client_id uuid REFERENCES public.records(id), created_at timestamptz NOT NULL DEFAULT now());
ALTER TABLE public.alk_sales_agents ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.alk_sales_policy ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.alk_sales_project_mappings ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.alk_sales_allocations ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.alk_sales_events ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.alk_sales_agents,public.alk_sales_policy,public.alk_sales_project_mappings,public.alk_sales_allocations,public.alk_sales_events FROM anon,authenticated;

INSERT INTO public.alk_sales_policy(id,config,catalog) VALUES(true,$policy${"hot_lead_minutes":5,"whatsapp_wait_hours":24,"whatsapp_escalation_days":5,"after_visit_attempt_cap":3,"no_show_hours":24,"unknown_project":"any_available","cancelled_tasks_count":true}$policy$::jsonb,$catalog${"stages":[{"value":"جديد","label_ar":"جديد","label_en":"New","order":0,"color":"#3B82F6","followup_types":["appointment_booking_call"]},{"value":"الاتصال لحجز موعد","label_ar":"الاتصال لحجز موعد","label_en":"Appointment Booking","order":1,"color":"#C09B5F","followup_types":["appointment_booking_call","whatsapp_follow_up"]},{"value":"موعد زيارة","label_ar":"موعد زيارة","label_en":"Appointment Scheduled","order":2,"color":"#10B981","followup_types":["appointment_confirmation_call","same_day_appointment_confirmation","no_show_recovery_call"]},{"value":"زيارة","label_ar":"زيارة","label_en":"Visit","order":3,"color":"#10B981","followup_types":["follow_up_call_after_visit"]},{"value":"متابعة بعد الزيارة","label_ar":"متابعة بعد الزيارة","label_en":"After-Visit Follow-up","order":4,"color":"#C09B5F","followup_types":["follow_up_call_after_visit"]},{"value":"عرض سعر","label_ar":"عرض سعر","label_en":"Offer","order":5,"color":"#C09B5F","followup_types":["offer_follow_up"]},{"value":"حجز","label_ar":"حجز","label_en":"Reservation","order":6,"color":"#10B981","followup_types":["reservation_payment_follow_up"]},{"value":"تمويل","label_ar":"تمويل","label_en":"Financing","order":7,"color":"#C09B5F","followup_types":["financing_follow_up"]},{"value":"الإفراغ","label_ar":"الإفراغ","label_en":"Ownership Transfer","order":8,"color":"#C09B5F","followup_types":["ownership_transfer_follow_up"]},{"value":"مغلق ناجح","label_ar":"مغلق ناجح","label_en":"Closed Won","order":9,"color":"#10B981","followup_types":[]},{"value":"غير مؤهل","label_ar":"غير مؤهل","label_en":"Unqualified","order":10,"color":"#6B7280","followup_types":[]},{"value":"خاسر","label_ar":"خاسر","label_en":"Lost","order":11,"color":"#8E4E3A","followup_types":[]},{"value":"يريد إيجار","label_ar":"يريد إيجار","label_en":"Wants Rent","order":12,"color":"#8E4E3A","followup_types":[]},{"value":"طلب غير مجاب","label_ar":"طلب غير مجاب","label_en":"Unanswered Request","order":13,"color":"#8B5CF6","followup_types":[],"is_suspended":true}],"followup_types":[{"type":"appointment_booking_call","label_ar":"مكالمة حجز موعد","label_en":"Appointment Booking Call","objective_ar":"حجز موعد زيارة للمشروع","objective_en":"Book a project visit","primary_channel":"call","stage":"الاتصال لحجز موعد","context_blocks":["lead_source","preferred_project"],"preference_summary_fields":["budget","location","preferred_unit_type","preferred_area","preferred_language"],"script":{"ar":["ما المنطقة التي تهمك؟","ما نطاق الميزانية المناسب لك؟","هل البحث للاستخدام الشخصي أم للاستثمار؟","هل يناسبك تحديد موعد زيارة قريبًا؟"],"en":["Which area interests you?","What budget range are you considering?","Personal use or investment?","Could we schedule a project visit soon?"]},"allowed_outcomes":[{"value":"appointment_booked","requires":{"actual_datetime":true,"appointment_created":true},"next_action_preview":{"kind":"book_appointment","note_en":"Create appointment → confirmation follow-ups","note_ar":"إنشاء موعد → متابعات تأكيد"}},{"value":"interested","requires":{"actual_datetime":true},"client_update_preview":{"stage":"الاتصال لحجز موعد","status":"مهتم"},"next_action_preview":{"kind":"create_followup","create_followup_type":"whatsapp_follow_up","delay_days":1}},{"value":"no_answer","requires":{"actual_datetime":true},"client_update_preview":{"status":"لا يوجد رد","note_en":"No answer — schedule retry","note_ar":"لا يوجد رد — جدولة محاولة"},"next_action_preview":{"kind":"create_followup","create_followup_type":"appointment_booking_call","delay_days":1}},{"value":"recontact_later","requires":{"actual_datetime":true,"reschedule_contact_date":true},"client_update_preview":{"status":"إعادة تواصل لاحقًا"},"next_action_preview":{"kind":"schedule_recontact","create_followup_type":"appointment_booking_call","use_field":"reschedule_contact_date"}},{"value":"not_interested","requires":{"actual_datetime":true,"lost_reason":true,"outcome_notes":true},"client_update_preview":{"stage":"غير مؤهل","status":"غير مهتم"},"is_terminal":true},{"value":"wants_rent","requires":{"actual_datetime":true},"client_update_preview":{"stage":"يريد إيجار","status":"يريد إيجار"},"is_terminal":true},{"value":"invalid_number","requires":{"actual_datetime":true,"lost_reason":true},"client_update_preview":{"stage":"غير مؤهل","status":"رقم خاطئ"},"is_terminal":true},{"value":"duplicate","requires":{"actual_datetime":true,"lost_reason":true},"client_update_preview":{"stage":"غير مؤهل","status":"مكرر"},"is_terminal":true}]},{"type":"whatsapp_follow_up","label_ar":"متابعة واتساب","label_en":"WhatsApp Follow-up","objective_ar":"متابعة رد العميل على المشروع","objective_en":"Follow up on the client's response to the project","primary_channel":"whatsapp","stage":"الاتصال لحجز موعد","context_blocks":["whatsapp_status","preferred_project"],"preference_summary_fields":["budget","preferred_unit_type","preferred_language"],"script":{"ar":["أُرسل المشروع للعميل بعد المكالمة — تحقّق أولاً إن كان قد ردّ.","إن ردّ: أكمل المحادثة وسجّل النتيجة على هذه المهمة.","إن لم يردّ: أرسل رسالة تفقّد — مثال: «السلام عليكم، وش رأيك بالمشروع؟».","إن أعطى تفضيلات جديدة: حدّث تفضيلاته، راجع معلومات المشاريع والوحدات عند الحاجة."],"en":["The project was already sent after the call — first check whether the client replied.","If they replied: continue the conversation and record the outcome on this task.","If not: send a check-in — e.g. \"Hi, what did you think of the project?\".","If preferences changed: update them, review project information and units when useful."]},"allowed_outcomes":[{"value":"interested","requires":{"actual_datetime":true},"client_update_preview":{"status":"مهتم"},"next_action_preview":{"kind":"create_followup","create_followup_type":"whatsapp_follow_up","delay_days":5}},{"value":"appointment_booked","requires":{"actual_datetime":true,"appointment_created":true},"next_action_preview":{"kind":"book_appointment","note_en":"Create appointment → confirmation follow-ups","note_ar":"إنشاء موعد → متابعات تأكيد"}},{"value":"request_offer","requires":{"actual_datetime":true},"client_update_preview":{"stage":"عرض سعر","status":"تم طلب عرض سعر"},"next_action_preview":{"kind":"create_followup","create_followup_type":"offer_follow_up","delay_days":0,"note_en":"Open an offer preparation task; no offer or price is invented.","note_ar":"إنشاء مهمة إعداد عرض السعر — دون إنشاء سعر افتراضي."}},{"value":"recontact_later","requires":{"actual_datetime":true,"reschedule_contact_date":true},"client_update_preview":{"status":"إعادة تواصل لاحقًا"},"next_action_preview":{"kind":"schedule_recontact","create_followup_type":"whatsapp_follow_up","use_field":"reschedule_contact_date"}},{"value":"not_interested","requires":{"actual_datetime":true,"lost_reason":true,"outcome_notes":true},"client_update_preview":{"stage":"غير مؤهل","status":"غير مهتم"},"is_terminal":true},{"value":"wants_rent","requires":{"actual_datetime":true},"client_update_preview":{"stage":"يريد إيجار","status":"يريد إيجار"},"is_terminal":true},{"value":"no_message_sent","requires":{"actual_datetime":true,"outcome_notes":true,"reschedule_contact_date":true},"next_action_preview":{"kind":"schedule_recontact","create_followup_type":"whatsapp_follow_up","use_field":"reschedule_contact_date","note_en":"No message sent — schedule the next WhatsApp on the chosen date","note_ar":"لم تُرسل رسالة — جدولة متابعة واتساب في التاريخ المحدد"}}]},{"type":"appointment_confirmation_call","label_ar":"مكالمة تأكيد الموعد","label_en":"Appointment Confirmation Call","objective_ar":"ضمان حضور العميل للموعد","objective_en":"Ensure the client attends the appointment","primary_channel":"call","stage":"موعد زيارة","context_blocks":["appointment","project_location","appointment_status","sales_rep","previous_confirmations"],"preference_summary_fields":["preferred_language"],"script":{"ar":["تأكيد تاريخ ووقت الموعد","تأكيد اسم المشروع وموقعه","هل تحتاج إلى الاتجاهات؟"],"en":["Confirm the appointment date and time","Confirm the project name and location","Do you need directions?"]},"allowed_outcomes":[{"value":"attendance_confirmed","requires":{"actual_datetime":true,"appointment_id":true},"client_update_preview":{"stage":"موعد زيارة","status":"تم تأكيد الحضور"},"next_action_preview":{"kind":"none"}},{"value":"no_answer","requires":{"actual_datetime":true,"appointment_id":true},"next_action_preview":{"kind":"none","note_en":"Keep the appointment and same-day confirmation. Reminder delivery requires the messaging capability.","note_ar":"الإبقاء على الموعد وتأكيد نفس اليوم. إرسال التذكير يتطلب تفعيل الرسائل."}},{"value":"rescheduled","requires":{"actual_datetime":true,"appointment_id":true,"new_appointment_datetime":true},"client_update_preview":{"status":"تمت إعادة الجدولة"},"next_action_preview":{"kind":"book_appointment","use_field":"new_appointment_datetime","note_en":"Update appointment + new confirmations","note_ar":"تحديث الموعد + متابعات تأكيد جديدة"}},{"value":"appointment_cancelled_rebook","requires":{"actual_datetime":true,"appointment_id":true,"outcome_notes":true},"client_update_preview":{"status":"تم إلغاء الموعد"},"next_action_preview":{"kind":"create_followup","create_followup_type":"appointment_booking_call","delay_days":0}},{"value":"appointment_cancelled_lost","requires":{"actual_datetime":true,"appointment_id":true,"lost_reason":true},"client_update_preview":{"stage":"غير مؤهل","status":"تم إلغاء الموعد"},"is_terminal":true},{"value":"recontact_later","requires":{"actual_datetime":true,"reschedule_contact_date":true},"client_update_preview":{"status":"إعادة تواصل لاحقًا"},"next_action_preview":{"kind":"schedule_recontact","create_followup_type":"appointment_confirmation_call","use_field":"reschedule_contact_date"}},{"value":"not_interested","requires":{"actual_datetime":true,"lost_reason":true,"outcome_notes":true},"client_update_preview":{"stage":"غير مؤهل","status":"غير مهتم"},"is_terminal":true}]},{"type":"same_day_appointment_confirmation","label_ar":"تأكيد الموعد في نفس اليوم","label_en":"Same-Day Appointment Confirmation","objective_ar":"تأكيد الحضور في يوم الموعد","objective_en":"Confirm attendance on the appointment day","primary_channel":"call","stage":"موعد زيارة","context_blocks":["appointment","project_location","appointment_status","sales_rep"],"preference_summary_fields":[],"allowed_outcomes":[{"value":"attendance_confirmed","requires":{"actual_datetime":true,"appointment_id":true},"client_update_preview":{"stage":"موعد زيارة","status":"تم تأكيد الحضور"},"next_action_preview":{"kind":"none"}},{"value":"no_answer","requires":{"actual_datetime":true,"appointment_id":true},"client_update_preview":{"status":"لا يوجد رد"},"next_action_preview":{"kind":"none","note_en":"Same-day — keep appointment, flag risk","note_ar":"نفس اليوم — إبقاء الموعد مع الإشارة للخطورة"}},{"value":"rescheduled","requires":{"actual_datetime":true,"appointment_id":true,"new_appointment_datetime":true},"client_update_preview":{"status":"تمت إعادة الجدولة"},"next_action_preview":{"kind":"book_appointment","use_field":"new_appointment_datetime"}},{"value":"appointment_cancelled_lost","requires":{"actual_datetime":true,"appointment_id":true,"lost_reason":true},"client_update_preview":{"stage":"غير مؤهل","status":"تم إلغاء الموعد"},"is_terminal":true}]},{"type":"no_show_recovery_call","label_ar":"مكالمة استرجاع بعد عدم الحضور","label_en":"No-Show Recovery Call","objective_ar":"استرجاع العملاء الذين فاتهم الموعد","objective_en":"Recover clients who missed the appointment","primary_channel":"call","stage":"موعد زيارة","context_blocks":["missed_appointment_date","appointment","previous_confirmations","reschedule_suggestion"],"preference_summary_fields":["budget"],"allowed_outcomes":[{"value":"rescheduled","requires":{"actual_datetime":true,"new_appointment_datetime":true},"client_update_preview":{"status":"تمت إعادة الجدولة"},"next_action_preview":{"kind":"book_appointment","use_field":"new_appointment_datetime"}},{"value":"still_interested","requires":{"actual_datetime":true},"client_update_preview":{"status":"مهتم"},"next_action_preview":{"kind":"create_followup","create_followup_type":"appointment_booking_call","delay_days":0}},{"value":"not_interested","requires":{"actual_datetime":true,"lost_reason":true,"outcome_notes":true},"client_update_preview":{"stage":"غير مؤهل","status":"غير مهتم"},"is_terminal":true},{"value":"no_answer","requires":{"actual_datetime":true},"client_update_preview":{"status":"لا يوجد رد","note_en":"No answer — schedule retry","note_ar":"لا يوجد رد — جدولة محاولة"},"next_action_preview":{"kind":"create_followup","create_followup_type":"no_show_recovery_call","delay_days":1}},{"value":"recontact_later","requires":{"actual_datetime":true,"reschedule_contact_date":true},"client_update_preview":{"status":"إعادة تواصل لاحقًا"},"next_action_preview":{"kind":"schedule_recontact","create_followup_type":"no_show_recovery_call","use_field":"reschedule_contact_date"}}]},{"type":"follow_up_call_after_visit","label_ar":"مكالمة متابعة بعد الزيارة","label_en":"After-Visit Follow-up","objective_ar":"نقل العميل من الزيارة إلى طلب عرض السعر","objective_en":"Move the client from visit to offer request","primary_channel":"call","stage":"متابعة بعد الزيارة","context_blocks":["visited_project","visit_date","visited_units","customer_feedback","budget","objections","offer_readiness"],"preference_summary_fields":["budget","preferred_unit_type"],"allowed_outcomes":[{"value":"request_offer","requires":{"actual_datetime":true,"outcome_notes":true},"client_update_preview":{"stage":"عرض سعر","status":"تم طلب عرض سعر"},"next_action_preview":{"kind":"create_followup","create_followup_type":"offer_follow_up","delay_days":0,"note_en":"Open an offer preparation task; no offer or price is invented.","note_ar":"إنشاء مهمة إعداد عرض السعر — دون إنشاء سعر افتراضي."}},{"value":"still_interested","requires":{"actual_datetime":true},"client_update_preview":{"status":"مهتم"},"next_action_preview":{"kind":"create_followup","create_followup_type":"follow_up_call_after_visit","delay_days":2}},{"value":"needs_financing_info","requires":{"actual_datetime":true},"client_update_preview":{"status":"يحتاج معلومات تمويل"},"next_action_preview":{"kind":"create_followup","create_followup_type":"follow_up_call_after_visit","delay_days":2,"note_en":"Send financing info on WhatsApp","note_ar":"إرسال معلومات التمويل عبر واتساب"}},{"value":"family_discussion","requires":{"actual_datetime":true},"client_update_preview":{"status":"نقاش عائلي"},"next_action_preview":{"kind":"create_followup","create_followup_type":"follow_up_call_after_visit","delay_days":3}},{"value":"requested_another_visit","requires":{"actual_datetime":true},"client_update_preview":{"stage":"الاتصال لحجز موعد","status":"مهتم"},"next_action_preview":{"kind":"create_followup","create_followup_type":"appointment_booking_call","delay_days":0,"note_en":"Re-enter the booking cycle","note_ar":"إعادة الدخول لدورة حجز الموعد"}},{"value":"visited_other_project","requires":{"actual_datetime":true,"outcome_notes":true},"client_update_preview":{"status":"زار مشروعًا آخر — للمراجعة"},"next_action_preview":{"kind":"create_followup","create_followup_type":"follow_up_call_after_visit","delay_days":1,"note_en":"Manager review task (keep nurturing)","note_ar":"مهمة مراجعة للمدير (الاستمرار في المتابعة)"}},{"value":"recontact_later","requires":{"actual_datetime":true,"reschedule_contact_date":true},"client_update_preview":{"status":"إعادة تواصل لاحقًا"},"next_action_preview":{"kind":"schedule_recontact","create_followup_type":"follow_up_call_after_visit","use_field":"reschedule_contact_date"}},{"value":"invalid_number","requires":{"actual_datetime":true,"lost_reason":true},"client_update_preview":{"stage":"غير مؤهل","status":"رقم خاطئ"},"is_terminal":true},{"value":"not_interested","requires":{"actual_datetime":true,"lost_reason":true,"outcome_notes":true},"client_update_preview":{"stage":"خاسر","status":"غير مهتم"},"is_terminal":true},{"value":"no_answer","requires":{"actual_datetime":true},"client_update_preview":{"status":"لا يوجد رد","note_en":"No answer — schedule retry","note_ar":"لا يوجد رد — جدولة محاولة"},"next_action_preview":{"kind":"create_followup","create_followup_type":"follow_up_call_after_visit","delay_days":1}}]},{"type":"offer_follow_up","label_ar":"متابعة عرض السعر","label_en":"Offer Follow-up","objective_ar":"تحويل العرض إلى دفعة حجز","objective_en":"Convert the offer into a reservation payment","primary_channel":"call","stage":"عرض سعر","context_blocks":["offer_details","preference_summary"],"preference_summary_fields":["budget"],"allowed_outcomes":[{"value":"offer_accepted","requires":{"actual_datetime":true},"client_update_preview":{"stage":"حجز","status":"بانتظار دفعة الحجز"},"next_action_preview":{"kind":"create_followup","create_followup_type":"reservation_payment_follow_up","delay_days":1}},{"value":"waiting_decision","requires":{"actual_datetime":true},"client_update_preview":{"status":"بانتظار القرار"},"next_action_preview":{"kind":"create_followup","create_followup_type":"offer_follow_up","delay_days":2}},{"value":"needs_financing_info","requires":{"actual_datetime":true},"client_update_preview":{"status":"يحتاج معلومات تمويل"},"next_action_preview":{"kind":"create_followup","create_followup_type":"offer_follow_up","delay_days":2}},{"value":"offer_rejected","requires":{"actual_datetime":true,"lost_reason":true},"client_update_preview":{"stage":"خاسر","status":"تم رفض العرض"},"is_terminal":true},{"value":"no_answer","requires":{"actual_datetime":true},"client_update_preview":{"status":"لا يوجد رد","note_en":"No answer — schedule retry","note_ar":"لا يوجد رد — جدولة محاولة"},"next_action_preview":{"kind":"create_followup","create_followup_type":"offer_follow_up","delay_days":1}},{"value":"recontact_later","requires":{"actual_datetime":true,"reschedule_contact_date":true},"client_update_preview":{"status":"إعادة تواصل لاحقًا"},"next_action_preview":{"kind":"schedule_recontact","create_followup_type":"offer_follow_up","use_field":"reschedule_contact_date"}}]},{"type":"reservation_payment_follow_up","label_ar":"متابعة دفعة الحجز","label_en":"Reservation Payment Follow-up","objective_ar":"تأكيد استلام دفعة الحجز والانتقال للتمويل","objective_en":"Confirm the reservation payment and move to financing","primary_channel":"call","stage":"حجز","context_blocks":["offer_details"],"preference_summary_fields":[],"allowed_outcomes":[{"value":"payment_received","requires":{"actual_datetime":true},"client_update_preview":{"stage":"تمويل","status":"تم الحجز"},"next_action_preview":{"kind":"create_followup","create_followup_type":"financing_follow_up","delay_days":1}},{"value":"payment_pending","requires":{"actual_datetime":true},"client_update_preview":{"status":"بانتظار دفعة الحجز"},"next_action_preview":{"kind":"create_followup","create_followup_type":"reservation_payment_follow_up","delay_days":2}},{"value":"no_answer","requires":{"actual_datetime":true},"client_update_preview":{"status":"لا يوجد رد","note_en":"No answer — schedule retry","note_ar":"لا يوجد رد — جدولة محاولة"},"next_action_preview":{"kind":"create_followup","create_followup_type":"reservation_payment_follow_up","delay_days":1}},{"value":"recontact_later","requires":{"actual_datetime":true,"reschedule_contact_date":true},"client_update_preview":{"status":"إعادة تواصل لاحقًا"},"next_action_preview":{"kind":"schedule_recontact","create_followup_type":"reservation_payment_follow_up","use_field":"reschedule_contact_date"}}]},{"type":"financing_follow_up","label_ar":"متابعة التمويل","label_en":"Financing Follow-up","objective_ar":"متابعة مراحل التمويل البنكي حتى الإفراغ","objective_en":"Track financing stages toward title transfer","primary_channel":"call","stage":"تمويل","context_blocks":["preference_summary"],"preference_summary_fields":[],"allowed_outcomes":[{"value":"documents_pending","requires":{"actual_datetime":true},"client_update_preview":{"status":"البنك"},"next_action_preview":{"kind":"create_followup","create_followup_type":"financing_follow_up","delay_days":2}},{"value":"payment_received","requires":{"actual_datetime":true},"client_update_preview":{"status":"التقييم"},"next_action_preview":{"kind":"create_followup","create_followup_type":"financing_follow_up","delay_days":3}},{"value":"waiting_decision","requires":{"actual_datetime":true},"client_update_preview":{"status":"البنك"},"next_action_preview":{"kind":"create_followup","create_followup_type":"financing_follow_up","delay_days":2}},{"value":"no_answer","requires":{"actual_datetime":true},"client_update_preview":{"status":"لا يوجد رد","note_en":"No answer — schedule retry","note_ar":"لا يوجد رد — جدولة محاولة"},"next_action_preview":{"kind":"create_followup","create_followup_type":"financing_follow_up","delay_days":1}},{"value":"recontact_later","requires":{"actual_datetime":true,"reschedule_contact_date":true},"client_update_preview":{"status":"إعادة تواصل لاحقًا"},"next_action_preview":{"kind":"schedule_recontact","create_followup_type":"financing_follow_up","use_field":"reschedule_contact_date"}}]},{"type":"ownership_transfer_follow_up","label_ar":"متابعة الإفراغ","label_en":"Ownership Transfer Follow-up","objective_ar":"إتمام نقل الملكية (الإفراغ) وإغلاق الصفقة","objective_en":"Complete the title transfer and close the deal","primary_channel":"call","stage":"الإفراغ","context_blocks":["preference_summary"],"preference_summary_fields":[],"allowed_outcomes":[{"value":"documents_pending","requires":{"actual_datetime":true},"client_update_preview":{"status":"تم إصدار نموذج الإفراغ"},"next_action_preview":{"kind":"create_followup","create_followup_type":"ownership_transfer_follow_up","delay_days":2}},{"value":"payment_received","requires":{"actual_datetime":true},"client_update_preview":{"stage":"مغلق ناجح","status":"تم الإفراغ"},"is_terminal":true},{"value":"no_answer","requires":{"actual_datetime":true},"client_update_preview":{"status":"لا يوجد رد","note_en":"No answer — schedule retry","note_ar":"لا يوجد رد — جدولة محاولة"},"next_action_preview":{"kind":"create_followup","create_followup_type":"ownership_transfer_follow_up","delay_days":1}}]}]}$catalog$::jsonb);

CREATE FUNCTION alkhoyool_private.sales_actor() RETURNS uuid LANGUAGE sql STABLE SECURITY DEFINER
SET search_path=pg_catalog,public,pg_temp AS $$ SELECT id FROM public.users WHERE auth_uid=auth.uid() AND is_active LIMIT 1 $$;
CREATE FUNCTION alkhoyool_private.sales_manager() RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER
SET search_path=pg_catalog,public,alkhoyool_private,pg_temp AS $$
 SELECT alkhoyool_private.is_foundation_administrator() OR EXISTS(SELECT 1 FROM public.alk_sales_agents WHERE user_id=alkhoyool_private.sales_actor() AND role='manager') $$;
CREATE FUNCTION alkhoyool_private.sales_member() RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER
SET search_path=pg_catalog,public,alkhoyool_private,pg_temp AS $$
 SELECT alkhoyool_private.sales_manager() OR EXISTS(SELECT 1 FROM public.alk_sales_agents WHERE user_id=alkhoyool_private.sales_actor()) $$;
CREATE FUNCTION alkhoyool_private.sales_id(p jsonb) RETURNS text LANGUAGE sql IMMUTABLE AS $$
 SELECT CASE jsonb_typeof(p) WHEN 'array' THEN p->>0 WHEN 'object' THEN coalesce(p->>'user_id',p->>'id') ELSE p#>>'{}' END $$;
CREATE FUNCTION alkhoyool_private.sales_client_access(p_client uuid) RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER
SET search_path=pg_catalog,public,alkhoyool_private,pg_temp AS $$
 SELECT alkhoyool_private.sales_manager() OR (alkhoyool_private.sales_member() AND EXISTS(
 SELECT 1 FROM public.records c WHERE c.id=p_client AND (
 alkhoyool_private.sales_id(c.data->'client_owner')=alkhoyool_private.sales_actor()::text OR
 EXISTS(SELECT 1 FROM public.records t JOIN public.models m ON m.id=t.model_id WHERE m.name='followups'
 AND alkhoyool_private.sales_id(t.data->'client_id')=c.id::text AND alkhoyool_private.sales_id(t.data->'sales_rep')=alkhoyool_private.sales_actor()::text
 AND coalesce(t.data->>'followup_status','open') IN ('open','in_progress'))))) $$;
CREATE FUNCTION alkhoyool_private.sales_record_access(p_model uuid,p_id uuid,p_data jsonb) RETURNS boolean LANGUAGE plpgsql STABLE SECURITY DEFINER
SET search_path=pg_catalog,public,alkhoyool_private,pg_temp AS $$
DECLARE n text; cid text;
BEGIN
 SELECT name INTO n FROM models WHERE id=p_model;
 IF n NOT IN ('clients','followups','appointments','visits','offer_prices','reservations','financing','ownership_transfer','phone_calls','chats','our_projects','all_projects','project_details','units','regions','cities','districts','countries') THEN RETURN false; END IF;
 IF alkhoyool_private.sales_manager() THEN RETURN true; END IF;
 IF NOT alkhoyool_private.sales_member() THEN RETURN false; END IF;
 IF n='clients' THEN RETURN alkhoyool_private.sales_client_access(p_id); END IF;
 IF n='followups' THEN RETURN alkhoyool_private.sales_id(p_data->'sales_rep')=alkhoyool_private.sales_actor()::text; END IF;
 IF n IN ('our_projects','all_projects','project_details','units','regions','cities','districts','countries') THEN RETURN true; END IF;
 cid:=alkhoyool_private.sales_id(CASE WHEN n IN ('phone_calls','chats') THEN p_data->'client_link' ELSE p_data->'client_id' END);
 IF cid IS NULL THEN RETURN false; END IF;
 RETURN alkhoyool_private.sales_client_access(cid::uuid);
END $$;
CREATE POLICY alk_sales_read ON public.records FOR SELECT TO authenticated USING (alkhoyool_private.sales_record_access(model_id,id,data));
-- Agents use the checked RPC for writes; no new direct INSERT/UPDATE grants or
-- permissive write policies are added to the inherited records table.
CREATE POLICY alk_sales_models ON public.models FOR SELECT TO authenticated USING(alkhoyool_private.sales_member());
CREATE POLICY alk_sales_users ON public.users FOR SELECT TO authenticated USING(alkhoyool_private.sales_member());
CREATE POLICY alk_sales_profiles ON public.profiles FOR SELECT TO authenticated USING(alkhoyool_private.sales_member());

CREATE FUNCTION alkhoyool_private.sales_project_id(p text) RETURNS text LANGUAGE sql STABLE SECURITY DEFINER
SET search_path=pg_catalog,public,alkhoyool_private,pg_temp AS $$
 SELECT CASE WHEN m.name='all_projects' THEN r.id::text ELSE alkhoyool_private.sales_id(r.data->'project') END FROM records r JOIN models m ON m.id=r.model_id WHERE r.id=nullif(p,'')::uuid AND m.name IN ('all_projects','our_projects') $$;

CREATE FUNCTION alkhoyool_private.sales_resolve_project(p_data jsonb) RETURNS jsonb LANGUAGE plpgsql STABLE SECURITY DEFINER
SET search_path=pg_catalog,public,alkhoyool_private,pg_temp AS $$
DECLARE ids jsonb; explicit_id text;
BEGIN
 explicit_id:=alkhoyool_private.sales_project_id(alkhoyool_private.sales_id(p_data->'main_project_id'));
 IF explicit_id IS NOT NULL AND explicit_id<>'' THEN RETURN jsonb_build_object('main_project_id',explicit_id,'project_interest_state','explicit','project_candidates',jsonb_build_array(explicit_id)); END IF;
 SELECT coalesce(jsonb_agg(x.project_id ORDER BY x.project_id),'[]') INTO ids FROM (
 SELECT DISTINCT project_id FROM alk_sales_project_mappings WHERE
 (signal='form' AND value=p_data->>'form_id') OR (signal='campaign' AND value=p_data->>'campaign_id') OR (signal='ad' AND value=p_data->>'ad_id')) x;
 -- A lead form's explicit project selection is another signal, not an
 -- automatic winner over conflicting campaign attribution.
 IF nullif(p_data->>'form_project_id','') IS NOT NULL THEN
 SELECT jsonb_agg(v ORDER BY v) INTO ids FROM (SELECT DISTINCT value v FROM jsonb_array_elements_text(ids||jsonb_build_array(alkhoyool_private.sales_project_id(p_data->>'form_project_id'))) WHERE value IS NOT NULL) x;
 END IF;
 RETURN jsonb_build_object('main_project_id',CASE WHEN jsonb_array_length(ids)=1 THEN ids->>0 ELSE NULL END,
 'project_interest_state',CASE WHEN jsonb_array_length(ids)>1 THEN 'ambiguous' WHEN jsonb_array_length(ids)=1 THEN 'resolved' ELSE 'unknown' END,'project_candidates',ids);
END $$;

CREATE FUNCTION alkhoyool_private.sales_allocate(p_task uuid,p_client uuid,p_due timestamptz) RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER
SET search_path=pg_catalog,public,alkhoyool_private,pg_temp AS $$
DECLARE day date; c jsonb; owner_id text; project_id text; picked uuid; why text; existing public.alk_sales_allocations%ROWTYPE;
BEGIN
 PERFORM pg_advisory_xact_lock(hashtextextended('alk-sales-transaction',0));
 day:=(p_due AT TIME ZONE 'Asia/Riyadh')::date;
 -- Serialize selection and insertion for this working day. Count and allocate
 -- under the SAME transaction lock; parallel leads cannot overbook a threshold.
 PERFORM pg_advisory_xact_lock(hashtextextended('alk-sales-day:'||day::text,0));
 SELECT * INTO existing FROM alk_sales_allocations WHERE task_id=p_task;
 IF FOUND THEN RETURN jsonb_build_object('sales_rep',existing.agent_id,'allocation_day',existing.working_day,'routing_reason',existing.reason); END IF;
 SELECT data INTO c FROM records WHERE id=p_client FOR UPDATE;
 owner_id:=alkhoyool_private.sales_id(c->'client_owner'); project_id:=nullif(c->>'main_project_id','');
 WITH loads AS (
 SELECT a.*, (SELECT count(*) FROM alk_sales_allocations l JOIN records t ON t.id=l.task_id
 WHERE l.agent_id=a.user_id AND l.working_day=day AND
 ((SELECT (config->>'cancelled_tasks_count')::boolean FROM alk_sales_policy) OR coalesce(t.data->>'followup_status','open')<>'cancelled')) AS load
 FROM alk_sales_agents a JOIN users u ON u.id=a.user_id WHERE a.available AND a.role='agent' AND u.is_active
 ), ranked AS (
 SELECT *,CASE
 WHEN load<daily_limit AND user_id::text=owner_id AND coalesce((c->>'routing_project_changed')::boolean,false)=false THEN 1
 WHEN load<daily_limit AND project_id IS NOT NULL AND project_id::uuid=ANY(project_ids) THEN 2
 WHEN load<daily_limit THEN 3 ELSE 4 END tier FROM loads)
 SELECT user_id,CASE tier WHEN 1 THEN 'owner' WHEN 2 THEN 'project' WHEN 3 THEN 'overflow' ELSE 'everyone_full' END
 INTO picked,why FROM ranked ORDER BY tier,load,user_id LIMIT 1;
 IF project_id IS NULL AND (SELECT config->>'unknown_project' FROM alk_sales_policy)='manager_queue' THEN picked:=NULL; why:='unknown_project'; END IF;
 IF EXISTS(SELECT 1 FROM records t JOIN alk_sales_agents a ON a.user_id::text=t.data->>'handled_by' JOIN users u ON u.id=a.user_id WHERE t.id=p_task AND t.data->>'initial_contact_satisfied'='true' AND a.role='agent' AND u.is_active) THEN
 SELECT (data->>'handled_by')::uuid INTO picked FROM records WHERE id=p_task;why:='answered_inbound'; END IF;
 why:=coalesce(why,'no_available_agent');
 INSERT INTO alk_sales_allocations(task_id,agent_id,working_day,reason,project_id) VALUES(p_task,picked,day,why,project_id::uuid);
 IF picked IS NOT NULL THEN UPDATE records SET data=data||jsonb_build_object('routing_project_changed',false,'last_routed_project_id',project_id) WHERE id=p_client; END IF;
 IF owner_id IS NULL AND picked IS NOT NULL THEN
 UPDATE records SET data=data||jsonb_build_object('client_owner',picked,'ownership_project_id',project_id) WHERE id=p_client;
 END IF;
 RETURN jsonb_build_object('sales_rep',picked,'allocation_day',day,'routing_reason',why,'coverage',owner_id IS NOT NULL AND owner_id IS DISTINCT FROM picked::text);
END $$;

CREATE FUNCTION alkhoyool_private.sales_task(p_client uuid,p_type text,p_due timestamptz,p_event text,p_extra jsonb DEFAULT '{}') RETURNS uuid LANGUAGE plpgsql SECURITY DEFINER
SET search_path=pg_catalog,public,alkhoyool_private,pg_temp AS $$
DECLARE task uuid; model uuid; c jsonb;
BEGIN
 PERFORM pg_advisory_xact_lock(hashtextextended('alk-sales-transaction',0));
 PERFORM pg_advisory_xact_lock(hashtextextended('alk-sales-client:'||p_client::text,0));
 SELECT id INTO task FROM records WHERE data->>'sales_event_key'=p_event;
 IF task IS NOT NULL THEN RETURN task; END IF;
 SELECT r.id INTO task FROM records r JOIN models m ON m.id=r.model_id WHERE m.name='followups' AND alkhoyool_private.sales_id(r.data->'client_id')=p_client::text AND alkhoyool_private.sales_id(r.data->'followup_type')=p_type AND coalesce(r.data->>'followup_status','open') IN ('open','in_progress','scheduled') ORDER BY r.created_at,r.id LIMIT 1;
 IF task IS NOT NULL THEN RETURN task; END IF;
 SELECT id INTO model FROM models WHERE name='followups';
 SELECT data INTO c FROM records WHERE id=p_client;
 task:=gen_random_uuid();
 INSERT INTO records(id,model_id,data) VALUES(task,model,jsonb_build_object('client_id',p_client,'client_name',c->>'client_name','client_phone',c->>'phone_number',
 'followup_type',jsonb_build_array(p_type),'scheduled_datetime',p_due,'followup_status','open','followup_number',1,'sales_event_key',p_event,'sales_engine','alkhoyool-v1')||p_extra);
 RETURN task;
END $$;
CREATE FUNCTION alkhoyool_private.sales_cancel(p_client uuid,p_types jsonb,p_reason text,p_except uuid DEFAULT NULL) RETURNS void LANGUAGE sql SECURITY DEFINER
SET search_path=pg_catalog,public,alkhoyool_private,pg_temp AS $$
 UPDATE records r SET data=(data-'whatsapp_state')||jsonb_build_object('followup_status','cancelled','cancel_reason',p_reason,'cancelled_at',now())
 WHERE model_id=(SELECT id FROM models WHERE name='followups') AND alkhoyool_private.sales_id(data->'client_id')=p_client::text
 AND id IS DISTINCT FROM p_except AND coalesce(data->>'followup_status','open') IN ('open','in_progress','scheduled')
 AND (p_types IS NULL OR p_types ? alkhoyool_private.sales_id(data->'followup_type')) $$;

CREATE FUNCTION alkhoyool_private.sales_guard() RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER
SET search_path=pg_catalog,public,alkhoyool_private,pg_temp AS $$
DECLARE n text; cid uuid; typ text; result text; recipe jsonb; requirement text; field text; routing jsonb;
BEGIN
 SELECT name INTO n FROM models WHERE id=NEW.model_id;
 IF n NOT IN ('clients','followups','appointments','visits','offer_prices','reservations','financing','ownership_transfer','phone_calls','chats') THEN RETURN NEW; END IF;
 PERFORM pg_advisory_xact_lock(hashtextextended('alk-sales-transaction',0));
 IF n='clients' THEN
 IF nullif(NEW.data->>'main_project_id','') IS NOT NULL AND NOT EXISTS(SELECT 1 FROM records r JOIN models m ON m.id=r.model_id WHERE r.id=(NEW.data->>'main_project_id')::uuid AND m.name IN ('our_projects','all_projects')) THEN RAISE EXCEPTION 'Invalid main project'; END IF;
 NEW.data:=NEW.data||jsonb_build_object('main_project_id',alkhoyool_private.sales_project_id(NEW.data->>'main_project_id'));
 IF TG_OP='INSERT' THEN
 NEW.data:=NEW.data||alkhoyool_private.sales_resolve_project(NEW.data);
 NEW.data:=jsonb_build_object('client_stage','جديد','client_status','جديد')||NEW.data;
 IF NEW.data ? 'ownership_project_id' THEN NEW.data:=NEW.data||jsonb_build_object('routing_project_changed',(NEW.data->>'ownership_project_id') IS DISTINCT FROM (NEW.data->>'main_project_id')); END IF;
 ELSIF (NEW.data->'client_owner') IS DISTINCT FROM (OLD.data->'client_owner') AND pg_trigger_depth()=1 AND NOT alkhoyool_private.sales_manager() THEN
 RAISE EXCEPTION 'Only a sales manager can transfer permanent ownership' USING ERRCODE='42501';
 END IF;
 IF TG_OP='UPDATE' AND NEW.data->>'phone_number' IS DISTINCT FROM OLD.data->>'phone_number' AND EXISTS(SELECT 1 FROM records r WHERE r.model_id=NEW.model_id AND r.id<>NEW.id AND public.ksa_phone_canon(r.data->>'phone_number')=public.ksa_phone_canon(NEW.data->>'phone_number')) THEN RAISE EXCEPTION 'This phone already belongs to another client'; END IF;
 IF TG_OP='UPDATE' AND (NEW.data->'main_project_id') IS DISTINCT FROM (OLD.data->'main_project_id') THEN
 NEW.data:=NEW.data||jsonb_build_object('routing_project_changed',true,'project_interest_state',CASE WHEN nullif(NEW.data->>'main_project_id','') IS NULL THEN 'unknown' ELSE 'explicit' END);
 END IF;
 ELSIF n='followups' THEN
 cid:=nullif(alkhoyool_private.sales_id(NEW.data->'client_id'),'')::uuid;
 IF cid IS NULL OR NOT EXISTS(SELECT 1 FROM records r JOIN models m ON m.id=r.model_id WHERE r.id=cid AND m.name='clients') THEN RAISE EXCEPTION 'A sales task requires a linked client'; END IF;
 IF TG_OP='UPDATE' THEN
 IF OLD.data->>'followup_status'='completed' AND (NEW.data->>'call_result' IS DISTINCT FROM OLD.data->>'call_result' OR NEW.data->>'followup_status' IS DISTINCT FROM 'completed') THEN
 RAISE EXCEPTION 'Completed sales history is immutable; record a new interaction'; END IF;
 IF pg_trigger_depth()=1 AND current_setting('alk.sales_reassigning',true) IS DISTINCT FROM 'true' AND (NEW.data->'client_id' IS DISTINCT FROM OLD.data->'client_id' OR NEW.data->'sales_rep' IS DISTINCT FROM OLD.data->'sales_rep') THEN
 RAISE EXCEPTION 'Client and task allocation are server-owned; use manager reassignment'; END IF;
 END IF;
 IF NEW.data->>'followup_status'='completed' AND (TG_OP='INSERT' OR OLD.data->>'followup_status' IS DISTINCT FROM 'completed') THEN
 typ:=alkhoyool_private.sales_id(NEW.data->'followup_type'); result:=NEW.data->>'call_result';
 SELECT o INTO recipe FROM alk_sales_policy p,jsonb_array_elements(p.catalog->'followup_types') t,jsonb_array_elements(t->'allowed_outcomes') o
 WHERE t->>'type'=typ AND o->>'value'=result;
 IF recipe IS NULL AND NOT (result='no_response' AND current_setting('alk.sales_sweeping',true)='true') THEN RAISE EXCEPTION 'Outcome is not allowed for this task type'; END IF;
 IF nullif(NEW.data->>'actual_datetime','') IS NULL THEN RAISE EXCEPTION 'Completion time is required'; END IF;
 PERFORM (NEW.data->>'actual_datetime')::timestamptz;
 FOR requirement IN SELECT key FROM jsonb_each(coalesce(recipe->'requires','{}')) WHERE value='true'::jsonb LOOP
 field:=CASE requirement WHEN 'appointment_created' THEN 'appointment_id' ELSE requirement END;
 IF NEW.data->field IS NULL OR NEW.data->field='null'::jsonb OR NEW.data->>field='' OR NEW.data->field='[]'::jsonb THEN RAISE EXCEPTION 'Required outcome field missing: %',field; END IF;
 IF field IN ('appointment_id','visit') AND NOT EXISTS(SELECT 1 FROM records r JOIN models m ON m.id=r.model_id WHERE r.id=alkhoyool_private.sales_id(NEW.data->field)::uuid AND m.name=CASE field WHEN 'appointment_id' THEN 'appointments' ELSE 'visits' END AND alkhoyool_private.sales_id(r.data->'client_id')=cid::text) THEN RAISE EXCEPTION 'Outcome evidence belongs to another client'; END IF;
 IF field IN ('reschedule_contact_date','new_appointment_datetime') THEN PERFORM (NEW.data->>field)::timestamptz; END IF;
 END LOOP;
 FOR field IN SELECT unnest(ARRAY['completed_by_call_id','completed_by_chat_id']) LOOP
 IF nullif(alkhoyool_private.sales_id(NEW.data->field),'') IS NOT NULL AND NOT EXISTS(SELECT 1 FROM records r JOIN models m ON m.id=r.model_id WHERE r.id=alkhoyool_private.sales_id(NEW.data->field)::uuid AND m.name=CASE field WHEN 'completed_by_call_id' THEN 'phone_calls' ELSE 'chats' END AND alkhoyool_private.sales_id(r.data->'client_link')=cid::text) THEN RAISE EXCEPTION 'Interaction evidence belongs to another client or is unavailable'; END IF;
 END LOOP;
 NEW.data:=NEW.data||jsonb_build_object('whatsapp_state',NULL);
 END IF;
 ELSIF n='appointments' THEN
 IF nullif(NEW.data->>'appointment_date','') IS NULL THEN RAISE EXCEPTION 'Appointment time is required'; END IF;
 PERFORM (NEW.data->>'appointment_date')::timestamptz;
 END IF;
 RETURN NEW;
END $$;
CREATE TRIGGER aa_alk_sales_guard BEFORE INSERT OR UPDATE ON public.records FOR EACH ROW EXECUTE FUNCTION alkhoyool_private.sales_guard();

CREATE FUNCTION alkhoyool_private.sales_effects() RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER
SET search_path=pg_catalog,public,alkhoyool_private,pg_temp AS $$
DECLARE n text; cid uuid; typ text; result text; recipe jsonb; next_type text; next_day timestamptz; task uuid; appt uuid;
 stage text; status text; event text; days integer; extra jsonb; c jsonb; config jsonb; routing jsonb; at timestamptz;
BEGIN
 SELECT name INTO n FROM models WHERE id=NEW.model_id;
 IF n NOT IN ('clients','followups','appointments','visits','offer_prices','reservations','financing','ownership_transfer','phone_calls','chats') THEN RETURN NULL; END IF;
 SELECT p.config INTO config FROM alk_sales_policy p;
 cid:=CASE WHEN n='clients' THEN NEW.id ELSE nullif(alkhoyool_private.sales_id(CASE WHEN n IN ('phone_calls','chats') THEN NEW.data->'client_link' ELSE NEW.data->'client_id' END),'')::uuid END;
 IF n='followups' AND TG_OP='INSERT' THEN
 routing:=alkhoyool_private.sales_allocate(NEW.id,cid,coalesce(nullif(NEW.data->>'scheduled_datetime','')::timestamptz,now()));
 -- Allocation metadata is stamped through an internal update. Its mutation is
 -- allowed only while nested in this trigger, never by a client request.
 UPDATE records SET data=data||routing WHERE id=NEW.id;
 END IF;
 IF cid IS NULL THEN RETURN NULL; END IF;
 PERFORM pg_advisory_xact_lock(hashtextextended('alk-sales-client:'||cid::text,0));
 SELECT data INTO c FROM records WHERE id=cid;
 extra:='{}';
 IF n='clients' THEN
 IF TG_OP='INSERT' AND coalesce(NEW.data->>'initial_action','call')<>'none' THEN
 IF NEW.data->>'initial_action'='inbound_answered' THEN RETURN NULL; END IF;
 task:=alkhoyool_private.sales_task(cid,CASE WHEN NEW.data->>'initial_action'='whatsapp' THEN 'whatsapp_follow_up' ELSE 'appointment_booking_call' END,
 coalesce(nullif(NEW.data->>'initial_action_at','')::timestamptz,now()),'initial:'||cid::text,
 CASE WHEN NEW.data->>'initial_action'='whatsapp' THEN '{"whatsapp_state":"replied"}'::jsonb ELSE '{}'::jsonb END);
 END IF;
 RETURN NULL;
 ELSIF n='followups' THEN
 IF NEW.data->>'followup_status'<>'completed' OR (TG_OP='UPDATE' AND OLD.data->>'followup_status'='completed') THEN RETURN NULL; END IF;
 event:='complete:'||NEW.id::text;
 INSERT INTO alk_sales_events(event_key,client_id) VALUES(event,cid) ON CONFLICT DO NOTHING; IF NOT FOUND THEN RETURN NULL; END IF;
 typ:=alkhoyool_private.sales_id(NEW.data->'followup_type'); result:=NEW.data->>'call_result';
 SELECT o INTO recipe FROM alk_sales_policy p,jsonb_array_elements(p.catalog->'followup_types') t,jsonb_array_elements(t->'allowed_outcomes') o WHERE t->>'type'=typ AND o->>'value'=result;
 stage:=recipe->'client_update_preview'->>'stage'; status:=recipe->'client_update_preview'->>'status';
 next_type:=recipe->'next_action_preview'->>'create_followup_type'; days:=coalesce((recipe->'next_action_preview'->>'delay_days')::integer,0);
 next_day:=((now() AT TIME ZONE 'Asia/Riyadh')::date+days+time '10:00') AT TIME ZONE 'Asia/Riyadh';
 IF days=0 THEN next_day:=now(); END IF;
 IF result IN ('recontact_later','no_message_sent') THEN next_day:=(NEW.data->>'reschedule_contact_date')::timestamptz; END IF;
 IF result='no_answer' AND typ='appointment_booking_call' AND nullif(NEW.data->>'campaign_day','') IS NOT NULL THEN next_type:='whatsapp_follow_up'; END IF;
 IF result='no_answer' AND NEW.data->>'escalation_reason'='whatsapp_no_response_5d' THEN next_type:='whatsapp_follow_up'; END IF;
 IF result='no_answer' AND typ='follow_up_call_after_visit' AND coalesce((NEW.data->>'followup_number')::int,1)>=(config->>'after_visit_attempt_cap')::int THEN
 next_type:=NULL; status:='تعذّر التواصل بعد الزيارة';
 END IF;
 IF result='no_response' THEN
 next_type:=CASE WHEN coalesce((NEW.data->>'whatsapp_attempt_number')::int,1)>=2 THEN 'appointment_booking_call' ELSE 'whatsapp_follow_up' END; next_day:=now();
 extra:=CASE WHEN next_type='appointment_booking_call' THEN jsonb_build_object('escalation_reason','whatsapp_no_response_5d') ELSE jsonb_build_object('whatsapp_attempt_number',2,'first_whatsapp_sent_at',NEW.data->>'first_whatsapp_sent_at') END;
 END IF;
 IF result IN ('attendance_confirmed','rescheduled','appointment_cancelled_rebook','appointment_cancelled_lost') THEN
 appt:=nullif(alkhoyool_private.sales_id(NEW.data->'appointment_id'),'')::uuid;
 IF appt IS NOT NULL THEN
 UPDATE records SET data=data||jsonb_build_object('sales_outcome_followup_id',NEW.id,'appointment_status',CASE result WHEN 'attendance_confirmed' THEN 'confirmed' WHEN 'appointment_cancelled_rebook' THEN 'cancelled' WHEN 'appointment_cancelled_lost' THEN 'cancelled' ELSE 'rescheduled' END)||
 CASE WHEN result='rescheduled' THEN jsonb_build_object('appointment_date',NEW.data->>'new_appointment_datetime') ELSE '{}'::jsonb END WHERE id=appt;
 ELSIF result='rescheduled' THEN
 INSERT INTO records(model_id,data) SELECT id,jsonb_build_object('client_id',cid,'appointment_date',NEW.data->>'new_appointment_datetime','appointment_status','rescheduled','source_followup_id',NEW.id) FROM models WHERE name='appointments';
 END IF;
 END IF;
 -- Old terminal deal stages remain until the agent records a new sales outcome.
 IF stage IS NOT NULL OR status IS NOT NULL THEN UPDATE records SET data=data||jsonb_strip_nulls(jsonb_build_object('client_stage',stage,'client_status',status)) WHERE id=cid; END IF;
 IF (recipe->>'is_terminal')::boolean IS TRUE THEN PERFORM alkhoyool_private.sales_cancel(cid,NULL,'terminal_outcome',NEW.id); END IF;
 IF nullif(NEW.data->>'completed_by_call_id','') IS NOT NULL THEN UPDATE records SET data=data||jsonb_build_object('linked_followup_id',NEW.id) WHERE id=(NEW.data->>'completed_by_call_id')::uuid; END IF;
 IF next_type IS NOT NULL THEN
 task:=alkhoyool_private.sales_task(cid,next_type,next_day,event,extra||jsonb_build_object('previous_followup_id',NEW.id,'followup_number',CASE WHEN next_type=typ AND result='no_answer' THEN coalesce((NEW.data->>'followup_number')::int,1)+1 ELSE 1 END));
 END IF;
 RETURN NULL;
 ELSIF n='appointments' THEN
 appt:=NEW.id;
 IF TG_OP='INSERT' OR (NEW.data->>'appointment_date') IS DISTINCT FROM (OLD.data->>'appointment_date') THEN
 stage:='موعد زيارة'; status:='تم حجز موعد';
 PERFORM alkhoyool_private.sales_cancel(cid,'["appointment_booking_call","whatsapp_follow_up","no_show_recovery_call","appointment_confirmation_call","same_day_appointment_confirmation"]','appointment_booked');
 at:=(NEW.data->>'appointment_date')::timestamptz;
 IF at>now() THEN
 task:=alkhoyool_private.sales_task(cid,'appointment_confirmation_call',greatest(now(),((at AT TIME ZONE 'Asia/Riyadh')::date-1+time '10:00') AT TIME ZONE 'Asia/Riyadh'),
 'appointment:'||appt::text||':'||at::text||':before',jsonb_build_object('appointment_id',appt));
 task:=alkhoyool_private.sales_task(cid,'same_day_appointment_confirmation',greatest(now(),((at AT TIME ZONE 'Asia/Riyadh')::date+time '10:00') AT TIME ZONE 'Asia/Riyadh'),
 'appointment:'||appt::text||':'||at::text||':same',jsonb_build_object('appointment_id',appt));
 END IF;
 ELSIF NEW.data->>'appointment_status'='no_show' AND (OLD.data->>'appointment_status') IS DISTINCT FROM 'no_show' THEN
 PERFORM alkhoyool_private.sales_cancel(cid,'["appointment_confirmation_call","same_day_appointment_confirmation"]','appointment_no_show');
 status:='لم يحضر الموعد'; next_type:='no_show_recovery_call'; extra:=jsonb_build_object('appointment_id',appt);
 ELSIF NEW.data->>'appointment_status'='cancelled' AND (OLD.data->>'appointment_status') IS DISTINCT FROM 'cancelled' THEN
 PERFORM alkhoyool_private.sales_cancel(cid,'["appointment_confirmation_call","same_day_appointment_confirmation","no_show_recovery_call"]','appointment_cancelled');
 IF NEW.data->>'sales_outcome_followup_id' IS NULL THEN next_type:='appointment_booking_call'; END IF;
 END IF;
 ELSIF n='visits' AND TG_OP='INSERT' THEN
 stage:='زيارة'; next_type:='follow_up_call_after_visit'; days:=1;
 PERFORM alkhoyool_private.sales_cancel(cid,'["appointment_booking_call","whatsapp_follow_up","no_show_recovery_call","appointment_confirmation_call","same_day_appointment_confirmation"]','visit_recorded');
 UPDATE records SET data=data||jsonb_build_object('appointment_status','completed','completed_by_visit_id',NEW.id)
 WHERE id=coalesce(nullif(NEW.data->>'appointment_id','')::uuid,(SELECT a.id FROM records a JOIN models m ON m.id=a.model_id WHERE m.name='appointments' AND alkhoyool_private.sales_id(a.data->'client_id')=cid::text
 AND coalesce(a.data->>'appointment_status','scheduled') IN ('scheduled','confirmed','rescheduled') AND abs(extract(epoch FROM ((a.data->>'appointment_date')::timestamptz-coalesce(nullif(NEW.data->>'scheduled_datetime','')::timestamptz,now()))))<259200 ORDER BY abs(extract(epoch FROM ((a.data->>'appointment_date')::timestamptz-now()))) LIMIT 1));
 extra:=jsonb_build_object('visit',NEW.id);
 ELSIF n='offer_prices' AND NEW.data->>'offer_status' IN ('sent','accepted','signed') AND (TG_OP='INSERT' OR coalesce(OLD.data->>'offer_status','') NOT IN ('sent','accepted','signed')) THEN stage:='عرض سعر'; status:='تم إرسال عرض السعر'; next_type:='offer_follow_up'; days:=1;
 PERFORM alkhoyool_private.sales_cancel(cid,'["appointment_booking_call","whatsapp_follow_up","no_show_recovery_call","appointment_confirmation_call","same_day_appointment_confirmation","follow_up_call_after_visit","offer_follow_up"]','offer_created');
 ELSIF n='reservations' AND NEW.data->>'reservation_status'='confirmed' AND (TG_OP='INSERT' OR OLD.data->>'reservation_status' IS DISTINCT FROM 'confirmed') THEN stage:='تمويل'; status:='تم الحجز'; next_type:='financing_follow_up'; days:=1;
 PERFORM alkhoyool_private.sales_cancel(cid,'["appointment_booking_call","whatsapp_follow_up","no_show_recovery_call","appointment_confirmation_call","same_day_appointment_confirmation","follow_up_call_after_visit","offer_follow_up","reservation_payment_follow_up"]','reservation_created');
 ELSIF n='financing' AND (TG_OP='INSERT' OR NEW.data->>'financing_status' IS DISTINCT FROM OLD.data->>'financing_status') THEN
 IF NEW.data->>'financing_status'='completed' THEN stage:='الإفراغ'; next_type:='ownership_transfer_follow_up';
 PERFORM alkhoyool_private.sales_cancel(cid,'["financing_follow_up","reservation_payment_follow_up","offer_follow_up"]','financing_completed');
 ELSIF NEW.data->>'financing_status'='bank_submitted' THEN status:='البنك'; ELSIF NEW.data->>'financing_status'='valuation' THEN status:='التقييم'; END IF;
 ELSIF n='ownership_transfer' AND NEW.data->>'transfer_status'='completed' AND (TG_OP='INSERT' OR NEW.data->>'transfer_status' IS DISTINCT FROM OLD.data->>'transfer_status') THEN
 stage:='مغلق ناجح'; status:='تم الإفراغ'; PERFORM alkhoyool_private.sales_cancel(cid,NULL,'transfer_completed');
 END IF;
 IF stage IS NOT NULL OR status IS NOT NULL THEN UPDATE records SET data=data||jsonb_strip_nulls(jsonb_build_object('client_stage',stage,'client_status',status)) WHERE id=cid; END IF;
 IF next_type IS NOT NULL THEN task:=alkhoyool_private.sales_task(cid,next_type,CASE WHEN coalesce(days,0)=0 THEN now() ELSE ((now() AT TIME ZONE 'Asia/Riyadh')::date+days+time '10:00') AT TIME ZONE 'Asia/Riyadh' END,
 n||':'||NEW.id::text||':'||coalesce(NEW.data->>'appointment_status',NEW.data->>'financing_status','created'),extra); END IF;
 RETURN NULL;
END $$;
CREATE TRIGGER zz_alk_sales_effects AFTER INSERT OR UPDATE ON public.records FOR EACH ROW EXECUTE FUNCTION alkhoyool_private.sales_effects();

CREATE TABLE public.alk_sales_interactions(event_key text PRIMARY KEY,client_id uuid NOT NULL REFERENCES public.records(id),source text NOT NULL,payload jsonb NOT NULL,created_at timestamptz NOT NULL DEFAULT now());
ALTER TABLE public.alk_sales_interactions ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.alk_sales_interactions FROM anon,authenticated;
CREATE FUNCTION alkhoyool_private.sales_intake(p_event text,p_source text,p_data jsonb) RETURNS uuid LANGUAGE plpgsql SECURITY DEFINER
SET search_path=pg_catalog,public,alkhoyool_private,pg_temp AS $$
DECLARE cid uuid; matches uuid[]; phone text; task uuid; existing uuid; c jsonb; stamp timestamptz; answered boolean; missed boolean;
BEGIN
 IF p_source NOT IN ('lead_form','campaign','whatsapp','whatsapp_ad','inbound_call','missed_call') OR length(trim(p_event))=0 THEN RAISE EXCEPTION 'Invalid intake source or event'; END IF;
 PERFORM pg_advisory_xact_lock(hashtextextended('alk-sales-transaction',0));
 SELECT client_id INTO cid FROM alk_sales_interactions WHERE event_key=p_event; IF cid IS NOT NULL THEN RETURN cid; END IF;
 phone:=public.ksa_phone_canon(p_data->>'phone');
 IF phone IS NULL OR length(phone)<8 THEN RAISE EXCEPTION 'A valid phone is required'; END IF;
 SELECT array_agg(r.id ORDER BY r.created_at,r.id) INTO matches FROM records r JOIN models m ON m.id=r.model_id
 WHERE m.name='clients' AND public.ksa_phone_canon(r.data->>'phone_number')=phone;
 IF coalesce(array_length(matches,1),0)>1 THEN RAISE EXCEPTION 'Multiple clients match this phone; manager review required'; END IF;
 cid:=matches[1]; stamp:=coalesce(nullif(p_data->>'at','')::timestamptz,now());
 answered:=p_source='inbound_call' AND p_data->>'status'='completed'; missed:=p_source='missed_call';
 IF cid IS NULL THEN
 cid:=gen_random_uuid();
 INSERT INTO records(id,model_id,data) SELECT cid,id,jsonb_build_object('client_name',coalesce(p_data->>'name',phone),'phone_number',phone,
 'initial_action','none','creation_source',p_source,'client_sources',jsonb_build_array(p_source),
 'original_campaign_id',p_data->>'campaign_id','original_ad_id',p_data->>'ad_id','original_form_id',p_data->>'form_id',
 'main_project_id',p_data->>'main_project_id','campaign_id',p_data->>'campaign_id','ad_id',p_data->>'ad_id','form_id',p_data->>'form_id','form_project_id',p_data->>'project_id') FROM models WHERE name='clients';
 task:=alkhoyool_private.sales_task(cid,'appointment_booking_call',stamp,'initial:'||cid::text,
 jsonb_build_object('missed_call_id',CASE WHEN missed THEN p_data->>'call_id' END,'priority',CASE WHEN missed THEN 'high' ELSE 'normal' END,
 'initial_contact_satisfied',answered,'completed_by_call_id',CASE WHEN answered THEN p_data->>'call_id' END,
 'handled_by',CASE WHEN answered THEN p_data->>'agent_id' END));
 ELSE
 IF p_source IN ('whatsapp','whatsapp_ad') THEN
 UPDATE records SET data=data||jsonb_build_object('is_retired',false,'reactivated_at',stamp,'reactivation_source','whatsapp') WHERE id=cid AND data->>'is_retired'='true';
 SELECT f.id INTO existing FROM records f JOIN models m ON m.id=f.model_id WHERE m.name='followups'
 AND alkhoyool_private.sales_id(f.data->'client_id')=cid::text AND alkhoyool_private.sales_id(f.data->'followup_type')='whatsapp_follow_up'
 AND coalesce(f.data->>'followup_status','open') IN ('open','in_progress') ORDER BY f.created_at,f.id LIMIT 1;
 IF existing IS NULL THEN task:=alkhoyool_private.sales_task(cid,'whatsapp_follow_up',stamp,p_event,'{"whatsapp_state":"replied"}'); ELSE task:=existing; END IF;
 UPDATE records SET data=data||jsonb_build_object('whatsapp_state','replied','followup_status','open','client_messaged_at',stamp,'scheduled_datetime',stamp,'fired_at',NULL) WHERE id=task;
 ELSIF missed OR answered THEN
 SELECT f.id INTO existing FROM records f JOIN models m ON m.id=f.model_id WHERE m.name='followups'
 AND alkhoyool_private.sales_id(f.data->'client_id')=cid::text AND alkhoyool_private.sales_id(f.data->'followup_type')='appointment_booking_call'
 AND coalesce(f.data->>'followup_status','open') IN ('open','in_progress') ORDER BY f.created_at,f.id LIMIT 1;
 task:=coalesce(existing,alkhoyool_private.sales_task(cid,'appointment_booking_call',stamp,p_event));
 UPDATE records SET data=data||jsonb_build_object('missed_call_id',CASE WHEN missed THEN p_data->>'call_id' END,
 'priority',CASE WHEN missed THEN 'high' ELSE 'normal' END,'initial_contact_satisfied',answered,'handled_by',CASE WHEN answered THEN p_data->>'agent_id' END,
 'completed_by_call_id',CASE WHEN answered THEN p_data->>'call_id' END,'scheduled_datetime',stamp) WHERE id=task;
 END IF;
 END IF;
 -- The agent who answered an already allocated initial call covers that task.
 -- Keep the original ledger slot and permanent owner; this update is not a
 -- second daily allocation. Show the actual worker separately in the record.
 SELECT data INTO c FROM records WHERE id=cid;
 IF answered AND EXISTS(SELECT 1 FROM alk_sales_agents a JOIN users u ON u.id=a.user_id WHERE a.user_id::text=p_data->>'agent_id' AND a.role='agent' AND u.is_active) THEN
 PERFORM set_config('alk.sales_reassigning','true',true);
 UPDATE records SET data=data||jsonb_build_object('sales_rep',p_data->>'agent_id','handled_by',p_data->>'agent_id','coverage',alkhoyool_private.sales_id(c->'client_owner') IS DISTINCT FROM p_data->>'agent_id',
 'original_allocation_agent',(SELECT agent_id FROM alk_sales_allocations WHERE task_id=task),'routing_reason','answered_inbound') WHERE id=task;
 PERFORM set_config('alk.sales_reassigning','false',true);
 END IF;
 INSERT INTO alk_sales_interactions(event_key,client_id,source,payload) VALUES(p_event,cid,p_source,p_data);
 -- Acquisition is immutable in this ledger. A later campaign never overwrites
 -- the original campaign or a client's explicitly recorded main project.
 IF answered AND nullif(p_data->>'outcome','') IS NOT NULL THEN
 UPDATE records SET data=data||coalesce(p_data->'outcome_fields','{}'::jsonb)||jsonb_build_object('call_result',p_data->>'outcome','actual_datetime',stamp,'followup_status','completed') WHERE id=task;
 END IF;
 RETURN cid;
END $$;
CREATE FUNCTION public.alk_sales_intake(p_event text,p_source text,p_data jsonb) RETURNS uuid LANGUAGE sql SECURITY INVOKER SET search_path=pg_catalog,alkhoyool_private,pg_temp AS $$ SELECT alkhoyool_private.sales_intake(p_event,p_source,p_data) $$;

CREATE FUNCTION alkhoyool_private.sales_ingest_call(p_id uuid,p_data jsonb) RETURNS uuid LANGUAGE plpgsql SECURITY DEFINER
SET search_path=pg_catalog,public,alkhoyool_private,pg_temp AS $$
DECLARE cid uuid; d jsonb; mid uuid;
BEGIN
 PERFORM pg_advisory_xact_lock(hashtextextended('alk-sales-transaction',0));
 IF p_data->>'provider' IS DISTINCT FROM 'maqsam' THEN RAISE EXCEPTION 'Only reviewed Maqsam call mirrors are supported'; END IF;
 SELECT id INTO mid FROM models WHERE name='phone_calls';
 d:=p_data;cid:=nullif(alkhoyool_private.sales_id(d->'client_link'),'')::uuid;
 -- Persist the evidence first, then record the interaction in the same transaction.
 INSERT INTO records(id,model_id,data) VALUES(p_id,mid,d) ON CONFLICT(id) DO UPDATE SET data=excluded.data;
 IF d->>'direction'='inbound' AND d->>'status' IN ('completed','missed','no_answer','busy','failed') THEN
 cid:=alkhoyool_private.sales_intake('maqsam:'||p_id::text||':'||CASE WHEN d->>'status'='completed' THEN 'answered' ELSE 'missed' END,
 CASE WHEN d->>'status'='completed' THEN 'inbound_call' ELSE 'missed_call' END,
 jsonb_build_object('phone',d->>'customer_phone','call_id',p_id,'at',d->>'call_time','status',d->>'status','agent_id',alkhoyool_private.sales_id(d->'agent_name')));
 END IF;
 IF cid IS NOT NULL THEN UPDATE records SET data=data||jsonb_build_object('client_link',cid) WHERE id=p_id; END IF;
 RETURN p_id;
END $$;
CREATE FUNCTION public.alk_sales_ingest_call(p_id uuid,p_data jsonb) RETURNS uuid LANGUAGE sql SECURITY INVOKER SET search_path=pg_catalog,alkhoyool_private,pg_temp AS $$ SELECT alkhoyool_private.sales_ingest_call(p_id,p_data) $$;

CREATE FUNCTION alkhoyool_private.sales_wait(p_client uuid,p_event text,p_at timestamptz,p_chat uuid,p_source text DEFAULT 'composer') RETURNS uuid LANGUAGE plpgsql SECURITY DEFINER
SET search_path=pg_catalog,public,alkhoyool_private,pg_temp AS $$
DECLARE task uuid; d jsonb; policy jsonb; deadline timestamptz; attempt int; first_at timestamptz;
BEGIN
 IF p_source NOT IN ('composer','manual','scheduled_rep') THEN RETURN NULL; END IF;
 PERFORM pg_advisory_xact_lock(hashtextextended('alk-sales-transaction',0));
 INSERT INTO alk_sales_events(event_key,client_id) VALUES(p_event,p_client) ON CONFLICT DO NOTHING; IF NOT FOUND THEN RETURN NULL; END IF;
 SELECT config INTO policy FROM alk_sales_policy;
 SELECT r.id,r.data INTO task,d FROM records r JOIN models m ON m.id=r.model_id WHERE m.name='followups' AND alkhoyool_private.sales_id(r.data->'client_id')=p_client::text
 AND alkhoyool_private.sales_id(r.data->'followup_type')='whatsapp_follow_up' AND coalesce(r.data->>'followup_status','open') IN ('open','in_progress') ORDER BY r.created_at,r.id LIMIT 1;
 IF task IS NULL THEN task:=alkhoyool_private.sales_task(p_client,'whatsapp_follow_up',p_at,p_event); d:='{}'; END IF;
 attempt:=coalesce((d->>'whatsapp_attempt_number')::int,1); first_at:=coalesce(nullif(d->>'first_whatsapp_sent_at','')::timestamptz,p_at);
 deadline:=CASE WHEN attempt>=2 THEN greatest(first_at+make_interval(days=>(policy->>'whatsapp_escalation_days')::int),p_at+interval '1 minute') ELSE p_at+make_interval(hours=>(policy->>'whatsapp_wait_hours')::int) END;
 UPDATE records SET data=data||jsonb_build_object('followup_status','in_progress','whatsapp_state','message_sent_waiting_response','whatsapp_attempt_number',attempt,
 'first_whatsapp_sent_at',first_at,'sent_at',p_at,'scheduled_datetime',deadline,'completed_by_chat_id',p_chat,'client_messaged_at',NULL,'fired_at',NULL) WHERE id=task;
 RETURN task;
END $$;
CREATE FUNCTION public.alk_sales_wait(p_client uuid,p_event text,p_at timestamptz,p_chat uuid,p_source text DEFAULT 'composer') RETURNS uuid LANGUAGE sql SECURITY INVOKER SET search_path=pg_catalog,alkhoyool_private,pg_temp AS $$ SELECT alkhoyool_private.sales_wait(p_client,p_event,p_at,p_chat,p_source) $$;

CREATE FUNCTION alkhoyool_private.sales_mark_waiting(p_task uuid,p_chat uuid) RETURNS uuid LANGUAGE plpgsql SECURITY DEFINER
SET search_path=pg_catalog,public,alkhoyool_private,pg_temp AS $$
DECLARE t public.records%ROWTYPE; cid uuid;
BEGIN
 PERFORM pg_advisory_xact_lock(hashtextextended('alk-sales-transaction',0));
 SELECT r.* INTO t FROM records r JOIN models m ON m.id=r.model_id WHERE r.id=p_task AND m.name='followups' FOR UPDATE OF r;
 IF NOT FOUND OR NOT alkhoyool_private.sales_record_access(t.model_id,t.id,t.data) OR NOT alkhoyool_private.sales_member() THEN RAISE EXCEPTION 'Task access denied' USING ERRCODE='42501'; END IF;
 IF alkhoyool_private.sales_id(t.data->'followup_type')<>'whatsapp_follow_up' OR coalesce(t.data->>'followup_status','open') NOT IN ('open','in_progress') THEN RAISE EXCEPTION 'Only an active WhatsApp task can wait'; END IF;
 cid:=alkhoyool_private.sales_id(t.data->'client_id')::uuid;
 IF p_chat IS NOT NULL AND NOT EXISTS(SELECT 1 FROM records r JOIN models m ON m.id=r.model_id WHERE r.id=p_chat AND m.name='chats' AND alkhoyool_private.sales_id(r.data->'client_link')=cid::text) THEN RAISE EXCEPTION 'Chat evidence belongs to another client'; END IF;
 RETURN alkhoyool_private.sales_wait(cid,'manual-wait:'||p_task::text||':'||coalesce(t.data->>'whatsapp_attempt_number','1'),now(),p_chat,'manual');
END $$;
CREATE FUNCTION public.alk_sales_mark_waiting(p_task uuid,p_chat uuid DEFAULT NULL) RETURNS uuid LANGUAGE sql SECURITY INVOKER SET search_path=pg_catalog,alkhoyool_private,pg_temp AS $$ SELECT alkhoyool_private.sales_mark_waiting(p_task,p_chat) $$;

CREATE FUNCTION alkhoyool_private.sales_sweep(p_now timestamptz DEFAULT now()) RETURNS integer LANGUAGE plpgsql SECURITY DEFINER
SET search_path=pg_catalog,public,alkhoyool_private,pg_temp AS $$ DECLARE r record; total int:=0; cutoff int; BEGIN
 PERFORM pg_advisory_xact_lock(hashtextextended('alk-sales-transaction',0));
 PERFORM set_config('alk.sales_sweeping','true',true);
 SELECT (config->>'no_show_hours')::int INTO cutoff FROM alk_sales_policy;
 FOR r IN SELECT t.id FROM records t JOIN models m ON m.id=t.model_id WHERE m.name='followups' AND t.data->>'whatsapp_state'='message_sent_waiting_response'
 AND t.data->>'followup_status'='in_progress' AND (t.data->>'scheduled_datetime')::timestamptz<=p_now FOR UPDATE OF t LOOP
 UPDATE records SET data=data||jsonb_build_object('call_result','no_response','sales_system_outcome',true,'followup_status','completed','actual_datetime',p_now) WHERE id=r.id; total:=total+1;
 END LOOP;
 FOR r IN SELECT t.id FROM records t JOIN models m ON m.id=t.model_id WHERE m.name='appointments' AND coalesce(t.data->>'appointment_status','scheduled') IN ('scheduled','confirmed','rescheduled')
 AND (t.data->>'appointment_date')::timestamptz+make_interval(hours=>cutoff)<=p_now FOR UPDATE OF t LOOP
 UPDATE records SET data=data||jsonb_build_object('appointment_status','no_show') WHERE id=r.id; total:=total+1;
 END LOOP;
 PERFORM set_config('alk.sales_sweeping','false',true);
 RETURN total;
END $$;
CREATE FUNCTION public.alk_sales_sweep(p_now timestamptz DEFAULT now()) RETURNS integer LANGUAGE sql SECURITY INVOKER SET search_path=pg_catalog,alkhoyool_private,pg_temp AS $$ SELECT alkhoyool_private.sales_sweep(p_now) $$;

-- Retire only competing SALES automation. Do not modify marketing workflows,
-- history, notifications, versioning or next-action rollups.
DO $$ DECLARE t text; BEGIN
 FOREACH t IN ARRAY ARRAY['records_followups_after_write','records_missed_call_task','records_converge_wa_tasks','records_dedup_noshow_recovery','records_supersede_followups','records_followups_campaign_no_second_call','records_followups_sales_rep_heal','records_visit_completes_appointment'] LOOP
 IF EXISTS(SELECT 1 FROM pg_trigger WHERE tgrelid='public.records'::regclass AND tgname=t) THEN EXECUTE format('ALTER TABLE public.records DISABLE TRIGGER %I',t); END IF;
 END LOOP;
END $$;
-- Any imported sales workflow is explicitly superseded by this engine. The
-- default foundation currently has none; matching by model avoids source IDs.
UPDATE public.workflows SET is_active=false WHERE trigger_model_id IN (SELECT id FROM public.models WHERE name IN ('clients','followups','appointments','visits','offer_prices','reservations','financing','ownership_transfer','phone_calls','chats'));
DELETE FROM public.workflow_capture_models WHERE model_id IN (SELECT id FROM public.models WHERE name IN ('clients','followups','appointments','visits','offer_prices','reservations','financing','ownership_transfer','phone_calls','chats'));

CREATE FUNCTION alkhoyool_private.sales_save(p_model_id uuid,p_id uuid,p_data jsonb,p_created_by uuid,p_expected_version integer) RETURNS uuid LANGUAGE plpgsql SECURITY DEFINER
SET search_path=pg_catalog,public,alkhoyool_private,pg_temp AS $$
DECLARE previous public.records%ROWTYPE; n text; actor uuid;
BEGIN
 PERFORM pg_advisory_xact_lock(hashtextextended('alk-sales-transaction',0));
 actor:=alkhoyool_private.sales_actor();
 IF actor IS NULL OR NOT alkhoyool_private.sales_member() THEN RAISE EXCEPTION 'Sales membership required' USING ERRCODE='42501'; END IF;
 SELECT name INTO n FROM models WHERE id=p_model_id;
 IF n NOT IN ('clients','followups','appointments','visits','offer_prices','reservations','financing','ownership_transfer','phone_calls','chats') THEN RAISE EXCEPTION 'Unsupported sales model'; END IF;
 PERFORM pg_advisory_xact_lock(hashtextextended('alk-sales-save:'||p_id::text,0));
 SELECT * INTO previous FROM records WHERE id=p_id FOR UPDATE;
 IF FOUND THEN
 IF n='chats' AND NOT alkhoyool_private.sales_manager() AND (p_data->'wid' IS DISTINCT FROM previous.data->'wid' OR p_data->'phone' IS DISTINCT FROM previous.data->'phone' OR p_data->'client_link' IS DISTINCT FROM previous.data->'client_link') THEN RAISE EXCEPTION 'Conversation identity is server-owned'; END IF;
 IF previous.model_id<>p_model_id OR NOT alkhoyool_private.sales_record_access(previous.model_id,previous.id,previous.data) THEN RAISE EXCEPTION 'Sales record access denied' USING ERRCODE='42501'; END IF;
 IF n='clients' AND (p_data->'routing_project_changed' IS DISTINCT FROM previous.data->'routing_project_changed' OR p_data->'last_routed_project_id' IS DISTINCT FROM previous.data->'last_routed_project_id') THEN RAISE EXCEPTION 'Routing snapshots are server-owned'; END IF;
 IF n='clients' AND (p_data->'original_campaign_id' IS DISTINCT FROM previous.data->'original_campaign_id' OR p_data->'original_ad_id' IS DISTINCT FROM previous.data->'original_ad_id' OR p_data->'original_form_id' IS DISTINCT FROM previous.data->'original_form_id') THEN RAISE EXCEPTION 'Original acquisition attribution is immutable'; END IF;
 IF n='followups' AND p_data->'whatsapp_state' IS DISTINCT FROM previous.data->'whatsapp_state' AND NOT (p_data->>'followup_status'='completed' AND coalesce(p_data->'whatsapp_state','null'::jsonb)='null'::jsonb) THEN RAISE EXCEPTION 'Conversation state uses checked engine actions'; END IF;
 IF n='followups' AND EXISTS(SELECT 1 FROM unnest(ARRAY['client_id','sales_rep','followup_type','allocation_day','routing_reason','coverage','sales_event_key','initial_contact_satisfied','handled_by','sent_at','first_whatsapp_sent_at','whatsapp_attempt_number']) f WHERE p_data->f IS DISTINCT FROM previous.data->f) THEN RAISE EXCEPTION 'Routing and conversation state use checked engine actions'; END IF;
 IF p_expected_version IS NULL OR previous.version<>p_expected_version THEN RAISE EXCEPTION 'version_mismatch' USING ERRCODE='WS409'; END IF;
 IF n='clients' AND (previous.data->'client_stage' IS DISTINCT FROM p_data->'client_stage' OR previous.data->'client_status' IS DISTINCT FROM p_data->'client_status') THEN RAISE EXCEPTION 'Sales stage/status advance through recorded outcomes'; END IF;
 UPDATE records SET data=p_data,updated_at=now() WHERE id=p_id;
 ELSE
 IF n='chats' AND NOT alkhoyool_private.sales_manager() AND NOT EXISTS(SELECT 1 FROM records c JOIN models m ON m.id=c.model_id WHERE m.name='clients' AND c.id=nullif(alkhoyool_private.sales_id(p_data->'client_link'),'')::uuid AND public.ksa_phone_canon(c.data->>'phone_number')=public.ksa_phone_canon(p_data->>'phone') AND public.ksa_phone_canon(c.data->>'phone_number')||'@c.us'=p_data->>'wid') THEN RAISE EXCEPTION 'Conversation phone must match the accessible client'; END IF;
 IF n='phone_calls' AND NOT alkhoyool_private.sales_manager() THEN RAISE EXCEPTION 'Provider records require manager or reviewed integration'; END IF;
 IF n='clients' THEN
 IF length(coalesce(public.ksa_phone_canon(p_data->>'phone_number'),''))<8 THEN RAISE EXCEPTION 'A valid client phone is required'; END IF;
 IF EXISTS(SELECT 1 FROM records r WHERE r.model_id=p_model_id AND public.ksa_phone_canon(r.data->>'phone_number')=public.ksa_phone_canon(p_data->>'phone_number')) THEN RAISE EXCEPTION 'This phone already belongs to a client; open the existing record'; END IF;
 IF coalesce(p_data->>'initial_action','') NOT IN ('call','whatsapp','scheduled_call','none') THEN RAISE EXCEPTION 'Choose the manual client initial action'; END IF;
 IF p_data->>'initial_action'='scheduled_call' AND nullif(p_data->>'initial_action_at','') IS NULL THEN RAISE EXCEPTION 'Choose the scheduled contact time'; END IF;
 IF nullif(alkhoyool_private.sales_id(p_data->'client_owner'),'') IS NOT NULL AND NOT alkhoyool_private.sales_manager() THEN RAISE EXCEPTION 'Permanent ownership is assigned automatically'; END IF;
 ELSE
 IF n='followups' AND NOT alkhoyool_private.sales_client_access(nullif(alkhoyool_private.sales_id(p_data->'client_id'),'')::uuid) THEN RAISE EXCEPTION 'Client access denied' USING ERRCODE='42501'; END IF;
 IF NOT alkhoyool_private.sales_record_access(p_model_id,p_id,p_data) THEN RAISE EXCEPTION 'Client access denied' USING ERRCODE='42501'; END IF;
 END IF;
 IF n='clients' AND p_data->>'initial_action'='none' AND NOT alkhoyool_private.sales_manager() THEN p_data:=p_data||jsonb_build_object('client_owner',actor,'ownership_project_id',alkhoyool_private.sales_resolve_project(p_data)->>'main_project_id'); END IF;
 INSERT INTO records(id,model_id,data,created_by_user_id) VALUES(p_id,p_model_id,p_data,actor);
 END IF;
 RETURN p_id;
END $$;
CREATE FUNCTION public.alk_sales_record_save(p_model_id uuid,p_id uuid,p_data jsonb,p_created_by uuid DEFAULT NULL,p_expected_version integer DEFAULT NULL) RETURNS uuid LANGUAGE sql SECURITY INVOKER
SET search_path=pg_catalog,alkhoyool_private,pg_temp AS $$ SELECT alkhoyool_private.sales_save(p_model_id,p_id,p_data,p_created_by,p_expected_version) $$;

CREATE FUNCTION alkhoyool_private.sales_settings() RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER
SET search_path=pg_catalog,public,alkhoyool_private,pg_temp AS $$ BEGIN
 IF NOT alkhoyool_private.sales_member() THEN RAISE EXCEPTION 'Sales membership required' USING ERRCODE='42501'; END IF;
 RETURN jsonb_build_object('is_manager',alkhoyool_private.sales_manager(),'agents',(SELECT coalesce(jsonb_agg(to_jsonb(a)),'[]') FROM alk_sales_agents a WHERE alkhoyool_private.sales_manager() OR a.user_id=alkhoyool_private.sales_actor()),
 'policy',(SELECT config FROM alk_sales_policy),'mappings',(SELECT coalesce(jsonb_agg(to_jsonb(m)),'[]') FROM alk_sales_project_mappings m),
 'allocations',(SELECT coalesce(jsonb_agg(to_jsonb(a)),'[]') FROM alk_sales_allocations a WHERE alkhoyool_private.sales_manager() OR a.agent_id=alkhoyool_private.sales_actor()));
END $$;
CREATE FUNCTION public.alk_sales_settings() RETURNS jsonb LANGUAGE sql SECURITY INVOKER SET search_path=pg_catalog,alkhoyool_private,pg_temp AS $$ SELECT alkhoyool_private.sales_settings() $$;
CREATE FUNCTION alkhoyool_private.sales_settings_save(p_config jsonb) RETURNS void LANGUAGE plpgsql SECURITY DEFINER
SET search_path=pg_catalog,public,alkhoyool_private,pg_temp AS $$ DECLARE a jsonb; m jsonb; policy jsonb; id uuid; BEGIN
 IF NOT alkhoyool_private.sales_manager() THEN RAISE EXCEPTION 'Sales manager required' USING ERRCODE='42501'; END IF;
 policy:=p_config->'policy';
 IF policy IS NULL OR NOT (policy ?& ARRAY['hot_lead_minutes','whatsapp_wait_hours','whatsapp_escalation_days','after_visit_attempt_cap','no_show_hours','unknown_project','cancelled_tasks_count']) OR jsonb_typeof(p_config->'agents') IS DISTINCT FROM 'array' OR jsonb_typeof(p_config->'mappings') IS DISTINCT FROM 'array' THEN RAISE EXCEPTION 'Complete sales settings are required'; END IF;
 IF (policy->>'hot_lead_minutes')::int NOT BETWEEN 1 AND 120 OR (policy->>'whatsapp_wait_hours')::int NOT BETWEEN 1 AND 168 OR
 (policy->>'whatsapp_escalation_days')::int NOT BETWEEN 2 AND 30 OR (policy->>'after_visit_attempt_cap')::int NOT BETWEEN 1 AND 20 OR
 (policy->>'no_show_hours')::int NOT BETWEEN 1 AND 168 OR policy->>'unknown_project' NOT IN ('any_available','manager_queue') OR
 jsonb_typeof(policy->'cancelled_tasks_count') IS DISTINCT FROM 'boolean' THEN RAISE EXCEPTION 'Invalid sales policy'; END IF;
 FOR a IN SELECT value FROM jsonb_array_elements(p_config->'agents') LOOP
 FOR id IN SELECT value::uuid FROM jsonb_array_elements_text(a->'project_ids') LOOP
 IF NOT EXISTS(SELECT 1 FROM records r JOIN models m ON m.id=r.model_id WHERE r.id=id AND m.name IN ('all_projects','our_projects')) THEN RAISE EXCEPTION 'Invalid project'; END IF;
 END LOOP;
 INSERT INTO alk_sales_agents(user_id,role,available,daily_limit,project_ids) VALUES((a->>'user_id')::uuid,a->>'role',(a->>'available')::boolean,(a->>'daily_limit')::int,ARRAY(SELECT DISTINCT alkhoyool_private.sales_project_id(value)::uuid FROM jsonb_array_elements_text(a->'project_ids')))
 ON CONFLICT(user_id) DO UPDATE SET role=excluded.role,available=excluded.available,daily_limit=excluded.daily_limit,project_ids=excluded.project_ids;
 END LOOP;
 -- Explicitly remove memberships omitted from the complete manager form.
 DELETE FROM alk_sales_agents WHERE user_id NOT IN(SELECT (value->>'user_id')::uuid FROM jsonb_array_elements(p_config->'agents'));
 DELETE FROM alk_sales_project_mappings;
 FOR m IN SELECT value FROM jsonb_array_elements(p_config->'mappings') LOOP
 IF NOT EXISTS(SELECT 1 FROM records r JOIN models mo ON mo.id=r.model_id WHERE r.id=(m->>'project_id')::uuid AND mo.name IN ('all_projects','our_projects')) THEN RAISE EXCEPTION 'Invalid mapping project'; END IF;
 INSERT INTO alk_sales_project_mappings VALUES(m->>'signal',trim(m->>'value'),alkhoyool_private.sales_project_id(m->>'project_id')::uuid) ON CONFLICT DO NOTHING;
 END LOOP;
 UPDATE alk_sales_policy SET config=policy;
END $$;
CREATE FUNCTION public.alk_sales_settings_save(p_config jsonb) RETURNS void LANGUAGE sql SECURITY INVOKER SET search_path=pg_catalog,alkhoyool_private,pg_temp AS $$ SELECT alkhoyool_private.sales_settings_save(p_config) $$;

-- Manager exception handling: assigning a previously unassigned slot does not
-- create a second allocation or change its original accounting day.
CREATE FUNCTION alkhoyool_private.sales_retry_unassigned() RETURNS integer LANGUAGE plpgsql SECURITY DEFINER
SET search_path=pg_catalog,public,alkhoyool_private,pg_temp AS $$
DECLARE r record; routing jsonb; total int:=0;
BEGIN
 IF NOT alkhoyool_private.sales_manager() THEN RAISE EXCEPTION 'Sales manager required' USING ERRCODE='42501'; END IF;
 PERFORM pg_advisory_xact_lock(hashtextextended('alk-sales-transaction',0));
 PERFORM set_config('alk.sales_reassigning','true',true);
 FOR r IN SELECT l.*,alkhoyool_private.sales_id(t.data->'client_id')::uuid cid FROM alk_sales_allocations l JOIN records t ON t.id=l.task_id WHERE l.agent_id IS NULL AND coalesce(t.data->>'followup_status','open') IN ('open','in_progress','scheduled') ORDER BY l.working_day,l.task_id LOOP
 DELETE FROM alk_sales_allocations WHERE task_id=r.task_id;
 routing:=alkhoyool_private.sales_allocate(r.task_id,r.cid,(r.working_day+time '10:00') AT TIME ZONE 'Asia/Riyadh');
 UPDATE records SET data=data||routing WHERE id=r.task_id;
 IF routing->>'sales_rep' IS NOT NULL THEN total:=total+1; END IF;
 END LOOP;
 PERFORM set_config('alk.sales_reassigning','false',true);
 RETURN total;
END $$;
CREATE FUNCTION public.alk_sales_retry_unassigned() RETURNS integer LANGUAGE sql SECURITY INVOKER SET search_path=pg_catalog,alkhoyool_private,pg_temp AS $$ SELECT alkhoyool_private.sales_retry_unassigned() $$;

-- Preserve imported tasks and owners. Existing allocation dates are retained;
-- where the source stored no allocation metadata, use its scheduled date (or
-- creation time) and disclose the estimate instead of inventing exact history.
INSERT INTO alk_sales_allocations(task_id,agent_id,working_day,reason,allocated_at)
SELECT r.id,u.id,coalesce(nullif(r.data->>'allocation_day','')::date,(coalesce(nullif(r.data->>'scheduled_datetime','')::timestamptz,r.created_at) AT TIME ZONE 'Asia/Riyadh')::date),
 'legacy_estimated',coalesce(r.created_at,now()) FROM records r JOIN models m ON m.id=r.model_id LEFT JOIN users u ON u.id::text=alkhoyool_private.sales_id(r.data->'sales_rep') WHERE m.name='followups' ON CONFLICT(task_id) DO NOTHING;

-- Revoke every private entry point by default; grant only checked boundaries
-- and read predicates needed by RLS to authenticated users.
DO $$ DECLARE f record; BEGIN
 FOR f IN SELECT p.oid::regprocedure sig FROM pg_proc p JOIN pg_namespace n ON n.oid=p.pronamespace WHERE n.nspname='alkhoyool_private' AND p.proname LIKE 'sales_%' LOOP
 EXECUTE format('REVOKE ALL ON FUNCTION %s FROM PUBLIC,anon,authenticated',f.sig);
 END LOOP;
END $$;
GRANT USAGE ON SCHEMA alkhoyool_private TO authenticated,service_role;
GRANT EXECUTE ON FUNCTION alkhoyool_private.sales_actor(),alkhoyool_private.sales_manager(),alkhoyool_private.sales_member(),alkhoyool_private.sales_record_access(uuid,uuid,jsonb),alkhoyool_private.sales_save(uuid,uuid,jsonb,uuid,integer),alkhoyool_private.sales_settings(),alkhoyool_private.sales_settings_save(jsonb) TO authenticated;
REVOKE ALL ON FUNCTION public.alk_sales_record_save(uuid,uuid,jsonb,uuid,integer),public.alk_sales_settings(),public.alk_sales_settings_save(jsonb) FROM PUBLIC,anon;
GRANT EXECUTE ON FUNCTION public.alk_sales_record_save(uuid,uuid,jsonb,uuid,integer),public.alk_sales_settings(),public.alk_sales_settings_save(jsonb) TO authenticated;
REVOKE ALL ON FUNCTION public.alk_sales_intake(text,text,jsonb),public.alk_sales_wait(uuid,text,timestamptz,uuid,text),public.alk_sales_sweep(timestamptz) FROM PUBLIC,anon,authenticated;
GRANT EXECUTE ON FUNCTION public.alk_sales_intake(text,text,jsonb),public.alk_sales_wait(uuid,text,timestamptz,uuid,text),public.alk_sales_sweep(timestamptz),alkhoyool_private.sales_intake(text,text,jsonb),alkhoyool_private.sales_wait(uuid,text,timestamptz,uuid,text),alkhoyool_private.sales_sweep(timestamptz) TO service_role;

REVOKE ALL ON FUNCTION public.alk_sales_ingest_call(uuid,jsonb) FROM PUBLIC,anon,authenticated;
GRANT EXECUTE ON FUNCTION public.alk_sales_ingest_call(uuid,jsonb),alkhoyool_private.sales_ingest_call(uuid,jsonb) TO service_role;

REVOKE ALL ON FUNCTION public.alk_sales_mark_waiting(uuid,uuid) FROM PUBLIC,anon;
GRANT EXECUTE ON FUNCTION public.alk_sales_mark_waiting(uuid,uuid),alkhoyool_private.sales_mark_waiting(uuid,uuid) TO authenticated;
DO $$ BEGIN
 IF to_regclass('public.call_logs') IS NOT NULL THEN
 EXECUTE 'CREATE POLICY alk_sales_call_history ON public.call_logs FOR SELECT TO authenticated USING (EXISTS(SELECT 1 FROM public.records c JOIN public.models m ON m.id=c.model_id WHERE m.name=''clients'' AND public.ksa_phone_canon(c.data->>''phone_number'')=public.ksa_phone_canon(contact_phone) AND alkhoyool_private.sales_record_access(c.model_id,c.id,c.data)))';
 END IF;
 IF to_regclass('public.chat_messages') IS NOT NULL THEN
 EXECUTE 'CREATE POLICY alk_sales_chat_history ON public.chat_messages FOR SELECT TO authenticated USING (EXISTS(SELECT 1 FROM public.records c JOIN public.models m ON m.id=c.model_id WHERE m.name=''chats'' AND c.data->>''wid''=chat_wid AND alkhoyool_private.sales_record_access(c.model_id,c.id,c.data)))';
 END IF;
END $$;

REVOKE ALL ON FUNCTION public.alk_sales_retry_unassigned() FROM PUBLIC,anon;
GRANT EXECUTE ON FUNCTION public.alk_sales_retry_unassigned(),alkhoyool_private.sales_retry_unassigned() TO authenticated;

COMMIT;
