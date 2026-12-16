/**
 * The files a payment account paper may be: PDF, PNG, JPEG or WEBP (the provider refuses anything else; our sandbox run
 * of 16 Dec 2026 saw a text file refused), up to 3 MB (the bucket's own limit too). 3 MB, because the file travels as
 * base64 inside a JSON body and the app's server refuses any body over 4,500,000 bytes (server/app.ts MAX_BODY_BYTES):
 * 3 MiB becomes 4,194,304 base64 characters, which leaves room for the details and the JSON around them. The browser checks the name and the
 * type it reports; the server checks the file's first bytes, which a renamed file cannot fake.
 */
export type PaperMime = 'application/pdf' | 'image/png' | 'image/jpeg' | 'image/webp';
export const PAPER_MIMES: readonly PaperMime[] = ['application/pdf', 'image/png', 'image/jpeg', 'image/webp'];
export const PAPER_MAX_BYTES = 3 * 1024 * 1024;
/** The app server's own body limit (server/app.ts MAX_BODY_BYTES); a test holds the two equal. */
export const SERVER_MAX_BODY_BYTES = 4_500_000;
export const PAPER_ACCEPT = '.pdf,.png,.jpg,.jpeg,.webp,application/pdf,image/png,image/jpeg,image/webp';
const EXTENSION: Record<PaperMime, 'pdf' | 'png' | 'jpg' | 'webp'> = { 'application/pdf': 'pdf', 'image/png': 'png', 'image/jpeg': 'jpg', 'image/webp': 'webp' };

export type FileProblem = 'type' | 'size' | 'empty';

function mimeFromName(name: string): PaperMime | null {
  const ext = /\.([a-z0-9]+)$/i.exec(name)?.[1]?.toLowerCase();
  if (ext === 'pdf') return 'application/pdf';
  if (ext === 'png') return 'image/png';
  if (ext === 'jpg' || ext === 'jpeg') return 'image/jpeg';
  if (ext === 'webp') return 'image/webp';
  return null;
}

/** The browser's check, before anything is sent: the type from the name and the reported type, and the size. */
export function checkPaperFile(file: { name: string; type: string; size: number }): { ok: true; mime: PaperMime } | { ok: false; problem: FileProblem } {
  if (!file.size) return { ok: false, problem: 'empty' };
  const byName = mimeFromName(file.name);
  const reported = (PAPER_MIMES as readonly string[]).includes(file.type) ? (file.type as PaperMime) : null;
  if (!byName || (file.type && !reported) || (reported && reported !== byName)) return { ok: false, problem: 'type' };
  if (file.size > PAPER_MAX_BYTES) return { ok: false, problem: 'size' };
  return { ok: true, mime: byName };
}

/** The server's check: what the first bytes say the file is (PDF, PNG, JPEG or WEBP), or null. */
export function sniffPaperMime(bytes: Uint8Array): PaperMime | null {
  const at = (i: number) => bytes[i];
  if (bytes.length >= 5 && at(0) === 0x25 && at(1) === 0x50 && at(2) === 0x44 && at(3) === 0x46 && at(4) === 0x2d) return 'application/pdf';
  if (bytes.length >= 8 && at(0) === 0x89 && at(1) === 0x50 && at(2) === 0x4e && at(3) === 0x47 && at(4) === 0x0d && at(5) === 0x0a && at(6) === 0x1a && at(7) === 0x0a) return 'image/png';
  if (bytes.length >= 3 && at(0) === 0xff && at(1) === 0xd8 && at(2) === 0xff) return 'image/jpeg';
  if (bytes.length >= 12 && at(0) === 0x52 && at(1) === 0x49 && at(2) === 0x46 && at(3) === 0x46
    && at(8) === 0x57 && at(9) === 0x45 && at(10) === 0x42 && at(11) === 0x50) return 'image/webp';
  return null;
}

export function paperExtension(mime: PaperMime): 'pdf' | 'png' | 'jpg' | 'webp' {
  return EXTENSION[mime];
}

export function fileProblemWords(problem: FileProblem, language: 'ar' | 'en'): string {
  if (problem === 'size') return language === 'ar' ? 'الملف أكبر من 3 ميجابايت. صغّره أو صوّر الورقة من جديد.' : 'The file is larger than 3 MB. Make it smaller or photograph the paper again.';
  if (problem === 'empty') return language === 'ar' ? 'الملف فارغ. اختر الملف من جديد.' : 'The file is empty. Choose it again.';
  return language === 'ar' ? 'يُقبل ملف PDF أو صورة PNG أو JPEG أو WEBP فقط.' : 'Only a PDF, PNG, JPEG or WEBP file is accepted.';
}
