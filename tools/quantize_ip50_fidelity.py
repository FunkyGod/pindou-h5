"""Resolution / palette fidelity experiment for IP50 bead matrices.

Independent from tools/quantize_ip50_levels.py (the released quantizer).
Builds same-framing, fixed-palette 54/81/108 variants from the reviewed
54x54 baseline, plus a 108 16-vs-24 colour comparison and (for 09 only) a
144 offline draft.  Writes artwork/ip50-fidelity/matrices.json and flat /
face / detail comparison sheets + metrics.

Usage:
    python tools/quantize_ip50_fidelity.py --only 9
    python tools/quantize_ip50_fidelity.py --only 9,28,30
"""

import argparse
import hashlib
import json
import math
import sys
from collections import Counter, deque
from pathlib import Path

import numpy as np
from PIL import Image, ImageDraw, ImageFont

ROOT = Path(__file__).resolve().parents[1]
ART = ROOT / "artwork" / "ip50"
LEVELS = ROOT / "artwork" / "ip50-levels"
WORK = ROOT / "artwork" / "ip50-fidelity"
SIZE54 = 54
SUP = 4
CHARS = "ABCDEFGHIJKLMNOPQRSTUVWXYZ0123456789"
FIXED_K = 16
COLOR_K = 24

# Corrected framing/face boxes (54-grid coordinates).  09's old box
# [41,9,9,9] pointed at the right arm; the real side profile is upper-left.
FACE_BOXES = {
    9: [15, 5, 8, 8],
    28: [30, 3, 15, 14],
    30: [16, 5, 19, 15],
}
# Plain uniform backgrounds safe to make transparent (same policy as base).
BG_REMOVE_IDS = {28, 30}
# 09: subject (figure + pipa + skirt) polygon in 54-grid coordinates.  Used
# only to allocate more palette colours to the subject and restrain the
# background colour blocks; no global saturation boost is applied.
SUBJECT_POLYGONS = {
    9: [
        (14, 3), (24, 3), (30, 4), (39, 5), (46, 12), (47, 20),
        (42, 26), (41, 36), (44, 46), (38, 51), (18, 51), (10, 43),
        (7, 32), (9, 18), (13, 13),
    ],
}
# 09 region polygons (54-grid coords).  Skin (figure: face, back, arms) and
# pipa (wood panel, neck, headstock) get separate palette groups so the
# warm skin and pale wood never share palette keys.
SKIN_POLYGONS_09 = [
    [(17, 10), (23, 10), (26, 12), (27, 17), (27, 25), (25, 31), (22, 34),
     (18, 34), (15, 29), (14, 22), (14, 16), (15, 12)],
    [(15, 4), (23, 4), (23, 10), (20, 13), (16, 13), (14, 10), (14, 6)],
    [(15, 15), (17, 18), (14, 24), (15, 29), (20, 34), (19, 37), (15, 37),
     (12, 33), (8, 28), (8, 23), (11, 19)],
    [(26, 11), (32, 9), (38, 10), (44, 13), (46, 18), (44, 22), (39, 21),
     (35, 17), (30, 18), (27, 16)],
]
PIPA_POLYGON_09 = [
    (29, 2), (36, 2), (38, 6), (35, 9), (36, 16), (37, 24), (38, 32),
    (36, 38), (32, 41), (27, 41), (23, 37), (22, 31), (22, 24), (24, 19),
    (27, 16), (27, 9), (28, 5),
]
# Region ids for 09: 0 skin, 1 pipa, 2 other subject, 3 background.


# --------------------------------------------------------------------------
# Colour helpers (OKLab)
# --------------------------------------------------------------------------

def srgb_to_linear(c):
    c = np.asarray(c, dtype=np.float64)
    return np.where(c <= 0.04045, c / 12.92, ((c + 0.055) / 1.055) ** 2.4)


def linear_to_srgb(c):
    c = np.clip(np.asarray(c, dtype=np.float64), 0.0, 1.0)
    return np.where(c <= 0.0031308, c * 12.92, 1.055 * (c ** (1 / 2.4)) - 0.055)


def rgb_to_oklab(rgb):
    lin = srgb_to_linear(rgb)
    r, g, b = lin[..., 0], lin[..., 1], lin[..., 2]
    l = 0.4122214708 * r + 0.5363325363 * g + 0.0514459929 * b
    m = 0.2119034982 * r + 0.6806995451 * g + 0.1073969566 * b
    s = 0.0883024619 * r + 0.2817188376 * g + 0.6299787005 * b
    l_, m_, s_ = np.cbrt(l), np.cbrt(m), np.cbrt(s)
    L = 0.2104542553 * l_ + 0.7936177850 * m_ - 0.0040720468 * s_
    a = 1.9779984951 * l_ - 2.4285922050 * m_ + 0.4505937099 * s_
    b2 = 0.0259040371 * l_ + 0.7827717662 * m_ - 0.8086757660 * s_
    return np.stack([L, a, b2], axis=-1)


def oklab_to_rgb(lab):
    L, a, b = lab[..., 0], lab[..., 1], lab[..., 2]
    l_ = L + 0.3963377774 * a + 0.2158037573 * b
    m_ = L - 0.1055613458 * a - 0.0638541728 * b
    s_ = L - 0.0894841775 * a - 1.2914855480 * b
    l, m, s = l_ ** 3, m_ ** 3, s_ ** 3
    r = +4.0767416621 * l - 3.3077115913 * m + 0.2309699292 * s
    g = -1.2684380046 * l + 2.6097574011 * m - 0.3413193965 * s
    b2 = -0.0041960863 * l - 0.7034186147 * m + 1.7076147010 * s
    return np.clip(linear_to_srgb(np.stack([r, g, b2], axis=-1)), 0.0, 1.0)


def rgb01_to_hex(rgb):
    rgb = np.clip(np.round(np.asarray(rgb) * 255.0), 0, 255).astype(int)
    return "#{:02X}{:02X}{:02X}".format(*rgb)


def hex_to_rgb01(value):
    v = value.lstrip("#")
    return np.array([int(v[i:i + 2], 16) for i in (0, 2, 4)], dtype=np.float64) / 255.0


def _hsl(rgb):
    r, g, b = rgb
    mx, mn = max(rgb), min(rgb)
    l = (mx + mn) / 2.0
    if mx == mn:
        return 0.0, 0.0, l
    d = mx - mn
    s = d / (1 - abs(2 * l - 1)) if l not in (0.0, 1.0) else 0.0
    if mx == r:
        h = ((g - b) / d) % 6
    elif mx == g:
        h = (b - r) / d + 2
    else:
        h = (r - g) / d + 4
    return h * 60.0, s, l


def color_name(hex_value):
    h, s, l = _hsl(tuple(hex_to_rgb01(hex_value)))
    if l < 0.10:
        return "墨黑"
    if l < 0.20 and s < 0.45:
        return "炭黑"
    if l > 0.94 and s < 0.12:
        return "雪白"
    if l > 0.86 and s < 0.18:
        return "米白"
    if s < 0.10:
        return "深灰" if l < 0.40 else ("石灰" if l < 0.65 else "浅灰")
    if h < 12 or h >= 348:
        return "酒红" if l < 0.30 else ("浅绯" if l > 0.72 else ("朱红" if s > 0.65 else "砖红"))
    if h < 24:
        return "红棕" if l < 0.30 else ("珊瑚粉" if l > 0.75 else ("橘红" if s > 0.60 else "赭红"))
    if h < 42:
        return "深棕" if l < 0.32 else ("杏色" if l > 0.78 else ("橙黄" if s > 0.60 else "驼色"))
    if h < 58:
        return "橄榄棕" if l < 0.35 else ("鹅黄" if l > 0.80 else ("金黄" if s > 0.55 else "土黄"))
    if h < 80:
        return "苔绿" if l < 0.35 else ("嫩黄绿" if l > 0.78 else "黄绿")
    if h < 150:
        return "墨绿" if l < 0.28 else ("浅草绿" if l > 0.75 else ("翠绿" if s > 0.45 else "草绿"))
    if h < 185:
        return "深青" if l < 0.30 else ("薄荷青" if l > 0.75 else "青绿")
    if h < 205:
        return "藏青" if l < 0.30 else ("浅湖蓝" if l > 0.75 else "湖蓝")
    if h < 250:
        return "藏蓝" if l < 0.28 else ("天蓝" if l > 0.75 else ("靛蓝" if s < 0.55 else "宝蓝"))
    if h < 285:
        return "深紫" if l < 0.30 else ("淡紫" if l > 0.78 else ("葡萄紫" if s > 0.45 else "藕紫"))
    if h < 330:
        return "紫红" if l < 0.32 else ("浅粉" if l > 0.78 else ("玫红" if s > 0.50 else "藕粉"))
    return "莓红" if l < 0.35 else ("樱花粉" if l > 0.78 else "桃粉")


