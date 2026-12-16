/**
 * The Settings home's groups and items (owner, 17 November 2026: "too many tabs with fragmented stuff, it should be a
 * simpler UI"; design standard L7.1-L7.2). Seven groups an owner or administrator looks for, each item one row with
 * one line of what it changes. Rarely used and technical items sit under «متقدم».
 *
 * Every item keeps its page in PAGE_GRANTS (checked by scripts/product/check-access.mjs, list CARDS): a row shows only
 * to whoever may open its page, and only while the /api path it depends on is served. canAccessPage keeps the closed
 * builders and the retired pages (src/lib/access/retired.ts) shut for everyone.
 */
import type { LucideIcon } from 'lucide-react';
import {
  Activity, Building2, Compass, CreditCard, DatabaseBackup, FileCheck, FileText, Film, FolderOpen, Globe, Hammer, HeartPulse, Languages,
  ListChecks, ListOrdered, MapPin, Megaphone, MessageCircle, PhoneCall, ScanText, ScrollText, Sparkles, Users, Wallet, Zap,
} from 'lucide-react';
import { backupsAddonCapability } from '@/lib/isolation/backupsAddon';

export type SettingsGroupId = 'company' | 'team' | 'channels' | 'ai' | 'site' | 'billing' | 'payments' | 'advanced';

export interface SettingsGroup {
  id: SettingsGroupId;
  ar: string;
  en: string;
}

export const SETTINGS_GROUPS: SettingsGroup[] = [
  { id: 'company', ar: 'الشركة', en: 'Company' },
  { id: 'team', ar: 'الفريق والصلاحيات', en: 'Team & access' },
  { id: 'channels', ar: 'واتساب والاتصال', en: 'WhatsApp and calling' },
  { id: 'ai', ar: 'الذكاء الاصطناعي والملفات', en: 'AI and files' },
  { id: 'site', ar: 'الموقع والتسويق', en: 'Website and marketing' },
  { id: 'billing', ar: 'الباقة والفوترة', en: 'Plan and billing' },
  { id: 'payments', ar: 'الدفع الإلكتروني', en: 'Online payments' },
  { id: 'advanced', ar: 'متقدم', en: 'Advanced' },
];

export interface SettingsItem {
  ar: string;
  en: string;
  /** One line under the name: what it changes (L7.2). */
  descAr: string;
  descEn: string;
  icon: LucideIcon;
  route: string;
  /** Its entry in PAGE_GRANTS: the row shows to whoever may open the page. */
  page: string;
  group: SettingsGroupId;
  /** The /api path the page depends on: the row shows only while that path is served. */
  service?: string;
}

