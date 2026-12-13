"""
Builds the app's Tajawal with the official Saudi riyal symbol in it (owner decision, 13 December 2026).

The text keeps its letters, "SAR" / «ر.س», and the font draws the symbol in their place in two cases only:

1. Beside an amount the app wrote, where the shared helpers in src/components/ui/standard/format.ts leave a sign people do
   not type: "SAR" with a no-break space after it, and «ر.س» with the invisible Arabic letter mark (U+061C) after it. The
   mark is an Arabic letter to the browser, so it always stays in one piece with the letters; a space before them does
   not. Safari takes the mark away before the font's rules run, so there the no-break space before «ر.س» tells it instead,
   unless an Arabic letter follows. It is on by itself (feature `liga`).
2. As a unit of the app's own. This is off until a stylesheet asks (src/components/ui/standard/tokens.css): labels and
   column headers draw it for a unit in brackets, «المتأخر (ر.س)» (feature `ss01`), and the class `riyal-unit` for a unit
   standing alone, such as the one inside an amount box (feature `ss02`).

Everything else stays letters: a currency's name or code, company text, messages and notes people type. So copying, screen
readers, messages, exports and any other font show "SAR" / «ر.س», never an empty box.

The shape is the Saudi Central Bank's own file, only scaled to the height of the digits. Tajawal is under the SIL Open Font
License 1.1 (public/brand/fonts/Tajawal-OFL.txt), which allows a changed copy under the same licence.

  uv run --with fonttools --with brotli python scripts/fonts/make_riyal_font.py
"""
import re
from pathlib import Path
from fontTools.misc.transform import Transform
from fontTools.otlLib.builder import ChainContextSubstBuilder, ChainContextualRule, LigatureSubstBuilder
from fontTools.pens.boundsPen import BoundsPen
from fontTools.pens.cu2quPen import Cu2QuPen
from fontTools.pens.transformPen import TransformPen
from fontTools.pens.ttGlyphPen import TTGlyphPen
from fontTools.svgLib.path import parse_path
from fontTools.ttLib import TTFont
from fontTools.ttLib.tables import otTables as ot

ROOT = Path(__file__).resolve().parents[2]
FONTS = ROOT / 'public/brand/fonts'
SVG = (ROOT / 'scripts/fonts/saudi-riyal-symbol.svg').read_text(encoding='utf8')
WIDTH, HEIGHT = 1124.14, 1256.39  # the bank's view box

