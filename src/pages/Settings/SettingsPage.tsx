import { useEffect } from 'react';
import { useNavigate } from 'react-router-dom';
import { useTranslation } from 'react-i18next';
import { useAppStore } from '@/stores/appStore';
import SetupSettingsLink from '@/pages/Setup/SetupSettingsLink';
import { useAccessStore } from '@/lib/access/useAccess';
import { useCanAccessPage } from '@/hooks/usePermission';
import { canAccessPage } from '@/lib/permissions';
import { serviceOn } from '@/lib/services';
import { backupsAddonCapability } from '@/lib/isolation/backupsAddon';
import {
  Hammer, Zap, Languages, Megaphone, DatabaseBackup,
  Building2, Users, ChevronRight,
  Settings, ScrollText, ListOrdered, MessageCircle,
  Globe, FileText, MapPin, Activity, Film, Wallet, Compass, HeartPulse, PhoneCall, ScanText,
} from 'lucide-react';

// Settings sections (architecture cleanup D40 System Administration area).
// Team & Access (/settings/team), WhatsApp (/settings/whatsapp) and Website
// (/settings/website, docs/website.md) are single tabbed pages, so each is ONE
// card here; Webhooks is a tab of Workflows (D31) and has no card of its own.
// A card shows only to whoever may open its page, and canAccessPage keeps the
// closed builders and the retired pages (src/lib/access/retired.ts) shut for all.
type SectionId = 'get_started' | 'system_admin' | 'team_access' | 'whatsapp' | 'website' | 'marketing' | 'documents';

const SECTIONS: { id: SectionId; titleAr: string; titleEn: string }[] = [
  { id: 'get_started', titleAr: 'دليل البدء', titleEn: 'Get started' },
  { id: 'system_admin', titleAr: 'إدارة النظام', titleEn: 'System Administration' },
  { id: 'team_access', titleAr: 'الفريق والصلاحيات', titleEn: 'Team & Access' },
  { id: 'whatsapp', titleAr: 'واتساب', titleEn: 'WhatsApp' },
  { id: 'website', titleAr: 'الموقع الإلكتروني', titleEn: 'Website' },
  { id: 'marketing', titleAr: 'التسويق', titleEn: 'Marketing' },
  { id: 'documents', titleAr: 'المستندات والسجلات', titleEn: 'Documents & Records' },
];

interface SettingsCard {
  titleAr: string;
  titleEn: string;
  descAr: string;
  descEn: string;
  icon: typeof Hammer;
  color: string;
  bg: string;
  route: string;
  /** Its entry in PAGE_GRANTS: the card shows to whoever may open the page. */
  page: string;
  section: SectionId;
  /** The /api path the page depends on: the card shows only while that path is served. */
  service?: string;
}

const EARTH_CARD_COLORS = { color: '#6B4226', bg: '#6B422614' };

