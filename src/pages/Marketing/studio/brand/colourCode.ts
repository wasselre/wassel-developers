/** A colour's code as the save accepts it: # and six digits (app_marketing_brand_save refuses anything else). */
export const colourCodeOk = (hex: string) => /^#[0-9a-f]{6}$/i.test(hex);

/** The code as the person meant it: spaces dropped, and the # they left out added. Anything else stays as typed. */
export function tidyColourCode(typed: string): string {
  const text = typed.trim();
  return /^[0-9a-f]{6}$/i.test(text) ? `#${text}` : text;
}
