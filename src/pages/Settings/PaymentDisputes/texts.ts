/** Words of Settings → Online payments → Card payments (docs/payments-disputes.md). Never the provider's name or a fee. */
import type { PaymentKind } from '@/lib/payments/disputeEvidence';

export type Lang = 'ar' | 'en';

const ar = {
  title: 'المدفوعات بالبطاقة', crumbSettings: 'الإعدادات', crumbPayments: 'الدفع الإلكتروني',
  help: 'لكل دفعة بالبطاقة نحفظ الإثباتات التي قد تُطلب إذا اعترض حامل البطاقة عليها: رقم البطاقة المخفي، ورمز الموافقة، والتاريخ، والمبلغ، ووصف الخدمة، واسم الدافع وعنوانه، والفاتورة، وإيميل تأكيد الدفع، وإثبات التسليم.',
  helpPack: 'إذا رُفع اعتراض على دفعة، نزّل ملف الاعتراض: فيه كل البنود، والناقص منها مذكور باسمه.',
  helpPrivacy: 'تظهر بيانات الدافع هنا مخفية. ملف الاعتراض فيها كاملة، ولا يُرسل من هنا إلى أي جهة.',
  figuresLabel: 'أرقام المدفوعات بالبطاقة', all: 'الكل', complete: 'إثباتاتها مكتملة', missing: 'ينقصها إثبات', withProof: 'فيها إثبات يدوي',
  allHint: 'آخر 500 دفعة', missingHint: 'قبل أي اعتراض',
  lock: 'ملف الاعتراض يبقى عندكم: لا يُرسل من وصل إلى أي جهة.',
  cols: { payment: 'الدفعة', date: 'التاريخ', amount: 'المبلغ', card: 'البطاقة', payer: 'الدافع', status: 'الإثباتات', missingItems: 'الناقص', actions: 'إجراءات' },
  kind: { wallet_topup: 'شحن المحفظة', ai_payment: 'الذكاء الاصطناعي', payment_link: 'رابط دفع' } satisfies Record<PaymentKind, string>,
  aiInvoice: 'فاتورة الذكاء الاصطناعي', aiCredit: 'رصيد الذكاء الاصطناعي', andMore: (n: number) => `و${n === 1 ? 'بند آخر' : n === 2 ? 'بندان آخران' : `${n} بنود أخرى`}`,
  searchLabel: 'ابحث في المدفوعات', searchPlaceholder: 'آخر 4 أرقام، المبلغ، النوع أو التاريخ',
  reread: 'قراءة الدفعة مرة أخرى', rereadWhy: 'رقم البطاقة أو رمز الموافقة ناقص: نقرأ الدفعة من مزود الدفع ونكمل الناقص فقط.', rereadDone: 'قرأنا الدفعة مرة أخرى وأكملنا الناقص.',
  payerLine: 'الدافع', approval: 'رمز الموافقة',
  completeChip: 'مكتملة', missingChip: (n: number) => (n === 1 ? 'ينقص بند' : n === 2 ? 'ينقص بندان' : `ينقص ${n} بنود`),
  none: '—',
  addProof: 'إضافة إثبات التسليم', pack: 'تنزيل ملف الاعتراض', details: 'عرض الإثباتات',
  needEdit: 'إضافة الإثبات وتنزيل ملف الاعتراض تحتاج صلاحية «إضافة إثبات التسليم وتنزيل ملف الاعتراض»', grantedByLine: 'يمنحها مدير الإعدادات التقنية من الأدوار.',
  empty: 'تظهر هنا كل دفعة بالبطاقة مع إثباتاتها. لا توجد دفعات بالبطاقة بعد.',
  openPlan: 'فتح الباقة والاستخدام',
  loadFailed: 'تعذّر تحميل المدفوعات. لم يتغير شيء.', noAccess: 'هذه الصفحة لمن يملك صلاحية عرض المدفوعات بالبطاقة.', grantedBy: 'مدير الإعدادات التقنية',
  viewOnly: 'تعرض الإثباتات فقط: الإضافة وتنزيل ملف الاعتراض لمن يملك صلاحيتهما.',
  downloaded: (missing: number, leftOut = 0) => `${missing === 0 ? 'نزّلنا ملف الاعتراض: فيه كل البنود.' : `نزّلنا ملف الاعتراض: ${missing === 1 ? 'ينقصه بند واحد' : missing === 2 ? 'ينقصه بندان' : `ينقصه ${missing} بنود`}، مذكورة فيه.`}${leftOut ? ` لم يتسع لـ${leftOut === 1 ? 'ملف واحد' : `${leftOut} ملفات`} من الإثباتات (الحد 30 ميجابايت)، وهي باقية هنا.` : ''}`,
  packFailed: 'لم يُنزَّل ملف الاعتراض. لم يتغير شيء؛ أعد المحاولة.',
  failed: 'لم يكتمل الطلب. لم يتغير شيء؛ أعد المحاولة.',
  detailsTitle: (what: string) => `إثباتات الدفعة: ${what}`,
  present: 'موجود', absent: 'ناقص', proofs: 'إثباتات أضيفت يدوياً', noProofs: 'لم يُضف إثبات يدوي بعد.',
  addedBy: (who: string | null, when: string) => (who ? `${who} · ${when}` : when),
  close: 'إغلاق', delivery: {
    wallet_credited: 'أضيف الرصيد إلى المحفظة', ai_credit_added: 'أضيف رصيد الذكاء الاصطناعي', ai_invoice_paid: 'سُدّدت فاتورة الذكاء الاصطناعي', service_delivered: 'سُلّمت الخدمة',
  },
  proof: {
    title: (what: string) => `إثبات التسليم: ${what}`, note: 'ملاحظة', noteHint: 'مثال: سُلّمت الخدمة للعميل وأكد استلامها', file: 'ملف الإثبات',
    hint: 'PDF أو PNG أو JPEG أو WEBP · حتى 3 ميجابايت', another: 'اختر ملفاً آخر', save: 'حفظ الإثبات', cancel: 'إلغاء', cancelUpload: 'إلغاء الرفع',
    wait: 'انتظر حتى ينتهي الرفع أو ألغِه', uploading: (p: number) => `يُرفع ${p}%`, needSomething: 'اكتب ملاحظة أو أرفق ملفاً.', notSaved: 'لم يُحفظ. راجع ما تحت الحقول.',
    noteLong: 'الملاحظة أطول من 1000 حرف.',
  },
};