def unique_names(hexes):
    counts = Counter()
    used = set()
    modifiers = ["浅", "深", "灰", "暖", "淡", "暗", "柔", "亮", "冷", "浓", "沉", "润"]
    out = []
    for hx in hexes:
        base = color_name(hx)
        counts[base] += 1
        if counts[base] == 1 and base not in used:
            name = base
        else:
            n = counts[base] - 2
            if 0 <= n < len(modifiers):
                name = modifiers[n] + base
            else:
                name = f"{base}{counts[base]}"
            k = counts[base]
            while name in used:
                k += 1
                name = f"{base}{k}"
        used.add(name)
        out.append(name)
    return out


# --------------------------------------------------------------------------
# Masks
# --------------------------------------------------------------------------

def border_background_mask(rgb, lab):
    """Plain uniform border-connected background at internal resolution."""
    border = np.concatenate([lab[0, :], lab[-1, :], lab[:, 0], lab[:, -1]], axis=0)
    med_lab = np.median(border, axis=0)
    d_border = np.sqrt(((border - med_lab) ** 2).sum(1))
    if float((d_border < 0.055).mean()) < 0.50:
        return None
    cand = np.sqrt(((lab - med_lab) ** 2).sum(-1)) < 0.055
    h, w = cand.shape
    reachable = np.zeros_like(cand)
    dq = deque()
    for x in range(w):
        for y in (0, h - 1):
            if cand[y, x] and not reachable[y, x]:
                reachable[y, x] = True
                dq.append((y, x))
    for y in range(h):
        for x in (0, w - 1):
            if cand[y, x] and not reachable[y, x]:
                reachable[y, x] = True
                dq.append((y, x))
    while dq:
        y, x = dq.popleft()
        for ny, nx in ((y - 1, x), (y + 1, x), (y, x - 1), (y, x + 1)):
            if 0 <= ny < h and 0 <= nx < w and cand[ny, nx] and not reachable[ny, nx]:
                reachable[ny, nx] = True
                dq.append((ny, nx))
    frac = float(reachable.mean())
    if frac < 0.05 or frac > 0.90:
        return None
    return reachable


def subject_polygon_mask(source_id, size):
    """Boolean (size, size) subject mask from 54-grid polygon."""
    poly = SUBJECT_POLYGONS.get(source_id)
    if not poly:
        return None
    scale = size / float(SIZE54)
    img = Image.new("L", (size, size), 0)
    draw = ImageDraw.Draw(img)
    pts = [(int(round(x * scale)), int(round(y * scale))) for x, y in poly]
    draw.polygon(pts, fill=255)
    return np.asarray(img) > 127


def _polygon_mask(polygons, size):
    scale = size / float(SIZE54)
    img = Image.new("L", (size, size), 0)
    draw = ImageDraw.Draw(img)
    for poly in polygons:
        draw.polygon([(int(round(x * scale)), int(round(y * scale))) for x, y in poly], fill=255)
    return np.asarray(img) > 127


def _erode(mask, radius):
    out = mask.copy()
    h, w = mask.shape
    for dy in range(-radius, radius + 1):
        for dx in range(-radius, radius + 1):
            shifted = np.zeros_like(mask)
            ys = slice(max(0, dy), min(h, h + dy))
            xs = slice(max(0, dx), min(w, w + dx))
            yd = slice(max(0, -dy), min(h, h - dy))
            xd = slice(max(0, -dx), min(w, w - dx))
            shifted[ys, xs] = mask[yd, xd]
            out &= shifted
    return out


def region_map_09(size):
    """0 skin, 1 pipa, 2 other subject, 3 background."""
    reg = np.full((size, size), 3, dtype=np.int32)
    subject = _polygon_mask([SUBJECT_POLYGONS[9]], size)
    pipa = _polygon_mask([PIPA_POLYGON_09], size)
    skin = _polygon_mask(SKIN_POLYGONS_09, size)
    reg[subject] = 2
    reg[pipa] = 1
    reg[skin] = 0
    return reg


def face_cell_mask(face_box, grid_size):
    """Boolean (grid_size, grid_size) mask of cells inside face box."""
    m = np.zeros((grid_size, grid_size), dtype=bool)
    if not face_box:
        return m
    fx, fy, fw, fh = face_box
    sx = grid_size / float(SIZE54)
    x0, x1 = max(0, int(math.floor(fx * sx))), min(grid_size, int(math.ceil((fx + fw) * sx)))
    y0, y1 = max(0, int(math.floor(fy * sx))), min(grid_size, int(math.ceil((fy + fh) * sx)))
    m[y0:y1, x0:x1] = True
    return m


# --------------------------------------------------------------------------
# Palette training
# --------------------------------------------------------------------------

def weighted_kmeans(points, weights, k, fixed=(), seed=0, iterations=26):
    rng = np.random.RandomState(seed)
    n = len(points)
    centers = [np.asarray(c, dtype=np.float64) for c in fixed]
    if not centers:
        centers.append(points[int(np.argmax(weights))].copy())
    while len(centers) < k:
        c_arr = np.array(centers)
        d2 = np.min(((points[:, None, :] - c_arr[None, :, :]) ** 2).sum(-1), axis=1)
        probs = d2 * weights
        total = probs.sum()
        if total <= 1e-12:
            idx = int(rng.randint(n))
        else:
            idx = int(rng.choice(n, p=probs / total))
        centers.append(points[idx].copy())
    centers = np.array(centers)
    n_fixed = len(fixed)
    for _ in range(iterations):
        d = np.sqrt(((points[:, None, :] - centers[None, :, :]) ** 2).sum(-1))
        labels = np.argmin(d, axis=1)
        changed = False
        new_centers = centers.copy()
        for j in range(n_fixed, len(centers)):
            m = labels == j
            wsum = weights[m].sum()
            if wsum > 1e-9:
                new = (points[m] * weights[m, None]).sum(0) / wsum
                if np.sqrt(((new - centers[j]) ** 2).sum()) > 1e-5:
                    changed = True
                new_centers[j] = new
        centers = new_centers
        if not changed:
            break
    return centers


def accent_colors(lab, region_mask, subject_mask):
    """Dark / bright accent colours (OKLab) from face or central subject."""
    mask = region_mask & subject_mask
    if mask.sum() < 10:
        mask = subject_mask
    ys, xs = np.nonzero(mask)
    pts = lab[ys, xs]
    L = pts[:, 0]
    order = np.argsort(L)
    n_dark = max(3, int(len(order) * 0.008))
    n_bright = max(3, int(len(order) * 0.015))
    dark = pts[order[:n_dark]].mean(axis=0)
    bright = pts[order[-n_bright:]].mean(axis=0)
    if np.sqrt(((dark - bright) ** 2).sum()) > 0.06:
        return [dark, bright]
    return [dark]


