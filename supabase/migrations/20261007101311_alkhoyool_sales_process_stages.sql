-- Local-only forward migration; apply only during an authorized locked release.
-- Preserves existing RLS, grants, inventory confirmation controls and history.
BEGIN;
SET LOCAL lock_timeout = '10s';
UPDATE public.alk_sales_policy SET catalog=$catalog${"stages":[{"value":"جديد","label_ar":"جديد","label_en":"New","order":0,"color":"#3B82F6","followup_types":["appointment_booking_call"]},{"value":"مهتم","label_ar":"مهتم","label_en":"Interested","order":1,"color":"#C09B5F","followup_types":["appointment_booking_call","whatsapp_follow_up","offer_follow_up"]},{"value":"موعد زيارة","label_ar":"تم حجز موعد","label_en":"Appointment Booked","order":2,"color":"#10B981","followup_types":["appointment_confirmation_call","same_day_appointment_confirmation","no_show_recovery_call"]},{"value":"زيارة","label_ar":"زار المشروع","label_en":"Visited","order":3,"color":"#10B981","followup_types":["follow_up_call_after_visit","offer_follow_up"]},{"value":"طلب حجز","label_ar":"طلب حجز","label_en":"Requested Reservation","order":4,"color":"#C09B5F","followup_types":["reservation_payment_follow_up"]},{"value":"حجز","label_ar":"حجز","label_en":"Reservation","order":5,"color":"#10B981","followup_types":["reservation_payment_follow_up"]},{"value":"تمويل","label_ar":"تمويل","label_en":"Financing","order":6,"color":"#C09B5F","followup_types":["financing_follow_up"]},{"value":"الإفراغ","label_ar":"الإفراغ","label_en":"Ownership Transfer","order":7,"color":"#C09B5F","followup_types":["ownership_transfer_follow_up"]},{"value":"مغلق ناجح","label_ar":"مغلق ناجح","label_en":"Closed Won","order":8,"color":"#10B981","followup_types":[]},{"value":"غير مؤهل","label_ar":"غير مؤهل","label_en":"Unqualified","order":10,"color":"#6B7280","followup_types":[]},{"value":"خاسر","label_ar":"خاسر","label_en":"Lost","order":11,"color":"#8E4E3A","followup_types":[]},{"value":"يريد إيجار","label_ar":"يريد إيجار","label_en":"Wants Rent","order":12,"color":"#8E4E3A","followup_types":[]},{"value":"طلب غير مجاب","label_ar":"طلب غير مجاب","label_en":"Unanswered Request","order":13,"color":"#8B5CF6","followup_types":[],"is_suspended":true}],"followup_types":[{"type":"appointment_booking_call","label_ar":"مكالمة حجز موعد","label_en":"Appointment Booking Call","objective_ar":"حجز موعد زيارة للمشروع","objective_en":"Book a project visit","primary_channel":"call","stage":"مهتم","context_blocks":["lead_source","preferred_project"],"preference_summary_fields":["budget","location","preferred_unit_type","preferred_area","preferred_language"],"script":{"ar":["ما المنطقة التي تهمك؟","ما نطاق الميزانية المناسب لك؟","هل البحث للاستخدام الشخصي أم للاستثمار؟","هل يناسبك تحديد موعد زيارة قريبًا؟"],"en":["Which area interests you?","What budget range are you considering?","Personal use or investment?","Could we schedule a project visit soon?"]},"allowed_outcomes":[{"value":"appointment_booked","requires":{"actual_datetime":true,"appointment_created":true},"next_action_preview":{"kind":"book_appointment","note_en":"Create appointment → confirmation follow-ups","note_ar":"إنشاء موعد → متابعات تأكيد"}},{"value":"interested","requires":{"actual_datetime":true},"client_update_preview":{"stage":"مهتم","status":"مهتم"},"next_action_preview":{"kind":"create_followup","create_followup_type":"whatsapp_follow_up","delay_days":1}},{"value":"no_answer","requires":{"actual_datetime":true},"client_update_preview":{"status":"لا يوجد رد","note_en":"No answer — schedule retry","note_ar":"لا يوجد رد — جدولة محاولة"},"next_action_preview":{"kind":"create_followup","create_followup_type":"appointment_booking_call","delay_days":1}},{"value":"recontact_later","requires":{"actual_datetime":true,"reschedule_contact_date":true},"client_update_preview":{"status":"إعادة تواصل لاحقًا"},"next_action_preview":{"kind":"schedule_recontact","create_followup_type":"appointment_booking_call","use_field":"reschedule_contact_date"}},{"value":"not_interested","requires":{"actual_datetime":true,"lost_reason":true,"outcome_notes":true},"client_update_preview":{"stage":"غير مؤهل","status":"غير مهتم"},"is_terminal":true},{"value":"wants_rent","requires":{"actual_datetime":true},"client_update_preview":{"stage":"يريد إيجار","status":"يريد إيجار"},"is_terminal":true},{"value":"invalid_number","requires":{"actual_datetime":true,"lost_reason":true},"client_update_preview":{"stage":"غير مؤهل","status":"رقم خاطئ"},"is_terminal":true},{"value":"duplicate","requires":{"actual_datetime":true,"lost_reason":true},"client_update_preview":{"stage":"غير مؤهل","status":"مكرر"},"is_terminal":true}]},{"type":"whatsapp_follow_up","label_ar":"متابعة واتساب","label_en":"WhatsApp Follow-up","objective_ar":"متابعة رد العميل على المشروع","objective_en":"Follow up on the client's response to the project","primary_channel":"whatsapp","stage":"مهتم","context_blocks":["whatsapp_status","preferred_project"],"preference_summary_fields":["budget","preferred_unit_type","preferred_language"],"script":{"ar":["أُرسل المشروع للعميل بعد المكالمة — تحقّق أولاً إن كان قد ردّ.","إن ردّ: أكمل المحادثة وسجّل النتيجة على هذه المهمة.","إن لم يردّ: أرسل رسالة تفقّد — مثال: «السلام عليكم، وش رأيك بالمشروع؟».","إن أعطى تفضيلات جديدة: حدّث تفضيلاته، راجع معلومات المشاريع والوحدات عند الحاجة."],"en":["The project was already sent after the call — first check whether the client replied.","If they replied: continue the conversation and record the outcome on this task.","If not: send a check-in — e.g. \"Hi, what did you think of the project?\".","If preferences changed: update them, review project information and units when useful."]},"allowed_outcomes":[{"value":"interested","requires":{"actual_datetime":true},"client_update_preview":{"stage":"مهتم","status":"مهتم"},"next_action_preview":{"kind":"create_followup","create_followup_type":"whatsapp_follow_up","delay_days":5}},{"value":"appointment_booked","requires":{"actual_datetime":true,"appointment_created":true},"next_action_preview":{"kind":"book_appointment","note_en":"Create appointment → confirmation follow-ups","note_ar":"إنشاء موعد → متابعات تأكيد"}},{"value":"request_offer","requires":{"actual_datetime":true},"client_update_preview":{"status":"تم طلب عرض سعر"},"next_action_preview":{"kind":"create_followup","create_followup_type":"offer_follow_up","delay_days":0,"note_en":"Open an offer preparation task; no offer or price is invented.","note_ar":"إنشاء مهمة إعداد عرض السعر — دون إنشاء سعر افتراضي."}},{"value":"recontact_later","requires":{"actual_datetime":true,"reschedule_contact_date":true},"client_update_preview":{"status":"إعادة تواصل لاحقًا"},"next_action_preview":{"kind":"schedule_recontact","create_followup_type":"whatsapp_follow_up","use_field":"reschedule_contact_date"}},{"value":"not_interested","requires":{"actual_datetime":true,"lost_reason":true,"outcome_notes":true},"client_update_preview":{"stage":"غير مؤهل","status":"غير مهتم"},"is_terminal":true},{"value":"wants_rent","requires":{"actual_datetime":true},"client_update_preview":{"stage":"يريد إيجار","status":"يريد إيجار"},"is_terminal":true},{"value":"no_message_sent","requires":{"actual_datetime":true,"outcome_notes":true,"reschedule_contact_date":true},"next_action_preview":{"kind":"schedule_recontact","create_followup_type":"whatsapp_follow_up","use_field":"reschedule_contact_date","note_en":"No message sent — schedule the next WhatsApp on the chosen date","note_ar":"لم تُرسل رسالة — جدولة متابعة واتساب في التاريخ المحدد"}}]},{"type":"appointment_confirmation_call","label_ar":"مكالمة تأكيد الموعد","label_en":"Appointment Confirmation Call","objective_ar":"ضمان حضور العميل للموعد","objective_en":"Ensure the client attends the appointment","primary_channel":"call","stage":"موعد زيارة","context_blocks":["appointment","project_location","appointment_status","sales_rep","previous_confirmations"],"preference_summary_fields":["preferred_language"],"script":{"ar":["تأكيد تاريخ ووقت الموعد","تأكيد اسم المشروع وموقعه","هل تحتاج إلى الاتجاهات؟"],"en":["Confirm the appointment date and time","Confirm the project name and location","Do you need directions?"]},"allowed_outcomes":[{"value":"attendance_confirmed","requires":{"actual_datetime":true,"appointment_id":true},"client_update_preview":{"status":"تم تأكيد الحضور"},"next_action_preview":{"kind":"none"}},{"value":"no_answer","requires":{"actual_datetime":true,"appointment_id":true},"next_action_preview":{"kind":"none","note_en":"Keep the appointment and same-day confirmation. Reminder delivery requires the messaging capability.","note_ar":"الإبقاء على الموعد وتأكيد نفس اليوم. إرسال التذكير يتطلب تفعيل الرسائل."}},{"value":"rescheduled","requires":{"actual_datetime":true,"appointment_id":true,"new_appointment_datetime":true},"client_update_preview":{"status":"تمت إعادة الجدولة"},"next_action_preview":{"kind":"book_appointment","use_field":"new_appointment_datetime","note_en":"Update appointment + new confirmations","note_ar":"تحديث الموعد + متابعات تأكيد جديدة"}},{"value":"appointment_cancelled_rebook","requires":{"actual_datetime":true,"appointment_id":true,"outcome_notes":true},"client_update_preview":{"status":"تم إلغاء الموعد"},"next_action_preview":{"kind":"create_followup","create_followup_type":"appointment_booking_call","delay_days":0}},{"value":"recontact_later","requires":{"actual_datetime":true,"reschedule_contact_date":true},"client_update_preview":{"status":"إعادة تواصل لاحقًا"},"next_action_preview":{"kind":"schedule_recontact","create_followup_type":"appointment_confirmation_call","use_field":"reschedule_contact_date"}},{"value":"not_interested","requires":{"actual_datetime":true,"lost_reason":true,"outcome_notes":true},"client_update_preview":{"stage":"غير مؤهل","status":"غير مهتم"},"is_terminal":true}]},{"type":"same_day_appointment_confirmation","label_ar":"تأكيد الموعد في نفس اليوم","label_en":"Same-Day Appointment Confirmation","objective_ar":"تأكيد الحضور في يوم الموعد","objective_en":"Confirm attendance on the appointment day","primary_channel":"call","stage":"موعد زيارة","context_blocks":["appointment","project_location","appointment_status","sales_rep"],"preference_summary_fields":[],"allowed_outcomes":[{"value":"attendance_confirmed","requires":{"actual_datetime":true,"appointment_id":true},"client_update_preview":{"status":"تم تأكيد الحضور"},"next_action_preview":{"kind":"none"}},{"value":"no_answer","requires":{"actual_datetime":true,"appointment_id":true},"client_update_preview":{"status":"لا يوجد رد"},"next_action_preview":{"kind":"none","note_en":"Same-day — keep appointment, flag risk","note_ar":"نفس اليوم — إبقاء الموعد مع الإشارة للخطورة"}},{"value":"rescheduled","requires":{"actual_datetime":true,"appointment_id":true,"new_appointment_datetime":true},"client_update_preview":{"status":"تمت إعادة الجدولة"},"next_action_preview":{"kind":"book_appointment","use_field":"new_appointment_datetime"}},{"value":"appointment_cancelled_rebook","requires":{"actual_datetime":true,"appointment_id":true,"outcome_notes":true},"client_update_preview":{"status":"تم إلغاء الموعد"},"next_action_preview":{"kind":"create_followup","create_followup_type":"appointment_booking_call","delay_days":0}}]},{"type":"no_show_recovery_call","label_ar":"مكالمة استرجاع بعد عدم الحضور","label_en":"No-Show Recovery Call","objective_ar":"استرجاع العملاء الذين فاتهم الموعد","objective_en":"Recover clients who missed the appointment","primary_channel":"call","stage":"موعد زيارة","context_blocks":["missed_appointment_date","appointment","previous_confirmations","reschedule_suggestion"],"preference_summary_fields":["budget"],"allowed_outcomes":[{"value":"rescheduled","requires":{"actual_datetime":true,"new_appointment_datetime":true},"client_update_preview":{"status":"تمت إعادة الجدولة"},"next_action_preview":{"kind":"book_appointment","use_field":"new_appointment_datetime"}},{"value":"still_interested","requires":{"actual_datetime":true},"client_update_preview":{"status":"مهتم"},"next_action_preview":{"kind":"create_followup","create_followup_type":"appointment_booking_call","delay_days":0}},{"value":"not_interested","requires":{"actual_datetime":true,"lost_reason":true,"outcome_notes":true},"client_update_preview":{"stage":"غير مؤهل","status":"غير مهتم"},"is_terminal":true},{"value":"no_answer","requires":{"actual_datetime":true},"client_update_preview":{"status":"لا يوجد رد","note_en":"No answer — schedule retry","note_ar":"لا يوجد رد — جدولة محاولة"},"next_action_preview":{"kind":"create_followup","create_followup_type":"no_show_recovery_call","delay_days":1}},{"value":"recontact_later","requires":{"actual_datetime":true,"reschedule_contact_date":true},"client_update_preview":{"status":"إعادة تواصل لاحقًا"},"next_action_preview":{"kind":"schedule_recontact","create_followup_type":"no_show_recovery_call","use_field":"reschedule_contact_date"}}]},{"type":"follow_up_call_after_visit","label_ar":"مكالمة متابعة بعد الزيارة","label_en":"After-Visit Follow-up","objective_ar":"متابعة قرار العميل بعد الزيارة وتجهيز الحجز عند الطلب","objective_en":"Understand the decision after the visit and prepare a reservation when requested","primary_channel":"call","stage":"زيارة","context_blocks":["visited_project","visit_date","visited_units","customer_feedback","budget","objections","offer_readiness"],"preference_summary_fields":["budget","preferred_unit_type"],"allowed_outcomes":[{"value":"request_offer","requires":{"actual_datetime":true,"outcome_notes":true},"client_update_preview":{"status":"تم طلب عرض سعر"},"next_action_preview":{"kind":"create_followup","create_followup_type":"offer_follow_up","delay_days":0,"note_en":"Open an offer preparation task; no offer or price is invented.","note_ar":"إنشاء مهمة إعداد عرض السعر — دون إنشاء سعر افتراضي."}},{"value":"still_interested","requires":{"actual_datetime":true},"client_update_preview":{"status":"مهتم"},"next_action_preview":{"kind":"create_followup","create_followup_type":"follow_up_call_after_visit","delay_days":2}},{"value":"needs_financing_info","requires":{"actual_datetime":true},"client_update_preview":{"status":"يحتاج معلومات تمويل"},"next_action_preview":{"kind":"create_followup","create_followup_type":"follow_up_call_after_visit","delay_days":2,"note_en":"Send financing info on WhatsApp","note_ar":"إرسال معلومات التمويل عبر واتساب"}},{"value":"family_discussion","requires":{"actual_datetime":true},"client_update_preview":{"status":"نقاش عائلي"},"next_action_preview":{"kind":"create_followup","create_followup_type":"follow_up_call_after_visit","delay_days":3}},{"value":"requested_another_visit","requires":{"actual_datetime":true},"client_update_preview":{"status":"مهتم"},"next_action_preview":{"kind":"create_followup","create_followup_type":"appointment_booking_call","delay_days":0,"note_en":"Arrange another visit; keep the sales stage","note_ar":"ترتيب زيارة أخرى مع الإبقاء على المرحلة"}},{"value":"visited_other_project","requires":{"actual_datetime":true,"outcome_notes":true},"client_update_preview":{"status":"زار مشروعًا آخر — للمراجعة"},"next_action_preview":{"kind":"create_followup","create_followup_type":"follow_up_call_after_visit","delay_days":1,"note_en":"Manager review task (keep nurturing)","note_ar":"مهمة مراجعة للمدير (الاستمرار في المتابعة)"}},{"value":"recontact_later","requires":{"actual_datetime":true,"reschedule_contact_date":true},"client_update_preview":{"status":"إعادة تواصل لاحقًا"},"next_action_preview":{"kind":"schedule_recontact","create_followup_type":"follow_up_call_after_visit","use_field":"reschedule_contact_date"}},{"value":"invalid_number","requires":{"actual_datetime":true,"lost_reason":true},"client_update_preview":{"stage":"غير مؤهل","status":"رقم خاطئ"},"is_terminal":true},{"value":"not_interested","requires":{"actual_datetime":true,"lost_reason":true,"outcome_notes":true},"client_update_preview":{"stage":"خاسر","status":"غير مهتم"},"is_terminal":true},{"value":"no_answer","requires":{"actual_datetime":true},"client_update_preview":{"status":"لا يوجد رد","note_en":"No answer — schedule retry","note_ar":"لا يوجد رد — جدولة محاولة"},"next_action_preview":{"kind":"create_followup","create_followup_type":"follow_up_call_after_visit","delay_days":1}}]},{"type":"offer_follow_up","label_ar":"متابعة عرض السعر","label_en":"Offer Follow-up","objective_ar":"تحويل العرض إلى دفعة حجز","objective_en":"Convert the offer into a reservation payment","primary_channel":"call","context_blocks":["offer_details","preference_summary"],"preference_summary_fields":["budget"],"allowed_outcomes":[{"value":"offer_accepted","requires":{"actual_datetime":true},"client_update_preview":{"status":"تم قبول العرض"},"next_action_preview":{"kind":"create_followup","create_followup_type":"offer_follow_up","delay_days":1,"note_en":"Prepare the reservation record when the client proceeds","note_ar":"تجهيز سجل الحجز عند رغبة العميل بالمضي"}},{"value":"waiting_decision","requires":{"actual_datetime":true},"client_update_preview":{"status":"بانتظار القرار"},"next_action_preview":{"kind":"create_followup","create_followup_type":"offer_follow_up","delay_days":2}},{"value":"needs_financing_info","requires":{"actual_datetime":true},"client_update_preview":{"status":"يحتاج معلومات تمويل"},"next_action_preview":{"kind":"create_followup","create_followup_type":"offer_follow_up","delay_days":2}},{"value":"offer_rejected","requires":{"actual_datetime":true,"lost_reason":true},"client_update_preview":{"stage":"خاسر","status":"تم رفض العرض"},"is_terminal":true},{"value":"no_answer","requires":{"actual_datetime":true},"client_update_preview":{"status":"لا يوجد رد","note_en":"No answer — schedule retry","note_ar":"لا يوجد رد — جدولة محاولة"},"next_action_preview":{"kind":"create_followup","create_followup_type":"offer_follow_up","delay_days":1}},{"value":"recontact_later","requires":{"actual_datetime":true,"reschedule_contact_date":true},"client_update_preview":{"status":"إعادة تواصل لاحقًا"},"next_action_preview":{"kind":"schedule_recontact","create_followup_type":"offer_follow_up","use_field":"reschedule_contact_date"}}]},{"type":"reservation_payment_follow_up","label_ar":"متابعة الحجز","label_en":"Reservation Follow-up","objective_ar":"متابعة الحجز وتأكيده يدويًا ثم بدء التمويل عند الحاجة","objective_en":"Follow up the reservation, confirm it manually, and start financing when needed","primary_channel":"call","stage":"حجز","context_blocks":["offer_details"],"preference_summary_fields":[],"allowed_outcomes":[{"value":"payment_received","requires":{"actual_datetime":true},"client_update_preview":{"status":"تم استلام دفعة الحجز"},"next_action_preview":{"kind":"create_followup","create_followup_type":"reservation_payment_follow_up","delay_days":1,"note_en":"Payment recorded; confirmation and financing remain separate agent actions","note_ar":"تم تسجيل الدفعة؛ تأكيد الحجز وبدء التمويل إجراءان منفصلان للموظف"}},{"value":"payment_pending","requires":{"actual_datetime":true},"client_update_preview":{"status":"بانتظار دفعة الحجز"},"next_action_preview":{"kind":"create_followup","create_followup_type":"reservation_payment_follow_up","delay_days":2}},{"value":"no_answer","requires":{"actual_datetime":true},"client_update_preview":{"status":"لا يوجد رد","note_en":"No answer — schedule retry","note_ar":"لا يوجد رد — جدولة محاولة"},"next_action_preview":{"kind":"create_followup","create_followup_type":"reservation_payment_follow_up","delay_days":1}},{"value":"recontact_later","requires":{"actual_datetime":true,"reschedule_contact_date":true},"client_update_preview":{"status":"إعادة تواصل لاحقًا"},"next_action_preview":{"kind":"schedule_recontact","create_followup_type":"reservation_payment_follow_up","use_field":"reschedule_contact_date"}}]},{"type":"financing_follow_up","label_ar":"متابعة التمويل","label_en":"Financing Follow-up","objective_ar":"متابعة مراحل التمويل البنكي حتى الإفراغ","objective_en":"Track financing stages toward title transfer","primary_channel":"call","stage":"تمويل","context_blocks":["preference_summary"],"preference_summary_fields":[],"allowed_outcomes":[{"value":"documents_pending","requires":{"actual_datetime":true},"client_update_preview":{"status":"البنك"},"next_action_preview":{"kind":"create_followup","create_followup_type":"financing_follow_up","delay_days":2}},{"value":"payment_received","requires":{"actual_datetime":true},"client_update_preview":{"status":"التقييم"},"next_action_preview":{"kind":"create_followup","create_followup_type":"financing_follow_up","delay_days":3}},{"value":"waiting_decision","requires":{"actual_datetime":true},"client_update_preview":{"status":"البنك"},"next_action_preview":{"kind":"create_followup","create_followup_type":"financing_follow_up","delay_days":2}},{"value":"no_answer","requires":{"actual_datetime":true},"client_update_preview":{"status":"لا يوجد رد","note_en":"No answer — schedule retry","note_ar":"لا يوجد رد — جدولة محاولة"},"next_action_preview":{"kind":"create_followup","create_followup_type":"financing_follow_up","delay_days":1}},{"value":"recontact_later","requires":{"actual_datetime":true,"reschedule_contact_date":true},"client_update_preview":{"status":"إعادة تواصل لاحقًا"},"next_action_preview":{"kind":"schedule_recontact","create_followup_type":"financing_follow_up","use_field":"reschedule_contact_date"}}]},{"type":"ownership_transfer_follow_up","label_ar":"متابعة الإفراغ","label_en":"Ownership Transfer Follow-up","objective_ar":"إتمام نقل الملكية (الإفراغ) وإغلاق الصفقة","objective_en":"Complete the title transfer and close the deal","primary_channel":"call","stage":"الإفراغ","context_blocks":["preference_summary"],"preference_summary_fields":[],"allowed_outcomes":[{"value":"documents_pending","requires":{"actual_datetime":true},"client_update_preview":{"status":"تم إصدار نموذج الإفراغ"},"next_action_preview":{"kind":"create_followup","create_followup_type":"ownership_transfer_follow_up","delay_days":2}},{"value":"sale_completed","requires":{"actual_datetime":true,"outcome_notes":true},"client_update_preview":{"stage":"مغلق ناجح","status":"تم الإفراغ"},"is_terminal":true},{"value":"payment_received","requires":{"actual_datetime":true},"next_action_preview":{"kind":"create_followup","create_followup_type":"ownership_transfer_follow_up","delay_days":1,"note_en":"Payment recorded; explicitly record Sale completed to close","note_ar":"تم تسجيل الدفعة؛ سجّل إتمام البيع لإغلاق الصفقة"}},{"value":"no_answer","requires":{"actual_datetime":true},"client_update_preview":{"status":"لا يوجد رد","note_en":"No answer — schedule retry","note_ar":"لا يوجد رد — جدولة محاولة"},"next_action_preview":{"kind":"create_followup","create_followup_type":"ownership_transfer_follow_up","delay_days":1}}]}]}$catalog$::jsonb;
CREATE OR REPLACE FUNCTION alkhoyool_private.sales_stage_order(p_stage text) RETURNS integer
LANGUAGE sql IMMUTABLE SET search_path=pg_catalog AS $$
 SELECT CASE p_stage WHEN 'جديد' THEN 0 WHEN 'مهتم' THEN 1
 WHEN 'موعد زيارة' THEN 2 WHEN 'زيارة' THEN 3 WHEN 'طلب حجز' THEN 4
 WHEN 'حجز' THEN 5 WHEN 'تمويل' THEN 6 WHEN 'الإفراغ' THEN 7
 WHEN 'مغلق ناجح' THEN 8 ELSE -1 END
