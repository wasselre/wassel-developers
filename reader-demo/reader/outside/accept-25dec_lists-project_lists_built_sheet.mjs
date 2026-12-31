// ../../learning-20dec/code-main/src/lib/reader/rules.ts
function latinDigits(text) {
  return text.replace(/[\u0660-\u0669]/g, (d) => String(d.charCodeAt(0) - 1632)).replace(/[\u06f0-\u06f9]/g, (d) => String(d.charCodeAt(0) - 1776)).replace(/\u066b/g, ".").replace(/\u066c/g, ",");
}
var FLOOR_TOKENS = {
  "\u0627\u0644\u0623\u0631\u0636\u064A": "G",
  "\u0627\u0644\u0627\u0631\u0636\u064A": "G",
  ground: "G",
  "\u0627\u0644\u0645\u064A\u0632\u0627\u0646\u064A\u0646": "M",
  "\u0645\u064A\u0632\u0627\u0646\u064A\u0646": "M",
  "\u0627\u0644\u0645\u0644\u062D\u0642": "R",
  "\u0645\u0644\u062D\u0642": "R",
  roof: "R",
  "\u0627\u0644\u0633\u0637\u062D": "R",
  "\u0642\u0628\u0648": "B",
  "\u0627\u0644\u0642\u0628\u0648": "B",
  basement: "B",
  "\u0627\u0644\u0623\u0648\u0644": "1",
  "\u0627\u0644\u0627\u0648\u0644": "1",
  first: "1",
  "\u0627\u0644\u062B\u0627\u0646\u064A": "2",
  second: "2",
  "\u0627\u0644\u062B\u0627\u0644\u062B": "3",
  third: "3",
  "\u0627\u0644\u0631\u0627\u0628\u0639": "4",
  fourth: "4",
  "\u0627\u0644\u062E\u0627\u0645\u0633": "5",
  fifth: "5",
  "\u0627\u0644\u0633\u0627\u062F\u0633": "6",
  sixth: "6",
  "\u0627\u0644\u0633\u0627\u0628\u0639": "7",
  seventh: "7",
  "\u0627\u0644\u062B\u0627\u0645\u0646": "8",
  eighth: "8",
  "\u0627\u0644\u062A\u0627\u0633\u0639": "9",
  ninth: "9",
  "\u0627\u0644\u0639\u0627\u0634\u0631": "10",
  tenth: "10",
  // The bare words the reader core and the app itself use: «ارضي», «اول», «ثاني», «الروف» (release review RV-7).
  "\u0627\u0631\u0636\u064A": "G",
  "\u0623\u0631\u0636\u064A": "G",
  "\u0627\u0648\u0644": "1",
  "\u0623\u0648\u0644": "1",
  "\u062B\u0627\u0646\u064A": "2",
  "\u062B\u0627\u0644\u062B": "3",
  "\u0631\u0627\u0628\u0639": "4",
  "\u062E\u0627\u0645\u0633": "5",
  "\u0633\u0627\u062F\u0633": "6",
  "\u0633\u0627\u0628\u0639": "7",
  "\u062B\u0627\u0645\u0646": "8",
  "\u062A\u0627\u0633\u0639": "9",
  "\u0639\u0627\u0634\u0631": "10",
  "\u0627\u0644\u0631\u0648\u0641": "R",
  "\u0631\u0648\u0641": "R",
  "\u0633\u0637\u062D": "R",
  // "The top floor": its number is the building's highest floor, worked out from the other units (CEO, 16 Dec; a long price list).
  "\u0627\u0644\u0623\u062E\u064A\u0631": "T",
  "\u0627\u0644\u0627\u062E\u064A\u0631": "T",
  "\u0623\u062E\u064A\u0631": "T",
  "\u0627\u062E\u064A\u0631": "T",
  "\u0627\u0644\u0623\u062E\u064A\u0631\u0629": "T",
  "\u0627\u0644\u0627\u062E\u064A\u0631\u0629": "T",
  top: "T",
  "top floor": "T",
  last: "T",
  "last floor": "T"
};
var ORDINAL_UNITS = ["\u062D\u0627\u062F\u064A", "\u062B\u0627\u0646\u064A", "\u062B\u0627\u0644\u062B", "\u0631\u0627\u0628\u0639", "\u062E\u0627\u0645\u0633", "\u0633\u0627\u062F\u0633", "\u0633\u0627\u0628\u0639", "\u062B\u0627\u0645\u0646", "\u062A\u0627\u0633\u0639"];
ORDINAL_UNITS.forEach((u, i) => {
  for (const form of [`${u} \u0639\u0634\u0631`, `\u0627\u0644${u} \u0639\u0634\u0631`]) FLOOR_TOKENS[form] = String(11 + i);
  if (i < 3) for (const form of [`${u} \u0648\u0639\u0634\u0631\u0648\u0646`, `\u0627\u0644${u} \u0648\u0627\u0644\u0639\u0634\u0631\u0648\u0646`, `\u0627\u0644${u} \u0648\u0627\u0644\u0639\u0634\u0631\u064A\u0646`]) FLOOR_TOKENS[form] = String(21 + i);
});
for (const form of ["\u0639\u0634\u0631\u0648\u0646", "\u0627\u0644\u0639\u0634\u0631\u0648\u0646", "\u0627\u0644\u0639\u0634\u0631\u064A\u0646"]) FLOOR_TOKENS[form] = "20";
var EN_ORDINALS = [
  "first",
  "second",
  "third",
  "fourth",
  "fifth",
  "sixth",
  "seventh",
  "eighth",
  "ninth",
  "tenth",
  "eleventh",
  "twelfth",
  "thirteenth",
  "fourteenth",
  "fifteenth",
  "sixteenth",
  "seventeenth",
  "eighteenth",
  "nineteenth",
  "twentieth"
];
EN_ORDINALS.forEach((w, i) => {
  FLOOR_TOKENS[w] = String(i + 1);
});
Object.assign(FLOOR_TOKENS, { g: "G", gf: "G", "g/f": "G", "upper ground": "G", "lower ground": "B", lg: "B", mezzanine: "M", mezz: "M", "roof top": "R", rooftop: "R", penthouse: "T" });