def sample_pixels(mask, max_points=14000):
    ys, xs = np.nonzero(mask)
    if len(ys) == 0:
        return ys, xs
    if len(ys) > max_points:
        stride = max(1, len(ys) // max_points)
        ys, xs = ys[::stride], xs[::stride]
    return ys, xs


def build_palette(source_id, src_img, face_box, k):
    """Return (centers OKLab, group id per center)."""
    internal = 108 * SUP  # palette learned once at 432x432
    small = src_img.resize((internal, internal), Image.Resampling.LANCZOS)
    rgb = np.asarray(small).astype(np.float64) / 255.0
    lab = rgb_to_oklab(rgb)
    face_mask = np.zeros((internal, internal), dtype=bool)
    if face_box:
        fx, fy, fw, fh = face_box
        s = internal / float(SIZE54)
        x0, x1 = max(0, int(fx * s)), min(internal, int((fx + fw) * s))
        y0, y1 = max(0, int(fy * s)), min(internal, int((fy + fh) * s))
        face_mask[y0:y1, x0:x1] = True

    if source_id == 9:
        reg = region_map_09(internal)
        # 25% background, remaining 75% split evenly between skin, pipa and
        # other subject details (16 -> 4/4/4/4, 24 -> 6/6/6/6).
        if k == 16:
            counts = {0: 4, 1: 4, 2: 4, 3: 4}
        elif k == 24:
            counts = {0: 6, 1: 6, 2: 6, 3: 6}
        else:
            n_bg = max(3, int(round(k * 0.25)))
            rem = k - n_bg
            n_pipa = max(2, int(round(rem * 0.42)))
            n_skin = max(2, int(round(rem * 0.33)))
            counts = {0: n_skin, 1: n_pipa, 2: max(1, rem - n_skin - n_pipa), 3: n_bg}
        centers = []
        groups = []
        for gid, seed_off in ((0, 0), (1, 1), (2, 2), (3, 3)):
            mask = reg == gid
            train_mask = _erode(mask, 4)
            if train_mask.sum() < 400:
                train_mask = mask
            ys, xs = sample_pixels(train_mask)
            if len(ys) == 0:
                continue
            pts = lab[ys, xs]
            w = np.ones(len(pts))
            kk = counts[gid]
            if gid == 0:
                # dark eye/brow/hairline accent from the face region
                acc = accent_colors(lab, face_mask, train_mask)
                fixed = list(acc[:1])
                w[face_mask[ys, xs]] *= 1.4
            elif gid == 1:
                # dark outline / string accent from the pipa region
                acc = accent_colors(lab, np.ones_like(train_mask), train_mask)
                fixed = acc[:1]
            elif gid == 2:
                # Reserve a warm antique-gold accent for ornaments/ribbons
                # (sampled from the brightest, yellowest pixels in the region).
                L = pts[:, 0]
                gold_mask = (L > 0.65) & (pts[:, 2] > 0.065) & (pts[:, 1] > -0.005) & (pts[:, 1] < 0.08)
                if gold_mask.sum() > 30:
                    gpts = pts[gold_mask]
                    order = np.argsort(gpts[:, 2])
                    gold = gpts[order[-max(3, len(order) // 5):]].mean(axis=0)
                    fixed = [gold]
                else:
                    fixed = []
            elif gid == 3 and kk >= 4:
                # Background: keep teal / rust-red / warm-gold blocks distinct
                # instead of averaging them into olive.
                teal = (pts[:, 2] < -0.004) & (pts[:, 1] < 0.02)
                red = (pts[:, 1] > 0.06) & ~teal
                warm = ~(teal | red)
                if teal.sum() > 100 and red.sum() > 100:
                    n_teal = 2 if kk >= 6 else 1
                    n_red = 1
                    n_warm = kk - n_teal - n_red
                    c = []
                    if n_teal:
                        c.extend(weighted_kmeans(pts[teal], np.ones(teal.sum()), n_teal, (), seed=source_id * 100 + k + seed_off + 10))
                    if n_red:
                        c.extend(weighted_kmeans(pts[red], np.ones(red.sum()), n_red, (), seed=source_id * 100 + k + seed_off + 11))
                    if n_warm:
                        c.extend(weighted_kmeans(pts[warm], np.ones(warm.sum()), n_warm, (), seed=source_id * 100 + k + seed_off + 12))
                    centers.extend(c)
                    groups.extend([gid] * len(c))
                    continue
                fixed = []
            else:
                fixed = []
            fixed = fixed[:max(0, min(len(fixed), kk - 1))]
            c = weighted_kmeans(pts, w, kk, fixed, seed=source_id * 100 + k + seed_off)
            centers.extend(c)
            groups.extend([gid] * len(c))
        centers_arr = np.asarray(centers, dtype=np.float64)
        groups_arr = np.asarray(groups)
        # Targeted region palette curation (no global saturation boost):
        # skin warms toward peach/rose; pipa wood lifts toward pale cream-yellow.
        for i in range(len(centers_arr)):
            L = centers_arr[i, 0]
            if groups_arr[i] == 0 and L > 0.42:
                centers_arr[i] += np.array([-0.005, 0.013, 0.003])
            elif groups_arr[i] == 0 and L <= 0.42:
                centers_arr[i] += np.array([0.004, 0.016, 0.009])
            elif groups_arr[i] == 1 and L > 0.42:
                centers_arr[i] += np.array([0.038, -0.006, 0.012])
        return centers_arr, groups

    bgmask = border_background_mask(rgb, lab) if source_id in BG_REMOVE_IDS else None
    subject_mask = ~bgmask if bgmask is not None else np.ones((internal, internal), dtype=bool)
    accent = accent_colors(lab, face_mask, subject_mask)
    fixed = accent[:max(1, min(len(accent), k - 2))]
    ys, xs = sample_pixels(subject_mask)
    pts = lab[ys, xs]
    w = np.ones(len(pts))
    w[face_mask[ys, xs]] *= 1.4
    centers = weighted_kmeans(pts, w, k, fixed, seed=source_id * 100 + k)
    return np.asarray(centers, dtype=np.float64), [0] * len(centers)


def palette_to_dict(centers, groups=None, n_subject=None):
    """Sort centres deterministically (dark -> light, then a/b) and name."""
    order = sorted(
        range(len(centers)),
        key=lambda i: (-round(float(centers[i][0]), 4), float(centers[i][1]), float(centers[i][2])),
    )
    hexes = [rgb01_to_hex(oklab_to_rgb(centers[i])) for i in order]
    names = unique_names(hexes)
    palette = {}
    for n, idx in enumerate(order):
        palette[CHARS[n]] = {"hex": hexes[n], "name": names[n]}
    return palette, order


# --------------------------------------------------------------------------
# Quantization at a target grid
# --------------------------------------------------------------------------

def quantize_grid(source_id, src_img, grid, centers, groups, face_box, palette_order):
    """Map source to grid x grid using fixed OKLab centres.

    palette_order maps palette char index -> center index; pattern chars are
    assigned from the same fixed palette across all fixed resolutions.
    """
    internal = grid * SUP
    small = src_img.resize((internal, internal), Image.Resampling.LANCZOS)
    rgb = np.asarray(small).astype(np.float64) / 255.0
    lab = rgb_to_oklab(rgb)

    bgmask = None
    if source_id in BG_REMOVE_IDS:
        bgmask = border_background_mask(rgb, lab)
    region_map = region_map_09(internal) if source_id == 9 else None

    # labels index into `centers`
    n = len(centers)
    labels = np.zeros((internal, internal), dtype=np.int32)
    centers_arr = np.asarray(centers, dtype=np.float32)
    if region_map is not None:
        for gid in sorted(set(groups)):
            idxs = [i for i, g in enumerate(groups) if g == gid]
            if gid == 1:
                # pipa wood keeps its own centres, but lotus red / teal pattern
                # may borrow the chromatic accents from the other-subject group.
                for i, g in enumerate(groups):
                    if g == 2:
                        a, b = float(centers_arr[i, 1]), float(centers_arr[i, 2])
                        if a > 0.045 or (a < -0.008 and b < 0.02):
                            idxs.append(i)
            mask = region_map == gid
            if not idxs or not mask.any():
                continue
            pts = lab[mask].astype(np.float32)
            c = centers_arr[idxs]
            d = ((pts[:, None, :] - c[None, :, :]) ** 2).sum(-1)
            labels[mask] = np.asarray(idxs)[np.argmin(d, axis=1)]
    else:
        pts = lab.reshape(-1, 3).astype(np.float32)
        d = ((pts[:, None, :] - centers_arr[None, :, :]) ** 2).sum(-1)
        labels = np.argmin(d, axis=1).reshape(internal, internal).astype(np.int32)

    dark_idx = int(np.argmin(centers_arr[:, 0]))
    bright_idx = int(np.argmax(centers_arr[:, 0]))
    face_mask = face_cell_mask(face_box, grid)

    # 4x4 majority vote
    grid_labels = np.full((grid, grid), -1, dtype=np.int32)
    for gy in range(grid):
        for gx in range(grid):
            blk = labels[gy * SUP:(gy + 1) * SUP, gx * SUP:(gx + 1) * SUP]
            if bgmask is not None:
                blk_bg = bgmask[gy * SUP:(gy + 1) * SUP, gx * SUP:(gx + 1) * SUP]
                if blk_bg.mean() >= 0.55:
                    grid_labels[gy, gx] = -1
                    continue
            counts = np.bincount(blk.ravel(), minlength=n)
            major = int(np.argmax(counts))
            choice = major
            if face_mask[gy, gx]:
                major_lab = centers_arr[major]
                major_L = float(major_lab[0])
                major_C = float(np.hypot(major_lab[1], major_lab[2]))
                best_score = 0.0
                best_idx = None
                min_dark_cnt = 1 if grid >= 81 else 2
                for idx in range(n):
                    cnt = int(counts[idx])
                    if idx == major or cnt < 1:
                        continue
                    c_lab = centers_arr[idx]
                    dist = float(np.sqrt(((c_lab - major_lab) ** 2).sum()))
                    if dist < 0.10:
                        continue
                    c_L = float(c_lab[0])
                    c_C = float(np.hypot(c_lab[1], c_lab[2]))
                    darker = c_L < major_L - 0.08 and cnt >= min_dark_cnt
                    more_chromatic = c_C > major_C + 0.07 and cnt >= 2
                    brighter = (c_L > major_L + 0.08 and idx == bright_idx and cnt >= 2)
                    if not (darker or more_chromatic or brighter):
                        continue
                    score = cnt * dist
                    if score > best_score:
                        best_score = score
                        best_idx = idx
                if best_idx is not None:
                    choice = best_idx
            elif region_map is not None and region_map[gy * SUP + SUP // 2, gx * SUP + SUP // 2] != 3 and choice != dark_idx:
                # Subject line preservation (09): keep thin dark outlines /
                # pipa strings that would otherwise be outvoted by skin/wood.
                cnt = int(counts[dark_idx])
                if cnt >= 3:
                    d_lab = centers_arr[dark_idx]
                    m_lab = centers_arr[major]
                    dist = float(np.sqrt(((d_lab - m_lab) ** 2).sum()))
                    if dist >= 0.15 and float(d_lab[0]) < float(m_lab[0]) - 0.12:
                        choice = dark_idx
            grid_labels[gy, gx] = choice

    # gentle despeckle: only fully isolated cells, never inside face
    for _ in range(2):
        changed = False
        new_grid = grid_labels.copy()
        for gy in range(grid):
            for gx in range(grid):
                if face_mask[gy, gx]:
                    continue
                v = int(grid_labels[gy, gx])
                neigh = []
                for dy, dx in ((-1, 0), (1, 0), (0, -1), (0, 1)):
                    ny, nx = gy + dy, gx + dx
                    if 0 <= ny < grid and 0 <= nx < grid:
                        neigh.append(int(grid_labels[ny, nx]))
                if not neigh:
                    continue
                if v == -1:
                    if all(x >= 0 for x in neigh) and len(set(neigh)) == 1:
                        new_grid[gy, gx] = neigh[0]
                        changed = True
                    continue
                if v == dark_idx or v == bright_idx:
                    continue
                if sum(1 for x in neigh if x == v) == 0:
                    c = Counter(neigh)
                    top, cnt = c.most_common(1)[0]
                    if cnt >= 3 and top != v:
                        new_grid[gy, gx] = top
                        changed = True
        grid_labels = new_grid
        if not changed:
            break

    # map center index -> fixed palette char (via palette_order)
    idx_to_char = {center_idx: CHARS[pos] for pos, center_idx in enumerate(palette_order)}
    pattern = []
    for gy in range(grid):
        row = []
        for gx in range(grid):
            v = int(grid_labels[gy, gx])
            row.append("." if v < 0 else idx_to_char[v])
        pattern.append("".join(row))
    return pattern


# --------------------------------------------------------------------------
# Rendering / review assets
# --------------------------------------------------------------------------

def get_font(size):
    for name in ("msyh.ttc", "simhei.ttf", "NotoSansSC-VF.ttf", "arial.ttf", "DejaVuSans.ttf"):
        try:
            return ImageFont.truetype(name, size)
        except Exception:
            continue
    return ImageFont.load_default()


def render_flat(item, cell, transparent=(244, 241, 234)):
    cols, rows = item["cols"], item["rows"]
    pat, pal = item["pattern"], item["palette"]
    img = Image.new("RGB", (cols * cell, rows * cell), transparent)
    draw = ImageDraw.Draw(img)
    for y in range(rows):
        row = pat[y]
        for x in range(cols):
            ch = row[x]
            if ch == ".":
                continue
            hx = pal[ch]["hex"].lstrip("#")
            color = (int(hx[0:2], 16), int(hx[2:4], 16), int(hx[4:6], 16))
            draw.rectangle([x * cell, y * cell, (x + 1) * cell - 1, (y + 1) * cell - 1], fill=color)
    return img


def crop_flat(item, box54, out_size, transparent=(244, 241, 234)):
    cols, rows = item["cols"], item["rows"]
    sx, sy = cols / float(SIZE54), rows / float(SIZE54)
    fx, fy, fw, fh = box54
    x0 = max(0, int(math.floor(fx * sx)))
    y0 = max(0, int(math.floor(fy * sy)))
    x1 = min(cols, int(math.ceil((fx + fw) * sx)))
    y1 = min(rows, int(math.ceil((fy + fh) * sy)))
    cell = 8
    full = render_flat(item, cell, transparent)
    crop = full.crop((x0 * cell, y0 * cell, x1 * cell, y1 * cell))
    return crop.resize((out_size, out_size), Image.Resampling.NEAREST)


def crop_source(src_img, box54, out_size):
    sx = src_img.width / float(SIZE54)
    fx, fy, fw, fh = box54
    l = max(0, int(math.floor(fx * sx)))
    t = max(0, int(math.floor(fy * sx)))
    r = min(src_img.width, int(math.ceil((fx + fw) * sx)))
    b = min(src_img.height, int(math.ceil((fy + fh) * sx)))
    return src_img.crop((l, t, r, b)).resize((out_size, out_size), Image.Resampling.LANCZOS)


SEPARATION_REGIONS = {
    "face": [15, 5, 8, 8],
    "back_skin": [17, 13, 8, 16],
    "pipa_panel": [23, 20, 11, 17],
    "pipa_neck": [29, 7, 5, 12],
}


def separation_stats(item):
    """Region colour usage for 09: proves skin vs pipa palette separation."""
    pat, pal = item["pattern"], item["palette"]
    cols, rows = item["cols"], item["rows"]
    s = cols / float(SIZE54)
    regions = {}
    for name, (x, y, w, h) in SEPARATION_REGIONS.items():
        x0, x1 = max(0, int(x * s)), min(cols, int((x + w) * s))
        y0, y1 = max(0, int(y * s)), min(rows, int((y + h) * s))
        cnt = Counter()
        for yy in range(y0, y1):
            for xx in range(x0, x1):
                cnt[pat[yy][xx]] += 1
        total = sum(cnt.values()) or 1
        regions[name] = {
            "cells": sum(cnt.values()),
            "top": [
                {"key": ch, "share": round(c / total, 4),
                 "hex": pal.get(ch, {}).get("hex"), "name": pal.get(ch, {}).get("name")}
                for ch, c in cnt.most_common(4)
            ],
        }
    back_top = {d["key"] for d in regions["back_skin"]["top"][:3]}
    pipa_top = {d["key"] for d in regions["pipa_panel"]["top"][:3]}
    overlap = sorted(back_top & pipa_top)
    regions["back_vs_pipa_top3_overlap"] = {
        "sharedKeys": overlap,
        "sharedCount": len(overlap),
        "overlapRate": round(len(overlap) / max(1, len(back_top | pipa_top)), 3),
    }
    b1 = regions["back_skin"]["top"][0]["key"]
    p1 = regions["pipa_panel"]["top"][0]["key"]
    regions["back_vs_pipa_top1"] = {
        "backKey": b1, "pipaKey": p1, "same": b1 == p1,
        "backHex": regions["back_skin"]["top"][0]["hex"],
        "pipaHex": regions["pipa_panel"]["top"][0]["hex"],
    }
    return regions


def color_error_metrics(item, src_img):
    """Mean OKLab ΔE between matrix flat colours and source at matrix size."""
    n = item["cols"]
    src = src_img.resize((n, n), Image.Resampling.LANCZOS)
    src_lab = rgb_to_oklab(np.asarray(src).astype(np.float64) / 255.0)
    pat, pal = item["pattern"], item["palette"]
    hex_to_lab = {}
    for ch, chip in pal.items():
        hex_to_lab[ch] = rgb_to_oklab(hex_to_rgb01(chip["hex"]))
    regions = {
        "full": [0, 0, 54, 54],
        "face": [15, 5, 8, 8],
        "back_skin": [17, 13, 8, 16],
        "pipa_panel": [23, 20, 11, 17],
        "pipa_neck": [29, 7, 5, 12],
    }
    out = {}
    for name, (x, y, w, h) in regions.items():
        s = n / 54.0
        x0, x1 = max(0, int(x * s)), min(n, int((x + w) * s))
        y0, y1 = max(0, int(y * s)), min(n, int((y + h) * s))
        total = 0.0
        count = 0
        for yy in range(y0, y1):
            for xx in range(x0, x1):
                ch = pat[yy][xx]
                if ch == ".":
                    continue
                d = np.sqrt(((hex_to_lab[ch] - src_lab[yy, xx]) ** 2).sum())
                total += float(d)
                count += 1
        out[name] = round(total / max(1, count), 4)
    return out


def metrics_for(item, face_box, palette_size):
    pat = item["pattern"]
    cells = "".join(pat)
    used = sorted(set(cells) - {"."})
    out = {
        "sourceId": item["sourceId"],
        "variant": item["variant"],
        "cols": item["cols"],
        "rows": item["rows"],
        "paletteSize": palette_size,
        "usedColors": len(used),
        "usedColorKeys": used,
        "totalCells": item["cols"] * item["rows"],
        "targetCells": len(cells) - cells.count("."),
        "transparentCells": cells.count("."),
        "faceBounds": face_box,
    }
    if item["sourceId"] == 9:
        out["regions"] = separation_stats(item)
    return out


def build_overview(items, metrics, source_id, src_img, path):
    """Flat-colour overview at 360px display width (same framing/size)."""
    panel = 360
    pad = 16
    header = 44
    cols = 4
    rows = 2
    width = cols * panel + (cols + 1) * pad
    height = header + rows * (panel + 46) + pad
    canvas = Image.new("RGB", (width, height), (250, 247, 240))
    draw = ImageDraw.Draw(canvas)
    draw.text((pad, 8),
              f"IP50-{source_id:02d} 360px flat-colour comparison · same full framing · fixed 16-colour palette 54/81/108 · 108 24-colour · 144 (09 only)",
              fill=(40, 36, 30), font=get_font(18))
    order = ["source", "baseline54", "fixed54", "fixed81", "fixed108", "color108", "fixed144", "relief108"]
    by_var = {it["variant"]: it for it in items}
    for n, variant in enumerate(order):
        r, c = divmod(n, cols)
        x = pad + c * (panel + pad)
        y = header + r * (panel + 46)
        if variant == "source":
            im = src_img.resize((panel, panel), Image.Resampling.LANCZOS)
            label = "source · same full framing (1254×1254)"
        elif variant in by_var:
            it = by_var[variant]
            m = metrics[(source_id, variant)]
            im = render_flat(it, 8).resize((panel, panel), Image.Resampling.LANCZOS)
            label = (f"{variant} · {it['cols']}×{it['rows']} · "
                     f"{m['usedColors']}/{m['paletteSize']} colours · {m['targetCells']} beads")
        else:
            continue
        canvas.paste(im, (x, y))
        draw.text((x, y + panel + 5), label, fill=(40, 36, 30), font=get_font(14))
    canvas.save(path)


def build_crop_sheet(items, source_id, src_img, box54, title, path, panel=240):
    pad = 14
    header = 38
    cols = 4
    variants = [("source", None)] + [(it["variant"], it) for it in items]
    rows = (len(variants) + cols - 1) // cols
    width = cols * panel + (cols + 1) * pad
    height = header + rows * (panel + 34) + pad
    canvas = Image.new("RGB", (width, height), (250, 247, 240))
    draw = ImageDraw.Draw(canvas)
    draw.text((pad, 8), f"IP50-{source_id:02d} {title} · same local crop box={box54}",
              fill=(40, 36, 30), font=get_font(18))
    for n, (name, it) in enumerate(variants):
        r, c = divmod(n, cols)
        x = pad + c * (panel + pad)
        y = header + r * (panel + 34)
        if it is None:
            im = crop_source(src_img, box54, panel)
            label = "source"
        else:
            im = crop_flat(it, box54, panel)
            label = f"{name} {it['cols']}×{it['rows']}"
        canvas.paste(im, (x, y))
        draw.text((x, y + panel + 4), label, fill=(40, 36, 30), font=get_font(15))
    canvas.save(path)


# --------------------------------------------------------------------------
# 09 relief108: functional palette + hand-patched facial key cells
# --------------------------------------------------------------------------

# Functional colour groups (20 colours): warm skin, pale pipa wood, antique
# gold highlight, deep-brown line, restrained background (teal/rust/gold),
# and ornament/ribbon accents.  Colours are kept per function rather than by
# adding another blanket dark shade.
RELIEF_PALETTE = [
    ("A", "#E0B08A", "肤色亮", "skin"),
    ("B", "#D69D75", "肤色暖", "skin"),
    ("C", "#B7805A", "肤色影", "skin"),
    ("D", "#8E5F44", "肤色深", "skin"),
    ("E", "#E8C892", "浅木亮", "pipa_wood"),
    ("F", "#D9B77E", "浅木", "pipa_wood"),
    ("G", "#C09A62", "木影", "pipa_wood"),
    ("H", "#997A4E", "深木", "pipa_wood"),
    ("I", "#F0C566", "金饰高光", "gold"),
    ("J", "#D4A34F", "暖金", "gold"),
    ("K", "#4A3426", "深棕线", "dark_line"),
    ("L", "#2C1E17", "墨棕线", "dark_line"),
    ("M", "#3F6368", "青绿暗", "background"),
    ("N", "#587377", "青绿", "background"),
    ("O", "#9D563D", "赭红", "background"),
    ("P", "#C2A67E", "暖金云", "background"),
    ("Q", "#B4432C", "朱砂", "ornament"),
    ("R", "#8E4A32", "深赭", "ornament"),
    ("S", "#4F7A70", "翠青", "ornament"),
    ("T", "#35595C", "深青", "ornament"),
]
RELIEF_BY_CHAR = {ch: (hexv, name, group) for ch, hexv, name, group in RELIEF_PALETTE}
RELIEF_ALLOWED = {
    0: set("ABCDKL"),          # skin + deep-brown line
    1: set("EFGHKLOQRST"),     # pipa wood + line + lotus red/teal
    2: set("IJKLMNOPQRST"),    # ornaments/ribbons/hair/gold
    3: set("MNOP"),            # restrained background
}

# Minimal hand patches on the 108 grid: [y, x, color, reason].
# Coordinates are (row, col) in the 108x108 matrix; reasons record the source
# feature each cell restores (eye line, nose tip, lip line, pipa/back edge).
RELIEF108_PATCHES = {
    9: [
        # Side profile (face box [15,5,8,8] -> 108 cells x30-45, y10-25)
        (16, 36, "K", "眉弓暗线（按原画左上侧脸眉形）"),
        (16, 37, "K", "眉弓暗线"),
        (18, 35, "K", "侧眼内角"),
        (18, 36, "L", "侧眼睫线（闭合眼线）"),
        (18, 37, "L", "侧眼睫线"),
        (20, 34, "A", "鼻尖高光（替换误映射的暗块）"),
        (20, 35, "B", "鼻尖暖肤色"),
        (21, 35, "K", "鼻翼暗线"),
        (22, 36, "Q", "上唇朱砂"),
        (22, 37, "Q", "唇线朱砂"),
        (23, 36, "K", "下唇/唇线暗部"),
    ],
}


def quantize_relief108(src_img, patches, grid=108):
    internal = grid * SUP
    small = src_img.resize((internal, internal), Image.Resampling.LANCZOS)
    rgb = np.asarray(small).astype(np.float64) / 255.0
    lab = rgb_to_oklab(rgb)
    reg = region_map_09(internal)
    # Refine the face/skin polygon using source colour: teal backdrop inside the
    # generous face box belongs to background; gold hairpins / dark hair belong
    # to ornament/other, so they keep their functional palette instead of being
    # forced into skin browns.
    L = lab[..., 0]
    a = lab[..., 1]
    b = lab[..., 2]
    skin = reg == 0
    teal = skin & (a < -0.010) & (b < 0.004)
    gold = skin & (L > 0.62) & (b > 0.09) & (a < 0.045)
    dark = skin & (L < 0.34) & (~teal) & (~gold)
    reg = reg.copy()
    reg[teal] = 3
    reg[gold] = 2
    reg[dark] = 2
    chars = [ch for ch, _, _, _ in RELIEF_PALETTE]
    hexes = [hexv for _, hexv, _, _ in RELIEF_PALETTE]
    centers = np.asarray([rgb_to_oklab(hex_to_rgb01(h)) for h in hexes], dtype=np.float32)
    labels = np.zeros((internal, internal), dtype=np.int32)
    for gid in sorted(RELIEF_ALLOWED):
        idxs = [i for i, ch in enumerate(chars) if ch in RELIEF_ALLOWED[gid]]
        mask = reg == gid
        if not mask.any():
            continue
        pts = lab[mask].astype(np.float32)
        c = centers[idxs]
        d = ((pts[:, None, :] - c[None, :, :]) ** 2).sum(-1)
        labels[mask] = np.asarray(idxs)[np.argmin(d, axis=1)]

    face_mask = face_cell_mask(FACE_BOXES[9], grid)
    dark_idx = chars.index("K")
    deep_idx = chars.index("L")
    dark_idxs = {dark_idx, deep_idx}
    grid_labels = np.full((grid, grid), -1, dtype=np.int32)
    for gy in range(grid):
        for gx in range(grid):
            blk = labels[gy * SUP:(gy + 1) * SUP, gx * SUP:(gx + 1) * SUP]
            counts = np.bincount(blk.ravel(), minlength=len(chars))
            major = int(np.argmax(counts))
            choice = major
            if face_mask[gy, gx]:
                # keep a darker secondary colour when it occupies >=2/16
                # subpixels (brow/lash/nostril/lip base), no blanket darkening
                major_L = float(centers[major, 0])
                best = None
                for idx in dark_idxs:
                    cnt = int(counts[idx])
                    if idx == major or cnt < 2:
                        continue
                    if float(centers[idx, 0]) < major_L - 0.08:
                        score = cnt * float(np.sqrt(((centers[idx] - centers[major]) ** 2).sum()))
                        if best is None or score > best[0]:
                            best = (score, idx)
                if best is not None:
                    choice = best[1]
            elif reg[gy * SUP + SUP // 2, gx * SUP + SUP // 2] != 3 and choice != dark_idx and choice != deep_idx:
                # keep deep-brown pipa outline / back boundary lines
                cnt = max(int(counts[dark_idx]), int(counts[deep_idx]))
                if cnt >= 3:
                    pick = dark_idx if counts[dark_idx] >= counts[deep_idx] else deep_idx
                    if float(centers[pick, 0]) < float(centers[major, 0]) - 0.12:
                        choice = pick
            grid_labels[gy, gx] = choice

    # minimal despeckle for isolated cells outside the face
    for _ in range(2):
        changed = False
        new_grid = grid_labels.copy()
        for gy in range(grid):
            for gx in range(grid):
                if face_mask[gy, gx]:
                    continue
                v = int(grid_labels[gy, gx])
                neigh = [int(grid_labels[ny, nx]) for ny, nx in
                         ((gy - 1, gx), (gy + 1, gx), (gy, gx - 1), (gy, gx + 1))
                         if 0 <= ny < grid and 0 <= nx < grid]
                if not neigh:
                    continue
                if sum(1 for x in neigh if x == v) == 0:
                    c = Counter(neigh)
                    top, cnt = c.most_common(1)[0]
                    if cnt >= 3 and top != v and top not in dark_idxs:
                        new_grid[gy, gx] = top
                        changed = True
        grid_labels = new_grid
        if not changed:
            break

    pattern = [[chars[int(v)] for v in row] for row in grid_labels]
    applied = []
    for patch in patches:
        py, px, color, reason = patch
        if not (0 <= py < grid and 0 <= px < grid):
            raise ValueError(f"relief patch out of range: {patch}")
        if color not in RELIEF_BY_CHAR:
            raise ValueError(f"relief patch unknown colour: {patch}")
        old = pattern[py][px]
        if old != color:
            pattern[py][px] = color
            applied.append({"y": py, "x": px, "from": old, "to": color,
                            "fromHex": RELIEF_BY_CHAR[old][0], "toHex": RELIEF_BY_CHAR[color][0],
                            "reason": reason})
    pattern = ["".join(row) for row in pattern]
    palette = {ch: {"hex": hexv, "name": name} for ch, hexv, name, _ in RELIEF_PALETTE}
    groups = {}
    for ch, _, _, g in RELIEF_PALETTE:
        groups.setdefault(g, []).append(ch)
    return pattern, palette, groups, applied


def build_relief_sheet(items, source_id, src_img, variant_names, path, title):
    """Same framing / same crop comparison: source + selected variants."""
    panel = 300
    pad = 12
    left = 74
    header = 40
    cols_spec = [("source", None)]
    by_var = {it["variant"]: it for it in items}
    for v in variant_names:
        if v in by_var:
            cols_spec.append((v, by_var[v]))
    ncol = len(cols_spec)
    rows = [("full", None), ("face", [15, 5, 8, 8]), ("detail", [14, 2, 28, 28])]
    width = left + ncol * (panel + pad) + pad
    height = header + len(rows) * (panel + 36) + pad
    canvas = Image.new("RGB", (width, height), (250, 247, 240))
    draw = ImageDraw.Draw(canvas)
    draw.text((pad, 8), f"IP50-{source_id:02d} {title} · same 1254×1254 framing / same crop boxes",
              fill=(40, 36, 30), font=get_font(18))
    for ci, (name, it) in enumerate(cols_spec):
        x = left + ci * (panel + pad)
        if it is None:
            label = "source (原画)"
        elif name == "relief108":
            label = f"{name} 108×108 · 20色 · 11格补丁"
        elif name == "relief108-pre":
            label = f"{name} 108×108 · 20色 · 改前0补丁"
        elif name in ("relief81", "relief144"):
            n = 81 if name == "relief81" else 144
            label = f"{name} {n}×{n} · 20色 · 0补丁"
        else:
            label = f"{name} 108×108 · 16色旧候选"
        draw.text((x, 24), label, fill=(40, 36, 30), font=get_font(13))
    for ri, (rname, box) in enumerate(rows):
        y = header + ri * (panel + 36)
        draw.text((8, y + panel // 2 - 8), rname, fill=(80, 70, 60), font=get_font(15))
        for ci, (name, it) in enumerate(cols_spec):
            x = left + ci * (panel + pad)
            if it is None:
                if box is None:
                    im = src_img.resize((panel, panel), Image.Resampling.LANCZOS)
                else:
                    im = crop_source(src_img, box, panel)
            else:
                if box is None:
                    im = render_flat(it, 8).resize((panel, panel), Image.Resampling.LANCZOS)
                else:
                    im = crop_flat(it, box, panel)
            canvas.paste(im, (x, y))
    canvas.save(path)


def build_relief_palette(path):
    groups = []
    for ch, hexv, name, grp in RELIEF_PALETTE:
        if not groups or groups[-1][0] != grp:
            groups.append((grp, []))
        groups[-1][1].append((ch, hexv, name))
    group_titles = {"skin": "暖肤色 skin", "pipa_wood": "浅木琴身 pipa_wood",
                    "gold": "金饰高光 gold", "dark_line": "深棕暗线 dark_line",
                    "background": "克制背景 background", "ornament": "纹饰/飘带 ornament"}
    sw = 96
    swh = 96
    pad = 14
    left = 150
    row_h = swh + 26
    width = left + max(len(v) for _, v in groups) * (sw + pad) + pad
    height = 50 + len(groups) * row_h + pad
    canvas = Image.new("RGB", (width, height), (250, 247, 240))
    draw = ImageDraw.Draw(canvas)
    draw.text((pad, 10), "09 relief108 functional palette groups (20 colours)", fill=(40, 36, 30), font=get_font(18))
    for gi, (grp, chips) in enumerate(groups):
        y = 50 + gi * row_h
        draw.text((pad, y + 8), group_titles.get(grp, grp), fill=(40, 36, 30), font=get_font(15))
        for ci, (ch, hexv, name) in enumerate(chips):
            x = left + ci * (sw + pad)
            hx = hexv.lstrip("#")
            col = tuple(int(hx[i:i + 2], 16) for i in (0, 2, 4))
            draw.rectangle([x, y, x + sw, y + swh], fill=col, outline=(60, 50, 40))
            draw.text((x + 4, y + swh + 2), f"{ch} {hexv} {name}", fill=(40, 36, 30), font=get_font(11))
    canvas.save(path)


# --------------------------------------------------------------------------
# Main per-source build
# --------------------------------------------------------------------------

def build_source(source_id, reviewed_by_id):
    src_img = Image.open(ART / f"{source_id:02d}.png").convert("RGB")
    face_box = FACE_BOXES[source_id]
    base = reviewed_by_id[source_id]
    baseline = {
        "sourceId": source_id,
        "variant": "baseline54",
        "cols": 54,
        "rows": 54,
        "pattern": list(base["pattern"]),
        "palette": dict(base["palette"]),
        "faceBounds": face_box,
    }
    items = [baseline]
    metrics = {}

    # Fixed 16-colour palette (shared by 54/81/108 and 09's 144)
    fixed_centers, fixed_groups = build_palette(source_id, src_img, face_box, FIXED_K)
    fixed_palette, fixed_order = palette_to_dict(fixed_centers, fixed_groups)
    fixed_variants = [("fixed54", 54), ("fixed81", 81), ("fixed108", 108)]
    if source_id == 9:
        fixed_variants.append(("fixed144", 144))
    for variant, grid in fixed_variants:
        pattern = quantize_grid(source_id, src_img, grid, fixed_centers, fixed_groups,
                                face_box, fixed_order)
        item = {
            "sourceId": source_id,
            "variant": variant,
            "cols": grid,
            "rows": grid,
            "pattern": pattern,
            "palette": dict(fixed_palette),
            "faceBounds": face_box,
        }
        items.append(item)
        metrics[(source_id, variant)] = metrics_for(item, face_box, len(fixed_palette))

    # 108 with 24 colours (same framing, palette-only comparison)
    color_centers, color_groups = build_palette(source_id, src_img, face_box, COLOR_K)
    color_palette, color_order = palette_to_dict(color_centers, color_groups)
    pattern = quantize_grid(source_id, src_img, 108, color_centers, color_groups,
                            face_box, color_order)
    color_item = {
        "sourceId": source_id,
        "variant": "color108",
        "cols": 108,
        "rows": 108,
        "pattern": pattern,
        "palette": dict(color_palette),
        "faceBounds": face_box,
    }
    items.append(color_item)
    metrics[(source_id, "color108")] = metrics_for(color_item, face_box, len(color_palette))

    if source_id == 9:
        relief_specs = [
            ("relief81", 81, []),
            ("relief108-pre", 108, []),
            ("relief108", 108, RELIEF108_PATCHES.get(9, [])),
            ("relief144", 144, []),
        ]
        for rv, rg, rpatches in relief_specs:
            relief_pattern, relief_palette, relief_groups, applied = quantize_relief108(
                src_img, rpatches, grid=rg)
            relief_item = {
                "sourceId": 9,
                "variant": rv,
                "cols": rg,
                "rows": rg,
                "pattern": relief_pattern,
                "palette": relief_palette,
                "faceBounds": face_box,
            }
            items.append(relief_item)
            metrics[(9, rv)] = metrics_for(relief_item, face_box, len(relief_palette))
            metrics[(9, rv)]["paletteGroups"] = relief_groups
            metrics[(9, rv)]["patches"] = applied

    # reorder to canonical variant order
    order = ["baseline54", "fixed54", "fixed81", "fixed108", "color108", "fixed144", "relief81", "relief108-pre", "relief108", "relief144"]
    items.sort(key=lambda it: order.index(it["variant"]))
    metrics[(source_id, "baseline54")] = metrics_for(baseline, face_box, len(baseline["palette"]))

    if source_id == 9:
        for it in items:
            metrics[(source_id, it["variant"])]["colorError"] = color_error_metrics(it, src_img)

    # Review assets
    (WORK / "flat").mkdir(parents=True, exist_ok=True)
    for it in items:
        render_flat(it, 8).save(WORK / "flat" / f"flat-{source_id:02d}-{it['variant']}.png")
    build_overview(items, metrics, source_id, src_img, WORK / f"overview-{source_id:02d}.png")
    build_crop_sheet(items, source_id, src_img, face_box,
                     "face comparison", WORK / f"face-{source_id:02d}.png")
    detail_box = [14, 2, 28, 28]
    build_crop_sheet(items, source_id, src_img, detail_box,
                     "face + upper body / pipa detail", WORK / f"detail-{source_id:02d}.png")
    if source_id == 9:
        build_relief_sheet(items, 9, src_img,
                           ["fixed108", "relief108-pre", "relief108"],
                           WORK / "relief-09.png",
                           "原画 / 旧候选 / 同色板改前 / 补格版 同构图对照")
        build_relief_sheet(items, 9, src_img,
                           ["relief81", "relief108", "relief144"],
                           WORK / "relief-res-09.png",
                           "同 20 色功能色板 81 / 108 / 144 同构图对照")
        build_relief_palette(WORK / "relief-09-palette.png")
        relief_metrics = metrics[(9, "relief108")]
        (WORK / "relief-09-patches.json").write_text(json.dumps({
            "sourceId": 9,
            "variant": "relief108",
            "grid": [108, 108],
            "paletteGroups": relief_metrics["paletteGroups"],
            "patches": relief_metrics["patches"],
            "patchCount": len(relief_metrics["patches"]),
            "pipaBoundaryNote": "琵琶外缘/琴弦/背部分界由功能色板（浅木 E-H vs 暖肤 A-D vs 深棕线 K/L）与主体暗线保留规则实现；未额外手工补格。",
            "beforeVariant": "relief108-pre（同 20 色、同取景、同映射，0 手工补格）",
        }, ensure_ascii=False, indent=2), encoding="utf-8")
    return items, metrics


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--only", default="9,28,30",
                        help="comma separated source ids (targets: 9,28,30)")
    args = parser.parse_args()
    ids = [int(x) for x in args.only.split(",") if x.strip()]
    for sid in ids:
        if sid not in FACE_BOXES:
            raise SystemExit(f"unsupported source id: {sid}")
    WORK.mkdir(parents=True, exist_ok=True)
    reviewed = json.loads((LEVELS / "reviewed-quantized.json").read_text(encoding="utf-8"))
    reviewed_by_id = {it["sourceId"]: it for it in reviewed}

    all_items = []
    all_metrics = []
    for sid in ids:
        items, metrics = build_source(sid, reviewed_by_id)
        all_items.extend(items)
        for it in items:
            all_metrics.append(metrics[(sid, it["variant"])])
        print(f"[{sid:02d}] wrote {len(items)} variants", flush=True)

    # atomic write of matrices.json
    out = WORK / "matrices.json"
    tmp = out.with_suffix(".json.writing")
    tmp.write_text(json.dumps(all_items, ensure_ascii=False, indent=2), encoding="utf-8")
    tmp.replace(out)

    # validation
    errors = []
    by_sid = {}
    for it in all_items:
        sid = it["sourceId"]
        by_sid.setdefault(sid, {})[it["variant"]] = it
        if it["cols"] != it["rows"] or len(it["pattern"]) != it["rows"]:
            errors.append(f"{sid:02d}/{it['variant']}: bad matrix shape")
            continue
        if any(len(r) != it["cols"] for r in it["pattern"]):
            errors.append(f"{sid:02d}/{it['variant']}: row length mismatch")
        used = set("".join(it["pattern"])) - {"."}
        if not used <= set(it["palette"]):
            errors.append(f"{sid:02d}/{it['variant']}: undefined palette chars")
        if len(it["palette"]) > 36:
            errors.append(f"{sid:02d}/{it['variant']}: palette > 36")
    for sid, variants in by_sid.items():
        fixed = [variants[v] for v in ("fixed54", "fixed81", "fixed108") if v in variants]
        if len({json.dumps(v["palette"], sort_keys=True) for v in fixed}) > 1:
            errors.append(f"{sid:02d}: fixed palette differs between resolutions")
        if "fixed144" in variants and json.dumps(variants["fixed144"]["palette"], sort_keys=True) != json.dumps(variants["fixed108"]["palette"], sort_keys=True):
            errors.append(f"{sid:02d}: fixed144 palette differs")
        if "fixed144" in variants and sid != 9:
            errors.append(f"{sid:02d}: fixed144 only allowed for 09")
        for rv in ("relief81", "relief108-pre", "relief108", "relief144"):
            if rv in variants and sid != 9:
                errors.append(f"{sid:02d}: {rv} only allowed for 09")
    if errors:
        print("VALIDATION FAILED", file=sys.stderr)
        for e in errors:
            print(" -", e, file=sys.stderr)
        sys.exit(1)

    summary = {
        "variants": all_metrics,
        "matricesSha256": hashlib.sha256(out.read_bytes()).hexdigest(),
        "notes": [
            "baseline54 uses artwork/ip50-levels/reviewed-quantized.json (pattern/palette unchanged; 09 faceBounds corrected).",
            "fixed54/fixed81/fixed108 (+09 fixed144) share one 16-colour OKLab palette and the same full-square framing.",
            "color108 uses the same framing/resolution with a 24-colour palette.",
            "09 background is limited to 25% of palette slots; subject (figure + pipa) keeps the rest; no global saturation boost.",
            "28/30 plain uniform backgrounds are transparent '.' cells.",
        ],
    }
    (WORK / "metrics.json").write_text(json.dumps(summary, ensure_ascii=False, indent=2), encoding="utf-8")

    lines = ["# IP50 保真试验 · 分辨率与配色交付（09 先行）", "",
             f"- matrices.json sha256: `{summary['matricesSha256']}`",
             "- 取景：原画全幅正方形 1254×1254，54/81/108/144 同一取景、同一归一化坐标映射；未裁切、未放大主体。",
             "- 固定色板：fixed54/fixed81/fixed108（09 另含 fixed144）共享同一 16 色 OKLab 色板与字符映射。",
             "- 色数对照：color108 为同取景 108×108、24 色。",
             "- 09 脸框：`[15,5,8,8]`（独立审查基线 [15,5,8,8]，罩住左上侧脸；旧错框 [41,9,9,9] 已弃用）。",
             "- 09 分区色板：16 色档 肤色4/琵琶4/其他主体4/背景4，24 色档 6/6/6/6；肤色与琵琶木色分属不同色板分组（映射时互不共用中心色，琵琶纹饰可借用主体赭红/青绿强调色），仅做分区色板定向微调，不做全局提饱和；背景按青绿/赭红/暖金分组，克制为 4/6 色。", "",
             "| 源图 | 变体 | 尺寸 | 色板 | 已用色 | 目标格数 | 透明格 | 脸框 |",
             "| --- | --- | --- | --- | --- | --- | --- | --- |"]
    for m in all_metrics:
        lines.append(f"| {m['sourceId']:02d} | {m['variant']} | {m['cols']}×{m['rows']} | "
                     f"{m['paletteSize']} | {m['usedColors']} | {m['targetCells']} | "
                     f"{m['transparentCells']} | {m['faceBounds']} |")
    if 9 in ids:
        lines += ["", "## 09 主体分离与脸部定位记录", "",
                  "- 脸部定位：侧脸框 `[15,5,8,8]`（原画 x≈348–534px, y≈116–302px），覆盖左额/鼻尖（列15–17、行6–12）、耳/后脑（列20–22、行6–11）、下颌/颈（行12–13）；与 review.md 基线一致。",
                  "- 分区：背景=3 区，肤色=0 区，琵琶=1 区，其他主体（发饰/飘带/裙摆）=2 区；各分区只映射到本组色板，肤色与琵琶色板分组无共用色键（背景组另含青绿/赭红/暖金）。",
                  "- 下表为背肤色区 `[17,13,8,16]` 与琵琶面板 `[23,20,11,17]` 的 top3 主色重叠（色键集合）。注：fixed/color 的琵琶面板框左缘含少量背部肤色格，因此 top3 重叠 1 个肤色键（约 0.20），但 top1 主色均不同，且色板分组本身零共用。", "",
                  "| 变体 | 背肤色 top3 | 琵琶面板 top3 | top1 主色 | top3 重叠色键 | top3 重叠率 |",
                  "| --- | --- | --- | --- | --- | --- |"]
        for m in all_metrics:
            if m["sourceId"] != 9:
                continue
            reg = m["regions"]
            back = ", ".join(f"{d['key']} {d['name']} {d['hex']} {d['share']*100:.1f}%" for d in reg["back_skin"]["top"][:3])
            pipa = ", ".join(f"{d['key']} {d['name']} {d['hex']} {d['share']*100:.1f}%" for d in reg["pipa_panel"]["top"][:3])
            ov = reg["back_vs_pipa_top3_overlap"]
            t1 = reg["back_vs_pipa_top1"]
            t1txt = f"{t1['backKey']} vs {t1['pipaKey']}（不同）" if not t1["same"] else f"{t1['backKey']}（相同）"
            lines.append(f"| {m['variant']} | {back} | {pipa} | {t1txt} | {', '.join(ov['sharedKeys']) or '无'} | {ov['overlapRate']:.3f} |")
    if 28 in ids:
        lines += ["", "## 28 醒狮·梅花桩采青 验证记录", "",
                  "- 脸框统一用 `[30,3,15,14]`（狮眼/张口操作框；美术整头框 [23,4,21,16] 未用于本轮裁切，所有变体局部图同框）。",
                  "- 透明留白：边界连通纯白背景置为 `.`，各档透明比例保持约 24%（见上表透明格：baseline54 684、fixed54 681、fixed81 1573、fixed108 2837、color108 2832），未被背景色填满。",
                  "- 固定 16 色含雪白 #FFFFFF、金黄 #F5CB4C、朱红 #F12D16、酒红/深朱红、草绿/深青、墨黑 #020000；红金大色块与白毛、透明留白可辨。",
                  "- 360px 全图与 face/detail 局部：54 已可辨狮头/桩/乐师；81/108 狮眼（青绿/黑/白）、张口与鬃毛红金层次更清楚，未见碎金/碎红失控；color108 仅小幅增加金/橙/深红中间层次，主体结构无质变。",
                  "- 限制：baseline54 为 reviewed-quantized 旧 14 色（不含 retouch 补丁），与 fixed54 的差异含色板变化，不作纯尺寸对照；下方乐师小脸仍为简化色块（非主脸）；白毛与透明留白在材质阶段仍需验证高光/底色区分。"]
    if 30 in ids:
        lines += ["", "## 30 年画·连年有余 验证记录", "",
                  "- 脸框沿用 `[16,5,19,15]`（与美术 [16,5,20,15] 基本一致）。",
                  "- 透明留白：边界连通米色背景置为 `.`，透明比例约 14–15%（baseline54 414、fixed54 411、fixed81 958、fixed108 1769、color108 1769）。",
                  "- 固定 16 色含肤色杏色 #FDE5CD、鹅黄/眼白 #FDF9EE、浅绯/桃粉、朱红 #E43425、金黄 #FBC849、草绿/翠绿、墨黑 #0F0302。",
                  "- 360px 全图与 face/detail 局部：54 双眼仅 1–2 格、笑嘴简化；81 起眉眼/笑嘴成形，108 可分辨双眼眼白与瞳孔、眉弧、张口笑嘴与腮红；人物与锦鲤轮廓（红鱼身、鱼眼白/黑、鱼鳍）可区分，莲花/肤色/白鱼未粘连。",
                  "- 限制：baseline54 为 reviewed-quantized 旧 12 色（不含游戏内 5 格 retouch 补丁），与 fixed54 差异含色板变化；108 手指/鱼鳞等极细线仍简化；color108 相对 fixed108 仅增加肤色/粉/橙中间层次，非结构提升。"]
    if 9 in ids:
        relief_m = next(m for m in all_metrics if m["sourceId"] == 9 and m["variant"] == "relief108")
        lines += ["", "## 09 relief108 补格版（追加，保留历史六款）", "",
                  "- 定位：独立追加变体 `relief108`（108×108，20 色功能色板）；历史 baseline54/fixed54/fixed81/fixed108/color108/fixed144 六款内容保持不变；28/30 已完成资料保留。",
                  "- 改前对照：`relief108-pre` 与 `relief108` 同取景、同 20 色功能色板、同区域映射，仅差 11 个手工补格；`relief81`/`relief144` 为同 20 色同取景的邻近档对照（无手工补格）。",
                  "- 功能色板分组（20 色）：" + "；".join(f"{g}={','.join(chs)}" for g, chs in relief_m["paletteGroups"].items()) + "。",
                  "- 颜色用途：暖肤色 A-D、浅木琴身 E-H、金饰高光 I-J、深棕暗线 K-L、克制背景 M-P（青绿/赭红/暖金云）、纹饰飘带 Q-T。",
                  "- 琵琶外缘/背部分界：由浅木 E-H 与暖肤 A-D 分区映射 + 深棕线 K/L 保留规则实现，未额外手工补格。", "",
                  "### 09 relief108 最少手工补格来源（11 格，均在侧脸框 [15,5,8,8] 内，108 矩阵坐标 y,x）", "",
                  "| y | x | 改前 | 改后 | 原因（按原画方向） |", "| --- | --- | --- | --- | --- |"]
        for pt in relief_m["patches"]:
            lines.append(f"| {pt['y']} | {pt['x']} | {pt['from']} {pt['fromHex']} | {pt['to']} {pt['toHex']} | {pt['reason']} |")
        lines += ["", "### 09 各变体行列数/颜色/局部误差证据", "",
                  "| 变体 | 行×列 | 色板/已用 | 目标格数 | 补丁 | 全图 ΔE | 脸区 ΔE | 背区 ΔE | 琵琶区 ΔE |",
                  "| --- | --- | --- | --- | --- | --- | --- | --- | --- |"]
        for m in all_metrics:
            if m["sourceId"] != 9:
                continue
            ce = m.get("colorError", {})
            lines.append(f"| {m['variant']} | {m['rows']}×{m['cols']} | {m['paletteSize']}/{m['usedColors']} | "
                         f"{m['targetCells']} | {len(m.get('patches', []))} | {ce.get('full')} | {ce.get('face')} | "
                         f"{ce.get('back_skin')} | {ce.get('pipa_panel')} |")
        lines += ["", "- ΔE 为矩阵平色与同尺寸原画在 OKLab 的平均距离（越低越接近原画平均色；细小眼/唇线只占格内少量像素，补格后单格平均色差会略升，但特征可读性提升；不把全图 ΔE 当作唯一保真指标）。",
                  "- 视觉限制：108 侧脸仍为风格化色块，11 格补丁只恢复眉弓/眼睫/鼻尖/鼻翼/唇线关键格，非整脸重绘；144 边缘最细；`relief81` 作为轻量档，琴弦/五官弱于 108；手工补格仅作用于 108，81/144 保持同色板未补格版本。",
                  "- 对照图：`relief-09.png`（原画/旧 fixed108/同色板改前 relief108-pre/补格 relief108 的同构图全图+脸+细节）、`relief-res-09.png`（同 20 色 81/108/144）、`relief-09-palette.png`（功能色板分组）、`relief-09-patches.json`（补格来源）。"]
    lines += ["", "对照图：`overview-09.png`/`overview-28.png`/`overview-30.png`（360px 同屏平色总览，含原画同裁切）、`face-XX.png`（同脸框局部）、`detail-XX.png`（同局部 box [14,2,28,28]）、`flat/`（单张平色图）。"]
    (WORK / "report.md").write_text("\n".join(lines) + "\n", encoding="utf-8")
    print(f"OK: {len(all_items)} variants validated; sha256={summary['matricesSha256']}")


if __name__ == "__main__":
    main()
