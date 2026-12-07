#!/usr/bin/env python3
"""extract.py - render an HTML design in headless Chrome and write a scene folder:
   <out>/scene.json, <out>/assets/*, <out>/reference.png
usage: extract.py <html file or url> <out dir> [--width N --height N --root SELECTOR --viewport WxH --name NAME]"""
import sys, os, json, base64, re, argparse, hashlib, urllib.request
from playwright.sync_api import sync_playwright

ap = argparse.ArgumentParser()
ap.add_argument('src'); ap.add_argument('out')
ap.add_argument('--width', type=int); ap.add_argument('--height', type=int)
ap.add_argument('--root'); ap.add_argument('--viewport', default='1920x1080'); ap.add_argument('--name')
a = ap.parse_args()
here = os.path.dirname(os.path.abspath(__file__))
os.makedirs(os.path.join(a.out, 'assets'), exist_ok=True)
vw, vh = [int(x) for x in a.viewport.lower().split('x')]
url = a.src if re.match(r'^(https?|file):', a.src) else 'file://' + os.path.abspath(a.src)

def safe(s): return re.sub(r'[^A-Za-z0-9._-]+', '_', s)[:80]

with sync_playwright() as p:
    b = p.chromium.launch(executable_path='/usr/bin/google-chrome' if os.path.exists('/usr/bin/google-chrome') else None, args=['--no-sandbox'])
    pg = b.new_page(viewport={'width': vw, 'height': vh}, device_scale_factor=1)
    pg.goto(url, wait_until='load')
    try: pg.evaluate('document.fonts.ready')
    except Exception: pass
    pg.wait_for_timeout(600)
    pg.add_script_tag(path=os.path.join(here, 'extractor.js'))
    scene = pg.evaluate('(o) => window.__extractScene(o)', {'rootSelector': a.root, 'width': a.width, 'height': a.height})
    if a.name: scene['name'] = a.name
    # reference screenshot of the artboard
    root_el = pg.query_selector(a.root) if a.root else (pg.query_selector('[data-artboard]') or pg.query_selector('body'))
    root_el.screenshot(path=os.path.join(a.out, 'reference.png'))
    # assets
    for n in scene['nodes']:
        if n['type'] == 'svg':
            fn = 'assets/' + safe(n['id']) + '.svg'
            open(os.path.join(a.out, fn), 'w', encoding='utf-8').write(n.pop('svg'))
            n['file'] = fn
        elif n['type'] == 'image':
            im = n['image']; src = im.get('src'); fn = 'assets/' + safe(n['id']) + '.png'
            ok = False
            try:
                if src and src.startswith('data:'):
                    head, data = src.split(',', 1)
                    ext = 'svg' if 'svg' in head else ('jpg' if 'jpeg' in head else ('gif' if 'gif' in head else ('webp' if 'webp' in head else 'png')))
                    fn = 'assets/' + safe(n['id']) + '.' + ext
                    raw = base64.b64decode(data) if ';base64' in head else urllib.request.unquote(data).encode()
                    open(os.path.join(a.out, fn), 'wb').write(raw); ok = True
                elif src and src.startswith('http'):
                    ext = os.path.splitext(src.split('?')[0])[1].lower() or '.png'
                    fn = 'assets/' + safe(n['id']) + ext
                    urllib.request.urlretrieve(src, os.path.join(a.out, fn)); ok = True
                elif src and src.startswith('file:'):
                    import shutil
                    path = urllib.request.url2pathname(src[7:]); ext = os.path.splitext(path)[1] or '.png'
                    fn = 'assets/' + safe(n['id']) + ext; shutil.copy(path, os.path.join(a.out, fn)); ok = True
            except Exception as e:
                scene['notes'].append('asset fetch failed for %s: %s' % (n['id'], e))
            if not ok:
                # fall back to a screenshot of the region
                rx = scene.get('_rx', 0)
                box = {'x': 0, 'y': 0, 'width': n['w'], 'height': n['h']}
                try:
                    rb = root_el.bounding_box()
                    pg.screenshot(path=os.path.join(a.out, fn), clip={'x': rb['x'] + n['x'], 'y': rb['y'] + n['y'], 'width': max(1, n['w']), 'height': max(1, n['h'])}, omit_background=True)
                    ok = True; scene['notes'].append('image %s rasterized from the page' % n['id'])
                except Exception as e:
                    scene['notes'].append('could not rasterize %s: %s' % (n['id'], e))
            n['file'] = fn if ok else None
            n['image'].pop('src', None)
    b.close()
scene['source'] = {'html': a.src}
json.dump(scene, open(os.path.join(a.out, 'scene.json'), 'w'), indent=1)
print(json.dumps({'nodes': len(scene['nodes']), 'size': [scene['width'], scene['height']], 'fonts': scene['fonts'], 'notes': scene['notes']}))
