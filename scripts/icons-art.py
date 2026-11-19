# App icon art (owner-approved 2026-11-19, option B): made once from the owner's image
# product/pwa/art/source-owner.png. Writes three square masters into product/pwa/art/:
#   icon.png      1024  the full icon, its own dark glass frame removed, filling the square
#   maskable.png  1024  the mark only, inside the central 66 % (Android may cut a circle)
#   small.png      512  the mark without the cap, larger, for the browser tab (16-32 px)
# Then `node scripts/pwa-build.mjs` makes the PNG sizes in public/icons/ from these masters.
#   python3 scripts/icons-art.py      (needs Pillow and numpy)
from PIL import Image, ImageDraw
import numpy as np

ART = 'product/pwa/art'
src = Image.open(f'{ART}/source-owner.png').convert('RGB')

# 1. The full icon: crop to the owner's rounded square; outside its corners use the dark green of the art.
icon = src.crop((108, 108, 1140, 1140)).resize((1024, 1024), Image.LANCZOS)
m = Image.new('L', (1024, 1024), 0)
ImageDraw.Draw(m).rounded_rectangle((3, 3, 1020, 1020), 234, fill=255)
Image.composite(icon, Image.new('RGB', (1024, 1024), (1, 40, 31)), m).save(f'{ART}/icon.png', optimize=True)

# 2/3. The mark alone (bright parts of the art) on a dark green glow.
a = np.asarray(src).astype(np.float32)
L = 0.2126 * a[..., 0] + 0.7152 * a[..., 1] + 0.0722 * a[..., 2]
h, w = L.shape
yy, xx = np.mgrid[0:h, 0:w]
soft = lambda v, lo, hi, f=12: np.clip((v - lo) / f, 0, 1) * np.clip((hi - v) / f, 0, 1)
base = np.clip((L - 55) / 70, 0, 1) * soft(xx, 150, 1110) * soft(yy, 270, 885)
base[(xx > 960) & (yy < 400)] = 0  # the frame's glow in the top corner
fg = np.clip(a * 1.08 + 6, 0, 255)

def mark(alpha, n, frac, out):
    alpha = alpha.copy(); alpha[alpha < 0.05] = 0
    ys, xs = np.where(alpha > 0.3)
    x0, x1, y0, y1 = xs.min(), xs.max() + 1, ys.min(), ys.max() + 1
    Y, X = np.mgrid[0:n, 0:n]
    d = np.clip(np.sqrt((X - n * .5) ** 2 + (Y - n * .42) ** 2) / (n * .75), 0, 1)[..., None]
    bg = np.array([2, 62, 48], np.float32) * (1 - d) + np.array([0, 26, 20], np.float32) * d
    s = n * frac / max(x1 - x0, y1 - y0)
    nw, nh = round((x1 - x0) * s), round((y1 - y0) * s)
    f = Image.fromarray(fg.astype(np.uint8)).crop((x0, y0, x1, y1)).resize((nw, nh), Image.LANCZOS)
    al = Image.fromarray((alpha * 255).astype(np.uint8)).crop((x0, y0, x1, y1)).resize((nw, nh), Image.LANCZOS)
    img = Image.fromarray(bg.astype(np.uint8)); img.paste(f, ((n - nw) // 2, (n - nh) // 2), al)
    img.save(out, optimize=True)

mark(base, 1024, 0.66, f'{ART}/maskable.png')
nocap = base.copy(); nocap[(yy < 475) & (xx > 460) & (xx < 840)] = 0
mark(nocap, 512, 0.92, f'{ART}/small.png')
print('wrote icon.png, maskable.png, small.png')