$$;
REVOKE ALL ON FUNCTION alkhoyool_private.sales_stage_order(text) FROM PUBLIC,anon,authenticated;

CREATE OR REPLACE FUNCTION alkhoyool_private.sales_effects() RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER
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
 -- Later contact outcomes never erase a reached milestone. A deliberate
 -- terminal outcome (lost/won) still applies, as does a human reopening a lead.
 IF alkhoyool_private.sales_stage_order(stage)>=0
 AND alkhoyool_private.sales_stage_order(c->>'client_stage')>alkhoyool_private.sales_stage_order(stage) THEN stage:=NULL; END IF;
 IF stage IS NOT NULL OR status IS NOT NULL THEN UPDATE records SET data=data||jsonb_strip_nulls(jsonb_build_object('client_stage',stage,'client_status',status))
 ||CASE WHEN stage IS NOT NULL AND alkhoyool_private.sales_stage_order(stage)>=0 THEN jsonb_build_object('sales_milestones',coalesce(data->'sales_milestones','{}'::jsonb)||
 CASE WHEN coalesce(data->'sales_milestones','{}'::jsonb) ? stage THEN '{}'::jsonb ELSE jsonb_build_object(stage,now()) END) ELSE '{}'::jsonb END WHERE id=cid; END IF;
 IF (recipe->>'is_terminal')::boolean IS TRUE THEN PERFORM alkhoyool_private.sales_cancel(cid,NULL,'terminal_outcome',NEW.id); END IF;
 IF nullif(NEW.data->>'completed_by_call_id','') IS NOT NULL THEN UPDATE records SET data=data||jsonb_build_object('linked_followup_id',NEW.id) WHERE id=(NEW.data->>'completed_by_call_id')::uuid; END IF;
 IF next_type IS NOT NULL THEN
 task:=alkhoyool_private.sales_task(cid,next_type,next_day,event,extra||jsonb_build_object('previous_followup_id',NEW.id,'followup_number',CASE WHEN next_type=typ AND result='no_answer' THEN coalesce((NEW.data->>'followup_number')::int,1)+1 ELSE 1 END));
 END IF;
 RETURN NULL;
 END IF;
 -- Record activity cannot silently reopen a closed deal. A new human outcome
 -- is required, consistent with returning-customer intake.
 IF c->>'client_stage' IN ('خاسر','غير مؤهل','مغلق ناجح','يريد إيجار') THEN RETURN NULL; END IF;
 IF n='appointments' THEN
 appt:=NEW.id;
 IF TG_OP='INSERT' OR (NEW.data->>'appointment_date') IS DISTINCT FROM (OLD.data->>'appointment_date') THEN
 stage:='موعد زيارة'; status:=CASE WHEN NEW.data->>'appointment_status'='rescheduled' THEN 'تمت إعادة الجدولة' ELSE 'تم حجز موعد' END;
 PERFORM alkhoyool_private.sales_cancel(cid,'["appointment_booking_call","whatsapp_follow_up","no_show_recovery_call","appointment_confirmation_call","same_day_appointment_confirmation"]','appointment_booked');
 at:=(NEW.data->>'appointment_date')::timestamptz;
 IF at>now() THEN
 task:=alkhoyool_private.sales_task(cid,'appointment_confirmation_call',greatest(now(),((at AT TIME ZONE 'Asia/Riyadh')::date-1+time '10:00') AT TIME ZONE 'Asia/Riyadh'),
 'appointment:'||appt::text||':'||at::text||':before',jsonb_build_object('appointment_id',appt));
 task:=alkhoyool_private.sales_task(cid,'same_day_appointment_confirmation',greatest(now(),((at AT TIME ZONE 'Asia/Riyadh')::date+time '10:00') AT TIME ZONE 'Asia/Riyadh'),
 'appointment:'||appt::text||':'||at::text||':same',jsonb_build_object('appointment_id',appt));
 END IF;
 ELSIF NEW.data->>'appointment_status'='confirmed' AND (OLD.data->>'appointment_status') IS DISTINCT FROM 'confirmed' THEN
 status:='تم تأكيد الحضور';
 ELSIF NEW.data->>'appointment_status'='no_show' AND (OLD.data->>'appointment_status') IS DISTINCT FROM 'no_show' THEN
 PERFORM alkhoyool_private.sales_cancel(cid,'["appointment_confirmation_call","same_day_appointment_confirmation"]','appointment_no_show');
 status:='لم يحضر الموعد'; next_type:='no_show_recovery_call'; extra:=jsonb_build_object('appointment_id',appt);
 ELSIF NEW.data->>'appointment_status'='cancelled' AND (OLD.data->>'appointment_status') IS DISTINCT FROM 'cancelled' THEN
 status:='تم إلغاء الموعد';
 PERFORM alkhoyool_private.sales_cancel(cid,'["appointment_confirmation_call","same_day_appointment_confirmation","no_show_recovery_call"]','appointment_cancelled');
 IF NEW.data->>'sales_outcome_followup_id' IS NULL THEN next_type:='appointment_booking_call'; END IF;
 END IF;
 ELSIF n='visits' AND TG_OP='INSERT' THEN
 stage:='زيارة'; status:='زار المشروع';
 IF alkhoyool_private.sales_stage_order(c->>'client_stage')<4 THEN next_type:='follow_up_call_after_visit'; days:=1; END IF;
 PERFORM alkhoyool_private.sales_cancel(cid,'["appointment_booking_call","whatsapp_follow_up","no_show_recovery_call","appointment_confirmation_call","same_day_appointment_confirmation"]','visit_recorded');
 UPDATE records SET data=data||jsonb_build_object('appointment_status','completed','completed_by_visit_id',NEW.id)
 WHERE id=coalesce(nullif(NEW.data->>'appointment_id','')::uuid,(SELECT a.id FROM records a JOIN models m ON m.id=a.model_id WHERE m.name='appointments' AND alkhoyool_private.sales_id(a.data->'client_id')=cid::text
 AND coalesce(a.data->>'appointment_status','scheduled') IN ('scheduled','confirmed','rescheduled') AND abs(extract(epoch FROM ((a.data->>'appointment_date')::timestamptz-coalesce(nullif(NEW.data->>'scheduled_datetime','')::timestamptz,now()))))<259200 ORDER BY abs(extract(epoch FROM ((a.data->>'appointment_date')::timestamptz-now()))) LIMIT 1));
 extra:=jsonb_build_object('visit',NEW.id);
 ELSIF n='offer_prices' AND NEW.data->>'offer_status' IN ('sent','accepted','signed') AND (TG_OP='INSERT' OR coalesce(OLD.data->>'offer_status','') NOT IN ('sent','accepted','signed')) THEN
 status:=CASE WHEN NEW.data->>'offer_status'='accepted' THEN 'تم قبول العرض' WHEN NEW.data->>'offer_status'='signed' THEN 'تم توقيع عرض السعر' ELSE 'تم إرسال عرض السعر' END;
 IF alkhoyool_private.sales_stage_order(c->>'client_stage')<4 THEN next_type:='offer_follow_up'; days:=1; END IF;
 -- A quotation is parallel activity; it must not retire visit confirmations.
 PERFORM alkhoyool_private.sales_cancel(cid,'["offer_follow_up"]','offer_created');
 ELSIF n='reservations' AND NEW.data->>'reservation_status' IN ('draft','confirmed') AND (TG_OP='INSERT' OR OLD.data->>'reservation_status' IS DISTINCT FROM NEW.data->>'reservation_status') THEN
 stage:=CASE WHEN NEW.data->>'reservation_status'='confirmed' THEN 'حجز' ELSE 'طلب حجز' END;
 status:=CASE WHEN NEW.data->>'reservation_status'='confirmed' THEN 'تم الحجز' ELSE 'تم إنشاء طلب حجز' END;
 IF alkhoyool_private.sales_stage_order(c->>'client_stage')<6 THEN next_type:='reservation_payment_follow_up'; days:=1; END IF;
 PERFORM alkhoyool_private.sales_cancel(cid,'["appointment_booking_call","whatsapp_follow_up","no_show_recovery_call","appointment_confirmation_call","same_day_appointment_confirmation","follow_up_call_after_visit","offer_follow_up","reservation_payment_follow_up"]','reservation_created');
 ELSIF n='financing' AND (TG_OP='INSERT' OR NEW.data->>'financing_status' IS DISTINCT FROM OLD.data->>'financing_status') THEN
 IF NEW.data->>'financing_status'='completed' THEN stage:='الإفراغ'; next_type:='ownership_transfer_follow_up';
 PERFORM alkhoyool_private.sales_cancel(cid,'["financing_follow_up","reservation_payment_follow_up","offer_follow_up"]','financing_completed');
 ELSE stage:='تمويل'; status:=CASE WHEN NEW.data->>'financing_status'='bank_submitted' THEN 'البنك' WHEN NEW.data->>'financing_status'='valuation' THEN 'التقييم' ELSE 'تم بدء التمويل' END;
 IF TG_OP='INSERT' AND alkhoyool_private.sales_stage_order(c->>'client_stage')<7 THEN next_type:='financing_follow_up'; days:=1; END IF;
 PERFORM alkhoyool_private.sales_cancel(cid,'["appointment_booking_call","whatsapp_follow_up","follow_up_call_after_visit","offer_follow_up","reservation_payment_follow_up"]','financing_started'); END IF;
 ELSIF n='ownership_transfer' AND (TG_OP='INSERT' OR NEW.data->>'transfer_status' IS DISTINCT FROM OLD.data->>'transfer_status') THEN
 IF NEW.data->>'transfer_status'='completed' THEN
 stage:='مغلق ناجح'; status:='تم الإفراغ'; PERFORM alkhoyool_private.sales_cancel(cid,NULL,'transfer_completed');
 ELSE stage:='الإفراغ';
 IF NEW.data->>'transfer_status'='form_issued' THEN status:='تم إصدار نموذج الإفراغ'; END IF;
 IF TG_OP='INSERT' THEN next_type:='ownership_transfer_follow_up'; days:=1; END IF;
 PERFORM alkhoyool_private.sales_cancel(cid,'["financing_follow_up","reservation_payment_follow_up","offer_follow_up"]','transfer_started'); END IF;
 END IF;
 IF alkhoyool_private.sales_stage_order(c->>'client_stage')>alkhoyool_private.sales_stage_order(stage) THEN stage:=NULL; END IF;
 IF stage IS NOT NULL OR status IS NOT NULL THEN UPDATE records SET data=data||jsonb_strip_nulls(jsonb_build_object('client_stage',stage,'client_status',status))
 ||CASE WHEN stage IS NOT NULL THEN jsonb_build_object('sales_milestones',coalesce(data->'sales_milestones','{}'::jsonb)||
 CASE WHEN coalesce(data->'sales_milestones','{}'::jsonb) ? stage THEN '{}'::jsonb ELSE jsonb_build_object(stage,now()) END) ELSE '{}'::jsonb END WHERE id=cid; END IF;
 IF next_type IS NOT NULL THEN task:=alkhoyool_private.sales_task(cid,next_type,CASE WHEN coalesce(days,0)=0 THEN now() ELSE ((now() AT TIME ZONE 'Asia/Riyadh')::date+days+time '10:00') AT TIME ZONE 'Asia/Riyadh' END,
 n||':'||NEW.id::text||':'||coalesce(NEW.data->>'appointment_status',NEW.data->>'financing_status','created'),extra); END IF;
 RETURN NULL;