// ../../learning-20dec/code-main/src/lib/reader/sheet.ts
var SQFT = 10.7639;
var TOTAL_WORDS = /^(?:الإجمالي|الاجمالي|المجموع|إجمالي|اجمالي|total|totals|sum|grand total)(?=\s|$|[:：])/i;
function sheetPreview(fileName, sheets) {
  const parts = [`File: ${fileName}`];
  for (const [name, rows] of Object.entries(sheets)) {
    const pick = rows.length <= 18 ? rows.map((r, i) => [i, r]) : [...rows.slice(0, 12).map((r, i) => [i, r]), ...rows.slice(-4).map((r, i) => [rows.length - 4 + i, r])];
    parts.push(`Sheet "${name}" (${rows.length} rows)
${pick.map(([i, r]) => `${i}: ${r.map((c, j) => `[${j}] ${c}`).join(" | ")}`).join("\n")}`);
    const width = Math.max(0, ...rows.map((r) => r.length));
    const short = [];
    for (let c = 0; c < width; c++) {
      const values = [...new Set(rows.slice(1).map((r) => (r[c] ?? "").trim()).filter(Boolean))];
      if (values.length > 0 && values.length <= 12 && values.every((v) => v.length <= 24)) short.push(`[${c}] ${values.join(" | ")}`);
    }
    if (short.length) parts.push(`Distinct values of short columns in "${name}":
${short.join("\n")}`);
  }
  return parts.join("\n\n");
}
function cellNumber(v) {
  const s = latinDigits(String(v ?? "")).replace(/[^\d.\-]/g, "");
  if (!s || s === "." || s === "-") return null;
  const n = Number(s);
  return Number.isFinite(n) ? n : null;
}
function sheetRows(fileName, sheets, m) {
  const sheetName = sheets[m.sheet] ? m.sheet : Object.keys(sheets)[0];
  const rows = sheets[sheetName] ?? [];
  const status = new Map(m.status_values.map((s) => [s.printed.trim(), s.meaning]));
  const last = {};
  const out = [];
  rows.slice(m.header_row + 1).forEach((row, i) => {
    const rowNumber = m.header_row + 2 + i;
    const cell = (c) => {
      if (c === null) return "";
      let v = (row[c] ?? "").trim();
      if (!v && m.carry_down.includes(c)) v = last[c] ?? "";
      else if (v) last[c] = v;
      return v;
    };
    const code = latinDigits(cell(m.columns.unit_code)).trim();
    const area = cellNumber(cell(m.columns.area));
    const beforeTax = cellNumber(cell(m.columns.price_before_tax));
    const withTax = cellNumber(cell(m.columns.price_with_tax));
    const bedrooms = cellNumber(cell(m.columns.bedrooms));
    const firstText = row.map((c) => String(c ?? "").trim()).find((c) => c && !/^[\d.,\s]+$/.test(c)) ?? "";
    if (TOTAL_WORDS.test(code) || TOTAL_WORDS.test(firstText) || area === null && beforeTax === null && withTax === null && bedrooms === null) return;
    const printedStatus = cell(m.columns.status);
    const meaning = printedStatus ? status.get(printedStatus) ?? "unknown" : null;
    const values = {
      code: code || null,
      building: cell(m.columns.building) || null,
      floor: cell(m.columns.floor) || null,
      model: cell(m.columns.unit_model) || null,
      kind: cell(m.columns.unit_kind) || null,
      bedrooms,
      bathrooms: cellNumber(cell(m.columns.bathrooms)),
      area: area === null ? null : m.area_unit === "sqft" ? Math.round(area / SQFT * 100) / 100 : area,
      priceBeforeTax: beforeTax,
      priceWithTax: withTax,
      status: meaning === "unknown" ? null : meaning
    };
    const printed = row.filter(Boolean).join(" | ");
    const source = { fileName, page: rowNumber, sheet: sheetName, box: null, approximate: false, printed, route: "sheet" };
    out.push({
      key: `sheet:${fileName}:${sheetName}:${rowNumber}`,
      values,
      calculated: m.area_unit === "sqft" && area !== null ? ["area"] : [],
      sources: { row: source },
      notes: m.area_unit === "sqft" && area !== null ? ["area_converted_from_sqft"] : [],
      flags: meaning === "unknown" ? ["status_word_unknown"] : [],
      unitId: null,
      ambiguousMatch: false,
      changes: {},
      include: true,
      edits: {}
    });
  });
  return out;
}
export {
  cellNumber,
  sheetPreview,
  sheetRows
};
