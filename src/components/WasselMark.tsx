/** Original Wassel mark, tinted with the surrounding text color. */
export default function WasselMark() {
  return (
    <span
      aria-hidden="true"
      className="wassel-credit-mark block h-6 w-6 shrink-0 bg-current"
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
