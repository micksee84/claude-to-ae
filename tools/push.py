#!/usr/bin/env python3
"""Metafora push: turn After Effects edits into design-source edits.

  python3 tools/push.py diff  <baseline.json> <current.json>                 -> changes JSON on stdout
  python3 tools/push.py patch <design.html> <changes.json|-> [--out out.html] -> patched HTML + report
  python3 tools/push.py apply <baseline.json> <current.json> <design.html> [--out out.html]

baseline.json is written by the AE sync (<comp>.baseline.json). current.json comes from a
syncDesign command with args {"mode":"snapshot","compName":..,"outPath":..}.
Animated properties (keyframes or expressions) are never pushed.
"""
import json, re, sys, html as htmllib

EPS = 0.5


def element_of(layer_id):
    return re.sub(r'(#[^#]*|\.t\d+)$', '', layer_id)


def diff(base, cur):
    changes, skipped = [], []
    bl = base['layers']
    # which elements have a box layer (shape / solid / media)
    has_box = {}
    for lid, o in bl.items():
        if o['kind'] != 'text':
            has_box[element_of(lid)] = True
    for lid, c in cur['layers'].items():
        b = bl.get(lid)
        if not b:
            skipped.append({'id': lid, 'why': 'new layer in After Effects (not in the last sync)'})
            continue
        anim = set(b.get('animated', [])) | set(c.get('animated', []))
        el = element_of(lid)
        props = {}
        def note(p):
            skipped.append({'id': lid, 'why': p + ' is animated, not pushed'})
        dx, dy = c['pos'][0] - b['pos'][0], c['pos'][1] - b['pos'][1]
        if abs(dx) > EPS or abs(dy) > EPS:
            if 'position' in anim: note('position')
            else: props['move'] = [round(dx, 2), round(dy, 2)]
        if 'size' in b and 'size' in c:
            dw, dh = c['size'][0] - b['size'][0], c['size'][1] - b['size'][1]
            if abs(dw) > EPS or abs(dh) > EPS:
                if 'scale' in anim: note('scale')
                else: props['size'] = [c['size'][0], c['size'][1]]; props['dsize'] = [round(dw, 2), round(dh, 2)]
        if abs(c['rotation'] - b['rotation']) > 0.05:
            if 'rotation' in anim: note('rotation')
            else: props['rotate'] = round(c['rotation'] - b['rotation'], 2)
        if abs(c['opacity'] - b['opacity']) > 0.5:
            if 'opacity' in anim: note('opacity')
            else: props['opacity'] = round(c['opacity'] / 100.0, 3)
        if c.get('fill') and c.get('fill') != b.get('fill') and c['kind'] != 'solid':
            props['fill'] = c['fill']
        if c['kind'] == 'text':
            if c.get('text') != b.get('text'): props['text'] = c['text'].replace('\r', ' ').replace('\n', ' ')
            if c.get('fontSize') != b.get('fontSize'): props['fontSize'] = c['fontSize']
        if props:
            role = 'text' if c['kind'] == 'text' else 'box'
            changes.append({'id': lid, 'element': el, 'role': role, 'hasBox': bool(has_box.get(el)), 'props': props})
    return {'changes': changes, 'skipped': skipped}


# ---- HTML patching ---------------------------------------------------------------------------
def parse_style(s):
    d = {}
    for part in s.split(';'):
        if ':' in part:
            k, v = part.split(':', 1)
            d[k.strip()] = v.strip()
    return d


def build_style(d):
    return ';'.join('%s:%s' % (k, v) for k, v in d.items())


def num(v):
    m = re.search(r'-?\d+(\.\d+)?', v or '')
    return float(m.group()) if m else 0.0


def fmt(x):
    x = round(x, 2)
    return str(int(x)) if x == int(x) else str(x)


