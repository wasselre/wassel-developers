interface BrandCreditProps {
  isAr: boolean;
  compact?: boolean;
  className?: string;
}

export default function BrandCredit({ isAr, compact = false, className = '' }: BrandCreditProps) {
  return (
    <p
      dir={isAr ? 'rtl' : 'ltr'}
      className={`text-center text-xs text-charcoal/60 whitespace-nowrap ${className}`}
      title={compact ? (isAr ? 'تطوير وصل' : 'Powered by Wassel') : undefined}
    >
      <span className={compact ? 'sr-only' : undefined}>{isAr ? 'تطوير ' : 'Powered by '}</span>
      <span className="font-semibold">{isAr ? 'وصل' : 'Wassel'}</span>
    </p>
  );
}
