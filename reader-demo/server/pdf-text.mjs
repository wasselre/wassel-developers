// The PDF's own text per page, for the checker, and the number of pages. node pdf-text.mjs <reader folder> <pdf> → JSON [text of page 1, ..]
import path from 'node:path'; import { pathToFileURL } from 'node:url';
const [reader, pdf] = process.argv.slice(2); process.env.SET_FILES ??= path.dirname(pdf); const log = console.log; console.log = () => {};
const d = await (await import(pathToFileURL(path.join(reader, 'project/pdf.mjs')).href)).openPdf(pdf), out = [];
for (let i = 1; i <= d.numPages; i++) out.push((await (await d.getPage(i)).getTextContent()).items.map((t) => (t.str ?? '') + (t.hasEOL ? '\n' : ' ')).join(''));
log(JSON.stringify(out)); process.exit(0);