const CARDS: SettingsCard[] = [
  {
    titleAr: 'ملف الشركة',
    titleEn: 'Company profile',
    descAr: 'الاسم والشعار والختم وبيانات التواصل والسجل التجاري واللون، كما يراها عملاؤكم',
    descEn: 'Name, logo, stamp, contact details, commercial registration and colour, as your customers see them',
    icon: Building2,
    ...EARTH_CARD_COLORS,
    route: '/settings/company',
    section: 'system_admin',
    page: 'company_profile',
  },
  {
    titleAr: 'بناء النماذج',
    titleEn: 'Model Builder',
    descAr: 'إنشاء وتعديل النماذج والحقول والأقسام',
    descEn: 'Create and edit models, fields, and sections',
    icon: Hammer,
    color: '#B8734F',
    bg: '#B8734F14',
    route: '/builder',
    page: 'builder',
    section: 'system_admin',
  },
  {
    titleAr: 'ترتيب القائمة',
    titleEn: 'Menu Arrangement',
    descAr: 'ترتيب المجموعات والنماذج في القائمة الجانبية',
    descEn: 'Reorder groups and models in the sidebar',
    icon: ListOrdered,
    color: '#B8734F',
    bg: '#B8734F14',
    route: '/settings/menu',
    page: 'settings_menu',
    section: 'system_admin',
  },
  {
    titleAr: 'سير العمل',
    titleEn: 'Workflows',
    descAr: 'أتمتة الإجراءات عند إنشاء أو تعديل السجلات، ونقاط الخطافات الواردة من الأنظمة الخارجية',
    descEn: 'Automate actions on record create or update, plus inbound webhooks from external systems',
    icon: Zap,
    color: '#059669',
    bg: '#05966914',
    route: '/workflow',
    page: 'workflows',
    section: 'system_admin',
  },
  {
    titleAr: 'سجل تنفيذ سير العمل',
    titleEn: 'Workflow Execution Logs',
    descAr: 'كل تفعيل لسير العمل مع شروط وإجراءات بتفاصيل كاملة',
    descEn: 'Every workflow firing with full condition + action trace',
    icon: ScrollText,
    color: '#0369A1',
    bg: '#0369A114',
    route: '/workflow/logs',
    page: 'workflow_runs',
    section: 'system_admin',
  },
  {
    titleAr: 'الترجمات',
    titleEn: 'Translations',
    descAr: 'إدارة الترجمات العربية والإنجليزية',
    descEn: 'Manage Arabic and English translations',
    icon: Languages,
    color: '#7C3AED',
    bg: '#7C3AED14',
    route: '/settings/translations',
    page: 'settings_translations',
    section: 'system_admin',
  },
  {
    titleAr: 'الفريق والصلاحيات',
    titleEn: 'Team & Access',
    descAr: 'الأشخاص، وأعضاء كل مساحة عمل وأدوارها وصلاحياتها',
    descEn: "People, and each workspace's members, roles and permissions",
    icon: Users,
    color: '#4F46E5',
    bg: '#4F46E514',
    route: '/settings/team',
    page: 'settings_team',
    section: 'team_access',
  },
  {
    titleAr: 'واتساب',
    titleEn: 'WhatsApp',
    descAr: 'الأرقام والقوالب والوسوم والرسائل الجماعية والمسارات الآلية والمساعد الذكي',
    descEn: 'Numbers, templates, tags, broadcasts, flows and the AI assistant',
    icon: MessageCircle,
    color: '#25D366',
    bg: '#25D36614',
    route: '/settings/whatsapp',
    page: 'settings_whatsapp',
    section: 'whatsapp',
  },
  {
    titleAr: 'الاتصال',
    titleEn: 'Calling',
    descAr: 'اربط هاتف أو مقسم، واضبط الموظفين والتسجيلات ومزامنة أسماء العملاء',
    descEn: 'Connect Hatif or Maqsam, and manage staff, recordings and client-name sync',
    icon: PhoneCall,
    color: '#6B4226',
    bg: '#E8D9C0',
    route: '/settings/calling',
    page: 'settings_calling',
    section: 'system_admin',
    service: '/api/telephony/connection',
  },
  {
    titleAr: 'سجل المراجعة',
    titleEn: 'Audit Log',
    descAr: 'كل تغيير على الأشخاص، وعلى أدوار مساحات العمل وأعضائها وإعداداتها',
    descEn: "Every change to people, and to each workspace's roles, members and settings",
    icon: ScrollText,
    color: '#7C3AED',
    bg: '#7C3AED14',
    route: '/settings/audit-log',
    page: 'settings_audit_log',
    section: 'system_admin',
  },
  {
    titleAr: 'استخدام الذكاء الاصطناعي',
    titleEn: 'AI use',
    descAr: 'ما كلّفه الذكاء الاصطناعي هذا الشهر بالريال مقابل المشمول في باقتك، والسقف والتنبيهات والفواتير',
    descEn: 'What AI cost this month in riyals against your plan, with the ceiling, alerts and invoices',
    icon: Wallet,
    color: '#0F766E',
    bg: '#0F766E14',
    route: '/settings/ai-usage',
    page: 'settings_ai_usage',
    section: 'system_admin',
  },
  {
    titleAr: 'قراءة الملفات بالذكاء الاصطناعي',
    titleEn: 'File AI',
    descAr: 'ما يقرؤه الذكاء الاصطناعي من الملفات المرفوعة، والحقول التي يملؤها، والربط بالسجلات، والاستهلاك',
    descEn: 'What AI reads from uploaded files, the fields it fills, links to records, and its use',
    icon: ScanText,
    ...EARTH_CARD_COLORS,
    route: '/settings/file-ai',
    page: 'settings_file_ai',
    section: 'system_admin',
  },
  {
    titleAr: 'الباقة والاستخدام',
    titleEn: 'Plan and usage',
    descAr: 'رصيد المحفظة والاشتراكات واستخدام الخدمات والتخزين وكشوف الحساب والتنبيهات',
    descEn: 'Wallet balance, subscriptions, service and storage use, statements and alerts',
    icon: Wallet,
    ...EARTH_CARD_COLORS,
    route: '/settings/plan',
    page: 'settings_plan',
    section: 'system_admin',
  },
  {
    titleAr: 'حالة النظام',
    titleEn: 'Company Health',
    descAr: 'الإصدار وتحديثات قاعدة البيانات والمفاتيح وخطوط واتساب والمهام المجدولة',
    descEn: 'Version, database updates, switches, WhatsApp lines and scheduled jobs',
    icon: HeartPulse,
    color: '#0F766E',
    bg: '#0F766E14',
    route: '/settings/health',
    page: 'settings_health',
    section: 'system_admin',
  },
  {
    titleAr: 'الموقع الإلكتروني',
    titleEn: 'Website',
    descAr: 'ابنوا موقع شركتكم وانشروه: الصفحات والمشاريع والتصميم والحملات والطلبات والزوار',
    descEn: "Build and publish your company's site: pages, projects, design, campaigns, requests and visitors",
    icon: Globe,
    color: '#B8734F',
    bg: '#B8734F14',
    route: '/settings/website',
    page: 'settings_website',
    section: 'website',
  },
  {
    titleAr: 'قوالب المستندات',
    titleEn: 'Document Templates',
    descAr: 'القوالب الرسمية لإنشاء مستندات العملاء (الحجوزات، العروض…) كـ PDF مُوحّد',
    descEn: 'Official templates for generating branded customer PDFs (reservations, offers…)',
    icon: FileText,
    color: '#6B4226',
    bg: '#6B422614',
    route: '/settings/document-templates',
    page: 'settings_document_templates',
    section: 'documents',
    service: '/api/generate-document',
  },
  {
    titleAr: 'أوراق الشركة',
    titleEn: 'Company papers',
    descAr: 'الهوية والقوالب والتراخيص والسجل التجاري في مكان واحد، لمن يحتاجها',
    descEn: 'Brand kit, templates, licences and commercial registration in one place, for whoever needs them',
    icon: FileText,
    color: '#6B4226',
    bg: '#6B422614',
    route: '/settings/company-files',
    page: 'company_files',
    section: 'documents',
  },
  {
    titleAr: 'عناصر الجغرافيا',
    titleEn: 'Geo Elements',
    descAr: 'إدارة معالم الرياض (طرق، مترو، مولات…) المستخدمة في تفضيلات الموقع وإيجاد المشاريع',
    descEn: 'Manage Riyadh anchors (roads, metro, malls…) used by location preferences + Project Finder',
    icon: MapPin,
    color: '#B8734F',
    bg: '#B8734F14',
    route: '/settings/geo-elements',
    page: 'settings_geo_elements',
    section: 'system_admin',
    service: '/api/geo-elements-admin',
  },
  {
    titleAr: 'مناطق المدن (شمال/جنوب…)',
    titleEn: 'City Zones (north/south…)',
    descAr: 'حدّد ما يقصده الناس بـ«شمال الرياض» وغيرها لكل مدينة؛ المدن غير المحددة تستخدم الافتراضي حسب الإحداثيات',
    descEn: 'Define what people mean by “north Riyadh” etc. per city; undefined cities fall back to the coordinate default',
    icon: Compass,
    color: '#B8734F',
    bg: '#B8734F14',
    route: '/settings/geo-zones',
    page: 'settings_geo_zones',
    section: 'system_admin',
  },
  {
    // The Marketing workspace's own settings (/m/settings: paid ads, the team,
    // connections and the writer) — they used to be reachable only from inside it.
    titleAr: 'إعدادات التسويق',
    titleEn: 'Marketing Settings',
    descAr: 'الإعلانات المدفوعة، والفريق وأدواره، وربط الحسابات، والكاتب',
    descEn: 'Paid ads, the team and its roles, account connections and the writer',
    icon: Megaphone,
    color: '#B8734F',
    bg: '#B8734F14',
    route: '/m/settings',
    page: 'settings_marketing',
    section: 'marketing',
  },
  {
    titleAr: 'مراقبة التسويق',
    titleEn: 'Marketing Operations',
    descAr: 'صحة التجميع، المزوّدون، قائمة المهام، التكلفة، والتنبيهات التشغيلية لنظام ذكاء التسويق',
    descEn: 'Collection health, providers, queue, cost, and operational alerts for Marketing Intelligence',
    icon: Activity,
    color: '#6B4226',
    bg: '#6B422614',
    route: '/settings/marketing-ops',
    page: 'settings_marketing_ops',
    section: 'marketing',
    service: '/api/marketing',
  },
  {
    titleAr: 'ذكاء المحتوى',
    titleEn: 'Content Intelligence',
    descAr: 'الوسائط الدائمة، التفريغ الصوتي، النص المرئي، الإثراء، وإسناد المشاريع لكل منشور تم جمعه',
    descEn: 'Permanent media, transcripts, visual text, enrichment, and project attribution per collected post',
    icon: Film,
    color: '#302820',
    bg: '#30282014',
    route: '/settings/content-intelligence',
    page: 'settings_content_intelligence',
    section: 'marketing',
  },
];

