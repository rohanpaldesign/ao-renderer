"""Background removal for the Admired Objects renderer, with BiRefNet (MIT) through rembg, on the Actions runner.

Reads jobs from stdin, one per line: "<in path>\t<out path>". Answers one JSON line per job:
  {"ok": true, "hash": "<16 hex>", "w": W, "h": H}  or  {"ok": false, "why": "empty|small|error"}
The result matches what the app makes itself (worker/finish.ts cutAndTrim): at most 1600px, cropped to the
product's outline plus 3% air, and a 64-bit difference hash of that framing (worker/png.ts dHash).
Never prints paths, URLs or ids (the logs are public).
"""
import json
import math
import sys

from PIL import Image
from rembg import new_session, remove

MAX_SIDE = 1600
MIN_SIDE = 240  # MIN_CUTOUT_SIDE in the app: smaller is a thumbnail, not good enough
OUTLINE = 128


def dhash(img: Image.Image) -> str:
    """Same as worker/png.ts dHash: 9x8 grid of mean luminance, transparent counted as white."""
    w, h = img.size
    px = img.load()
    grid = [0.0] * 72
    count = [0] * 72
    for y in range(h):
        gy = min(7, (y * 8) // h)
        for x in range(w):
            gx = min(8, (x * 9) // w)
            r, g, b, a = px[x, y]
            a /= 255
            on = lambda c: c * a + 255 * (1 - a)
            k = gy * 9 + gx
            grid[k] += on(r) * 0.299 + on(g) * 0.587 + on(b) * 0.114
            count[k] += 1
    lum = lambda x, y: grid[y * 9 + x] / max(1, count[y * 9 + x])
    out = ''
    for y in range(8):
        byte = 0
        for x in range(8):
            byte = (byte << 1) | (1 if lum(x, y) > lum(x + 1, y) else 0)
        out += f'{byte:02x}'
    return out


def cut(session, src: str, dst: str) -> dict:
    img = Image.open(src)
    img.load()
    img = img.convert('RGB')
    img.thumbnail((MAX_SIDE, MAX_SIDE), Image.LANCZOS)
    out = remove(img, session=session).convert('RGBA')
    # The outline is found on a small copy, like the app does, then scaled back up.
    tiny = out.copy()
    tiny.thumbnail((OUTLINE, OUTLINE), Image.LANCZOS)
    box = tiny.getchannel('A').point(lambda v: 255 if v > 24 else 0).getbbox()
    if not box:
        return {'ok': False, 'why': 'empty'}
    sx, sy = out.width / tiny.width, out.height / tiny.height
    pad = round(max(box[2] - box[0], box[3] - box[1]) * 0.03) + 1
    tb = (max(0, box[0] - pad), max(0, box[1] - pad), min(tiny.width, box[2] + pad), min(tiny.height, box[3] + pad))
    full = (math.floor(tb[0] * sx), math.floor(tb[1] * sy), min(out.width, math.ceil(tb[2] * sx)), min(out.height, math.ceil(tb[3] * sy)))
    if max(full[2] - full[0], full[3] - full[1]) < MIN_SIDE:
        return {'ok': False, 'why': 'small'}
    png = out.crop(full)
    png.save(dst, 'PNG', optimize=True)
    return {'ok': True, 'hash': dhash(tiny.crop(tb)), 'w': png.width, 'h': png.height}


def main() -> None:
    session = new_session('birefnet-general')
    print(json.dumps({'ready': True}), flush=True)
    for line in sys.stdin:
        parts = line.rstrip('\n').split('\t')
        if len(parts) != 2:
            continue
        try:
            res = cut(session, parts[0], parts[1])
        except Exception as e:  # never print the path: only the kind of error
            res = {'ok': False, 'why': 'error', 'kind': type(e).__name__}
        print(json.dumps(res), flush=True)


if __name__ == '__main__':
    main()
