/**
 * Unit codes read aloud in a voice note (live test on the Wassel line, 11 Dec 2026): the transcript of
 * "U-0214" came back as «يو صفر 2 1 4», the model could not match it and asked the customer to type it.
 * A letter said in Arabic or Latin, then two or more digits said one by one (as numerals or words),
 * become one written code: «يو صفر 2 1 4» → "U-0214". Only voice-note transcripts are rewritten, and the
 * number check on voice-note numbers still applies, so the reply confirms the code with the customer.
 */
const LETTERS: Record<string, string> = {
    // Letter names that are not everyday Arabic words («في», «ال», «ان» are left out on purpose).
    'يو': 'U', 'ايه': 'A', 'إيه': 'A', 'بي': 'B', 'سي': 'C', 'دي': 'D', 'إف': 'F', 'جي': 'G', 'اتش': 'H', 'إتش': 'H',
    'كيه': 'K', 'تي': 'T', 'اكس': 'X', 'إكس': 'X', 'زد': 'Z', 'واي': 'Y',
};
const DIGITS: Record<string, string> = {
    'صفر': '0', 'واحد': '1', 'وحده': '1', 'اثنين': '2', 'إثنين': '2', 'اثنان': '2', 'اتنين': '2', 'ثلاثه': '3', 'ثلاثة': '3', 'ثلاث': '3',
    'اربعه': '4', 'أربعة': '4', 'اربعة': '4', 'أربعه': '4', 'اربع': '4', 'أربع': '4', 'خمسه': '5', 'خمسة': '5', 'خمس': '5', 'سته': '6', 'ستة': '6', 'ست': '6',
    'سبعه': '7', 'سبعة': '7', 'سبع': '7', 'ثمانيه': '8', 'ثمانية': '8', 'ثمان': '8', 'تسعه': '9', 'تسعة': '9', 'تسع': '9',
};
const toWestern = (s: string) => s.replace(/[٠-٩]/g, d => String(d.charCodeAt(0) - 0x0660)).replace(/[۰-۹]/g, d => String(d.charCodeAt(0) - 0x06F0));
// A digit word may carry the Arabic «و» (and): «وأربعة».
const digitOf = (w: string): string | null => /^\d$/.test(w) ? w : DIGITS[w] ?? (w.startsWith('و') ? DIGITS[w.slice(1)] ?? null : null);

/** A chat's messages as the model reads them: unit codes read aloud in a customer's voice note are written as codes. */
export const readableMessages = <M extends { role: string; text: string; voice?: boolean | null }>(messages: M[]): M[] =>
    messages.map(m => (m.role === 'customer' && m.voice ? { ...m, text: writeSpokenUnitCodes(m.text) } : m));

export function writeSpokenUnitCodes(text: string): string {
    const tokens = toWestern(text).split(/(\s+|[-،,.؟?!])/);
    const out: string[] = [];
    for (let i = 0; i < tokens.length; i++) {
        const word = tokens[i]!;
        const letter = LETTERS[word] ?? (/^[A-Za-z]$/.test(word) ? word.toUpperCase() : null);
        if (letter) {
            // Collect the digits said one by one after the letter (spaces and hyphens between them).
            let j = i + 1; const digits: string[] = []; let end = i;
            while (j < tokens.length) {
                const t = tokens[j]!;
                if (/^\s+$|^-$/.test(t) || t === '') { j++; continue; }
                // Digits said one at a time: "2 1 4" or «اثنين واحد أربعة», never a whole number like 12.
                // A unit number said as one 4-digit number right after «يو» / U («يو ٠٢١٧») is a code too (U only:
                // «تي 1500 متر» stays as it is).
                const d = digitOf(t) ?? (digits.length === 0 && letter === 'U' && /^\d{4}$/.test(t) ? t : null);
                if (d === null) break;
                digits.push(d); end = j; j++;
            }
            const code = digits.join('');
            if (code.length >= 2 && code.length <= 6) { out.push(`${letter}-${code}`); i = end; continue; }
        }
        out.push(word);
    }
    return out.join('');
}