def set_props(start_tag, props):
    m = re.search(r'\bstyle="([^"]*)"', start_tag)
    st = parse_style(m.group(1)) if m else {}
    for k, v in props.items():
        if k == 'translate':   # accumulate with an existing offset
            old = st.get('translate', '0px 0px').replace('px', '').split()
            ox = float(old[0]) if old else 0.0
            oy = float(old[1]) if len(old) > 1 else 0.0
            st['translate'] = '%spx %spx' % (fmt(ox + v[0]), fmt(oy + v[1]))
        elif k == 'rotate':
            st['rotate'] = '%sdeg' % fmt(num(st.get('rotate')) + v)
        else:
            st[k] = v
    new = 'style="%s"' % build_style(st)
    if m:
        return start_tag[:m.start()] + new + start_tag[m.end():]
    return re.sub(r'^(<[a-zA-Z][\w-]*)', lambda mm: mm.group(1) + ' ' + new, start_tag, count=1)


def patch(html, changes):
    report = {'applied': [], 'skipped': []}
    by_el = {}
    for ch in changes['changes']:
        by_el.setdefault(ch['element'], []).append(ch)
    for el, chs in by_el.items():
        tag_re = re.compile(r'<(?P<tag>[a-zA-Z][\w-]*)\b[^>]*?\bdata-layer="%s"[^>]*>' % re.escape(htmllib.escape(el, quote=True)))
        m = tag_re.search(html)
        if not m:
            report['skipped'].append({'element': el, 'why': 'no element with data-layer="%s" in the design' % el})
            continue
        css, text_edit = {}, None
        box = [c for c in chs if c['role'] == 'box']
        txt = [c for c in chs if c['role'] == 'text']
        dxy = [0.0, 0.0]
        sources = box + [c for c in txt if not c['hasBox']]   # a text-only move applies to the element only when it has no box layer
        for c in sources:
            p = c['props']
            if 'move' in p: dxy = [dxy[0] + p['move'][0], dxy[1] + p['move'][1]]
            if 'size' in p:
                css['width'] = fmt(p['size'][0]) + 'px'; css['height'] = fmt(p['size'][1]) + 'px'
                dxy = [dxy[0] - p['dsize'][0] / 2, dxy[1] - p['dsize'][1] / 2]
            if 'rotate' in p: css['rotate'] = p['rotate']
            if 'opacity' in p: css['opacity'] = fmt(p['opacity'])
        for c in box:
            if 'fill' in c['props']: css['background-color'] = c['props']['fill']
        for c in txt:
            p = c['props']
            if 'fill' in p: css['color'] = p['fill']
            if 'fontSize' in p: css['font-size'] = fmt(p['fontSize']) + 'px'
            if 'text' in p: text_edit = p['text']
        if abs(dxy[0]) > 0.005 or abs(dxy[1]) > 0.005: css['translate'] = dxy
        start = m.group(0)
        if css:
            html = html[:m.start()] + set_props(start, css) + html[m.end():]
        if text_edit is not None:
            m2 = tag_re.search(html)
            end = html.find('</%s>' % m2.group('tag'), m2.end())
            inner = html[m2.end():end] if end != -1 else None
            if inner is not None and '<' not in inner:
                html = html[:m2.end()] + htmllib.escape(text_edit, quote=False) + html[end:]
            else:
                report['skipped'].append({'element': el, 'why': 'text not replaced: the element contains nested tags'})
        report['applied'].append({'element': el, 'set': {k: v for k, v in css.items()}, 'text': text_edit})
    for s in changes.get('skipped', []):
        report['skipped'].append(s)
    return html, report


def main(argv):
    if len(argv) < 2: print(__doc__); return 1
    cmd = argv[1]
    def load(p): return json.load(sys.stdin if p == '-' else open(p, encoding='utf-8'))
    def out_arg(default):
        return argv[argv.index('--out') + 1] if '--out' in argv else default
    if cmd == 'diff':
        print(json.dumps(diff(load(argv[2]), load(argv[3])), indent=1)); return 0
    if cmd in ('patch', 'apply'):
        if cmd == 'patch': design, changes = argv[2], load(argv[3])
        else: design, changes = argv[4], diff(load(argv[2]), load(argv[3]))
        src = open(design, encoding='utf-8').read()
        new, rep = patch(src, changes)
        out = out_arg(design)
        open(out, 'w', encoding='utf-8').write(new)
        rep['out'] = out
        print(json.dumps(rep, indent=1)); return 0
    print(__doc__); return 1


if __name__ == '__main__':
    sys.exit(main(sys.argv))
