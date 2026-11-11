import { PackageX } from 'lucide-react';
import { useTranslation } from 'react-i18next';

export default function NotInPlanPage() {
  const { i18n } = useTranslation();
  const isAr = i18n.language === 'ar';
  return (
    <main dir={isAr ? 'rtl' : 'ltr'} className="min-h-[60vh] bg-cream px-4 py-8 font-tajawal text-charcoal sm:px-8 sm:py-12">
      <section className="mx-auto max-w-lg rounded-2xl border border-chocolate/20 bg-white p-6 sm:p-8">
        <PackageX aria-hidden="true" className="mb-4 h-6 w-6 text-brand-copper" strokeWidth={2} />
        <h1 className="text-2xl font-bold leading-normal sm:text-[28px]">
          {isAr ? 'هذه الميزة ليست ضمن باقة شركتك' : "This isn't in your company's plan"}
        </h1>
        <p className="mt-4 text-lg leading-8 text-chocolate">
          {isAr
            ? 'يمكن لمسؤول الشركة الاطلاع على ما تشمله الباقة من الإعدادات.'
            : 'A company admin can see what the plan includes in Settings.'}
        </p>
      </section>
    </main>
  );
}