if (backupsAddonCapability.enabled) CARDS.push({
  titleAr: 'النسخ الاحتياطية',
  titleEn: 'Backups',
  descAr: 'النسخ اليومية وطلبات الاستعادة لنقطة زمنية',
  descEn: 'Daily copies and point-in-time recovery requests',
  icon: DatabaseBackup,
  color: '#B8734F',
  bg: '#E8D9C0',
  route: '/settings/backups',
  page: 'settings_backups',
  section: 'system_admin',
});

export default function SettingsPage() {
  const navigate = useNavigate();
  const { t } = useTranslation();
  const { language, currentUserId, users, profiles, previewProfileId } = useAppStore();
  const isAr = language === 'ar';

  // Re-render once workspace access arrives: it decides which cards show.
  useAccessStore((s) => s.me);
  const loadAccess = useAccessStore((s) => s.load);
  useEffect(() => { void loadAccess(); }, [loadAccess]);
  const canOpenPlan = useCanAccessPage('settings_plan');
  const visibleCards = CARDS.filter((c) => (!c.service || serviceOn(c.service)) && (c.page === 'settings_plan' ? canOpenPlan : canAccessPage(currentUserId, users, profiles, c.page, previewProfileId)));
  const canSetup = useCanAccessPage('setup');

  return (
    <div className="max-w-4xl">
      {/* Header */}
      <div className="flex items-center gap-3 mb-8">
        <div className="w-12 h-12 rounded-2xl bg-charcoal/5 flex items-center justify-center">
          <Settings size={24} className="text-charcoal/60" />
        </div>
        <div>
          <h1 className="text-2xl font-bold text-chocolate">
            {isAr ? 'الإعدادات' : 'Settings'}
          </h1>
          <p className="text-sm text-charcoal/40">
            {isAr ? 'إدارة الشركة والفريق والاتصالات' : 'Manage the company, the team and connections'}
          </p>
        </div>
      </div>

      {visibleCards.length === 0 && !canSetup && (
        <div className="card p-8 text-center text-charcoal/40">
          <Settings size={32} className="mx-auto mb-3 opacity-30" />
          <p className="text-sm">{t('access.settings_empty_for_role')}</p>
        </div>
      )}

      {/* Cards grouped by section (D40 System Administration + D31 Webhooks).
          A section header renders only when it has at least one visible card. */}
      <div className="space-y-8">
        {SECTIONS.map((section) => {
          const sectionCards = visibleCards.filter((c) => c.section === section.id);
          const setupCard = section.id === 'get_started' && canSetup;
          if (sectionCards.length === 0 && !setupCard) return null;
          return (
            <section key={section.id}>
              <h2 className="text-[0.6875rem] font-bold text-charcoal/30 uppercase tracking-widest mb-3">
                {isAr ? section.titleAr : section.titleEn}
              </h2>
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                {setupCard && <SetupSettingsLink />}
                {sectionCards.map((card) => {
                  const Icon = card.icon;
                  return (
                    <button
                      key={card.route}
                      onClick={() => navigate(card.route)}
                      className="card p-5 flex items-start gap-4 text-start w-full hover:border-copper/30 transition-all group"
                    >
                      <div
                        className="w-11 h-11 rounded-xl flex items-center justify-center shrink-0"
                        style={{ backgroundColor: card.bg }}
                      >
                        <Icon size={20} style={{ color: card.color }} />
                      </div>
                      <div className="flex-1 min-w-0">
                        <h3 className="font-bold text-charcoal group-hover:text-copper transition-colors">
                          {isAr ? card.titleAr : card.titleEn}
                        </h3>
                        <p className="text-xs text-charcoal/40 mt-0.5 leading-relaxed">
                          {isAr ? card.descAr : card.descEn}
                        </p>
                      </div>
                      <ChevronRight
                        size={16}
                        className="text-charcoal/15 group-hover:text-copper/50 transition-colors mt-1 shrink-0 rtl:rotate-180"
                      />
                    </button>
                  );
                })}
              </div>
            </section>
          );
        })}
      </div>
    </div>
  );
}
