"""Makes the materials that are special to Harrow House, from the downloaded scans.

    python art/textures.py CACHE_FOLDER FONT_FOLDER

Writes to CACHE_FOLDER/made. Colours are chosen here, so the 3D scene uses each picture as it is.
"""
import pathlib
import sys

import numpy as np
from PIL import Image, ImageDraw, ImageFilter, ImageFont

CACHE, FONTS = map(pathlib.Path, sys.argv[1:3])
OUT = CACHE / 'made'
OUT.mkdir(exist_ok=True)
rng = np.random.default_rng(1926)


def load(name, kind='diff', size=1024):
    return np.asarray(Image.open(CACHE / 'textures' / name / f'{kind}.jpg').convert('RGB').resize((size, size), Image.LANCZOS), np.float32) / 255


def save(name, a):
    Image.fromarray((np.clip(a, 0, 1) * 255 + .5).astype(np.uint8)).save(OUT / f'{name}.jpg', quality=93)


def level(a, lo=2, hi=98):
    g = a.mean(-1)
    p, q = np.percentile(g, (lo, hi))
    return np.clip((g - p) / (q - p), 0, 1)[..., None]


def blur(a, r):
    """Blurs so that the picture still tiles."""
    g = np.asarray(a, np.float32)
    n = g.shape[0]
    f = np.fft.fftfreq(n)
    k = np.exp(-2 * (np.pi * r) ** 2 * (f[:, None] ** 2 + f[None, :] ** 2))
    if g.ndim == 2:
        return np.fft.ifft2(np.fft.fft2(g) * k).real
    return np.stack([np.fft.ifft2(np.fft.fft2(g[..., i]) * k).real for i in range(g.shape[-1])], -1)


def noise(n, radius):
    a = blur(rng.standard_normal((n, n)), radius)
    return (a - a.min()) / (a.max() - a.min())


def streaks(n, across, down):
    """Noise drawn out from top to bottom, the way paper peels and water runs."""
    f = np.fft.fftfreq(n)
    k = np.exp(-2 * np.pi ** 2 * ((f[:, None] * down) ** 2 + (f[None, :] * across) ** 2))
    a = np.fft.ifft2(np.fft.fft2(rng.standard_normal((n, n))) * k).real
    return (a - a.min()) / (a.max() - a.min())


def rgb(h):
    return np.array([int(h[i:i + 2], 16) / 255 for i in (0, 2, 4)], np.float32)


def mix(a, b, t):
    return a * (1 - t) + b * t


def walls():
    # The woven pattern becomes silk damask on the walls: two greens, the pattern slightly lighter.
    weave = level(load('floral_jacquard'))
    pattern = np.clip((blur(weave[..., 0], 2.2) - .33) * 3.2, 0, 1)[..., None]
    thread = (weave - blur(weave, 3)) * .22
    silk = mix(rgb('0f2a22'), rgb('2f5443'), pattern) * (1 + thread)
    save('damask_new', silk * (0.94 + .1 * noise(1024, 60)[..., None]))
    save('damask_new_rough', np.repeat(mix(np.full_like(pattern, .78), np.full_like(pattern, .46), pattern), 3, -1))

    # A century later: bleached by the sun, browned by damp, and rubbed through in places.
    plaster = load('decrepit_wallpaper')
    grey = silk.mean(-1, keepdims=True)
    faded = mix(silk, grey * rgb('d9d2b8') * 2.3, .55) + .06
    damp = np.clip((noise(1024, 70)[..., None] - .5) * 4, 0, 1)
    faded = mix(faded, faded * rgb('b39a72') * 1.05, damp * .8)
    shape = .62 * streaks(1024, 26, 95) + .3 * streaks(1024, 9, 34) + .08 * noise(1024, 3)
    cut = np.percentile(shape, 93.5)
    torn = np.clip((shape - cut) * 160, 0, 1)[..., None]
    lip = np.clip(1 - np.abs(shape - cut + .006) * 130, 0, 1)[..., None]            # the curled, paler edge of the paper
    runs = np.clip(streaks(1024, 10, 200) * 2.2 - 1.1, 0, 1)[..., None]
    bare = plaster.mean(-1, keepdims=True) * rgb('c9b99b') * 1.25
    save('damask_old', mix(mix(faded * (.74 + .36 * level(plaster)) * (1 - .3 * runs), bare, torn), rgb('b8b394'), lip * .5))
    save('damask_old_rough', np.repeat(mix(np.full_like(torn, .82), np.full_like(torn, .95), torn), 3, -1))


