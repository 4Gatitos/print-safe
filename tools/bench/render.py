"""Render PDFs (144 dpi, like the app) and images to raw RGBA for check.mjs.

Usage: py -3 -I tools/bench/render.py <work_dir> <file> [<file> ...]
Needs PyMuPDF (fitz) and Pillow.
"""
import json, os, sys
import fitz
from PIL import Image

work = sys.argv[1]
os.makedirs(work, exist_ok=True)
items = []
for src in sys.argv[2:]:
    base = os.path.splitext(os.path.basename(src))[0]
    if src.lower().endswith('.pdf'):
        doc = fitz.open(src)
        for i, page in enumerate(doc):
            if i >= 3:
                break
            pix = page.get_pixmap(dpi=144, alpha=False)
            rgba = Image.frombytes('RGB', (pix.width, pix.height), pix.samples).convert('RGBA')
            items.append((f'{base}-p{i + 1}', src, rgba, 2.0))
    else:
        im = Image.open(src)
        bg = Image.new('RGBA', im.size, (255, 255, 255, 255))
        im = Image.alpha_composite(bg, im.convert('RGBA'))
        k = min(1.0, 2400 / max(im.size))
        if k < 1:
            im = im.resize((round(im.width * k), round(im.height * k)), Image.LANCZOS)
        items.append((base, src, im, max(1.0, max(im.size) / 842)))
manifest = []
for ident, src, im, scale in items:
    open(os.path.join(work, ident + '.rgba'), 'wb').write(im.tobytes())
    manifest.append({'id': ident, 'src': os.path.basename(src), 'w': im.width, 'h': im.height, 'scale': scale})
json.dump(manifest, open(os.path.join(work, 'manifest.json'), 'w'), indent=1)
print(f'{len(manifest)} items')
