/** What each change in a workspace's log (app_access_audit.action) is called: English, then Arabic. */
export const AUDIT_ACTIONS: Record<string, [string, string]> = {
  role_save: ['Role saved', 'حُفظ دور'], role_delete: ['Role deleted', 'حُذف دور'], member_save: ['Member updated', 'حُدّث عضو'],
  member_remove: ['Member removed', 'أزيل عضو'], team_save: ['Team saved', 'حُفظ فريق'], team_delete: ['Team deleted', 'حُذف فريق'],
  settings_save: ['Settings saved', 'حُفظت الإعدادات'], task_type_save: ['Task type saved', 'حُفظ نوع مهمة'], task_type_delete: ['Task type deleted', 'حُذف نوع مهمة'],
  workflow_save: ['Workflow saved', 'حُفظ مسار'], workflow_delete: ['Workflow deleted', 'حُذف مسار'], capacity_save: ['Capacity saved', 'حُفظت الطاقة'],
  owner_add: ['System owner added', 'أضيف مالك للنظام'], owner_remove: ['System owner removed', 'أزيل مالك للنظام'],
  ops_settings_save: ['Response targets saved', 'حُفظت أهداف الاستجابة'], shift_save: ['Shift saved', 'حُفظت وردية'], shift_delete: ['Shift deleted', 'حُذفت وردية'],
  member_routing_save: ['New work and projects saved', 'حُفظ التوزيع والمشاريع'], interest_save: ['Project signals saved', 'حُفظت إشارات المشاريع'],
  closure_save: ['Closure saved', 'حُفظ إغلاق'], closure_delete: ['Closure deleted', 'حُذف إغلاق'], absence_save: ['Absence saved', 'حُفظ غياب'], absence_delete: ['Absence deleted', 'حُذف غياب'],
  // Written by the features' own functions rather than app_access_save.
  ad_tags_save: ['Ad tags saved', 'حُفظت وسوم الإعلانات'], assistant_settings_save: ['WhatsApp assistant saved', 'حُفظت إعدادات مساعد واتساب'],
  bot_calls_save: ['Bot call tasks saved', 'حُفظت مهام اتصال البوت'], sales_timing_save: ['Follow-up timing saved', 'حُفظ توقيت المتابعة'],
  broker_rules_save: ['Broker rules saved', 'حُفظت قواعد الوسطاء'], collection_rules_save: ['Collection rules saved', 'حُفظت قواعد التحصيل'],
  sales_board_settings_save: ['Manager board saved', 'حُفظت لوحة المدير'],
};

/** A change nobody has named yet still reads as words rather than a code. */
export function auditActionLabel(action: string, isAr: boolean): string {
  const named = AUDIT_ACTIONS[action];
  return named ? named[isAr ? 1 : 0] : action.replace(/_/g, ' ');
}