END $$;
CREATE OR REPLACE FUNCTION alkhoyool_private.sales_save(p_model_id uuid,p_id uuid,p_data jsonb,p_created_by uuid,p_expected_version integer) RETURNS uuid LANGUAGE plpgsql SECURITY DEFINER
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
 IF n='clients' AND EXISTS(SELECT 1 FROM unnest(ARRAY['sales_milestones','sales_stage_before_v2']) f WHERE p_data->f IS DISTINCT FROM previous.data->f) THEN RAISE EXCEPTION 'Sales milestone history is server-owned'; END IF;
 UPDATE records SET data=p_data,updated_at=now() WHERE id=p_id;
 ELSE
 IF n='chats' AND NOT alkhoyool_private.sales_manager() AND NOT EXISTS(SELECT 1 FROM records c JOIN models m ON m.id=c.model_id WHERE m.name='clients' AND c.id=nullif(alkhoyool_private.sales_id(p_data->'client_link'),'')::uuid AND public.ksa_phone_canon(c.data->>'phone_number')=public.ksa_phone_canon(p_data->>'phone') AND public.ksa_phone_canon(c.data->>'phone_number')||'@c.us'=p_data->>'wid') THEN RAISE EXCEPTION 'Conversation phone must match the accessible client'; END IF;
 IF n='phone_calls' AND NOT alkhoyool_private.sales_manager() THEN RAISE EXCEPTION 'Provider records require manager or reviewed integration'; END IF;
 IF n='clients' THEN
 p_data:=p_data-'sales_milestones'-'sales_stage_before_v2'-'client_stage'-'client_status';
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

