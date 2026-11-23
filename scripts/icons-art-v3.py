# App icon art v3 (owner's image of 2026-11-23: ribbon M, gold orbit and planet, small star):
# product/pwa/art/source-owner-v3.png. Writes the three square masters into product/pwa/art/:
#   icon.png      1024  the full mark (M, orbit, planet, star) on a clean green square filling the
#                       whole square (phones cut their own corners) — no trace of the white margin
#   maskable.png  1024  the mark (M, orbit, planet, star) inside the central 66 % (Android may cut a circle)
#   small.png      512  M, orbit and planet only, larger, for the browser tab (16-32 px)
# Then `node scripts/pwa-build.mjs` makes the PNG sizes in public/icons/ from these masters.
#   python3 scripts/icons-art-v3.py      (needs Pillow and numpy)
from PIL import Image, ImageDraw, ImageFilter
import numpy as np

ART = 'product/pwa/art'
src = Image.open(f'{ART}/source-owner-v3.png').convert('RGB')
a = np.asarray(src).astype(np.float32)
h, w = a.shape[:2]
L = a.mean(2)

# The owner's rounded square: everything dark (the white margin is ~255).
ys, xs = np.where(L < 120)
x0, x1, y0, y1 = xs.min(), xs.max() + 1, ys.min(), ys.max() + 1
sq = src.crop((x0, y0, x1, y1))
sw, sh = sq.size
# inside = the dark green itself (not a guessed radius), shrunk a little so no light edge pixel is kept
dk = (np.asarray(sq).astype(np.float32).mean(2) < 110).astype(np.uint8) * 255
inside = Image.fromarray(dk).filter(ImageFilter.MinFilter(21))
# keep the art (light M, gold) inside the square too: fill holes = everything within the square's hull
hull = Image.new('L', (sw, sh), 0)
ImageDraw.Draw(hull).rounded_rectangle((40, 40, sw - 41, sh - 41), int(min(sw, sh) * 0.17), fill=255)
inside = Image.fromarray(np.maximum(np.asarray(inside), np.asarray(hull)))

# Outside the rounded corners: the square's own green, carried outwards (a blurred copy of the inside).
bg = sq.copy()
for k in (40, 80, 140):
    blur = Image.composite(sq, Image.new('RGB', (sw, sh), (1, 44, 29)), inside).filter(ImageFilter.GaussianBlur(k))
    bg = Image.composite(bg, blur, inside)
full = Image.composite(sq, bg, inside).resize((1024, 1024), Image.LANCZOS)

# The mark alone: what is clearly lighter than the green around it.
B = np.asarray(full).astype(np.float32)
lum = 0.2126 * B[..., 0] + 0.7152 * B[..., 1] + 0.0722 * B[..., 2]
alpha = np.clip((lum - 70) / 60, 0, 1)
yy, xx = np.mgrid[0:1024, 0:1024]
alpha[(xx < 28) | (xx > 996) | (yy < 28) | (yy > 996)] = 0  # nothing from the very edges

def mark(al, n, frac, out):
    al = al.copy(); al[al < 0.04] = 0
    ys, xs = np.where(al > 0.3)
    bx0, bx1, by0, by1 = xs.min(), xs.max() + 1, ys.min(), ys.max() + 1
    Y, X = np.mgrid[0:n, 0:n]
    d = np.clip(np.sqrt((X - n * .45) ** 2 + (Y - n * .4) ** 2) / (n * .8), 0, 1)[..., None]
    bgc = np.array([4, 66, 46], np.float32) * (1 - d) + np.array([0, 34, 22], np.float32) * d
    s = n * frac / max(bx1 - bx0, by1 - by0)
    nw, nh = round((bx1 - bx0) * s), round((by1 - by0) * s)
    f = full.crop((bx0, by0, bx1, by1)).resize((nw, nh), Image.LANCZOS)
    m = Image.fromarray((al * 255).astype(np.uint8)).crop((bx0, by0, bx1, by1)).resize((nw, nh), Image.LANCZOS)
    img = Image.fromarray(bgc.astype(np.uint8)); img.paste(f, ((n - nw) // 2, (n - nh) // 2), m)
    img.save(out, optimize=True)

# icon.png: the mark on a clean square of the same green (no trace of the old corners); 80 % wide like the original
mark(alpha, 1024, 0.80, f'{ART}/icon.png')
mark(alpha, 1024, 0.66, f'{ART}/maskable.png')
# small: no star (it vanishes at 16-32 px and reads as dirt)
nostar = alpha.copy()
sy, sx = int(1024 * 0.33), int(1024 * 0.50)  # the star: small bright blob above the M, left of the planet
nostar[(yy > sy - 70) & (yy < sy + 70) & (xx > sx - 70) & (xx < sx + 70)] = 0
mark(nostar, 512, 0.9, f'{ART}/small.png')
print('wrote icon.png, maskable.png, small.png from', (x0, y0, x1, y1))