for weight in ('Medium', 'Bold'):
    font = TTFont(FONTS / f'Tajawal-{weight}.woff2')
    cmap, glyphs = font.getBestCmap(), font.getGlyphSet()
    box = BoundsPen(glyphs); glyphs[cmap[ord('1')]].draw(box)
    top = box.bounds[3]; scale = top / HEIGHT; side = 20
    pen = TTGlyphPen(None)
    to = TransformPen(Cu2QuPen(pen, 0.4, reverse_direction=True), Transform(scale, 0, 0, -scale, side, top))
    for d in re.findall(r' d="([^"]+)"', SVG): parse_path(d, to)
    font.setGlyphOrder([*font.getGlyphOrder(), 'riyal'])
    font['glyf'].glyphs['riyal'] = pen.glyph(); font['glyf'].glyphOrder = font.getGlyphOrder()
    font['glyf']['riyal'].recalcBounds(font['glyf'])
    font['hmtx']['riyal'] = (round(WIDTH * scale + 2 * side), font['glyf']['riyal'].xMin)
    font['maxp'].numGlyphs = len(font.getGlyphOrder())
    if 'GDEF' in font and font['GDEF'].table.GlyphClassDef: font['GDEF'].table.GlyphClassDef.classDefs['riyal'] = 1
    for table in font['cmap'].tables:
        if table.isUnicode(): table.cmap[0x20C1] = 'riyal'

    # The no-break space gets a glyph of its own (the same empty space), so it can be told from a typed one; the letter
    # mark gets one without width.
    font.setGlyphOrder([*font.getGlyphOrder(), 'uni00A0', 'uni061C']); font['glyf'].glyphs['uni061C'] = TTGlyphPen(None).glyph(); font['hmtx']['uni061C'] = (0, 0); font['glyf'].glyphs['uni00A0'] = TTGlyphPen(None).glyph(); font['glyf'].glyphOrder = font.getGlyphOrder()
    font['hmtx']['uni00A0'] = font['hmtx'][cmap[0x20]]; font['maxp'].numGlyphs = len(font.getGlyphOrder())
    for table in font['cmap'].tables:
        if table.isUnicode(): table.cmap.update({0xA0: 'uni00A0', 0x61C: 'uni061C'})

    latin = {g for c, g in cmap.items() if chr(c).isalpha() and c < 0x250} | {cmap[ord('-')], cmap[ord('_')]}
    # Joined Arabic forms are their own glyphs, so the plain ones match only when a letter stands alone.
    arabic = {g for g in font.getGlyphOrder() if re.match(r'uni0(6[2-4]|67|68|69|6A|6B|6C|6D)', g)}
    sar, rs = [[cmap[ord(c)]] for c in 'SAR'], [[cmap[c]] for c in (0x631, 0x2E, 0x633)]
    gsub = font['GSUB'].table
    ligature = LigatureSubstBuilder(font, None)
    ligature.ligatures = {('S', 'A', 'R'): 'riyal', tuple(g[0] for g in rs): 'riyal'}
    ligature.lookup_index = len(gsub.LookupList.Lookup)
    def rules(*pairs):
        chain = ChainContextSubstBuilder(font, None)
        for before, word, after, apply in pairs:
            chain.rules.append(ChainContextualRule(before, word, after, [[ligature], None, None] if apply else [None] * 3))
        return chain
    joined = [['uni00A0']]
    beside = rules(([sorted(latin)], sar, [], False), ([], sar, joined, True), ([sorted(arabic)], rs, [], False), ([], rs, [['uni061C']], True),
                   (joined, rs, [sorted(arabic)], False), (joined, rs, [], True))
    unit = rules(([sorted(latin)], sar, [], False), ([], sar, [sorted(latin)], False), ([], sar, [], True),
                 ([sorted(arabic)], rs, [], False), ([], rs, [sorted(arabic)], False), ([], rs, [], True))
    # Inside Arabic the opening bracket is drawn by the mirrored glyph, «)».
    open_, mirrored = [cmap[ord('(')]], [cmap[ord('(')], cmap[ord(')')]]
    bracket = rules(([open_], sar, [sorted(latin)], False), ([open_], sar, [], True),
                    ([mirrored], rs, [sorted(arabic)], False), ([mirrored], rs, [], True))
    first = len(gsub.LookupList.Lookup)
    gsub.LookupList.Lookup += [ligature.build(), beside.build(), bracket.build(), unit.build()]
    gsub.LookupList.LookupCount = len(gsub.LookupList.Lookup)
    records = gsub.FeatureList.FeatureRecord
    for feature in {id(r.Feature): r.Feature for r in records if r.FeatureTag == 'liga'}.values():
        feature.LookupListIndex = sorted({*feature.LookupListIndex, first + 1}); feature.LookupCount = len(feature.LookupListIndex)
    for tag, lookup in (('ss01', first + 2), ('ss02', first + 3)):
        record = ot.FeatureRecord(); record.FeatureTag = tag; record.Feature = ot.Feature(); record.Feature.FeatureParams = None
        record.Feature.LookupListIndex = [lookup]; record.Feature.LookupCount = 1
        records.append(record)
    gsub.FeatureList.FeatureCount = len(records)
    for script in gsub.ScriptList.ScriptRecord:
        for system in [script.Script.DefaultLangSys, *[r.LangSys for r in script.Script.LangSysRecord]]:
            if system: system.FeatureIndex += [len(records) - 2, len(records) - 1]; system.FeatureCount = len(system.FeatureIndex)
    name = f'Wassel Tajawal {weight}'
    for record in font['name'].names:
        if record.nameID in (1, 3, 4, 16): record.string = name
        if record.nameID == 6: record.string = name.replace(' ', '')
    font.flavor = 'woff2'; font.save(FONTS / f'WasselTajawal-{weight}.woff2')
    print(weight, 'symbol height', top, 'width', font['hmtx']['riyal'][0])