def woods():
    grain = level(load('dark_wood'))
    save('panel_new', mix(rgb('1d0f09'), rgb('5a3018'), grain ** 1.1))
    dust = np.clip(noise(1024, 40)[..., None] * 1.3 - .25, 0, 1)
    save('panel_old', mix(mix(rgb('20150f'), rgb('594333'), grain), rgb('6d6457'), .16 + .22 * dust))
    floor = load('herringbone_parquet', size=2048)
    save('floor_new', floor * rgb('a8764c') * 1.02)
    dusty = floor.mean(-1, keepdims=True)
    haze = np.clip(np.asarray(Image.fromarray((noise(1024, 45) * 255).astype(np.uint8)).resize((2048, 2048)), np.float32)[..., None] / 255 * 1.4 - .3, 0, 1)
    save('floor_old', mix(mix(floor, dusty, .55) * rgb('9a8468'), rgb('857c6e'), .12 + .25 * haze))
    save('floor_old_rough', np.repeat(np.clip(.58 + .3 * haze + .1 * (1 - level(floor)), 0, 1), 3, -1))


def cloth():
    v = level(load('velour_velvet'))
    save('velvet_new', rgb('5b1420') * (.72 + .5 * v))
    save('velvet_old', mix(rgb('5b3a36'), rgb('6d5f52'), .45) * (.7 + .5 * v))
    linen = level(load('fabric_pattern_05', 'arm'))
    save('sheet', rgb('c9c2b2') * (.86 + .14 * linen) * (.86 + .2 * noise(1024, 50)[..., None]))
    save('plaster', rgb('d8cdb6') * (.96 + .06 * noise(1024, 40)[..., None]))
    old = np.clip((noise(1024, 60)[..., None] - .52) * 5, 0, 1)
    save('plaster_old', mix(rgb('b0a690') * (.9 + .15 * noise(1024, 20)[..., None]), rgb('7d6a4c'), old * .3 * noise(1024, 12)[..., None]))
    # Marble: long veins that run one way, bent by noise at several sizes and fading in and out.
    y, x = np.mgrid[0:1024, 0:1024] / 1024
    bend = sum((noise(1024, r) - .5) * g for r, g in ((90, 1.1), (30, .45), (8, .12), (2, .03)))
    vein = lambda k, sharp: (1 - np.abs(np.sin(np.pi * (k * (x + y) + bend * 4)))) ** sharp
    fade = np.clip(noise(1024, 45) * 2.2 - .6, 0, 1)
    dark = vein(2, 26) * fade * .6 + vein(5, 34) * (1 - fade) * .28 + noise(1024, 60) * .16
    save('marble', mix(rgb('ddd8ce'), rgb('5f5d5c'), np.clip(dark, 0, 1)[..., None]))
    brick = load('brick_wall_04')
    save('soot', brick.mean(-1, keepdims=True) * rgb('8a5a46') * (.25 + .4 * noise(1024, 60)[..., None]))