-- Replace only the stage dropdown; keep all fields, section order and matching
-- option IDs. Append new status/outcome choices without rewriting history.
DO $$
DECLARE m record; s jsonb; f jsonb; new_sections jsonb; new_fields jsonb;
 options jsonb; item jsonb; old_option jsonb; new_option jsonb; policy jsonb;
BEGIN
 SELECT catalog INTO policy FROM public.alk_sales_policy WHERE id;
 FOR m IN SELECT id,name,schema FROM public.models WHERE name IN ('clients','followups') LOOP
  new_sections:='[]';
  FOR s IN SELECT value FROM jsonb_array_elements(coalesce(m.schema->'sections','[]')) LOOP
   new_fields:='[]';
   FOR f IN SELECT value FROM jsonb_array_elements(coalesce(s->'fields','[]')) LOOP
    IF m.name='clients' AND f->>'name'='client_stage' THEN
     options:='[]';
     FOR item IN SELECT value FROM jsonb_array_elements(policy->'stages') LOOP
      SELECT value INTO old_option FROM jsonb_array_elements(coalesce(f->'options','[]')) WHERE value->>'value'=item->>'value' LIMIT 1;
      options:=options||jsonb_build_array(coalesce(old_option,jsonb_build_object('id',gen_random_uuid()))||
       jsonb_build_object('value',item->>'value','label_ar',item->>'label_ar','label_en',item->>'label_en','color',item->>'color'));
     END LOOP;
     f:=jsonb_set(f,'{options}',options);
    ELSIF m.name='clients' AND f->>'name'='client_status' THEN
     options:=coalesce(f->'options','[]');
     FOR item IN SELECT * FROM jsonb_array_elements('[
      {"value":"جديد","label_en":"New"},
      {"value":"زار المشروع","label_en":"Visited"},
      {"value":"تم إنشاء طلب حجز","label_en":"Reservation Created"},
      {"value":"تم استلام دفعة الحجز","label_en":"Reservation Payment Received"},
      {"value":"تم بدء التمويل","label_en":"Financing Started"},
      {"value":"تم قبول العرض","label_en":"Offer Accepted"}]'::jsonb) LOOP
      IF NOT EXISTS(SELECT 1 FROM jsonb_array_elements(options) o WHERE o->>'value'=item->>'value') THEN
       options:=options||jsonb_build_array(item||jsonb_build_object('id',gen_random_uuid(),'label_ar',item->>'value'));
      END IF;
     END LOOP;
     f:=jsonb_set(f,'{options}',options);
    ELSIF m.name='followups' AND f->>'name'='call_result' THEN
     options:=coalesce(f->'options','[]');
     IF NOT EXISTS(SELECT 1 FROM jsonb_array_elements(options) o WHERE o->>'value'='sale_completed') THEN
      options:=options||jsonb_build_array(jsonb_build_object('id',gen_random_uuid(),'value','sale_completed','label_ar','تم إتمام البيع','label_en','Sale Completed'));
     END IF;
     f:=jsonb_set(f,'{options}',options);
    END IF;
    new_fields:=new_fields||jsonb_build_array(f);
   END LOOP;
   new_sections:=new_sections||jsonb_build_array(jsonb_set(s,'{fields}',new_fields));
  END LOOP;
  UPDATE public.models SET schema=jsonb_set(m.schema,'{sections}',new_sections) WHERE id=m.id;
 END LOOP;
