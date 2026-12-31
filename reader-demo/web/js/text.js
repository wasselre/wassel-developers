// Every word a person can see, Arabic and English. Add a key to BOTH lists. t('key', ...values) gives it in the page's language.
const WORDS = {
  ar: {
    wassel: 'وصل', menu: 'القائمة الرئيسية', path: 'مسار الصفحة', other_language: 'English', close: 'إغلاق', cancel: 'إلغاء', retry: 'إعادة المحاولة', more: (n) => `خيارات ${n}`,
    chats: 'المحادثات', clients: 'العملاء', projects: 'المشاريع', sales: 'المبيعات', marketing: 'التسويق',
    files: 'الملفات', upload: 'رفع ملف', file: 'الملف', type: 'نوع المستند', status: 'الحالة', pages: 'الصفحات', units: 'الوحدات', actions: 'الإجراءات',
    price_list: 'قائمة أسعار', unit_plan: 'مخطط وحدة', floor_plan: 'مخطط دور', project: 'ملفات المشروع',
    waiting: 'بانتظار القراءة', reading: 'جارٍ القراءة', review: 'قُرئ', saved: 'حُفظ', stopped: 'متوقف', failed: 'تعذرت القراءة',
    reading_page: (n, all) => `تُقرأ الصفحة ${n} من ${all}`, reading_soon: 'تبدأ القراءة بعد قليل', stop: 'إيقاف القراءة', open_review: 'مراجعة', read_again: 'قراءة من جديد', remove: 'إزالة الملف',
    empty_title: 'لا توجد ملفات بعد', empty_text: 'ارفع قائمة أسعار أو مخططًا، وستظهر الوحدات المقروءة منه هنا لتراجعها قبل حفظها.',
    choose_file: 'اختيار ملف', change_file: 'تغيير', drop_here: 'اسحب الملف إلى هنا', drop_hint: 'PDF أو صورة JPG أو PNG', floor_hint: 'ارفع دورًا واحدًا في كل مرة: صورة الدور أولًا، ثم الصفحات التي فيها نصه المطبوع.', list: 'قائمة الأسعار', plans: 'المخططات', brochure: 'البروشور', not_added: 'لم يُضف بعد',
    start: 'رفع وبدء القراءة', need_file: 'اختر ملفًا للمتابعة.', need_three: 'أضف الملفات الثلاثة للمتابعة.', uploaded: 'رُفع الملف وبدأت قراءته.',
    remove_title: 'إزالة هذا الملف؟', remove_text: (n) => `سيُزال ${n} وكل ما قُرئ منه من هذه القائمة، ولا يمكن استرجاعه.`, removed: 'أُزيل الملف.',
    again_title: 'قراءة الملف من جديد؟', again_text: (n) => `ستحل القراءة الجديدة محل ما قُرئ من ${n}، ومعه تعديلاتك وإجاباتك عليه.`,
    review_title: 'مراجعة الوحدات', review_soon: 'لا توجد وحدات لعرضها من هذا الملف.',
    err_reading_unavailable: 'قراءة الملفات غير متاحة الآن. الملف باقٍ هنا، فأعد المحاولة بعد قليل.',
    err_file_unreadable: 'تعذرت قراءة هذا الملف. تأكد أنه يفتح على جهازك وأن صفحاته واضحة، ثم ارفعه من جديد.',
    err_too_big: 'هذا الملف كبير جدًا. ارفع نسخة أصغر منه أو قسّمه إلى ملفين.',
    err_wrong_type: 'لا يمكن قراءة هذا النوع من الملفات. ارفع ملف PDF أو صورة JPG أو PNG.',
    err_no_connection: 'انقطع الاتصال. تحقق من الإنترنت ثم أعد المحاولة.', err_load: 'تعذر تحميل الملفات. تحقق من الإنترنت ثم أعد المحاولة.', err_failed: 'لم يكتمل الطلب، ولم يتغير شيء. أعد المحاولة.',
    review_short: 'مراجعة', back_files: 'العودة إلى الملفات', filter: 'عرض الوحدات حسب حالتها', review_state: 'المراجعة', questions: 'أسئلة', values: 'بيانات الوحدة', rooms: 'الغرف', file_questions: 'أسئلة عن الملف كله', file_notes: 'ملاحظات على الملف', file_left: (n) => (n ? `بقي ${asks(n)}` : 'أُجيب عنها'), files_n: (a, n) => isolate(a) + (n > 10 ? ` و${n} ملفًا آخر` : n > 2 ? ` و${n} ملفات أخرى` : ['', ' وملف آخر', ' وملفان آخران'][n]), show_questions: 'عرض الأسئلة', show_notes: 'عرض الملاحظات', hide: 'إخفاء',
    s_all: 'الكل', s_needs_answer: 'تحتاج إجابة', s_ready: 'جاهزة', s_confirmed: 'مؤكدة', s_left_out: 'مستبعدة',
    confirm_ready: 'تأكيد الوحدات بلا أسئلة', save: 'حفظ', save_as: 'صيغ الحفظ', as_excel: 'حفظ كملف Excel', as_json: 'حفظ كملف JSON', confirm_unit: 'تأكيد الوحدة', leave_out: 'استبعاد الوحدة', reopen: 'إعادة فتح الوحدة',
    why_save: (n, q) => 'للحفظ: ' + [q && `أجب عن ${asks(q)} عن الملف`, n && `أكّد ${units(n)} أو استبعد ما لا تريده`].filter(Boolean).join('، ثم '), saved_ok: (n, f) => `اكتمل حفظ ${units(n)} في ${isolate(f)}`,
    why_confirm: (n) => `أجب عن ${asks(n)} أولًا`, why_reopen: 'أعد فتحها لتعديل بياناتها.', why_left_out: 'لن تُحفظ هذه الوحدة مع بقية الوحدات.',
    not_stated: 'غير مذكور', unsure: 'غير مؤكد', was: 'كانت:', edit_value: (n) => `تعديل ${n}`, save_value: 'حفظ القيمة', need_value: 'اكتب القيمة أو اخترها أولًا.', another_value: 'قيمة أخرى', leave_empty: 'تركها فارغة', left_empty: 'تُركت فارغة', change: 'تغيير',
    unit_n: (n) => `الوحدة ${n}`, previous_unit: 'الوحدة السابقة', next_unit: 'الوحدة التالية', none_here: 'لا توجد وحدات بهذه الحالة.', show_more: (n) => `عرض المزيد (${n})`, page_n: (n) => `صفحة ${n}`, page_picture: (n) => `صورة الصفحة ${n} من الملف`, page_missing: 'تعذر عرض صورة الصفحة.', zoom_in: 'تكبير', zoom_out: 'تصغير', zoom_fit: 'الصفحة كاملة',
    metres: (n) => `${n} م`, metres2: (n) => `${n} م²`, size: (w, l) => `${w} × ${l} م`,
    k_number: 'رقم الوحدة', k_building: 'المبنى', k_floor: 'الدور', k_type: 'النوع', k_area: 'المساحة', k_price: 'السعر', k_status: 'الحالة', k_bedrooms: 'غرف النوم', k_bathrooms: 'دورات المياه', k_plan_page: 'صفحة المخطط', k_plan: 'المخطط', k_currency: 'العملة', k_majlis: 'المجالس', k_living: 'الصالات', k_dining: 'غرف الطعام', k_kitchen: 'المطابخ', k_maid: 'غرف العاملة', k_driver: 'غرف السائق', k_laundry: 'غرف الغسيل', k_store: 'المخازن', k_dressing: 'غرف الملابس',
    h_building: 'المبنى', h_floor: 'الدور', h_type: 'النوع', h_area: 'المساحة (م²)', h_status: 'الحالة', h_bedrooms: 'غرف النوم', h_bathrooms: 'دورات المياه', h_plan_page: 'صفحة المخطط',
    v_available: 'متاحة', v_reserved: 'محجوزة', v_sold: 'مباعة', v_flat: 'شقة', v_villa: 'فيلا', v_townhouse: 'تاون هاوس', v_studio: 'استوديو', v_yes: 'نعم', v_no: 'لا',
    from_list: (n) => `القائمة، صفحة ${n}`, from_plans: (n) => `المخططات، صفحة ${n}`, from_brochure: (n) => `البروشور، صفحة ${n}`, from_drawing: 'الرسم', from_text_on_the_plan: 'النص المطبوع', from_table_of_sizes: 'جدول المقاسات', from_title_of_the_plan: 'عنوان المخطط', from_title_of_the_page: 'عنوان الصفحة', from_colour_or_mark: 'اللون أو العلامة', from_text_and_drawing_differ: 'النص يخالف الرسم', from_person: 'أدخلتها أنت',
    'r_living': 'صالة', r_kitchen: 'مطبخ', r_bedroom: 'غرفة نوم', r_bathroom: 'دورة مياه', r_majlis: 'مجلس', r_dining: 'غرفة طعام', r_maid: 'غرفة عاملة', r_driver: 'غرفة سائق', r_laundry: 'غرفة غسيل', r_store: 'مخزن', r_dressing: 'غرفة ملابس', r_balcony: 'شرفة', r_corridor: 'ممر', r_entrance: 'مدخل',
    not_finished: 'لم تنتهِ قراءة هذا الملف بعد', not_finished_text: 'تظهر الوحدات هنا حالما تنتهي القراءة.', was_stopped: 'أُوقفت قراءة هذا الملف', was_stopped_text: 'اقرأه من جديد من صفحة الملفات لتظهر وحداته هنا.', no_units: 'لا توجد وحدات في هذا الملف', no_units_text: 'تأكد أن نوع المستند صحيح وأن صفحاته واضحة، ثم ارفعه من جديد.',
    err_bad_value: 'هذه القيمة لا تناسب الخانة. اكتب رقمًا صحيحًا أو اختر من القائمة.', err_not_ready: 'لم تنتهِ قراءة هذا الملف بعد. انتظر قليلًا ثم أعد المحاولة.', err_not_allowed: 'لا يمكن تنفيذ هذا الطلب من هذه الصفحة. افتح الصفحة من جديد ثم أعد المحاولة.', err_not_found: 'هذا الملف غير موجود. ربما أُزيل من القائمة.', err_no_file: 'لم يصل الملف. اختره من جديد ثم أعد المحاولة.', err_bad_request: 'لم يكتمل الطلب، ولم يتغير شيء. افتح الصفحة من جديد ثم أعد المحاولة.', err_home_has_questions: 'في هذه الوحدة سؤال لم تُجب عنه. أجب عنه ثم أكّدها.', err_homes_open: 'بقيت وحدات لم تؤكدها ولم تستبعدها. راجعها ثم احفظ.',
  },
  en: {
    wassel: 'Wassel', menu: 'Main menu', path: 'Page path', other_language: 'العربية', close: 'Close', cancel: 'Cancel', retry: 'Try again', more: (n) => `Options for ${n}`,
    chats: 'Chats', clients: 'Clients', projects: 'Projects', sales: 'Sales', marketing: 'Marketing',
    files: 'Files', upload: 'Upload file', file: 'File', type: 'Document type', status: 'Status', pages: 'Pages', units: 'Units', actions: 'Actions',
    price_list: 'Price list', unit_plan: 'Unit plan', floor_plan: 'Floor plan', project: 'Project files',
    waiting: 'Waiting', reading: 'Reading', review: 'Read', saved: 'Saved', stopped: 'Stopped', failed: 'Could not be read',
    reading_page: (n, all) => `Reading page ${n} of ${all}`, reading_soon: 'Reading starts shortly', stop: 'Stop reading', open_review: 'Review', read_again: 'Read again', remove: 'Remove file',
    empty_title: 'No files yet', empty_text: 'Upload a price list or a plan. The units read from it appear here, and you review them before they are saved.',
    choose_file: 'Choose file', change_file: 'Change', drop_here: 'Drag the file here', drop_hint: 'PDF, or a JPG or PNG picture', floor_hint: 'Upload one floor at a time: the floor’s picture first, then the pages with its printed text.', list: 'Price list', plans: 'Plans', brochure: 'Brochure', not_added: 'Not added yet',
    start: 'Upload and read', need_file: 'Choose a file to continue.', need_three: 'Add all three files to continue.', uploaded: 'File uploaded. Reading has started.',
    remove_title: 'Remove this file?', remove_text: (n) => `${n} and everything read from it will leave this list. It cannot be brought back.`, removed: 'File removed.',
    again_title: 'Read the file again?', again_text: (n) => `The new reading replaces what was read from ${n}, together with your edits and answers.`,
    review_title: 'Review units', review_soon: 'There are no units to show from this file.',
    err_reading_unavailable: 'File reading is not available right now. The file stays here, so try again in a few minutes.',
    err_file_unreadable: 'This file could not be read. Check that it opens on your computer and that its pages are clear, then upload it again.',
    err_too_big: 'This file is too large. Upload a smaller copy, or split it into two files.',
    err_wrong_type: 'This type of file cannot be read. Upload a PDF, or a JPG or PNG picture.',
    err_no_connection: 'The connection was lost. Check your internet, then try again.', err_load: 'The files could not be loaded. Check your internet, then try again.', err_failed: 'The request did not go through and nothing changed. Try again.',
    review_short: 'Review', back_files: 'Back to files', filter: 'Show units by state', review_state: 'Review', questions: 'Questions', values: 'Unit details', rooms: 'Rooms', file_questions: 'Questions about the whole file', file_notes: 'Notes on the file', file_left: (n) => (n ? `${asks(n)} left` : 'All answered'), files_n: (a, n) => isolate(a) + (n ? ` and ${n} more` : ''), show_questions: 'Show questions', show_notes: 'Show notes', hide: 'Hide',
    s_all: 'All', s_needs_answer: 'Needs an answer', s_ready: 'Ready', s_confirmed: 'Confirmed', s_left_out: 'Left out',
    confirm_ready: 'Confirm all without questions', save: 'Save', save_as: 'Save formats', as_excel: 'Save as Excel', as_json: 'Save as JSON', confirm_unit: 'Confirm unit', leave_out: 'Leave out', reopen: 'Reopen unit',
    why_save: (n, q) => 'To save, ' + [q && `answer ${asks(q)} about the file`, n && `confirm ${units(n)} or leave out what you do not want`].filter(Boolean).join(', then '), saved_ok: (n, f) => `Saved ${units(n)} to ${isolate(f)}`,
    why_confirm: (n) => `Answer ${asks(n)} first`, why_reopen: 'Reopen it to edit its details.', why_left_out: 'This unit will not be saved with the others.',
    not_stated: 'Not stated', unsure: 'Not certain', was: 'Was:', edit_value: (n) => `Edit ${n}`, save_value: 'Save value', need_value: 'Type or choose the value first.', another_value: 'Another value', leave_empty: 'Leave empty', left_empty: 'Left empty', change: 'Change',
    unit_n: (n) => `Unit ${n}`, previous_unit: 'Previous unit', next_unit: 'Next unit', none_here: 'No units in this state.', show_more: (n) => `Show more (${n})`, page_n: (n) => `Page ${n}`, page_picture: (n) => `Picture of page ${n} of the file`, page_missing: 'The page picture could not be shown.', zoom_in: 'Zoom in', zoom_out: 'Zoom out', zoom_fit: 'Whole page',
    metres: (n) => `${n} m`, metres2: (n) => `${n} m²`, size: (w, l) => `${w} × ${l} m`,
    k_number: 'Unit number', k_building: 'Building', k_floor: 'Floor', k_type: 'Type', k_area: 'Area', k_price: 'Price', k_status: 'Status', k_bedrooms: 'Bedrooms', k_bathrooms: 'Bathrooms', k_plan_page: 'Plan page', k_plan: 'Plan', k_currency: 'Currency', k_majlis: 'Majlis', k_living: 'Living rooms', k_dining: 'Dining rooms', k_kitchen: 'Kitchens', k_maid: 'Maid rooms', k_driver: 'Driver rooms', k_laundry: 'Laundry rooms', k_store: 'Stores', k_dressing: 'Dressing rooms',
    h_building: 'Building', h_floor: 'Floor', h_type: 'Type', h_area: 'Area (m²)', h_status: 'Status', h_bedrooms: 'Bedrooms', h_bathrooms: 'Bathrooms', h_plan_page: 'Plan page',
    v_available: 'Available', v_reserved: 'Reserved', v_sold: 'Sold', v_flat: 'Apartment', v_villa: 'Villa', v_townhouse: 'Townhouse', v_studio: 'Studio', v_yes: 'Yes', v_no: 'No',
    from_list: (n) => `List, page ${n}`, from_plans: (n) => `Plans, page ${n}`, from_brochure: (n) => `Brochure, page ${n}`, from_drawing: 'Drawing', from_text_on_the_plan: 'Printed text', from_table_of_sizes: 'Table of sizes', from_title_of_the_plan: 'Plan title', from_title_of_the_page: 'Page title', from_colour_or_mark: 'Colour or mark', from_text_and_drawing_differ: 'Text and drawing differ', from_person: 'Entered by you',
    r_living: 'Living room', r_kitchen: 'Kitchen', r_bedroom: 'Bedroom', r_bathroom: 'Bathroom', r_majlis: 'Majlis', r_dining: 'Dining room', r_maid: 'Maid room', r_driver: 'Driver room', r_laundry: 'Laundry', r_store: 'Store', r_dressing: 'Dressing room', r_balcony: 'Balcony', r_corridor: 'Corridor', r_entrance: 'Entrance',
    not_finished: 'This file is still being read', not_finished_text: 'The units appear here as soon as reading ends.', was_stopped: 'Reading of this file was stopped', was_stopped_text: 'Read it again from the files page and its units appear here.', no_units: 'No units in this file', no_units_text: 'Check that the document type is right and the pages are clear, then upload it again.',
    err_bad_value: 'This value does not fit the box. Type a correct number, or choose from the list.', err_not_ready: 'This file is still being read. Wait a little, then try again.', err_not_allowed: 'This request cannot be made from this page. Open the page again, then retry.', err_not_found: 'This file is not here. It may have been removed from the list.', err_no_file: 'The file did not arrive. Choose it again, then retry.', err_bad_request: 'The request did not go through and nothing changed. Open the page again, then retry.', err_home_has_questions: 'This unit has a question without an answer. Answer it, then confirm.', err_homes_open: 'Some units are not confirmed or left out yet. Review them, then save.',
  },
};
const asked = new URLSearchParams(location.search).get('lang');
if (WORDS[asked]) localStorage.setItem('wassel.language', asked);
export const lang = localStorage.getItem('wassel.language') === 'en' ? 'en' : 'ar';
export const setLang = (l) => { localStorage.setItem('wassel.language', l); const u = new URL(location.href); u.searchParams.delete('lang'); location.replace(u); };
export const t = (key, ...values) => { const w = WORDS[lang][key]; if (w === undefined) console.error('missing words:', key); return typeof w === 'function' ? w(...values) : (w ?? ''); };
export const has = (key) => WORDS[lang][key] !== undefined;
const FORMS = { ar: { unit: { one: 'وحدة واحدة', two: 'وحدتين', few: 'وحدات', many: 'وحدة', other: 'وحدة' }, ask: { one: 'سؤال واحد', two: 'سؤالين', few: 'أسئلة', many: 'سؤالًا', other: 'سؤال' } }, en: { unit: { one: 'unit', other: 'units' }, ask: { one: 'question', other: 'questions' } } };
const many = (kind, n) => { const k = new Intl.PluralRules(lang).select(n), w = FORMS[lang][kind][k] ?? FORMS[lang][kind].other; return lang === 'ar' && (n === 1 || n === 2) ? w : `${n} ${w}`; };
const units = (n) => many('unit', n), asks = (n) => many('ask', n);
export const errorText = (code) => t(WORDS[lang]['err_' + code] ? 'err_' + code : 'err_failed');
// A name inside a sentence keeps its own direction.
export const isolate = (s) => `\u2068${s}\u2069`;
const day = new Intl.DateTimeFormat(lang === 'ar' ? 'ar-EG-u-nu-latn' : 'en-GB', { weekday: 'long', day: 'numeric', month: 'long' });
const hour = new Intl.DateTimeFormat(lang === 'ar' ? 'ar-EG-u-nu-latn' : 'en-US', { hour: 'numeric', minute: '2-digit', hour12: true });
export const when = (iso) => `${day.format(new Date(iso)).replace(/[،,]/g, '')} · ${hour.format(new Date(iso))}`;
// Riyal symbol left of the number, in both languages: put the text in <bdi dir="ltr">.
export const money = (n) => `\u20C1 ${n.toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
