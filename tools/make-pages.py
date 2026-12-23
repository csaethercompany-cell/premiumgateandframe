#!/usr/bin/env python3
"""Makes one page for each product line in index.html, so Google can find and show them: p/<name>.html, the list of all
of them (p/index.html) and sitemap.xml. Run it again after changing products in index.html:

    python3 tools/make-pages.py

The words and pictures come from the FAM list in index.html. Prices and stock are written in by Liquid when the page opens.
A page whose product is no longer in index.html is named at the end, for you to take away.
"""
import html, json, pathlib, re, urllib.parse

ROOT = pathlib.Path(__file__).resolve().parent.parent
SITE = 'https://csaethercompany-cell.github.io/premiumgateandframe/'
LIQUID = 'https://liquid-hq.charleskahuginjoroge.workers.dev/site.js?shop=premium-gate-frame'
SHOP = 'Premium Gate & Frame'
BRANCHES = [('Kamakis', '254742388235', '+254 742 388 235'), ('Kariobangi', '254143063307', '+254 143 063 307')]
e = html.escape

source = (ROOT / 'index.html').read_text(encoding='utf-8')
families = json.loads(re.search(r'var FAM = (\[.*?\]);\n', source).group(1))


def slug(f):
    return re.sub(r'^x-', '', f['id'])


assert len({slug(f) for f in families}) == len(families), 'two products would share a page'


def head(title, about, path, image):
    return f'''<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>{e(title)}</title>
<meta name="description" content="{e(about)}">
<link rel="canonical" href="{SITE}{path}">
<meta property="og:title" content="{e(title)}">
<meta property="og:description" content="{e(about)}">
<meta property="og:type" content="website">
<meta property="og:url" content="{SITE}{path}">
<meta property="og:image" content="{SITE}{image}">
<link rel="icon" href="../img/key.png">
<link rel="stylesheet" href="page.css">
<script async src="{LIQUID}"></script>
</head>
'''


def page(f):
    codes = ','.join(v['c'] for v in f['v'])
    hero = f['v'][f.get('hero') or 0]
    many = len(f['v']) > 1
    about = f"{f['name']} at {SHOP}, Kamakis and Kariobangi, Nairobi. {f['desc']}".strip()
    message = urllib.parse.quote(f"Hi {SHOP}, I'm interested in {f['name']}. Please share price and availability.")
    buttons = ''.join(f'<a class="btn" href="https://wa.me/{n}?text={message}">WhatsApp {b}</a>' for b, n, _ in BRANCHES)
    calls = ' or '.join(f'<a href="tel:+{n}">{b}, {show}</a>' for b, n, show in BRANCHES)
    rows = ''
    for v in f['v']:
        name = f['name'] + (', ' + v['l'] if many else '')
        rows += (f'\n    <li><img src="../img/{e(v["img"])}.jpg" alt="{e(name)}" width="640" height="640" loading="lazy"><b>{e(v["l"])}</b>'
                 f'<span data-liquid-price="{e(v["c"])}"></span><span data-liquid-stock="{e(v["c"])}"></span><small data-liquid-where="{e(v["c"])}"></small></li>')
    return head(f"{f['name']} | {SHOP}, Nairobi", about[:300], f'p/{slug(f)}.html', f"img/{hero['img']}.jpg") + f'''<body data-liquid-page="{e(codes)}">
<main>
  <nav><a href="../">{e(SHOP)}</a> / <a href="./">All products</a></nav>
  <div class="top">
    <img src="../img/{e(hero['img'])}.jpg" alt="{e(f['name'])}" width="640" height="640">
    <div>
      <p class="cat">{e(f['cat'])}</p>
      <h1>{e(f['name'])}</h1>
      <p class="live"><b data-liquid-price="{e(codes)}"></b> <span data-liquid-stock="{e(codes)}"></span></p>
      <p>{e(f['desc'])}</p>
      <div class="buttons">{buttons}</div>
      <p class="call">Or call {calls}</p>
    </div>
  </div>
  <h2>{'Sizes and types' if many else 'Size'}</h2>
  <ul class="sizes">{rows}
  </ul>
</main>
</body>
</html>
'''


def everything():
    groups = {}
    for f in families:
        groups.setdefault(f['cat'], []).append(f)
    about = f'Every product line at {SHOP}, Kamakis and Kariobangi, Nairobi: ' + ', '.join(groups).lower() + '.'
    lists = ''
    for g, fs in groups.items():
        links = ''.join(f'<li><a href="{slug(f)}.html">{e(f["name"])}</a></li>' for f in sorted(fs, key=lambda f: f['name']))
        lists += f'\n  <h2>{e(g)}</h2>\n  <ul class="all">{links}</ul>'
    return head(f'All products | {SHOP}, Nairobi', about[:300], 'p/', 'preview.png') + f'''<body>
<main>
  <nav><a href="../">{e(SHOP)}</a></nav>
  <h1>All products</h1>{lists}
</main>
</body>
</html>
'''


out = ROOT / 'p'
out.mkdir(exist_ok=True)
made = {'index.html'}
(out / 'index.html').write_text(everything(), encoding='utf-8')
for f in families:
    made.add(f'{slug(f)}.html')
    (out / f'{slug(f)}.html').write_text(page(f), encoding='utf-8')
urls = [SITE, SITE + 'p/'] + [f'{SITE}p/{slug(f)}.html' for f in families]
(ROOT / 'sitemap.xml').write_text('<?xml version="1.0" encoding="UTF-8"?>\n<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">\n'
                                  + ''.join(f'<url><loc>{e(u)}</loc></url>\n' for u in urls) + '</urlset>\n', encoding='utf-8')
print(len(families), 'product pages')
for old in sorted(p.name for p in out.glob('*.html') if p.name not in made):
    print('No longer a product:', 'p/' + old)