def rug():
    """A Persian-style carpet, drawn as one quarter and mirrored, then given knots and wear."""
    w, h = 1024, 1472
    ground, field, navy, gold, cream, teal = (tuple(int(c[i:i + 2], 16) for i in (0, 2, 4)) for c in ('3b0f12', '6b1a1c', '172237', 'a77f45', 'cdb88f', '2f5550'))
    im = Image.new('RGB', (w, h), ground)
    d = ImageDraw.Draw(im)

    def flower(x, y, r, petals, outer, inner, turn=0.0):
        for k in range(petals):
            a = turn + k * 2 * np.pi / petals
            px, py = x + np.cos(a) * r * .62, y + np.sin(a) * r * .62
            d.ellipse([px - r * .4, py - r * .4, px + r * .4, py + r * .4], fill=outer)
        d.ellipse([x - r * .42, y - r * .42, x + r * .42, y + r * .42], fill=inner)
        d.ellipse([x - r * .16, y - r * .16, x + r * .16, y + r * .16], fill=outer)

    def vine(x, y, a, n, bend, colour, width):
        pts = []
        for i in range(n):
            pts.append((x, y))
            x, y, a = x + np.cos(a) * 7, y + np.sin(a) * 7, a + bend * (1 + i / n * 2.2)
        d.line(pts, fill=colour, width=width, joint='curve')
        for i in range(6, n, 8):
            px, py = pts[i]
            d.ellipse([px - 6, py - 4, px + 6, py + 4], fill=teal if i % 16 == 6 else gold)
        return pts[-1]

    bands = [(0, cream), (10, navy), (16, gold), (20, ground), (46, gold), (50, navy), (138, gold), (143, ground), (166, cream), (170, field)]
    for inset, colour in bands:
        d.rectangle([inset, inset, w - 1 - inset, h - 1 - inset], fill=colour)
    for s in range(33, h, 24):
        for x in (33, 155):
            d.polygon([(x, s - 8), (x + 8, s), (x, s + 8), (x - 8, s)], fill=gold)
    for s in range(33, w, 24):
        for y in (33, 155):
            d.polygon([(s, y - 8), (s + 8, y), (s, y + 8), (s - 8, y)], fill=gold)
    for i, y in enumerate(range(94, h, 91)):
        flower(94, y, 32 if i % 2 else 22, 8, cream if i % 2 else gold, field, .4)
        vine(94, y + 14, 1.2, 9, .16, gold, 3)
    for i, x in enumerate(range(94, w, 93)):
        flower(x, 94, 32 if i % 2 else 22, 8, cream if i % 2 else gold, field, .4)
        vine(x + 14, 94, .2, 9, .16, gold, 3)
    for gx in range(215, w // 2 + 60, 88):
        for gy in range(215, h // 2 + 60, 88):
            odd = (gx + gy) // 88 % 2
            flower(gx, gy, 23 if odd else 15, 6, cream if odd else gold, navy if odd else teal, .3 * odd)
            vine(gx + 12, gy + 12, .7 + odd, 11, .13 if odd else -.15, gold, 3)
    cx, cy = w // 2, h // 2
    for scale, colour in ((1, gold), (.965, navy), (.7, gold), (.67, field), (.36, cream), (.33, teal)):
        pts = []
        for t in np.linspace(0, 2 * np.pi, 720, endpoint=False):
            r = 1 + .085 * np.cos(16 * t) + .05 * np.cos(4 * t)
            pts.append((cx + np.cos(t) * 250 * r * scale, cy + np.sin(t) * 360 * r * scale))
        d.polygon(pts, fill=colour)
    for k in range(16):
        a = k * np.pi / 8 + .2
        flower(cx + np.cos(a) * 205, cy + np.sin(a) * 292, 21, 6, cream, field, a)
        flower(cx + np.cos(a) * 125, cy + np.sin(a) * 180, 16, 6, gold, navy, a)
    flower(cx, cy, 58, 12, cream, field)
    a = np.asarray(im, np.float32) / 255
    a = a[:h // 2, :w // 2]
    a = np.concatenate([a, a[:, ::-1]], 1)
    a = np.concatenate([a, a[::-1]], 0)
    big = lambda n: np.asarray(Image.fromarray((n * 255).astype(np.uint8)).resize((w, h), Image.BICUBIC), np.float32)[..., None] / 255
    yarn = rng.normal(1, .1, (h, w, 1)).astype(np.float32)
    bandsy = np.repeat(rng.normal(1, .035, (h, 1, 1)).astype(np.float32), w, 1)  # each dye lot differs a little
    new = a * yarn * bandsy * (.85 + .3 * big(noise(512, 30)))
    save('rug_new', new)
    worn = np.clip((big(noise(512, 22)) - .45) * 2.6, 0, 1)
    save('rug_old', mix(mix(new, new.mean(-1, keepdims=True), .35) * .9 + .05, rgb('7f735f') * yarn, .25 + .4 * worn))


def books():
    """Sixteen spines side by side: cloth and leather, with gilt bands and titles too small to read."""
    n, tile = 16, 128
    a = np.zeros((1024, n * tile, 3), np.float32)
    leather = level(load('brown_leather')) if (CACHE / 'textures/brown_leather').exists() else noise(1024, 1.2)[..., None]
    for i, c in enumerate('4a1c17 1f3029 2a2320 5b3b20 17233a 3d2a1c 611f1f 2f3a24 7a5a33 241a2b 402015 1b2a2d 6b4a2c 33161a 4d4433 12201c'.split()):
        a[:, i * tile:(i + 1) * tile] = rgb(c) * (.75 + .5 * leather[:, i * 40:i * 40 + tile])
    im = Image.fromarray((np.clip(a, 0, 1) * 255).astype(np.uint8))
    d = ImageDraw.Draw(im)
    font = ImageFont.truetype(str(FONTS / 'fell.ttf'), 30)
    titles = 'ALMANACK;TRAVELS;BOTANY;TIDES;HOROLOGY;SERMONS;ALGEBRA;POEMS;OPTICS;FABLES;HISTORY;LETTERS;ASTRONOMY;MUSIC;VOYAGES;GARDENS'.split(';')
    for i in range(n):
        x, gilt = i * tile, (176, 138, 72)
        for y in ((70, 78, 940, 948) if i % 3 else (60, 230, 238, 420, 780, 788, 960)):
            d.rectangle([x, y, x + tile, y + 4], fill=gilt)
        t = Image.new('L', (420, 44))
        ImageDraw.Draw(t).text((210, 20), titles[i], fill=255, font=font, anchor='mm')
        t = t.rotate(90, expand=True)
        im.paste(gilt, (x + 42, 300), t)
    save('spines', np.asarray(im, np.float32) / 255 * (.85 + .15 * rng.random((1024, n * tile, 1))))
    page = np.repeat(rng.normal(.0, .05, (1, 512, 1)), 512, 0)
    save('pages', rgb('b9a37c') * (1 + page))


def paper(name, size, lines, font, tone='d9c79d', spacing=1.5, ink=(38, 30, 46), top=.14):
    w, h = size
    n = max(w, h)
    stain = np.asarray(Image.fromarray((noise(512, 26) * 255).astype(np.uint8)).resize((n, n)), np.float32)[:h, :w, None] / 255
    fibre = np.asarray(Image.fromarray((noise(512, 1.4) * 255).astype(np.uint8)).resize((n, n)), np.float32)[:h, :w, None] / 255
    y, x = np.mgrid[0:h, 0:w]
    edge = np.minimum.reduce([x / w, 1 - x / w, y / h, 1 - y / h])[..., None]
    base = rgb(tone) * (.86 + .16 * stain + .07 * (fibre - .5)) * (.74 + .26 * np.clip(edge * 9, 0, 1) ** .6)
    im = Image.fromarray((np.clip(base, 0, 1) * 255).astype(np.uint8))
    layer = Image.new('L', (w, h))
    d = ImageDraw.Draw(layer)
    file, px = font
    f = ImageFont.truetype(str(FONTS / file), px)
    cy = h * top
    for line in lines:
        d.text((w * .1, cy), line, fill=225, font=f)
        cy += px * spacing
    im.paste(ink, (0, 0), layer.filter(ImageFilter.GaussianBlur(.6)))
    save(name, np.asarray(im, np.float32) / 255)


def papers():
    paper('note', (820, 1024), ['Iris,', '', 'If the clocks have stopped,', 'do not be frightened. Set ours', 'to the hour we met, and have', 'her do the same. Then the', 'house will listen.', '', 'I have taken the photograph', 'with me, in case I forget.', '', '                  C.'], ('hand.ttf', 52), spacing=1.45, top=.07)
    paper('photo_back', (820, 1024), ['Iris and Clara,', 'the day we met.', '', 'Twenty past four,', 'by the study clock.'], ('hand.ttf', 74), 'c7b68f', ink=(70, 48, 36), top=.2)
    paper('letter', (820, 1024), ['My dear Father,', '', 'You asked what I hear in the', 'study at night. It is only', 'somebody walking. She is quite', 'kind. She does not know that', 'I can hear her.', '', 'I think she is waiting for the', 'clock, as I am.'], ('hand2.ttf', 34), spacing=2.0, top=.08)


    ink = (34, 30, 34)
    paper('ledger', (820, 1085), ['9 February 1927', '', 'East wall. The bed under the', 'desk window is frozen a foot', 'deep again. Everything in it', 'is dead.', '', 'The bed nearest the fireplace', 'stays soft all winter. The', 'chimney warms the wall behind', 'it. Anything would live there.'], ('hand2.ttf', 37), 'c9b98f', ink=ink, spacing=2.05, top=.09)
    rule(OUT / 'ledger.jpg')
    paper('packet', (820, 1120), ['', '', 'Iris'], ('hand.ttf', 150), 'cbb58a', spacing=1.5, top=.05)
    folds(OUT / 'packet.jpg')
    lower_half()


def rule(file):
    """Faint blue lines and a red margin, as in an account book."""
    im = Image.open(file).convert('RGB')
    lines = Image.new('L', im.size)
    d = ImageDraw.Draw(lines)
    y = im.height * .09 + 44                               # under the feet of the letters
    while y < im.height - 20:
        d.line([(0, y), (im.width, y)], fill=60, width=2)
        y += 37 * 2.05
    im.paste((86, 104, 128), (0, 0), lines)
    d = ImageDraw.Draw(im, 'RGBA')
    d.line([(60, 0), (60, im.height)], fill=(150, 60, 50, 110), width=2)
    im.save(file, quality=93)


def folds(file):
    """A sheet folded into a packet: a flap at the top, and the seed showing through the thin paper."""
    im = Image.open(file).convert('RGB')
    w, h = im.size
    shade = Image.new('L', im.size, 128)
    d = ImageDraw.Draw(shade)
    d.polygon([(0, 0), (w, 0), (w * .56, h * .3), (w * .44, h * .3)], fill=146)
    d.line([(0, 0), (w * .44, h * .3), (w * .56, h * .3), (w, 0)], fill=58, width=7)
    d.ellipse([w * .62, h * .74, w * .73, h * .85], fill=112)
    d.ellipse([w * .66, h * .78, w * .69, h * .81], fill=92)
    a = np.asarray(im, np.float32) / 255 * (np.asarray(shade.filter(ImageFilter.GaussianBlur(7)), np.float32)[..., None] / 128)
    save('packet', a)


def lower_half():
    """The lower half of Clara's letter. The tear runs through four large letters; Iris has their tops."""
    w, h = 820, 1180
    word, tear = 'HOPE', 300
    paper('whole', (w, h), [], ('hand.ttf', 52))
    im = Image.open(OUT / 'whole.jpg').convert('RGB')
    ink = Image.new('L', im.size)
    d = ImageDraw.Draw(ink)
    big, hand = (ImageFont.truetype(str(FONTS / f), n) for f, n in (('fell.ttf', 250), ('hand.ttf', 50)))
    for i, letter in enumerate(word):
        d.text((w * (.2 + .2 * i), tear + 52), letter, fill=225, font=big, anchor='ms')
    y = tear + 125
    for line in ('is the word that opens the', 'drawer in the oak chest. Do not', 'let Father find it first.', '', 'Iris has the rest of this page.', 'Tell her that the tree held.', '', '                    Clara'):
        d.text((w * .09, y), line, fill=225, font=hand)
        y += 78
    im.paste((38, 30, 46), (0, 0), ink.filter(ImageFilter.GaussianBlur(.6)))
    # A torn edge: rough, with a pale rim where the paper split.
    x = np.arange(w)
    edge = tear + 10 * np.sin(x / 71) + 6 * np.sin(x / 23 + 1) + np.cumsum(rng.normal(0, 1.1, w)) * .35 + rng.normal(0, 1.3, w)
    below = np.arange(h)[:, None] - edge[None]
    rim = np.clip(1 - below / (7 + 5 * np.sin(x / 13)), 0, 1)[..., None]
    a = mix(np.asarray(im, np.float32) / 255, rgb('efe4c8'), .85 * rim)
    rgba = np.concatenate([a, np.clip(below, 0, 1)[..., None]], -1)
    Image.fromarray((np.clip(rgba, 0, 1) * 255).astype(np.uint8), 'RGBA').crop((0, tear - 30, w, h)).save(OUT / 'half.png')
    (OUT / 'whole.jpg').unlink()


def leaves():
    """Four elm leaves in their autumn colours: lopsided at the stalk, toothed along the edge."""
    n, big = 256, 1024
    sheet = np.zeros((n, n * 4, 4), np.float32)
    y, x = np.mgrid[0:big, 0:big] / big
    for i, (a, b) in enumerate((('c9962c', '8d5a1a'), ('b8842a', '6e4417'), ('a89a3a', '7c6a22'), ('8a5a2a', '4a2f1a'))):
        t = np.clip((y - .06) / .84, 0, 1)                                         # from the tip down to the stalk
        side = np.where(x > .5, 1.0, .9)
        wide = .3 * side * np.sin(np.pi * t ** 1.25) ** 1.05
        out = np.abs(x - .5)
        teeth = .012 * np.abs(((t * 15 + out * 9) % 1) * 2 - 1) + .008 * np.abs(((t * 46 + out * 20) % 1) * 2 - 1)
        body = (out < wide - teeth) & (t > 0) & (t < 1)
        stalk = (out < .007) & (y > .86) & (y < .99)
        vein = np.exp(-(out / .006) ** 2) + .8 * np.exp(-((((t + out * .75) * 12) % 1 - .5) / .07) ** 2) * (out < wide)
        blotch = noise(big, 40)[..., None]
        colour = mix(rgb(a), rgb(b), np.clip(blotch * 1.5 - .4 + .5 * (out / .33)[..., None] ** 2, 0, 1)) * (.9 + .2 * noise(big, 3)[..., None])
        colour = mix(colour, rgb('d8c07a'), .42 * np.clip(vein, 0, 1)[..., None])
        full = np.concatenate([colour, (body | stalk)[..., None].astype(np.float32)], -1)
        im = Image.fromarray((np.clip(full, 0, 1) * 255).astype(np.uint8), 'RGBA').resize((n, n), Image.LANCZOS)
        leaf = np.asarray(im, np.float32) / 255
        leaf[..., :3] = np.where(leaf[..., 3:] < .5, rgb(a) * .8, leaf[..., :3])     # no dark rim where the leaf ends
        sheet[:, i * n:(i + 1) * n] = leaf
    Image.fromarray((sheet * 255).astype(np.uint8), 'RGBA').save(OUT / 'leaves.png')


def tin():
    """A toffee tin after a hundred years in a tree. The lid is above, the sides run along the bottom."""
    w, h, lid = 1024, 1024, 683
    im = Image.new('RGB', (w, h), (33, 62, 58))
    d = ImageDraw.Draw(im)
    gold, cream = (188, 146, 70), (222, 204, 160)
    for inset, width in ((34, 7), (52, 2)):
        d.rounded_rectangle([inset, inset, w - inset, lid - inset], 60 - inset // 2, outline=gold, width=width)
    d.ellipse([w / 2 - 178, lid / 2 - 178, w / 2 + 178, lid / 2 + 178], fill=cream, outline=gold, width=9)
    for k in range(12):
        a = k * np.pi / 6
        d.line([(w / 2 + np.sin(a) * r, lid / 2 - np.cos(a) * r) for r in (138, 160)], fill=(50, 38, 30), width=9)
    for a, r, t in ((4.333 / 12 * 2 * np.pi, 84, 12), (2 * np.pi / 3, 126, 8)):       # twenty past four
        d.line([(w / 2, lid / 2), (w / 2 + np.sin(a) * r, lid / 2 - np.cos(a) * r)], fill=(50, 38, 30), width=t)
    font = ImageFont.truetype(str(FONTS / 'fell.ttf'), 74)
    for x, word in ((168, 'FINE'), (w - 168, 'TOFFEE')):
        t = Image.new('L', (330, 100))
        ImageDraw.Draw(t).text((165, 50), word, fill=255, font=font, anchor='mm')
        t = t.rotate(90, expand=True)
        im.paste(gold, (int(x - t.width / 2), int(lid / 2 - t.height / 2)), t)
    for y in (lid + 60, lid + 215):
        d.rectangle([0, y, w, y + 8], fill=gold)
    scan = load('rusty_painted_metal')
    lay = np.asarray(im, np.float32) / 255
    y, x = np.mgrid[0:h, 0:w]
    edge = np.minimum.reduce([x, w - x, y, np.abs(lid - y)])[..., None] / 130
    wear = noise(1024, 26)[..., None] * .75 + noise(1024, 5)[..., None] * .45 - .3 * np.clip(edge, 0, 1)
    rust = np.clip((wear - .34) * 7, 0, 1)
    brown = mix(rgb('5a2f18'), rgb('2c1a12'), noise(1024, 9)[..., None]) * (.7 + .6 * level(scan))
    save('tin', mix(lay * (.72 + .3 * noise(1024, 2.2)[..., None]), brown, rust))
    save('tin_rough', np.repeat(mix(np.float32(.42), np.float32(.92), rust), 3, -1))


def garden():
    """The view from the windows: half of a panorama, by moonlight in 1926 and at a wet dusk in 2026."""
    Image.MAX_IMAGE_PIXELS = None
    im = Image.open(CACHE / 'garden.jpg')
    im.draft('RGB', (8192, 4096))
    w, h = im.size
    im = im.crop((int(w * .27), int(h * .25), int(w * .77), int(h * .75))).resize((2048, 1024), Image.LANCZOS)   # 180 by 90 degrees
    a = (np.asarray(im, np.float32) / 255) ** 2.2
    grey = a.mean(-1, keepdims=True)
    y = np.linspace(0, 1, 1024, dtype=np.float32)[:, None, None]
    x = np.linspace(0, 1, 2048, dtype=np.float32)[None, :, None]
    mist = np.exp(-((y - .53) / .05) ** 2)
    glow = np.exp(-(((x - .36) / .16) ** 2 + ((y - .2) / .22) ** 2))
    night = mix(grey, a, .25) * rgb('6f8fc4') * .16 * (1 - .55 * (y < .42)) + mist * rgb('4a628c') * .035 + glow * rgb('8fa9d8') * .05
    dusk = mix(grey, a, .45) * rgb('9db4c8') * .5 + mist * rgb('8fa3b3') * .16
    save('garden_1926', np.clip(night, 0, 1) ** (1 / 2.2))
    save('garden_2026', np.clip(dusk, 0, 1) ** (1 / 2.2))


def photograph():
    """Two girls on the lawn, seen from behind: sepia, soft and grainy, as a snapshot of 1926 would be."""
    w, h = 600, 780
    im = Image.new('L', (w, h), 196)
    d = ImageDraw.Draw(im)
    for _ in range(420):                                                          # trees
        x, y, r = rng.uniform(-20, w + 20), rng.normal(300, 62), rng.uniform(14, 52)
        d.ellipse([x - r, y - r, x + r, y + r], fill=int(rng.uniform(78, 138)))
    d.rectangle([0, 385, w, h], fill=150)
    d.polygon([(250, 385), (350, 385), (470, h), (110, h)], fill=182)
    d.rectangle([395, 205, 560, 392], fill=120)                                   # the house, and its study window
    d.polygon([(380, 208), (478, 140), (575, 208)], fill=92)
    for x in (415, 465, 515):
        d.rectangle([x, 240, x + 26, 288], fill=66 if x != 465 else 236)
    im = im.filter(ImageFilter.GaussianBlur(7))
    d = ImageDraw.Draw(im)
    for x, tall, dress, hair in ((248, 0, 232, 52), (352, 18, 96, 74)):
        top = 372 + tall
        d.polygon([(x - 26, top + 60), (x + 26, top + 60), (x + 56, top + 215), (x - 56, top + 215)], fill=dress)
        d.rounded_rectangle([x - 25, top + 34, x + 25, top + 104], 14, fill=dress)
        d.ellipse([x - 25, top - 26, x + 25, top + 30], fill=hair)
        d.rounded_rectangle([x - 22, top, x + 22, top + 58], 12, fill=hair)
        for s in (-1, 1):
            d.line([(x + s * 13, top + 212), (x + s * 13, top + 268)], fill=62, width=12)
            d.line([(x + s * 22, top + 48), (x + s * 50, top + 128)], fill=172, width=12)
    d.ellipse([293, 498, 309, 514], fill=178)                                     # holding hands
    g = np.asarray(im.filter(ImageFilter.GaussianBlur(2.4)), np.float32)[..., None] / 255
    y, x = np.mgrid[0:h, 0:w]
    vignette = 1 - .45 * (((x / w - .5) ** 2 + (y / h - .5) ** 2) * 2)[..., None]
    save('photo', mix(rgb('2e2013'), rgb('e2cfa4'), np.clip(g * vignette + rng.normal(0, .03, (h, w, 1)), 0, 1)))


for make in (walls, woods, cloth, rug, books, papers, photograph, leaves, tin, garden):
    if not sys.argv[3:] or make.__name__ in sys.argv[3:]:
        make()
print(sorted(p.name for p in OUT.iterdir()))
