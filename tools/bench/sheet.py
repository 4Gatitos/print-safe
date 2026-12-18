"""Contact sheet: B/W and deuteranopia, before and after, for each item.

Usage: py -3 -I tools/bench/sheet.py <work_dir> <out.png> [id ...]
"""
import json, os, sys
import numpy as np
from PIL import Image, ImageDraw, ImageFont

work, out = sys.argv[1], sys.argv[2]
want = sys.argv[3:]
manifest = {m['id']: m for m in json.load(open(os.path.join(work, 'manifest.json')))}
ids = want or list(manifest)
try:
    font = ImageFont.truetype('C:/Windows/Fonts/segoeui.ttf', 22)
except OSError:
    font = ImageFont.load_default()
cols = [('orig', 'Original'), ('bw_before', 'B/W before'), ('bw_after', 'B/W after'), ('cvd_before', 'Deuteranopia before'), ('cvd_after', 'Deuteranopia after')]
TW = 420
rows = []
for i in ids:
    m = manifest[i]
    tiles = []
    for k, _ in cols:
        a = np.frombuffer(open(os.path.join(work, f'{i}.{k}.rgba'), 'rb').read(), np.uint8).reshape(m['h'], m['w'], 4)[:, :, :3]
        im = Image.fromarray(a)
        im = im.resize((TW, max(1, round(im.height * TW / im.width))), Image.LANCZOS)
        tiles.append(im)
    h = max(t.height for t in tiles)
    row = Image.new('RGB', (len(cols) * (TW + 12) + 12, h + 44), '#f7f6f2')
    d = ImageDraw.Draw(row)
    d.text((12, 8), i, fill='#1c1c1e', font=font)
    for n, t in enumerate(tiles):
        x = 12 + n * (TW + 12)
        if not rows:
            pass
        row.paste(t, (x, 40))
    rows.append(row)
head = Image.new('RGB', (rows[0].width, 40), '#f7f6f2')
d = ImageDraw.Draw(head)
for n, (_, label) in enumerate(cols):
    d.text((12 + n * (TW + 12), 8), label, fill='#1c1c1e', font=font)
sheet = Image.new('RGB', (rows[0].width, 40 + sum(r.height for r in rows)), '#f7f6f2')
sheet.paste(head, (0, 0))
y = 40
for r in rows:
    sheet.paste(r, (0, y)); y += r.height
sheet.save(out, optimize=True)
print(sheet.size)