END $$;

-- Backfill CURRENT client classification from recorded facts. In particular,
-- quotations never become reservation requests and confirmed reservations do
-- not imply that financing started. Completed activities remain byte-for-byte.
-- Freeze lifecycle effects while reclassifying so no new work is manufactured.
ALTER TABLE public.records DISABLE TRIGGER zz_alk_sales_effects;
WITH facts AS (
 SELECT c.id,c.data,
  EXISTS(SELECT 1 FROM records r JOIN models m ON m.id=r.model_id WHERE m.name='visits' AND alkhoyool_private.sales_id(r.data->'client_id')=c.id::text) AS visited,
  EXISTS(SELECT 1 FROM records r JOIN models m ON m.id=r.model_id WHERE m.name='appointments' AND alkhoyool_private.sales_id(r.data->'client_id')=c.id::text) AS appointed,
  EXISTS(SELECT 1 FROM records r JOIN models m ON m.id=r.model_id WHERE m.name='reservations' AND alkhoyool_private.sales_id(r.data->'client_id')=c.id::text AND r.data->>'reservation_status'='draft') AS requested,
  EXISTS(SELECT 1 FROM records r JOIN models m ON m.id=r.model_id WHERE m.name='reservations' AND alkhoyool_private.sales_id(r.data->'client_id')=c.id::text AND r.data->>'reservation_status' IN ('confirmed','sold')) AS reserved,
  EXISTS(SELECT 1 FROM records r JOIN models m ON m.id=r.model_id WHERE m.name='financing' AND alkhoyool_private.sales_id(r.data->'client_id')=c.id::text) AS financing,
  EXISTS(SELECT 1 FROM records r JOIN models m ON m.id=r.model_id WHERE alkhoyool_private.sales_id(r.data->'client_id')=c.id::text AND (m.name='ownership_transfer' OR (m.name='financing' AND r.data->>'financing_status'='completed'))) AS transferring,
  EXISTS(SELECT 1 FROM records r JOIN models m ON m.id=r.model_id WHERE m.name='followups' AND alkhoyool_private.sales_id(r.data->'client_id')=c.id::text AND r.data->>'followup_status'='completed' AND r.data->>'call_result' IN ('interested','still_interested','request_offer','offer_accepted')) AS interested
 FROM records c JOIN models m ON m.id=c.model_id WHERE m.name='clients'
), mapped AS (
 SELECT id,data,CASE
  WHEN data->>'client_stage' IN ('مغلق ناجح','خاسر','غير مؤهل','يريد إيجار','طلب غير مجاب') THEN data->>'client_stage'
  WHEN data ? 'sales_milestones' AND alkhoyool_private.sales_stage_order(data->>'client_stage')>=0 THEN data->>'client_stage'
  WHEN transferring OR data->>'client_stage'='الإفراغ' THEN 'الإفراغ'
  WHEN financing THEN 'تمويل'
  WHEN reserved THEN 'حجز'
  WHEN requested THEN 'طلب حجز'
  WHEN visited OR data->>'client_stage' IN ('زيارة','متابعة بعد الزيارة') THEN 'زيارة'
  WHEN appointed OR data->>'client_stage'='موعد زيارة' THEN 'موعد زيارة'
  WHEN interested OR data->>'client_stage' IN ('مهتم','عرض سعر') OR data->>'client_status' IN ('مهتم','مهتم جدًا') THEN 'مهتم'
  ELSE 'جديد' END AS stage
 FROM facts
), milestones AS (
 SELECT c.id,coalesce(jsonb_object_agg(e.stage,e.at) FILTER(WHERE e.stage IS NOT NULL),'{}') AS history
 FROM mapped c LEFT JOIN LATERAL (
  SELECT stage,min(at) AS at FROM (
   SELECT CASE m.name WHEN 'appointments' THEN 'موعد زيارة' WHEN 'visits' THEN 'زيارة'
    WHEN 'reservations' THEN 'طلب حجز' WHEN 'financing' THEN 'تمويل'
    WHEN 'ownership_transfer' THEN 'الإفراغ' END AS stage,r.created_at AS at
   FROM records r JOIN models m ON m.id=r.model_id
   WHERE alkhoyool_private.sales_id(r.data->'client_id')=c.id::text
    AND m.name IN ('appointments','visits','reservations','financing','ownership_transfer')
   UNION ALL
   SELECT 'حجز',coalesce(nullif(r.data->>'confirmed_at','')::timestamptz,r.created_at)
   FROM records r JOIN models m ON m.id=r.model_id WHERE m.name='reservations'
    AND alkhoyool_private.sales_id(r.data->'client_id')=c.id::text
    AND (r.data->>'reservation_status' IN ('confirmed','sold') OR nullif(r.data->>'confirmed_at','') IS NOT NULL)
  ) events GROUP BY stage
 ) e ON true GROUP BY c.id
)
UPDATE records r SET data=r.data||jsonb_build_object('client_stage',c.stage,'sales_milestones',h.history||coalesce(r.data->'sales_milestones','{}'))
 ||CASE WHEN c.stage IS DISTINCT FROM r.data->>'client_stage' AND NOT r.data ? 'sales_stage_before_v2' THEN jsonb_build_object('sales_stage_before_v2',r.data->>'client_stage') ELSE '{}'::jsonb END
FROM mapped c JOIN milestones h ON h.id=c.id WHERE r.id=c.id;
ALTER TABLE public.records ENABLE TRIGGER zz_alk_sales_effects;

COMMIT;
