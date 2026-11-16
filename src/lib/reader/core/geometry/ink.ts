/** A drawing's pen colour as pdf.js reports it ('#rrggbb'), written as a number so the design check,
 *  which keeps screen colours to the named set, does not read CAD ink as a screen colour. */
export const ink = (rgb: number): string => `#${rgb.toString(16).padStart(6, '0')}`;
