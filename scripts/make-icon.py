"""Draws the Locker app icon (original artwork) and writes PNGs at several sizes.

The same geometry is written by hand in the SVG files; keep the two in sync.
"""
import sys
from PIL import Image, ImageDraw

S = 4  # supersampling factor
N = 512 * S

def lerp(a, b, t):
    return tuple(round(a[i] + (b[i] - a[i]) * t) for i in range(3))

def vgradient(size, top, bottom):
    img = Image.new('RGB', (1, size))
    px = img.load()
    for y in range(size):
        px[0, y] = lerp(top, bottom, y / (size - 1))
    return img.resize((size, size))

def rounded_mask(box, radius):
    m = Image.new('L', (N, N), 0)
    ImageDraw.Draw(m).rounded_rectangle([c * S for c in box], radius=radius * S, fill=255)
    return m

TILE_TOP, TILE_BOTTOM = (0x1b, 0x24, 0x40), (0x0c, 0x11, 0x22)
DOOR_TOP, DOOR_BOTTOM = (0x5e, 0xf0, 0xc2), (0x2f, 0xc4, 0x9a)
INK = (0x0c, 0x11, 0x22)

out = Image.new('RGBA', (N, N), (0, 0, 0, 0))
out.paste(vgradient(N, TILE_TOP, TILE_BOTTOM), (0, 0), rounded_mask((0, 0, 512, 512), 112))
out.paste(vgradient(N, DOOR_TOP, DOOR_BOTTOM), (0, 0), rounded_mask((148, 84, 364, 428), 26))

d = ImageDraw.Draw(out)
for y in (128, 158, 188):                      # vent slats
    d.rounded_rectangle([184 * S, y * S, 328 * S, (y + 14) * S], radius=7 * S, fill=INK)
d.rounded_rectangle([306 * S, 262 * S, 326 * S, 326 * S], radius=10 * S, fill=INK)   # handle

cx, cy, r, k = 214, 336, 40, 0.24             # four-point spark
pts = [(cx, cy - r), (cx + r * k, cy - r * k), (cx + r, cy), (cx + r * k, cy + r * k),
       (cx, cy + r), (cx - r * k, cy + r * k), (cx - r, cy), (cx - r * k, cy - r * k)]
d.polygon([(x * S, y * S) for x, y in pts], fill=INK)

for target in sys.argv[1:]:
    size, path = target.split(':', 1)
    out.resize((int(size), int(size)), Image.LANCZOS).save(path)
    print('wrote', path)
