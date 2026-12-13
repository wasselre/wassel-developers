"""
Builds the app's Tajawal with the official Saudi riyal symbol in it (owner decision, 13 December 2026).

The symbol is drawn wherever the app writes the currency beside a value: "SAR" or «ر.س» as a word of its own becomes the
symbol. The text itself keeps its letters, so copying, screen readers, messages, exports and any other font show
"SAR" / «ر.س», never an empty box. A capital word that only contains the letters (SARAH, NECESSARY) is left alone.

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

    latin = {g for c, g in cmap.items() if chr(c).isalpha() and c < 0x250} | {cmap[ord('-')], cmap[ord('_')]}
    # Joined Arabic forms are their own glyphs, so the plain ones match only when a letter stands alone.
    arabic = {g for g in font.getGlyphOrder() if re.match(r'uni0(6[2-4]|67|68|69|6A|6B|6C|6D)', g)}
    sar, rs = [[cmap[ord(c)]] for c in 'SAR'], [[cmap[c]] for c in (0x631, 0x2E, 0x633)]
    gsub = font['GSUB'].table
    ligature = LigatureSubstBuilder(font, None)
    ligature.ligatures = {('S', 'A', 'R'): 'riyal', tuple(g[0] for g in rs): 'riyal'}
    ligature.lookup_index = len(gsub.LookupList.Lookup)
    words = ChainContextSubstBuilder(font, None)
    for word, letters in ((sar, sorted(latin)), (rs, sorted(arabic))):
        words.rules.append(ChainContextualRule([letters], word, [], [None] * 3))
        words.rules.append(ChainContextualRule([], word, [letters], [None] * 3))
        words.rules.append(ChainContextualRule([], word, [], [[ligature], None, None]))
    for lookup in (ligature.build(), words.build()):
        # The other lookups are extension ones; a mixed list is allowed.
        gsub.LookupList.Lookup.append(lookup)
    gsub.LookupList.LookupCount = len(gsub.LookupList.Lookup)
    index, seen = gsub.LookupList.LookupCount - 1, set()
    for record in gsub.FeatureList.FeatureRecord:
        if record.FeatureTag == 'liga' and id(record.Feature) not in seen:
            seen.add(id(record.Feature)); record.Feature.LookupListIndex = sorted({*record.Feature.LookupListIndex, index})
            record.Feature.LookupCount = len(record.Feature.LookupListIndex)
    name = f'Wassel Tajawal {weight}'
    for record in font['name'].names:
        if record.nameID in (1, 3, 4, 16): record.string = name
        if record.nameID == 6: record.string = name.replace(' ', '')
    font.flavor = 'woff2'; font.save(FONTS / f'WasselTajawal-{weight}.woff2')
    print(weight, 'symbol height', top, 'width', font['hmtx']['riyal'][0])