type Texts = typeof ar;

const en: Texts = {
  title: 'Card payments', crumbSettings: 'Settings', crumbPayments: 'Online payments',
  help: 'For every card payment we keep the evidence that may be asked for if the cardholder disputes it: the masked card number, the approval code, the date, the amount, a description of the service, the payer\'s name and address, the invoice, the payment confirmation email and proof of delivery.',
  helpPack: 'When a dispute is raised on a payment, download its dispute pack: it holds every item and names any that is missing.',
  helpPrivacy: "The payer's details show masked here. The dispute pack holds them whole, and nothing is sent from here to anyone.",
  figuresLabel: 'Card payment figures', all: 'All', complete: 'Evidence complete', missing: 'Evidence missing', withProof: 'With proof added',
  allHint: 'The last 500 payments', missingHint: 'Before any dispute',
  lock: 'The dispute pack stays with you: Wassel sends it nowhere.',
  cols: { payment: 'Payment', date: 'Date', amount: 'Amount', card: 'Card', payer: 'Payer', status: 'Evidence', missingItems: 'Missing', actions: 'Actions' },
  kind: { wallet_topup: 'Wallet top-up', ai_payment: 'AI', payment_link: 'Payment link' },
  aiInvoice: 'AI invoice', aiCredit: 'AI credit', andMore: (n: number) => `and ${n} more`,
  searchLabel: 'Search the payments', searchPlaceholder: 'Last 4 digits, amount, kind or date',
  reread: 'Read the payment again', rereadWhy: 'The card number or approval code is missing: we read the payment from the payment provider and fill only what is missing.', rereadDone: 'We read the payment again and filled what was missing.',
  payerLine: 'Payer', approval: 'Approval code',
  completeChip: 'Complete', missingChip: (n: number) => (n === 1 ? '1 item missing' : `${n} items missing`),
  none: '—',
  addProof: 'Add proof of delivery', pack: 'Download dispute pack', details: 'See the evidence',
  needEdit: 'Adding proof and downloading dispute packs need the permission "Add proof of delivery and download a payment\'s dispute pack"', grantedByLine: 'The technical settings admin grants it in Roles.',
  empty: 'Every card payment shows here with its evidence. There are no card payments yet.',
  openPlan: 'Open Plan and usage',
  loadFailed: 'The payments could not be loaded. Nothing changed.', noAccess: 'This page is for people with the permission to see card payments.', grantedBy: 'the technical settings admin',
  viewOnly: 'You can see the evidence only: adding proof and downloading dispute packs need their permission.',
  downloaded: (missing: number, leftOut = 0) => `${missing === 0 ? 'Dispute pack downloaded: every item is in it.' : `Dispute pack downloaded: ${missing === 1 ? '1 item is' : `${missing} items are`} missing and named in it.`}${leftOut ? ` ${leftOut === 1 ? '1 proof file' : `${leftOut} proof files`} did not fit (30 MB limit) and stay here.` : ''}`,
  packFailed: 'The dispute pack was not downloaded. Nothing changed; try again.',
  failed: 'The request did not complete. Nothing changed; try again.',
  detailsTitle: (what: string) => `Evidence: ${what}`,
  present: 'Kept', absent: 'Missing', proofs: 'Proof added by hand', noProofs: 'No proof added by hand yet.',
  addedBy: (who: string | null, when: string) => (who ? `${who} · ${when}` : when),
  close: 'Close', delivery: {
    wallet_credited: 'Wallet credited', ai_credit_added: 'AI credit added', ai_invoice_paid: 'AI invoice settled', service_delivered: 'Service delivered',
  },
  proof: {
    title: (what: string) => `Proof of delivery: ${what}`, note: 'Note', noteHint: 'For example: the service was delivered and the customer confirmed it', file: 'Proof file',
    hint: 'PDF, PNG, JPEG or WEBP · up to 3 MB', another: 'Choose another file', save: 'Save proof', cancel: 'Cancel', cancelUpload: 'Cancel the upload',
    wait: 'Wait for the upload to finish or cancel it', uploading: (p: number) => `Uploading ${p}%`, needSomething: 'Write a note or attach a file.', notSaved: 'Not saved. Check under the boxes.',
    noteLong: 'The note is longer than 1,000 characters.',
  },
};

export const T: Record<Lang, Texts> = { ar, en };
export type { Texts };
