import WasselMark from './WasselMark';

interface BrandCreditProps {
  isAr: boolean;
  compact?: boolean;
  withLogo?: boolean;
  className?: string;
}

export default function BrandCredit({ isAr, compact = false, withLogo = false, className = '' }: BrandCreditProps) {
  const prefix = isAr ? 'تطوير ' : withLogo ? 'By ' : 'Powered by ';
  const brand = isAr ? 'وصل' : 'Wassel';

  return (
    <p
      dir={isAr ? 'rtl' : 'ltr'}
      className={`text-center text-xs text-charcoal/60 whitespace-nowrap ${withLogo ? 'flex items-center justify-center gap-1.5' : ''} ${className}`}
      title={compact ? `${prefix}${brand}` : undefined}
    >
      <span className={compact ? 'sr-only' : undefined}>{prefix}</span>
      {withLogo && <WasselMark />}
      <span className={compact && withLogo ? 'sr-only' : 'font-semibold'}>{brand}</span>
    </p>
  );
}
