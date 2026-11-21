import { customerStandardStyle, useCustomerTheme } from '../public/CustomerStandard';
/**
 * /privacy — the public privacy policy (Arabic first, English below). Linked
 * from the Meta app that sends reservation codes and links on WhatsApp
 * (docs/reservation-signing.md). No account and no CRM store. The company's legal
 * name and contact details come from its profile.
 */
import { useEffect } from 'react';
import { useCompanyProfile } from '@/lib/companyProfile/client';
import { companyDisplayName, companyLegalName, type PublicCompanyProfile } from '@/lib/companyProfile/format';

const sections = (company: PublicCompanyProfile): Array<{ ar: [string, string]; en: [string, string] }> => {
  const legalAr = companyLegalName(company, 'ar');
  const legalEn = companyLegalName(company, 'en');
  const phone = company.support_phone.trim();
  const email = company.support_email.trim();
  const contactAr = phone ? `راسلنا على واتساب أو اتصل بنا على ${phone}` : email ? `راسلنا على ${email}` : 'تواصل مع موظف المبيعات';
  const contactEn = phone ? `Message us on WhatsApp or call ${phone}` : email ? `Write to ${email}` : 'Contact your sales agent';
  return [
  {
    ar: ['من نحن', `${legalAr ? `${legalAr}. ` : ''}توضح هذه السياسة كيف نتعامل مع بياناتك عند تواصلك معنا أو حجزك وحدة لدينا.`],
    en: ['Who we are', `${legalEn ? `${legalEn}. ` : ''}This policy explains how we handle your data when you contact us or reserve a unit with us.`],
  },
  {
    ar: ['البيانات التي نجمعها', 'الاسم ورقم الجوال وبيانات الهوية الواردة في نموذج الحجز، ورسائلك ومكالماتك مع فريق المبيعات، وتوقيعك على نموذج الحجز وإيصال الدفع الذي ترفعه. وعند التوقيع نسجل وقته وعنوان IP ونوع الجهاز لإثبات صحة التوقيع.'],
    en: ['Data we collect', 'Your name, mobile number and the identity details in the reservation form, your messages and calls with our sales team, your signature on the reservation form and the payment receipt you upload. When you sign we record the time, IP address and device to prove the signature.'],
  },
  {
    ar: ['كيف نستخدمها', 'لخدمتك في الاستفسار والحجز، ولإرسال رمز التحقق ورابط نموذج الحجز ونسخته الموقعة إليك عبر واتساب أو الرسائل النصية، ولحفظ سجل الحجز. لا نبيع بياناتك ولا نستخدمها لإعلانات جهات أخرى.'],
    en: ['How we use it', 'To serve your enquiry and reservation, to send you the verification code, the reservation form link and its signed copy on WhatsApp or by SMS, and to keep the reservation record. We do not sell your data or use it for other parties\' advertising.'],
  },
  {
    ar: ['من يطّلع عليها', 'موظفو المبيعات والإدارة المعنيون بطلبك فقط، ومزودو الخدمات الذين نستخدمهم لتشغيل خدماتنا مثل واتساب (Meta) ومزودي الرسائل النصية والاستضافة، وذلك بالقدر اللازم لتقديم الخدمة، أو الجهات الرسمية عند طلبها نظامًا.'],
    en: ['Who can see it', 'Only the sales and management staff handling your request, and the providers we use to run our services, such as WhatsApp (Meta), SMS and hosting providers, to the extent needed to provide the service, or authorities when the law requires it.'],
  },
  {
    ar: ['الحفظ والحماية', 'نحفظ بياناتك طوال مدة تعاملك معنا وما تتطلبه الأنظمة في المملكة العربية السعودية، ونحميها بصلاحيات وصول محددة واتصالات مشفرة. رابط الحجز سري ولا يفتح إلا برمز يرسل إلى جوالك.'],
    en: ['Retention and security', 'We keep your data for as long as you deal with us and as required by the laws of the Kingdom of Saudi Arabia, protected by restricted access and encrypted connections. Your reservation link is private and only opens with a code sent to your phone.'],
  },
  {
    ar: ['حقوقك وحذف البيانات', `يحق لك طلب الاطلاع على بياناتك أو تصحيحها أو حذفها، أو إيقاف رسائلنا. ${contactAr}، وسننفذ طلبك ما لم يلزمنا نظام بالاحتفاظ بها (مثل عقود الحجز المكتملة).`],
    en: ['Your rights and data deletion', `You may ask to see, correct or delete your data, or to stop our messages. ${contactEn} and we will act on your request unless a law requires us to keep it (such as completed reservation contracts).`],
  },
  ];
};

export default function PrivacyPolicyPage() {
  const company = useCompanyProfile();
  useCustomerTheme(company);
  const name = companyDisplayName(company, 'ar');
  const list = sections(company);
  useEffect(() => { document.documentElement.dir = 'rtl'; document.documentElement.lang = 'ar'; document.title = name ? `سياسة الخصوصية — ${name}` : 'سياسة الخصوصية'; }, [name]);
  return (
    <main className="customer-standard min-h-screen bg-cream-light text-charcoal px-4 py-10" style={customerStandardStyle(company)}>
      <div className="mx-auto max-w-2xl space-y-10">
        <section className="space-y-5">
          <h1 className="text-2xl font-bold text-chocolate">سياسة الخصوصية</h1>
          {list.map((s) => (
            <div key={s.ar[0]} className="space-y-1">
              <h2 className="font-bold text-chocolate">{s.ar[0]}</h2>
              <p className="leading-7">{s.ar[1]}</p>
            </div>
          ))}
        </section>
        <section dir="ltr" lang="en" className="space-y-5 border-t border-chocolate/15 pt-8">
          <h2 className="text-2xl font-bold text-chocolate">Privacy policy</h2>
          {list.map((s) => (
            <div key={s.en[0]} className="space-y-1">
              <h3 className="font-bold text-chocolate">{s.en[0]}</h3>
              <p className="leading-7">{s.en[1]}</p>
            </div>
          ))}
        </section>
        <p className="text-xs text-charcoal/60">آخر تحديث: 19 أكتوبر 2026 · Last updated: 19 October 2026</p>
      </div>
    </main>
  );
}
