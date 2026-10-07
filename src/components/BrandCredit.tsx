import WasselMark from './WasselMark';
import './BrandCredit.css';

interface BrandCreditProps {
  isAr: boolean;
  compact?: boolean;
  withLogo?: boolean;
  small?: boolean;
  className?: string;
}

export default function BrandCredit({ isAr, compact = false, withLogo = false, small = false, className = '' }: BrandCreditProps) {
  const prefix = isAr ? 'تطوير ' : withLogo ? 'By ' : 'Powered by ';
  const brand = isAr ? 'وصل' : 'Wassel';

  if (withLogo) {
    return (
      <p
        dir={isAr ? 'rtl' : 'ltr'}
        lang={isAr ? 'ar' : 'en'}
        className={`flex items-center gap-2 text-charcoal/70 whitespace-nowrap ${small ? 'wassel-credit-small' : ''} ${className}`}
        title={compact ? `${prefix}${brand}` : undefined}
      >
        <WasselMark />
        <span className={compact ? 'sr-only' : 'wassel-credit-label'}>{prefix}{brand}</span>
      </p>
    );
  }

  return (
    <p
      dir={isAr ? 'rtl' : 'ltr'}
      className={`text-center text-xs text-charcoal/60 whitespace-nowrap ${className}`}
      title={compact ? `${prefix}${brand}` : undefined}
    >
      <span className={compact ? 'sr-only' : undefined}>{prefix}</span>
      <span className="font-semibold">{brand}</span>
    </p>
  );
}
