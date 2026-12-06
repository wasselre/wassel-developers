import { registerSetupItems, type SetupItem } from '../items';

const coreItems: SetupItem[] = [
  {
    key: 'company_details', kind: 'technical', order: 10, required: true,
    labelAr: 'بيانات الشركة والفاتورة', labelEn: 'Company and invoice details',
    hintAr: 'يكتمل العنصر بالاسم والرقم الضريبي والعنوان المحفوظين في بيانات مشتري الفاتورة. السجل التجاري اختياري.',
    hintEn: 'Completion needs the name, VAT number and address stored on the invoice buyer. Commercial registration is optional.',
    link: '/settings/company', module: 'technical',
  },
  {
    key: 'team_invited', kind: 'technical', order: 20, required: true,
    labelAr: 'دعوة الفريق', labelEn: 'Invite the team',
    hintAr: 'أضف زملاءك وحدد لكل شخص مساحة عمل ودوراً.',
    hintEn: 'Add colleagues with one workspace and role for each person.',
    link: '/settings/team', module: 'technical',
  },
  {
    key: 'sales_team_ready', kind: 'sales', order: 110, required: true,
    labelAr: 'مدير المبيعات والموظف', labelEn: 'Sales manager and agent',
    hintAr: 'ينشئ مالك النظام أو مدير التقنية الأشخاص ويرسل دعوات الفريق، ثم تُسند أدوار مدير المبيعات والموظف من إعدادات المبيعات.',
    hintEn: 'A system owner or Technical administrator creates people and sends team invitations; assign the Sales manager and agent roles in Sales settings.',
    link: '/sales-workspace/settings', module: 'sales',
  },
  {
    key: 'sales_project_added', kind: 'sales', order: 120, required: true,
    labelAr: 'مشروع للبيع', labelEn: 'A project to sell',
    hintAr: 'مشروع واحد على الأقل في سجل المشاريع.', hintEn: 'At least one project in the projects register.',
    link: '/projects-inventory', module: 'sales',
  },
  {
    key: 'marketing_brand_ready', kind: 'marketing', order: 210, required: true,
    labelAr: 'هوية التسويق ونبرته', labelEn: 'Marketing brand and voice',
    hintAr: 'شعار ولون واحد على الأقل وقاعدة مكتوبة لنبرة المحتوى.', hintEn: 'A logo, at least one colour and a written house rule for content voice.',
    link: '/m/settings', module: 'marketing',
  },
  {
    key: 'inventory_project_units', kind: 'inventory', order: 310, required: true,
    labelAr: 'مشروع يحتوي على وحدات', labelEn: 'A project with units',
    hintAr: 'مشروع واحد مرتبط بوحدة واحدة على الأقل في سجل المخزون.', hintEn: 'One project linked to at least one unit in the inventory register.',
    link: '/projects-inventory', module: 'inventory',
  },
  {
    key: 'inventory_price_list', kind: 'inventory', order: 320, required: false,
    labelAr: 'قائمة الأسعار', labelEn: 'Price list',
    hintAr: 'قائمة أسعار سارية يمكن إرسالها للعملاء ومربوطة بمشروع.', hintEn: 'A current price list that can be sent to clients and is linked to a project.',
    link: '/projects-inventory/material', module: 'inventory',
  },
  {
    key: 'inventory_payment_plans', kind: 'inventory', order: 330, required: false,
    labelAr: 'خطط السداد', labelEn: 'Payment plans',
    hintAr: 'خطة سداد واحدة على الأقل محفوظة في بيانات وحدة.', hintEn: 'At least one payment plan saved on a unit.',
    link: '/projects-inventory', module: 'inventory',
  },
  {
    key: 'property_unit_managed', kind: 'property', order: 410, required: true,
    labelAr: 'مبنى ووحدة تحت الإدارة', labelEn: 'A building and a managed unit',
    hintAr: 'مبنى نشط مرتبط بوحدة نشطة واحدة على الأقل.', hintEn: 'An active building linked to at least one active unit.',
    link: '/property-management/properties', module: 'property',
  },
  {
    key: 'property_manager_assigned', kind: 'property', order: 420, required: true,
    labelAr: 'مدير للوحدة', labelEn: 'A unit manager',
    hintAr: 'تعيين مسؤول إدارة الوحدة أو المبنى الذي تتبع له.', hintEn: 'Assign the manager on the unit or its building.',
    link: '/property-management/properties', module: 'property',
  },
  {
    key: 'property_imported', kind: 'property', order: 430, required: false,
    labelAr: 'استيراد المحفظة', labelEn: 'Portfolio import',
    hintAr: 'استيراد مكتمل لوحدات المحفظة وبياناتها.', hintEn: 'A completed import of the portfolio units and their data.',
    // Places (2026-12-06): «استيراد» sits on the buildings list and opens the new import there.
    link: '/property-management/properties?pm-import-x-new=1', module: 'property',
  },
  {
    key: 'procurement_approvers_set', kind: 'procurement', order: 510, required: true,
    labelAr: 'معتمدو المشتريات', labelEn: 'Procurement approvers',
    hintAr: 'عضو نشط لديه صلاحية اعتماد الطلبات أو الترسيات.', hintEn: 'An active member with permission to approve requests or awards.',
    link: '/procurement/settings', module: 'procurement',
  },
  {
    key: 'procurement_links_chosen', kind: 'procurement', order: 520, required: true,
    labelAr: 'حد المراجعة القانونية', labelEn: 'Legal review threshold',
    hintAr: 'حفظ حد الاستثناء من المراجعة القانونية في إعدادات المشتريات.', hintEn: 'Save the Legal review exemption threshold in Procurement settings.',
    link: '/procurement/settings', module: 'procurement',
  },
  {
    key: 'procurement_suppliers_added', kind: 'procurement', order: 530, required: false,
    labelAr: 'قائمة الموردين', labelEn: 'Supplier list',
    hintAr: 'مورد واحد على الأقل في دليل الأطراف.', hintEn: 'At least one supplier in the parties directory.',
    link: '/procurement/suppliers', module: 'procurement',
  },
  {
    key: 'procurement_single_quote_chosen', kind: 'procurement', order: 540, required: false,
    labelAr: 'قاعدة العرض الواحد', labelEn: 'Single-quote rule',
    hintAr: 'تحديد هل تتطلب الترسية بعرض واحد سبباً.', hintEn: 'Choose whether a single-quote award needs a reason.',
    link: '/procurement/settings', module: 'procurement',
  },
  {
    key: 'finance_cost_codes', kind: 'finance', order: 610, required: true,
    labelAr: 'مراكز التكلفة', labelEn: 'Cost codes',
    hintAr: 'مركز تكلفة نشط واحد على الأقل.', hintEn: 'At least one active cost code.',
    link: '/finance/controls', module: 'finance',
  },
  {
    key: 'finance_approval_limits', kind: 'finance', order: 620, required: true,
    labelAr: 'حدود الاعتماد المالي', labelEn: 'Financial approval limits',
    hintAr: 'حدود اعتماد محفوظة في إعدادات المالية.', hintEn: 'Approval limits saved in Finance settings.',
    link: '/finance/controls', module: 'finance',
  },
  {
    key: 'finance_budget_basis', kind: 'finance', order: 630, required: true,
    labelAr: 'أساس الميزانية', labelEn: 'Budget basis',
    hintAr: 'اختيار أساس الميزانية وحفظه صراحة.', hintEn: 'Explicitly choose and save the budget basis.',
    link: '/finance/controls', module: 'finance',
  },
  {
    key: 'finance_payees_ready', kind: 'finance', order: 640, required: false,
    labelAr: 'المستفيدون وحساباتهم', labelEn: 'Payees and bank details',
    hintAr: 'مستفيد لديه حساب بنكي موثق.', hintEn: 'A payee with a verified bank account.',
    link: '/finance/payees', module: 'finance',
  },
  {
    key: 'finance_export_chosen', kind: 'finance', order: 650, required: false,
    labelAr: 'تنسيق التصدير المحاسبي', labelEn: 'Accounting export format',
    hintAr: 'حفظ تنسيق ملف التصدير في إعدادات المالية.', hintEn: 'Save the export file layout in Finance settings.',
    link: '/finance/controls', module: 'finance',
  },
  {
    key: 'hr_enabled', kind: 'hr', order: 710, required: true,
    labelAr: 'تفعيل الموارد البشرية', labelEn: 'Enable HR',
    hintAr: 'الموارد البشرية مفعّلة افتراضياً. يمكنك التأكيد أو إيقافها من إعدادات الموارد البشرية.', hintEn: 'HR is on by default. Confirm it or switch it off in HR settings.',
    link: '/hr/settings', module: 'hr',
  },
  {
    key: 'hr_calendar_ready', kind: 'hr', order: 720, required: true,
    labelAr: 'سنة الإجازات وأيام الراحة', labelEn: 'Leave year and rest days',
    hintAr: 'حفظ سنة الاستحقاق وأيام الراحة وخيارات العطل.', hintEn: 'Save the leave year, weekend and holiday options.',
    link: '/hr/settings', module: 'hr',
  },
  {
    key: 'hr_joining_checklist', kind: 'hr', order: 730, required: false,
    labelAr: 'قائمة مهام الانضمام', labelEn: 'Joining checklist',
    hintAr: 'مهمة انضمام واحدة على الأقل محفوظة للموظف الجديد.', hintEn: 'At least one saved joining task for a new employee.',
    link: '/hr/settings', module: 'hr',
  },
  {
    key: 'legal_reviewer_assigned', kind: 'legal', order: 810, required: true,
    labelAr: 'المراجع القانوني', labelEn: 'Legal reviewer',
    hintAr: 'عضو نشط لديه صلاحية المراجعة القانونية.', hintEn: 'An active member with the legal review permission.',
    link: '/legal/settings', module: 'legal',
  },
  {
    key: 'legal_terms_ready', kind: 'legal', order: 820, required: false,
    labelAr: 'نموذج الشروط الموحدة', labelEn: 'Standard terms template',
    hintAr: 'نسخة معتمدة من الشروط الموحدة.', hintEn: 'An approved version of the standard terms.',
    link: '/legal/terms', module: 'legal',
  },
  {
    key: 'website_domain_chosen', kind: 'website', order: 910, required: true,
    labelAr: 'عنوان الموقع', labelEn: 'Website domain',
    hintAr: 'اختيار النطاق الأساسي للموقع.', hintEn: 'Choose the website’s primary domain.',
    link: '/settings/website', module: 'website',
  },
  {
    key: 'website_page_published', kind: 'website', order: 920, required: true,
    labelAr: 'الصفحة الأولى منشورة', labelEn: 'First page published',
    hintAr: 'إصدار منشور يحتوي على صفحة واحدة على الأقل.', hintEn: 'A published release containing at least one page.',
    link: '/settings/website', module: 'website',
  },
  {
    key: 'website_tracking_added', kind: 'website', order: 930, required: false,
    labelAr: 'وسوم القياس', labelEn: 'Tracking tags',
    hintAr: 'وسم قياس واحد على الأقل في إعدادات الموقع.', hintEn: 'At least one tracking tag in website settings.',
    link: '/settings/website', module: 'website',
  },
];

registerSetupItems(coreItems);