export const CARDS: SettingsItem[] = [
  { ar: 'ملف الشركة', en: 'Company profile', icon: Building2, route: '/settings/company', page: 'company_profile', group: 'company',
    descAr: 'الاسم والشعار والختم وبيانات التواصل كما يراها عملاؤكم', descEn: 'Name, logo, stamp and contact details as your customers see them' },
  { ar: 'أوراق الشركة', en: 'Company papers', icon: FolderOpen, route: '/settings/company-files', page: 'company_files', group: 'company',
    descAr: 'الهوية والتراخيص والسجل التجاري في مكان واحد', descEn: 'Brand kit, licences and commercial registration in one place' },
  { ar: 'قوالب المستندات', en: 'Document templates', icon: FileText, route: '/settings/document-templates', page: 'settings_document_templates', group: 'company', service: '/api/generate-document',
    descAr: 'شكل الحجوزات والعروض التي تصدر لعملائكم', descEn: 'How the reservations and offers you issue look' },
  { ar: 'دليل البدء', en: 'Get started', icon: ListChecks, route: '/setup', page: 'setup', group: 'company',
    descAr: 'ما بقي لتجهيز مساحات العمل', descEn: 'What is left to get the workspaces ready' },

  { ar: 'الفريق والصلاحيات', en: 'Team & access', icon: Users, route: '/settings/team', page: 'settings_team', group: 'team',
    descAr: 'الأشخاص، وأعضاء كل مساحة عمل وأدوارهم وما يرونه', descEn: "People, and each workspace's members, roles and what they see" },
  { ar: 'سجل المراجعة', en: 'Audit log', icon: ScrollText, route: '/settings/audit-log', page: 'settings_audit_log', group: 'team',
    descAr: 'كل تغيير على الأشخاص والأدوار والإعدادات', descEn: 'Every change to people, roles and settings' },

  // WhatsApp is its own workspace since 15 Dec 2026 (owner); this card opens its lines there.
  { ar: 'خطوط واتساب', en: 'WhatsApp lines', icon: MessageCircle, route: '/whatsapp-workspace/lines', page: 'whatsapp_lines', group: 'channels',
    descAr: 'أرقام الموظفين والأرقام الرسمية، في مساحة واتساب', descEn: 'Staff numbers and official numbers, in the WhatsApp workspace' },
  { ar: 'الاتصال', en: 'Calling', icon: PhoneCall, route: '/settings/calling', page: 'settings_calling', group: 'channels', service: '/api/telephony/connection',
    descAr: 'ربط هاتف أو مقسم، والموظفون والتسجيلات', descEn: 'Connect Hatif or Maqsam, staff and recordings' },

  { ar: 'قراءة الملفات بالذكاء الاصطناعي', en: 'File AI', icon: ScanText, route: '/settings/file-ai', page: 'settings_file_ai', group: 'ai',
    descAr: 'ما يقرؤه من الملفات المرفوعة والحقول التي يملؤها', descEn: 'What it reads from uploaded files and the fields it fills' },
  { ar: 'استخدام الذكاء الاصطناعي', en: 'AI use', icon: Sparkles, route: '/settings/ai-usage', page: 'settings_ai_usage', group: 'ai',
    descAr: 'تكلفته هذا الشهر، والسقف والتنبيهات والفواتير', descEn: 'Its cost this month, the ceiling, alerts and invoices' },

  { ar: 'الموقع الإلكتروني', en: 'Website', icon: Globe, route: '/settings/website', page: 'settings_website', group: 'site',
    descAr: 'صفحات موقعكم ومشاريعه وطلباته وزواره', descEn: "Your site's pages, projects, requests and visitors" },
  { ar: 'إعدادات التسويق', en: 'Marketing settings', icon: Megaphone, route: '/m/settings', page: 'settings_marketing', group: 'site',
    descAr: 'الإعلانات المدفوعة والفريق وربط الحسابات والكاتب', descEn: 'Paid ads, the team, account connections and the writer' },

  { ar: 'الباقة والاستخدام', en: 'Plan and usage', icon: Wallet, route: '/settings/plan', page: 'settings_plan', group: 'billing',
    descAr: 'الرصيد والاشتراكات والتخزين وكشوف الحساب', descEn: 'Balance, subscriptions, storage and statements' },

  { ar: 'مستندات حساب الدفع', en: 'Payment account documents', icon: FileCheck, route: '/settings/online-payments/documents', page: 'settings_payment_documents', group: 'payments', service: '/api/payments/documents',
    descAr: 'أوراق الشركة لتفعيل الدفع الإلكتروني ومراجعتها', descEn: 'The company papers that activate online payments, and their review' },
  { ar: 'المدفوعات بالبطاقة', en: 'Card payments', icon: CreditCard, route: '/settings/online-payments/payments', page: 'settings_payment_disputes', group: 'payments', service: '/api/payments/disputes',
    descAr: 'كل دفعة بالبطاقة وإثباتاتها الجاهزة لأي اعتراض', descEn: 'Every card payment and its evidence, ready for any dispute' },

  { ar: 'سير العمل', en: 'Workflows', icon: Zap, route: '/workflow', page: 'workflows', group: 'advanced',
    descAr: 'إجراءات تعمل وحدها عند إضافة سجل أو تعديله', descEn: 'Actions that run by themselves when a record is added or changed' },
  { ar: 'سجل تنفيذ سير العمل', en: 'Workflow runs', icon: ScrollText, route: '/workflow/logs', page: 'workflow_runs', group: 'advanced',
    descAr: 'كل مرة عمل فيها سير عمل وما فعله', descEn: 'Every time a workflow ran and what it did' },
  { ar: 'بناء النماذج', en: 'Model builder', icon: Hammer, route: '/builder', page: 'builder', group: 'advanced',
    descAr: 'أنواع السجلات وحقولها وأقسامها', descEn: 'Record types, their fields and sections' },
  { ar: 'ترتيب القائمة', en: 'Menu order', icon: ListOrdered, route: '/settings/menu', page: 'settings_menu', group: 'advanced',
    descAr: 'ترتيب المجموعات والنماذج في القائمة الجانبية', descEn: 'The order of groups and models in the side menu' },
  { ar: 'حالة النظام', en: 'Company health', icon: HeartPulse, route: '/settings/health', page: 'settings_health', group: 'advanced',
    descAr: 'الإصدار والتحديثات وخطوط واتساب والمهام المجدولة', descEn: 'Version, updates, WhatsApp lines and scheduled jobs' },
  ...(backupsAddonCapability.enabled ? [{ ar: 'النسخ الاحتياطية', en: 'Backups', icon: DatabaseBackup, route: '/settings/backups', page: 'settings_backups', group: 'advanced' as const,
    descAr: 'النسخ اليومية وطلبات الاستعادة', descEn: 'Daily copies and recovery requests' }] : []),
  { ar: 'عناصر الجغرافيا', en: 'Geo elements', icon: MapPin, route: '/settings/geo-elements', page: 'settings_geo_elements', group: 'advanced', service: '/api/geo-elements-admin',
    descAr: 'الطرق والمترو والمعالم المستخدمة في تفضيلات الموقع', descEn: 'Roads, metro and landmarks used in location preferences' },
  { ar: 'مناطق المدن', en: 'City zones', icon: Compass, route: '/settings/geo-zones', page: 'settings_geo_zones', group: 'advanced',
    descAr: 'ما يقصده الناس بشمال المدينة وجنوبها', descEn: 'What people mean by the north or south of a city' },
  { ar: 'مراقبة التسويق', en: 'Marketing operations', icon: Activity, route: '/settings/marketing-ops', page: 'settings_marketing_ops', group: 'advanced', service: '/api/marketing',
    descAr: 'حالة جمع البيانات والمزودين والتكلفة', descEn: 'Collection health, providers and cost' },
  { ar: 'ذكاء المحتوى', en: 'Content intelligence', icon: Film, route: '/settings/content-intelligence', page: 'settings_content_intelligence', group: 'advanced',
    descAr: 'الوسائط والتفريغ وإسناد المنشورات للمشاريع', descEn: 'Media, transcripts and post attribution' },
  { ar: 'الترجمات', en: 'Translations', icon: Languages, route: '/settings/translations', page: 'settings_translations', group: 'advanced',
    descAr: 'الترجمات العربية والإنجليزية', descEn: 'Arabic and English translations' },
];

/** The groups this person sees, each with the items they may open; a group with none is left out. */
export function visibleGroups(canOpen: (item: SettingsItem) => boolean): Array<SettingsGroup & { items: SettingsItem[] }> {
  return SETTINGS_GROUPS
    .map((group) => ({ ...group, items: CARDS.filter((item) => item.group === group.id && canOpen(item)) }))
    .filter((group) => group.items.length > 0);
}
