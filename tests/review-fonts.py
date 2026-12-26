"""Synthetic font transport fixture, not a manuscript-accuracy test."""
import hashlib
import json
import pathlib
import sys
import zipfile

from fontTools.fontBuilder import FontBuilder
from fontTools.pens.t2CharStringPen import T2CharStringPen

root = pathlib.Path(sys.argv[1])
bundles, decisions, codes = {}, {}, []
for n in (1, 2):
    name, code = 'source' + str(n), 'gwz:sha256:' + str(n) * 64
    alias = name + ':g1'
    codes.append(code)
    font = FontBuilder(1000, isTTF=False)
    font.setupGlyphOrder(['.notdef', 'source', 'space'])
    font.setupCharacterMap({0x20: 'space', 0xE000: 'source'})
    font.setupHorizontalMetrics({'.notdef': (1000, 0), 'source': (1000, 0), 'space': (250, 0)})
    font.setupHorizontalHeader(ascent=880, descent=-120)
    font.setupNameTable({'familyName': name, 'styleName': 'Regular', 'psName': name})
    font.setupOS2(sTypoAscender=880, sTypoDescender=-120, usWinAscent=1000, usWinDescent=200)
    font.setupPost()
    pen = T2CharStringPen(1000, None)
    pen.moveTo((100, 0))
    pen.lineTo((100, 800))
    pen.lineTo((300 * n, 800))
    pen.closePath()
    empty = T2CharStringPen(250, None).getCharString()
    font.setupCFF(name, {'FullName': name, 'FamilyName': name, 'Weight': 'Regular'},
                  {'.notdef': empty, 'source': pen.getCharString(), 'space': empty}, {})
    face = root / (name + '.otf')
    font.save(face)
    mapping = {'schema': 'guwenzi.font-map.v1', 'font_sha256': hashlib.sha256(face.read_bytes()).hexdigest(),
               'glyphs': [{'code': code, 'codepoint': 0xE000, 'glyph_name': 'source'}]}
    catalog = (r'\OpenGlyphDeclareFont{' + name + '}{' + face.name + '}\n'
               + r'\OpenGlyphDeclare{' + alias + '}{' + name + '}{E000}\n')
    bundle = root / (name + '.zip')
    with zipfile.ZipFile(bundle, 'w') as archive:
        archive.write(face, face.name)
        archive.writestr('mapping.json', json.dumps(mapping))
        archive.writestr('catalog.tex', catalog)
    asset = 'asset:' + hashlib.sha256(bundle.read_bytes()).hexdigest()
    bundles[asset] = str(bundle)
    decisions[str(n)] = {'new_glyph': {'code': code, 'print_font': {'status': 'ready',
        'bundle_asset': {'asset_id': asset}, 'latex_aliases': [{'code': code, 'alias': alias}],
        'raster_tracing_used': True}}}
text = ''.join('⟦' + code + '⟧' for code in [*codes, codes[0]])
print(json.dumps({'bundles': bundles, 'codes': codes, 'review': {
    'schema': 'openglyph.ocr-review.v1', 'text': text, 'text_origin': 'user_revision',
    'result': {'text': 'original machine draft', 'complete': True}, 'decisions': decisions}}))
