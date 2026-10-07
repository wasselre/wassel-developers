/** Original Wassel mark, tinted with the surrounding text color. */
export default function WasselMark() {
  return (
    <span
      aria-hidden="true"
      className="block h-5 w-5 shrink-0 bg-current text-charcoal/80"
      style={{
        maskImage: 'url(/assets/wassel-mark.png)',
        maskSize: 'contain',
        maskPosition: 'center',
        maskRepeat: 'no-repeat',
        WebkitMaskImage: 'url(/assets/wassel-mark.png)',
        WebkitMaskSize: 'contain',
        WebkitMaskPosition: 'center',
        WebkitMaskRepeat: 'no-repeat',
      }}
    />
  );
}
