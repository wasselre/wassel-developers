export default function WhatsAppSourceTabs({ unified, isAr, onChange }: {
  unified: boolean; isAr: boolean; onChange: (unified: boolean) => void;
}) {
  return <div role="tablist" aria-label={isAr ? 'رقم واتساب' : 'WhatsApp number'} dir={isAr ? 'rtl' : 'ltr'} className="px-4 py-3 flex gap-2 border-b border-sand/20 shrink-0">
    {[false, true].map(value => <button key={String(value)} role="tab" aria-selected={unified === value}
      onClick={() => onChange(value)} className={`px-4 py-2 rounded-xl text-sm transition-colors ${unified === value ? 'bg-primary text-white font-medium' : 'bg-sand/10 text-charcoal/60 hover:bg-sand/20'}`}>
      {value ? isAr ? 'الرقم الموحد' : 'Unified number' : isAr ? 'الرقم الحالي' : 'Current number'}
    </button>)}
  </div>;
}
