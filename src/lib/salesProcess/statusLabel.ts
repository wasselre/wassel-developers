/** A client status in words: stored in Arabic, read in the person's language. */
const STATUS_EN: Record<string, string> = {
  'غير متجاوب': 'Unresponsive', 'تعذّر التواصل بعد الزيارة': 'Unreachable after the visit', 'لا يوجد رد': 'No answer', 'غير مهتم': 'Not interested',
  'رقم خاطئ': 'Invalid number', 'مكرر': 'Duplicate', 'يريد إيجار': 'Wants rent', 'تم الإفراغ': 'Transferred', 'تم إلغاء الموعد': 'Appointment cancelled', 'يتم البحث': 'Searching',
  'جديد': 'New', 'زار المشروع': 'Visited the project', 'مهتم': 'Interested', 'مهتم جدًا': 'Very interested', 'غير مؤهل': 'Not qualified', 'بارد': 'Cold', 'إعادة تواصل لاحقًا': 'Recontact later', 'الوقت غير مناسب': 'Bad timing',
  'لا يوجد رد 10 مرات': 'No answer 10 times', 'تم إرسال واتساب': 'WhatsApp sent', 'نقاش عائلي': 'Family discussion', 'بانتظار القرار': 'Waiting for a decision', 'يحتاج معلومات تمويل': 'Needs financing information', 'زار مشروعًا آخر — للمراجعة': 'Visited another project, to review',
  'تم حجز موعد': 'Appointment booked', 'تم تأكيد الحضور': 'Attendance confirmed', 'تمت إعادة الجدولة': 'Rescheduled', 'لم يحضر الموعد': 'Missed the appointment',
  'تم طلب عرض سعر': 'Quotation requested', 'تم إرسال عرض السعر': 'Quotation sent', 'تم قبول العرض': 'Quotation accepted', 'تم رفض العرض': 'Quotation refused', 'تم توقيع عرض السعر': 'Quotation signed',
  'تم إنشاء طلب حجز': 'Reservation requested', 'بانتظار دفعة الحجز': 'Waiting for the reservation payment', 'تم استلام دفعة الحجز': 'Reservation payment received', 'تم استلام شيك الحجز': 'Reservation cheque received',
  'تم إرسال نموذج الحجز': 'Reservation form sent', 'تم توقيع نموذج الحجز': 'Reservation form signed', 'تم الحجز': 'Reserved', 'تم تأكيد الحجز': 'Reservation confirmed', 'حجز ملغي': 'Reservation cancelled', 'حجز منتهي': 'Reservation expired',
  'تم بدء التمويل': 'Financing started', 'البنك': 'With the bank', 'التقييم': 'Valuation', 'موافقة التمويل': 'Financing approved', 'رفض التمويل': 'Financing refused', 'التقييم أقل من السعر': 'Valuation below the price',
  'إصدار الشيكات': 'Cheques being issued', 'توقيع العقد': 'Signing the contract', 'تم إصدار نموذج الإفراغ': 'Transfer form issued',
};
export const statusLabel = (status: string, lang: 'ar' | 'en') => (lang === 'ar' ? status : STATUS_EN[status] ?? status);
