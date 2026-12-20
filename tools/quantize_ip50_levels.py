"""Quantize the 50 original IP50 illustrations into 54x54 bead matrices.

Reads artwork/ip50/01.png..50.png plus the original planning data, writes
artwork/ip50-levels/quantized.json and deterministic review assets
(matrix thumbnails, face comparison crops, sample sheets, review page).

Design goals:
  * 54x54 grid, palette derived from each item's bead colour count (cap 16).
  * Perceptual OKLab k-means, with reserved dark/bright accent colours so
    eyes, brows and small highlights survive the 54x54 reduction.
  * 4x majority voting instead of dithering: contiguous colour blocks, no
    invented checkerboard, minimal despeckle only for truly isolated cells.
  * Conservative border-connected removal of plain uniform backgrounds.
  * Deterministic output (fixed seeds, stable ordering).
"""

import argparse
import hashlib
import json
import math
import re
import sys
from collections import Counter, deque
from pathlib import Path

import numpy as np
from PIL import Image, ImageDraw, ImageFont

ROOT = Path(__file__).resolve().parents[1]
ART = ROOT / "artwork" / "ip50"
WORK = ROOT / "artwork" / "ip50-levels"
SIZE = 54
SUP = 4
SUP_SIZE = SIZE * SUP  # 216
BEAD_COLOR_RE = re.compile(r"(\d+)\s*色")
HEX_RE = re.compile(r"^#[0-9A-Fa-f]{6}$")
PALETTE_KEY_RE = re.compile(r"^[A-Za-z0-9]$")

# Manually verified face boxes [x, y, w, h] in 54x54 matrix cells.  Entries
# here override automatic detection (used for the review samples and for
# stylised / animal faces the skin-blob heuristic cannot see).
FACE_OVERRIDES = {
    1: [22, 12, 9, 10],   # 九尾狐 face
    2: [17, 9, 8, 9],     # 烛龙 human face
    4: [20, 18, 10, 11],  # 白泽 face
    5: [35, 8, 12, 12],   # 应龙 head
    6: [29, 14, 11, 12],  # 麒麟 head
    7: [8, 10, 38, 34],   # 饕餮 bronze mask
    8: [32, 8, 12, 11],   # 精卫 bird head
    9: [41, 9, 9, 9],     # 飞天 face
    10: [21, 12, 10, 11], # 九色鹿 head
    16: [22, 8, 10, 10],  # 洛神 face
    17: [23, 8, 11, 11],  # 簪花仕女 face
    19: [22, 9, 10, 10],  # 女娲 face
    20: [24, 10, 10, 10], # 嫦娥 face
    21: [23, 11, 10, 10], # 哪吒 face
    22: [23, 9, 11, 11],  # 孙悟空 face
    23: [12, 14, 17, 13], # 白蛇 two faces
    25: [17, 17, 22, 13], # 牛郎织女 two faces
    27: [22, 12, 8, 10],  # 刀马旦 face
    28: [30, 3, 15, 14],  # 醒狮 head
    29: [21, 14, 10, 11], # 皮影 main face
    30: [16, 5, 19, 15],  # 年画娃娃 face
    32: [32, 14, 12, 12], # 青花龙 head
    33: [22, 17, 10, 11], # 苗银蝴蝶妈妈 face
    36: [20, 15, 10, 11], # 长信宫灯 lady face
    40: [33, 13, 11, 12], # Go Gopher face
    41: [13, 25, 12, 12], # Ferris crab eyes
    42: [18, 14, 11, 11], # Open Peeps central face
    43: [23, 18, 15, 11], # Humaaans two faces
    44: [18, 19, 11, 12], # OpenMoji central face
    45: [20, 14, 11, 12], # Twemoji central face
    46: [18, 10, 11, 12], # Tux face
    47: [26, 7, 10, 10],  # 博丽灵梦 face
    48: [24, 14, 10, 11], # 初音未来 face
    49: [23, 14, 11, 11], # 可莉 face
}

# Plain uniform backgrounds that are safe to lift to transparent cells
# (verified by review; full-bleed illustrations keep their painted borders).
BG_REMOVE_IDS = {28, 30, 31, 38, 40, 47}

# Plain uniform backgrounds that are safe to lift to transparent cells
# (verified by review; full-bleed illustrations keep their painted borders).
BG_REMOVE_IDS = {28, 30, 31, 38, 40, 47}


# --------------------------------------------------------------------------
# Colour space helpers
# --------------------------------------------------------------------------

def srgb_to_linear(c):
    c = np.asarray(c, dtype=np.float64)
    return np.where(c <= 0.04045, c / 12.92, ((c + 0.055) / 1.055) ** 2.4)


def linear_to_srgb(c):
    c = np.clip(np.asarray(c, dtype=np.float64), 0.0, 1.0)
    return np.where(c <= 0.0031308, c * 12.92, 1.055 * (c ** (1 / 2.4)) - 0.055)


def rgb_to_oklab(rgb):
    """rgb: float array 0..1 (..., 3) -> OKLab array (..., 3)."""
    lin = srgb_to_linear(rgb)
    r, g, b = lin[..., 0], lin[..., 1], lin[..., 2]
    l = 0.4122214708 * r + 0.5363325363 * g + 0.0514459929 * b
    m = 0.2119034982 * r + 0.6806995451 * g + 0.1073969566 * b
    s = 0.0883024619 * r + 0.2817188376 * g + 0.6299787005 * b
    l_ = np.cbrt(l)
    m_ = np.cbrt(m)
    s_ = np.cbrt(s)
    L = 0.2104542553 * l_ + 0.7936177850 * m_ - 0.0040720468 * s_
    a = 1.9779984951 * l_ - 2.4285922050 * m_ + 0.4505937099 * s_
    b2 = 0.0259040371 * l_ + 0.7827717662 * m_ - 0.8086757660 * s_
    return np.stack([L, a, b2], axis=-1)


def oklab_to_rgb(lab):
    L, a, b = lab[..., 0], lab[..., 1], lab[..., 2]
    l_ = L + 0.3963377774 * a + 0.2158037573 * b
    m_ = L - 0.1055613458 * a - 0.0638541728 * b
    s_ = L - 0.0894841775 * a - 1.2914855480 * b
    l = l_ ** 3
    m = m_ ** 3
    s = s_ ** 3
    r = +4.0767416621 * l - 3.3077115913 * m + 0.2309699292 * s
    g = -1.2684380046 * l + 2.6097574011 * m - 0.3413193965 * s
    b2 = -0.0041960863 * l - 0.7034186147 * m + 1.7076147010 * s
    lin = np.stack([r, g, b2], axis=-1)
    return np.clip(linear_to_srgb(lin), 0.0, 1.0)


def hex_to_rgb01(value):
    value = value.lstrip("#")
    return np.array([int(value[i:i + 2], 16) for i in (0, 2, 4)], dtype=np.float64) / 255.0


def rgb01_to_hex(rgb):
    rgb = np.clip(np.round(np.asarray(rgb) * 255.0), 0, 255).astype(int)
    return "#{:02X}{:02X}{:02X}".format(*rgb)


def oklab_dist(a, b):
    return np.sqrt(np.sum((a - b) ** 2, axis=-1))


# --------------------------------------------------------------------------
# Chinese colour naming
# --------------------------------------------------------------------------

def _hsl(rgb):
    r, g, b = rgb
    mx, mn = max(rgb), min(rgb)
    l = (mx + mn) / 2.0
    if mx == mn:
        h = 0.0
        s = 0.0
    else:
        d = mx - mn
        s = d / (1 - abs(2 * l - 1)) if l not in (0.0, 1.0) else 0.0
        if mx == r:
            h = ((g - b) / d) % 6
        elif mx == g:
            h = (b - r) / d + 2
        else:
            h = (r - g) / d + 4
        h *= 60.0
    return h, s, l


def color_name(hex_value):
    rgb = tuple(hex_to_rgb01(hex_value))
    h, s, l = _hsl(rgb)
    if l < 0.10:
        return "墨黑"
    if l < 0.20 and s < 0.45:
        return "炭黑"
    if l > 0.94 and s < 0.12:
        return "雪白"
    if l > 0.86 and s < 0.18:
        return "米白"
    if s < 0.10:
        if l < 0.40:
            return "深灰"
        if l < 0.65:
            return "石灰"
        return "浅灰"
    if h < 12 or h >= 348:
        if l < 0.30:
            return "酒红"
        if l > 0.72:
            return "浅绯"
        return "朱红" if s > 0.65 else "砖红"
    if h < 24:
        if l < 0.30:
            return "红棕"
        if l > 0.75:
            return "珊瑚粉"
        return "橘红" if s > 0.60 else "赭红"
    if h < 42:
        if l < 0.32:
            return "深棕"
        if l > 0.78:
            return "杏色"
        return "橙黄" if s > 0.60 else "驼色"
    if h < 58:
        if l < 0.35:
            return "橄榄棕"
        if l > 0.80:
            return "鹅黄"
        return "金黄" if s > 0.55 else "土黄"
    if h < 80:
        if l < 0.35:
            return "苔绿"
        if l > 0.78:
            return "嫩黄绿"
        return "黄绿"
    if h < 150:
        if l < 0.28:
            return "墨绿"
        if l > 0.75:
            return "浅草绿"
        return "翠绿" if s > 0.45 else "草绿"
    if h < 185:
        if l < 0.30:
            return "深青"
        if l > 0.75:
            return "薄荷青"
        return "青绿"
    if h < 205:
        if l < 0.30:
            return "藏青"
        if l > 0.75:
            return "浅湖蓝"
        return "湖蓝"
    if h < 250:
        if l < 0.28:
            return "藏蓝"
        if l > 0.75:
            return "天蓝"
        return "靛蓝" if s < 0.55 else "宝蓝"
    if h < 285:
        if l < 0.30:
            return "深紫"
        if l > 0.78:
            return "淡紫"
        return "葡萄紫" if s > 0.45 else "藕紫"
    if h < 330:
        if l < 0.32:
            return "紫红"
        if l > 0.78:
            return "浅粉"
        return "玫红" if s > 0.50 else "藕粉"
    if l < 0.35:
        return "莓红"
    if l > 0.78:
        return "樱花粉"
    return "桃粉"


def unique_names(hexes):
    """Assign distinct display names to palette colours."""
    counts = Counter()
    names = []
    for hx in hexes:
        base = color_name(hx)
        counts[base] += 1
        if counts[base] == 1:
            names.append(base)
        else:
            names.append(f"{base}{counts[base]}")
    return names


# --------------------------------------------------------------------------
# Background removal (conservative, border-connected)
# --------------------------------------------------------------------------

def border_background_mask(rgb, lab, source_id=None):
    """Return boolean (SUP_SIZE, SUP_SIZE) mask of plain border-connected bg."""
    if source_id is not None and source_id not in BG_REMOVE_IDS:
        return None
    border = np.concatenate([
        lab[0, :], lab[-1, :], lab[:, 0], lab[:, -1],
    ], axis=0)
    border_rgb = np.concatenate([
        rgb[0, :], rgb[-1, :], rgb[:, 0], rgb[:, -1],
    ], axis=0)
    med_lab = np.median(border, axis=0)
    med_rgb = np.median(border_rgb, axis=0)
    # ignore near-black transparency padding if any
    d_border = oklab_dist(border, med_lab)
    uniform_frac = float((d_border < 0.055).mean())
    if uniform_frac < 0.50:
        return None
    cand = oklab_dist(lab, med_lab) < 0.055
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
        if y > 0 and cand[y - 1, x] and not reachable[y - 1, x]:
            reachable[y - 1, x] = True
            dq.append((y - 1, x))
        if y + 1 < h and cand[y + 1, x] and not reachable[y + 1, x]:
            reachable[y + 1, x] = True
            dq.append((y + 1, x))
        if x > 0 and cand[y, x - 1] and not reachable[y, x - 1]:
            reachable[y, x - 1] = True
            dq.append((y, x - 1))
        if x + 1 < w and cand[y, x + 1] and not reachable[y, x + 1]:
            reachable[y, x + 1] = True
            dq.append((y, x + 1))
    frac = float(reachable.mean())
    if frac < 0.06 or frac > 0.85:
        return None
    return reachable


# --------------------------------------------------------------------------
# Automatic face-region heuristic (skin blob in the upper half)
# --------------------------------------------------------------------------

def detect_face_box(rgb):
    """Heuristic skin-blob face box -> [x,y,w,h] in 54 grid or None."""
    a = np.clip(np.round(rgb * 255.0), 0, 255).astype(np.int32)
    r, g, b = a[..., 0], a[..., 1], a[..., 2]
    mx = np.maximum(np.maximum(r, g), b)
    mn = np.minimum(np.minimum(r, g), b)
    y = 0.299 * r + 0.587 * g + 0.114 * b
    cb = 128 - 0.168736 * r - 0.331264 * g + 0.5 * b
    cr = 128 + 0.5 * r - 0.418688 * g - 0.081312 * b
    rgb_rule = (r > 95) & (g > 40) & (b > 20) & (mx - mn > 15) & \
               (np.abs(r - g) > 15) & (r > g) & (r > b)
    ycc_rule = (y > 70) & (cr >= 133) & (cr <= 178) & (cb >= 77) & (cb <= 130)
    skin = rgb_rule | ycc_rule
    # small closing via neighbor counts (dilate then erode approximated)
    skin = _morph_close(skin, 3)
    h, w = skin.shape
    visited = np.zeros_like(skin)
    best = None
    total = h * w
    for sy in range(0, h, 2):
        for sx in range(0, w, 2):
            if not skin[sy, sx] or visited[sy, sx]:
                continue
            dq = deque([(sy, sx)])
            visited[sy, sx] = True
            xs = []
            ys = []
            while dq:
                cy, cx = dq.popleft()
                xs.append(cx)
                ys.append(cy)
                for ny, nx in ((cy - 1, cx), (cy + 1, cx), (cy, cx - 1), (cy, cx + 1)):
                    if 0 <= ny < h and 0 <= nx < w and skin[ny, nx] and not visited[ny, nx]:
                        visited[ny, nx] = True
                        dq.append((ny, nx))
            area = len(xs)
            if area < total * 0.006 or area > total * 0.16:
                continue
            x0, x1 = min(xs), max(xs)
            y0, y1 = min(ys), max(ys)
            bw, bh = x1 - x0 + 1, y1 - y0 + 1
            aspect = bw / max(1, bh)
            cyf = (y0 + y1) / 2.0 / h
            cxf = (x0 + x1) / 2.0 / w
            if not (0.55 <= aspect <= 1.75):
                continue
            if not (0.10 <= cyf <= 0.58):
                continue
            fill = area / (bw * bh)
            if fill < 0.45:
                continue
            score = area * fill * (1.0 - abs(cxf - 0.5) * 0.6) * (1.0 - abs(cyf - 0.30) * 0.8)
            if best is None or score > best[0]:
                best = (score, x0, y0, x1, y1)
    if best is None:
        return None
    _, x0, y0, x1, y1 = best
    # convert to 54 grid, pad 15%
    gx0, gy0 = x0 / SUP, y0 / SUP
    gw, gh = (x1 - x0 + 1) / SUP, (y1 - y0 + 1) / SUP
    px, py = gw * 0.15, gh * 0.15
    gx0, gy0 = max(0, gx0 - px), max(0, gy0 - py)
    gw, gh = gw + 2 * px, gh + 2 * py
    x = int(round(gx0))
    yy = int(round(gy0))
    ww = int(round(gw))
    hh = int(round(gh))
    ww = min(SIZE - x, max(5, ww))
    hh = min(SIZE - yy, max(5, hh))
    if ww < 4 or hh < 4:
        return None
    return [x, yy, ww, hh]


def _morph_close(mask, radius):
    h, w = mask.shape
    out = mask.copy()
    # dilate
    acc = np.zeros_like(mask, dtype=np.uint8)
    for dy in range(-radius, radius + 1):
        for dx in range(-radius, radius + 1):
            ys = slice(max(0, dy), min(h, h + dy))
            xs = slice(max(0, dx), min(w, w + dx))
            yd = slice(max(0, -dy), min(h, h - dy))
            xd = slice(max(0, -dx), min(w, w - dx))
            acc[ys, xs] |= out[yd, xd].astype(np.uint8)
    dil = acc.astype(bool)
    # erode
    acc = np.ones_like(mask, dtype=np.uint8)
    for dy in range(-radius, radius + 1):
        for dx in range(-radius, radius + 1):
            ys = slice(max(0, dy), min(h, h + dy))
            xs = slice(max(0, dx), min(w, w + dx))
            yd = slice(max(0, -dy), min(h, h - dy))
            xd = slice(max(0, -dx), min(w, w - dx))
            acc[ys, xs] &= dil[yd, xd].astype(np.uint8)
    return acc.astype(bool)


# --------------------------------------------------------------------------
# Palette + quantization
# --------------------------------------------------------------------------

def weighted_kmeans(points, weights, k, fixed, seed=0, iterations=24):
    """Deterministic weighted k-means in OKLab; `fixed` centres stay pinned."""
    rng = np.random.RandomState(seed)
    n = len(points)
    if n == 0:
        return np.array(fixed, dtype=np.float64)
    centers = [np.asarray(c, dtype=np.float64) for c in fixed]
    k = max(k, len(centers))
    if len(centers) == 0:
        centers.append(points[int(np.argmax(weights))].copy())
    # k-means++ init for the remaining centres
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
        new_centers = centers.copy()
        changed = False
        for j in range(n_fixed, len(centers)):
            mask = labels == j
            wsum = weights[mask].sum()
            if wsum > 1e-9:
                new = (points[mask] * weights[mask, None]).sum(0) / wsum
                if np.sqrt(((new - centers[j]) ** 2).sum()) > 1e-5:
                    changed = True
                new_centers[j] = new
        centers = new_centers
        if not changed:
            break
    return centers


def build_palette(lab, bgmask, face_box, k, rng_seed):
    """Return (centers OKLab, fixed_indices)."""
    h, w, _ = lab.shape
    subject = ~bgmask if bgmask is not None and (~bgmask).sum() > 200 else np.ones((h, w), dtype=bool)
    # focus region (face if known, else central 60% of image)
    if face_box is not None:
        fx, fy, fw, fh = face_box
        x0, x1 = max(0, fx * SUP), min(w, (fx + fw) * SUP)
        y0, y1 = max(0, fy * SUP), min(h, (fy + fh) * SUP)
    else:
        x0, x1 = int(w * 0.20), int(w * 0.80)
        y0, y1 = int(h * 0.12), int(h * 0.72)
    focus_mask = np.zeros((h, w), dtype=bool)
    focus_mask[y0:y1, x0:x1] = True
    focus_mask &= subject

    # Sample subject pixels deterministically for palette training
    ys, xs = np.nonzero(subject)
    if len(ys) > 12000:
        stride = max(1, len(ys) // 12000)
        ys_s, xs_s = ys[::stride], xs[::stride]
    else:
        ys_s, xs_s = ys, xs
    pts = lab[ys_s, xs_s]
    weights = np.ones(len(pts), dtype=np.float64)

    # Emphasise face/focus-region pixels slightly for colour allocation
    in_focus = focus_mask[ys_s, xs_s]
    weights[in_focus] *= 1.35

    fixed = []
    # dark accent (eyes / brows / line art) from focus region
    fys, fxs = np.nonzero(focus_mask)
    if len(fys) == 0:
        fys, fxs = ys, xs
    f_lab = lab[fys, fxs]
    f_L = f_lab[:, 0]
    order = np.argsort(f_L)
    n_dark = max(3, int(len(order) * 0.006))
    dark = f_lab[order[:n_dark]].mean(axis=0)
    n_bright = max(3, int(len(order) * 0.012))
    bright = f_lab[order[-n_bright:]].mean(axis=0)
    if np.sqrt(((dark - bright) ** 2).sum()) > 0.06:
        fixed = [dark, bright]
    else:
        fixed = [dark]
    # Keep at least 2 slots for k-means structure when k is small
    max_fixed = max(1, min(len(fixed), k - 2))
    fixed = fixed[:max_fixed]

    centers = weighted_kmeans(pts, weights, k, fixed, seed=rng_seed)
    # Merge near-duplicate centres (keep pinned accents first)
    merged = []
    merged_fixed = []
    for idx, c in enumerate(centers):
        is_fixed = idx < len(fixed)
        found = None
        for mi, mc in enumerate(merged):
            if np.sqrt(((c - mc) ** 2).sum()) < 0.035:
                found = mi
                break
        if found is not None:
            if is_fixed and not merged_fixed[found]:
                merged[found] = c
                merged_fixed[found] = True
            continue
        merged.append(c)
        merged_fixed.append(is_fixed)
    # If merging shrank the palette, split the most populated cluster
    if len(merged) < k:
        d = np.sqrt(((pts[:, None, :] - np.array(merged)[None, :, :]) ** 2).sum(-1))
        labels = np.argmin(d, axis=1)
        while len(merged) < k:
            counts = np.bincount(labels, minlength=len(merged))
            # choose cluster with largest weighted spread, excluding fixed
            candidates = [i for i in range(len(merged)) if not merged_fixed[i]] or list(range(len(merged)))
            best_i, best_spread = None, -1.0
            for i in candidates:
                m = labels == i
                if m.sum() < 2:
                    continue
                spread = float(np.sqrt(((pts[m] - merged[i]) ** 2).sum(1)).mean())
                if spread > best_spread:
                    best_spread = spread
                    best_i = i
            if best_i is None:
                break
            m = labels == best_i
            sub = pts[m]
            if len(sub) < 2:
                break
            sub_L = sub[:, 0]
            med = np.median(sub_L)
            lo = sub[sub_L <= med]
            hi = sub[sub_L > med]
            if len(lo) == 0 or len(hi) == 0:
                break
            c1, c2 = lo.mean(0), hi.mean(0)
            merged[best_i] = c1
            merged.append(c2)
            merged_fixed.append(False)
            # update labels for next round
            d = np.sqrt(((pts[:, None, :] - np.array(merged)[None, :, :]) ** 2).sum(-1))
            labels = np.argmin(d, axis=1)
    # Cap at k (prefer keeping fixed accents)
    if len(merged) > k:
        while len(merged) > k:
            best_pair = None
            best_dist = 1e9
            for i in range(len(merged)):
                for j in range(i + 1, len(merged)):
                    dist = float(np.sqrt(((merged[i] - merged[j]) ** 2).sum()))
                    if dist < best_dist:
                        best_dist = dist
                        best_pair = (i, j)
            i, j = best_pair
            if merged_fixed[j] and not merged_fixed[i]:
                i, j = j, i
            merged[i] = (merged[i] + merged[j]) / 2.0
            del merged[j]
            del merged_fixed[j]
    return np.array(merged), merged_fixed


def quantize_image(source_id, src_path, title, commercial, bead_text, overrides=None):
    src = Image.open(src_path).convert("RGB")
    small = src.resize((SUP_SIZE, SUP_SIZE), Image.Resampling.LANCZOS)
    rgb = np.asarray(small).astype(np.float64) / 255.0
    lab = rgb_to_oklab(rgb)
    bgmask = border_background_mask(rgb, lab, source_id)

    # face box
    face_box = FACE_OVERRIDES.get(source_id)
    face_source = "manual" if face_box is not None else None
    if face_box is None:
        face_box = detect_face_box(rgb)
        face_source = "auto" if face_box is not None else None

    m = BEAD_COLOR_RE.search(bead_text or "")
    bead_colors = int(m.group(1)) if m else 12
    k = min(16, max(6, bead_colors))

    centers, fixed_flags = build_palette(lab, bgmask, face_box, k, rng_seed=source_id)
    # assign each subpixel to nearest palette colour
    d = np.sqrt(((lab[:, :, None, :] - centers[None, None, :, :]) ** 2).sum(-1))
    labels = np.argmin(d, axis=2).astype(np.int32)
    # dark accent index = darkest fixed/centre; bright = brightest fixed
    dark_idx = int(np.argmin(centers[:, 0]))
    bright_idx = int(np.argmax(centers[:, 0]))

    # 4x4 majority vote
    grid = np.full((SIZE, SIZE), -1, dtype=np.int32)  # -1 = transparent
    for gy in range(SIZE):
        for gx in range(SIZE):
            blk_labels = labels[gy * SUP:(gy + 1) * SUP, gx * SUP:(gx + 1) * SUP]
            if bgmask is not None:
                blk_bg = bgmask[gy * SUP:(gy + 1) * SUP, gx * SUP:(gx + 1) * SUP]
                if blk_bg.mean() >= 0.55:
                    grid[gy, gx] = -1
                    continue
            counts = np.bincount(blk_labels.ravel(), minlength=len(centers))
            in_face = face_box is not None and (
                face_box[0] <= gx < face_box[0] + face_box[2] and
                face_box[1] <= gy < face_box[1] + face_box[3])
            major = int(np.argmax(counts))
            choice = major
            if in_face:
                # Preserve high-contrast facial features (eyes, brows, lips):
                # a secondary colour occupying >=2/16 subpixels that is clearly
                # darker or more chromatic than the block majority wins.
                major_lab = centers[major]
                major_L = float(major_lab[0])
                major_C = float(np.hypot(major_lab[1], major_lab[2]))
                best_score = 0.0
                best_idx = None
                for idx in range(len(centers)):
                    cnt = int(counts[idx])
                    if idx == major or cnt < 2:
                        continue
                    c_lab = centers[idx]
                    dist = float(np.sqrt(((c_lab - major_lab) ** 2).sum()))
                    if dist < 0.10:
                        continue
                    c_L = float(c_lab[0])
                    c_C = float(np.hypot(c_lab[1], c_lab[2]))
                    darker = c_L < major_L - 0.08
                    more_chromatic = c_C > major_C + 0.07
                    if not (darker or more_chromatic):
                        continue
                    score = cnt * dist
                    if score > best_score:
                        best_score = score
                        best_idx = idx
                if best_idx is not None:
                    choice = best_idx
            grid[gy, gx] = choice

    # minimal despeckle: only truly isolated cells
    def opaque(v):
        return v >= 0

    changed = True
    passes = 0
    while changed and passes < 2:
        changed = False
        passes += 1
        new_grid = grid.copy()
        for gy in range(SIZE):
            for gx in range(SIZE):
                v = grid[gy, gx]
                in_face = face_box is not None and (
                    face_box[0] <= gx < face_box[0] + face_box[2] and
                    face_box[1] <= gy < face_box[1] + face_box[3])
                neigh = []
                for dy, dx in ((-1, 0), (1, 0), (0, -1), (0, 1)):
                    ny, nx = gy + dy, gx + dx
                    if 0 <= ny < SIZE and 0 <= nx < SIZE:
                        neigh.append(grid[ny, nx])
                if not neigh:
                    continue
                if v == -1:
                    # fill isolated transparent pinhole surrounded by opaque
                    if all(n >= 0 for n in neigh) and len(set(neigh)) == 1:
                        new_grid[gy, gx] = neigh[0]
                        changed = True
                    continue
                if in_face and (v == dark_idx or v == bright_idx):
                    continue
                same = sum(1 for n in neigh if n == v)
                if same == 0:
                    # only collapse if at least 3 of 4 neighbours agree
                    c = Counter(neigh)
                    top, cnt = c.most_common(1)[0]
                    if cnt >= 3 and top != v:
                        new_grid[gy, gx] = top
                        changed = True
                elif v == dark_idx and not in_face:
                    # keep dark line accents unless completely isolated
                    pass
        grid = new_grid

    # palette: keep only used colours, assign ASCII letters/digits by frequency
    used = Counter(int(v) for v in grid.ravel() if v >= 0)
    if not used:
        raise RuntimeError(f"{source_id:02d}: empty pattern")
    order = sorted(used.keys(), key=lambda i: (-used[i], float(centers[i][0]), i))
    if len(order) > 16:
        # keep 16 most used, remap remainder to nearest kept
        keep = order[:16]
        keep_set = set(keep)
        remap = {}
        for i in order[16:]:
            remap[i] = min(keep, key=lambda j: float(((centers[i] - centers[j]) ** 2).sum()))
        for gy in range(SIZE):
            for gx in range(SIZE):
                v = int(grid[gy, gx])
                if v in remap:
                    grid[gy, gx] = remap[v]
        used = Counter(int(v) for v in grid.ravel() if v >= 0)
        order = sorted(used.keys(), key=lambda i: (-used[i], float(centers[i][0]), i))
    chars = "ABCDEFGHIJKLMNOPQRSTUVWXYZ0123456789"
    if len(order) > len(chars):
        raise RuntimeError("palette exceeds available ASCII chars")
    idx_to_char = {idx: chars[n] for n, idx in enumerate(order)}
    hexes = [rgb01_to_hex(oklab_to_rgb(centers[idx])) for idx in order]
    names = unique_names(hexes)
    palette = {}
    for n, idx in enumerate(order):
        palette[idx_to_char[idx]] = {"hex": hexes[n], "name": names[n]}
    pattern = []
    for gy in range(SIZE):
        row = []
        for gx in range(SIZE):
            v = int(grid[gy, gx])
            row.append("." if v < 0 else idx_to_char[v])
        pattern.append("".join(row))

    item = {
        "sourceId": int(source_id),
        "title": title,
        "commercial": bool(commercial),
        "pattern": pattern,
        "palette": palette,
    }
    if face_box is not None:
        item["faceBounds"] = [int(v) for v in face_box]
    meta = {
        "beadColors": bead_colors,
        "k": len(order),
        "usedCells": sum(used.values()),
        "transparentCells": SIZE * SIZE - sum(used.values()),
        "backgroundRemoved": bgmask is not None,
        "backgroundFraction": round(float(bgmask.mean()), 4) if bgmask is not None else 0.0,
        "faceSource": face_source,
        "darkAccent": rgb01_to_hex(oklab_to_rgb(centers[dark_idx])),
        "brightAccent": rgb01_to_hex(oklab_to_rgb(centers[bright_idx])),
    }
    return item, meta


# --------------------------------------------------------------------------
# Validation
# --------------------------------------------------------------------------

def validate_all(items, metas, manifest, data_items):
    errors = []
    if len(items) != 50:
        errors.append(f"expected 50 items, got {len(items)}")
    src_by_id = {it["id"]: it for it in manifest["items"]}
    data_by_id = {it["id"]: it for it in data_items}
    for n, item in enumerate(items, start=1):
        sid = item.get("sourceId")
        if sid != n:
            errors.append(f"item {n}: sourceId {sid!r} out of order")
            continue
        pat = item.get("pattern")
        if not isinstance(pat, list) or len(pat) != SIZE or any(not isinstance(r, str) or len(r) != SIZE for r in pat):
            errors.append(f"{sid:02d}: pattern not {SIZE}x{SIZE}")
            continue
        pal = item.get("palette")
        if not isinstance(pal, dict) or not 2 <= len(pal) <= 16:
            errors.append(f"{sid:02d}: invalid palette size {len(pal) if isinstance(pal, dict) else None}")
            continue
        for key, chip in pal.items():
            if not PALETTE_KEY_RE.match(key):
                errors.append(f"{sid:02d}: invalid palette key {key!r}")
            if not isinstance(chip, dict) or not HEX_RE.match(str(chip.get("hex", ""))):
                errors.append(f"{sid:02d}: invalid hex for {key}")
            if not str(chip.get("name", "")).strip():
                errors.append(f"{sid:02d}: empty name for {key}")
        chars = set("".join(pat)) - {"."}
        if not chars <= set(pal):
            errors.append(f"{sid:02d}: pattern uses undefined chars {sorted(chars - set(pal))}")
        if len(chars) != len(pal):
            errors.append(f"{sid:02d}: unused palette entries {sorted(set(pal) - chars)}")
        if len(chars) < 2:
            errors.append(f"{sid:02d}: fewer than 2 colours")
        cells = sum(len(r) - r.count(".") for r in pat)
        if cells < 24:
            errors.append(f"{sid:02d}: only {cells} playable cells")
        src = src_by_id.get(sid, {})
        if item.get("title") != src.get("title"):
            errors.append(f"{sid:02d}: title mismatch")
        if item.get("commercial") is not src.get("commercial"):
            errors.append(f"{sid:02d}: commercial flag mismatch")
        if item.get("commercial") is not data_by_id.get(sid, {}).get("commercial"):
            errors.append(f"{sid:02d}: commercial flag differs from docs/ip50_data.json")
        fb = item.get("faceBounds")
        if fb is not None:
            if (not isinstance(fb, list) or len(fb) != 4 or
                    not all(isinstance(v, int) for v in fb) or
                    fb[0] < 0 or fb[1] < 0 or fb[2] < 4 or fb[3] < 4 or
                    fb[0] + fb[2] > SIZE or fb[1] + fb[3] > SIZE):
                errors.append(f"{sid:02d}: invalid faceBounds {fb}")
    return errors


# --------------------------------------------------------------------------
# Rendering helpers
# --------------------------------------------------------------------------

def get_font(size):
    for name in ("arial.ttf", "DejaVuSans.ttf"):
        try:
            return ImageFont.truetype(name, size)
        except Exception:
            continue
    return ImageFont.load_default()


def render_matrix(item, cell=10, grid=False, transparent_rgb=(243, 240, 232)):
    pat = item["pattern"]
    pal = item["palette"]
    bg = transparent_rgb
    img = Image.new("RGB", (SIZE * cell, SIZE * cell), bg)
    draw = ImageDraw.Draw(img)
    for gy in range(SIZE):
        for gx in range(SIZE):
            ch = pat[gy][gx]
            x0, y0 = gx * cell, gy * cell
            if ch == ".":
                color = bg
            else:
                hx = pal[ch]["hex"].lstrip("#")
                color = tuple(int(hx[i:i + 2], 16) for i in (0, 2, 4))
            draw.rectangle([x0, y0, x0 + cell - 1, y0 + cell - 1], fill=color)
            if grid and cell >= 6:
                draw.rectangle([x0, y0, x0 + cell - 1, y0 + cell - 1], outline=(0, 0, 0, 0))
    if grid and cell >= 6:
        # subtle grid lines
        overlay = Image.new("RGBA", img.size, (0, 0, 0, 0))
        od = ImageDraw.Draw(overlay)
        for i in range(0, SIZE + 1):
            p = min(i * cell, SIZE * cell - 1)
            od.line([(p, 0), (p, SIZE * cell)], fill=(0, 0, 0, 22))
            od.line([(0, p), (SIZE * cell, p)], fill=(0, 0, 0, 22))
        img = Image.alpha_composite(img.convert("RGBA"), overlay).convert("RGB")
    return img


def crop_source(src_img, box, out_size=260):
    x, y, w, h = box
    scale = src_img.width / SIZE
    left = max(0, int(math.floor(x * scale)))
    top = max(0, int(math.floor(y * scale)))
    right = min(src_img.width, int(math.ceil((x + w) * scale)))
    bottom = min(src_img.height, int(math.ceil((y + h) * scale)))
    crop = src_img.crop((left, top, right, bottom))
    return crop.resize((out_size, out_size), Image.Resampling.LANCZOS)


def crop_matrix(item, box, out_size=260):
    x, y, w, h = box
    mat = render_matrix(item, cell=12, grid=False)
    crop = mat.crop((x * 12, y * 12, (x + w) * 12, (y + h) * 12))
    return crop.resize((out_size, out_size), Image.Resampling.NEAREST)


def label(draw, xy, text, fill=(40, 36, 30)):
    draw.text(xy, text, fill=fill, font=get_font(18))


def build_face_compare(item, meta, src_img, path):
    box = item.get("faceBounds")
    if box is None:
        # focus crop fallback: central subject region
        box = [14, 10, 26, 26]
        kind = "focus"
    else:
        kind = "face"
    panel = 260
    pad = 16
    header = 34
    footer = 40
    width = pad * 3 + panel * 3
    height = header + panel + footer + pad
    canvas = Image.new("RGB", (width, height), (250, 247, 240))
    draw = ImageDraw.Draw(canvas)
    label(draw, (pad, 8), f"{item['sourceId']:02d} · {kind} comparison  box={box}", (40, 36, 30))
    src_crop = crop_source(src_img, box, panel)
    mat_crop = crop_matrix(item, box, panel)
    full = render_matrix(item, cell=5, grid=False).resize((panel, panel), Image.Resampling.NEAREST)
    for n, (im, name) in enumerate(((src_crop, "Source"), (mat_crop, "Quantized 54x54"), (full, "Full matrix"))):
        x = pad + n * (panel + pad)
        canvas.paste(im, (x, header))
        label(draw, (x, header + panel + 6), name, (90, 84, 74))
    canvas.save(path)


def build_sample_sheet(item, meta, src_img, path):
    panel = 540
    pad = 20
    header = 44
    face = 260
    width = pad * 3 + panel * 2 + face
    height = header + panel + pad
    canvas = Image.new("RGB", (width, height), (250, 247, 240))
    draw = ImageDraw.Draw(canvas)
    draw.text((pad, 8), f"IP50 sample {item['sourceId']:02d} | {meta['k']} colours | {meta['usedCells']} beads | bg removed={meta['backgroundRemoved']}", fill=(40, 36, 30), font=get_font(20))
    src_thumb = src_img.resize((panel, panel), Image.Resampling.LANCZOS)
    mat = render_matrix(item, cell=10, grid=False).resize((panel, panel), Image.Resampling.NEAREST)
    canvas.paste(src_thumb, (pad, header))
    canvas.paste(mat, (pad * 2 + panel, header))
    label(draw, (pad, header + panel - 22), "Source", (250, 250, 250))
    box = item.get("faceBounds") or [14, 10, 26, 26]
    fx = pad * 3 + panel * 2
    canvas.paste(crop_source(src_img, box, face), (fx, header))
    canvas.paste(crop_matrix(item, box, face), (fx, header + face + 10))
    label(draw, (fx, header + face + 274), "Face: source / quantized", (90, 84, 74))
    canvas.save(path)


def build_contact_sheet(items, path):
    cols = 10
    thumb = 180
    pad = 10
    label_h = 24
    rows = (len(items) + cols - 1) // cols
    width = cols * (thumb + pad) + pad
    height = rows * (thumb + label_h + pad) + pad
    canvas = Image.new("RGB", (width, height), (250, 247, 240))
    draw = ImageDraw.Draw(canvas)
    font = get_font(16)
    for n, item in enumerate(items):
        r, c = divmod(n, cols)
        x = pad + c * (thumb + pad)
        y = pad + r * (thumb + label_h + pad)
        im = render_matrix(item, cell=3, grid=False).resize((thumb, thumb), Image.Resampling.NEAREST)
        canvas.paste(im, (x, y))
        draw.text((x, y + thumb + 4), f"{item['sourceId']:02d} {len(item['palette'])}c", fill=(40, 36, 30), font=font)
    canvas.save(path, quality=88)


def build_review_html(items, metas, manifest_by_id, path):
    rows = []
    for item in items:
        sid = item["sourceId"]
        meta = metas[sid]
        fb = item.get("faceBounds")
        swatches = "".join(
            f'<span class="sw"><i style="background:{chip["hex"]}"></i>{ch} {chip["name"]}<small>{chip["hex"]}</small></span>'
            for ch, chip in item["palette"].items()
        )
        rows.append(f"""
<article id="s{sid:02d}">
  <h2>{sid:02d} · {item['title']} <small>{'商业' if item['commercial'] else '非商业'} · {len(item['palette'])}色 · {meta['usedCells']}颗 · bg={'yes' if meta['backgroundRemoved'] else 'no'} · face={fb if fb else '-'}</small></h2>
  <div class="imgs">
    <figure><img src="../ip50/{sid:02d}.png" loading="lazy"><figcaption>原画</figcaption></figure>
    <figure><img src="thumbs/matrix-{sid:02d}.png" loading="lazy"><figcaption>54×54 矩阵</figcaption></figure>
    <figure><img src="faces/face-compare-{sid:02d}.png" loading="lazy"><figcaption>面部/重点对比</figcaption></figure>
  </div>
  <div class="pal">{swatches}</div>
</article>""")
    nav = " ".join(f'<a href="#s{n:02d}">{n:02d}</a>' for n in range(1, 51))
    html = f"""<!doctype html><html lang="zh-CN"><meta charset="utf-8">
<meta name="viewport" content="width=device-width,initial-scale=1">
<title>IP50 量化复核</title>
<style>
body{{margin:0;background:#faf7f0;color:#342d28;font:15px/1.5 system-ui,sans-serif}}
main{{max-width:1200px;margin:auto;padding:20px}}
h1{{font-size:24px}} h2{{font-size:17px;margin:0 0 10px}} h2 small{{font-weight:400;color:#8a7f72;font-size:13px}}
nav{{display:flex;flex-wrap:wrap;gap:4px 10px;margin:14px 0 24px;font-size:13px}} a{{color:#7a5b2e}}
article{{border-top:1px solid #ddd3c3;padding:18px 0}}
.imgs{{display:grid;grid-template-columns:repeat(3,minmax(0,1fr));gap:12px}}
figure{{margin:0}} img{{width:100%;height:auto;display:block;border-radius:6px}} figcaption{{font-size:12px;color:#8a7f72;padding-top:4px}}
.pal{{display:flex;flex-wrap:wrap;gap:6px;margin-top:10px}}
.sw{{display:inline-flex;align-items:center;gap:5px;border:1px solid #ddd3c3;border-radius:6px;padding:3px 7px;background:#fff;font-size:12px}}
.sw i{{width:16px;height:16px;border-radius:3px;display:inline-block;border:1px solid #0002}}
.sw small{{color:#999;font-size:10px}}
@media(max-width:700px){{.imgs{{grid-template-columns:1fr}}}}
</style>
<main>
<h1>IP50 量化复核页（54×54 · 50 关）</h1>
<p>样本优先：<a href="#s01">01</a> · <a href="#s30">30</a> · <a href="#s47">47</a>；全部 50 项见下。矩阵缩略图与面部对比图均为确定性生成；透明格用米色底显示（非棋盘）。</p>
<nav>{nav}</nav>
{''.join(rows)}
</main></html>"""
    path.write_text(html, encoding="utf-8")


# --------------------------------------------------------------------------
# Main
# --------------------------------------------------------------------------

def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--only", default="", help="comma separated source ids to generate (review samples)")
    parser.add_argument("--skip-review", action="store_true")
    args = parser.parse_args()
    WORK.mkdir(parents=True, exist_ok=True)
    (WORK / "thumbs").mkdir(exist_ok=True)
    (WORK / "faces").mkdir(exist_ok=True)
    (WORK / "samples").mkdir(exist_ok=True)

    manifest = json.loads((ART / "manifest.json").read_text(encoding="utf-8"))
    data = json.loads((ROOT / "docs" / "ip50_data.json").read_text(encoding="utf-8"))
    manifest_by_id = {it["id"]: it for it in manifest["items"]}
    data_by_id = {it["id"]: it for it in data["items"]}

    only = [int(x) for x in args.only.split(",") if x.strip()] if args.only else list(range(1, 51))

    quant_path = WORK / "quantized.json"
    existing = {}
    if only != list(range(1, 51)) and quant_path.exists():
        try:
            for it in json.loads(quant_path.read_text(encoding="utf-8")):
                existing[it["sourceId"]] = it
        except Exception:
            existing = {}

    items_by_id = {}
    metas = {}
    for sid in only:
        src_item = manifest_by_id[sid]
        data_item = data_by_id[sid]
        title = data_item.get("title") or src_item.get("title")
        bead = data_item.get("bead", "")
        commercial = src_item.get("commercial") is True
        item, meta = quantize_image(
            sid, ART / f"{sid:02d}.png", title, commercial, bead
        )
        items_by_id[sid] = item
        metas[sid] = meta
        src_img = Image.open(ART / f"{sid:02d}.png").convert("RGB")
        render_matrix(item, cell=10, grid=False).save(WORK / "thumbs" / f"matrix-{sid:02d}.png")
        build_face_compare(item, meta, src_img, WORK / "faces" / f"face-compare-{sid:02d}.png")
        if sid in (1, 30, 47) or args.only:
            build_sample_sheet(item, meta, src_img, WORK / "samples" / f"sample-{sid:02d}.png")
        print(f"[{sid:02d}] k={meta['k']}/{meta['beadColors']} cells={meta['usedCells']} "
              f"bg={meta['backgroundRemoved']}({meta['backgroundFraction']}) face={meta['faceSource']} "
              f"dark={meta['darkAccent']} bright={meta['brightAccent']}", flush=True)

    if only != list(range(1, 51)):
        # sample-only run: write partial quantized only for the requested samples
        ordered = [items_by_id[s] for s in only]
        quant_path.write_text(json.dumps(ordered, ensure_ascii=False, indent=2), encoding="utf-8")
        print(f"samples written: {len(ordered)} items")
        return

    # Full run: ensure all 50 present
    ordered = [items_by_id[s] for s in range(1, 51)]
    # write quantized.json atomically
    tmp = quant_path.with_suffix(".json.writing")
    tmp.write_text(json.dumps(ordered, ensure_ascii=False, indent=2), encoding="utf-8")
    tmp.replace(quant_path)

    errors = validate_all(ordered, metas, manifest, data["items"])
    if errors:
        print("VALIDATION FAILED:", file=sys.stderr)
        for e in errors:
            print(" -", e, file=sys.stderr)
        sys.exit(1)

    build_contact_sheet(ordered, WORK / "matrix-contact-sheet.jpg")
    build_review_html(ordered, metas, manifest_by_id, WORK / "review.html")

    # face compare contact sheet for quick review
    face_files = [WORK / "faces" / f"face-compare-{sid:02d}.png" for sid in range(1, 51)]
    with Image.open(face_files[0]) as first:
        fw, fh = first.size
    cols = 5
    rows = 10
    sheet = Image.new("RGB", (cols * fw, rows * fh), (250, 247, 240))
    for n, f in enumerate(face_files):
        with Image.open(f) as im:
            sheet.paste(im, ((n % cols) * fw, (n // cols) * fh))
    sheet.save(WORK / "face-contact-sheet.jpg", quality=86)

    digest = hashlib.sha256(quant_path.read_bytes()).hexdigest()
    report = {
        "count": len(ordered),
        "grid": [SIZE, SIZE],
        "sourceOrder": [it["sourceId"] for it in ordered],
        "commercialCount": sum(1 for it in ordered if it["commercial"]),
        "nonCommercialIds": [it["sourceId"] for it in ordered if not it["commercial"]],
        "paletteSizes": {str(it["sourceId"]): len(it["palette"]) for it in ordered},
        "beadColorCounts": {str(sid): metas[sid]["beadColors"] for sid in range(1, 51)},
        "usedCells": {str(it["sourceId"]): metas[it["sourceId"]]["usedCells"] for it in ordered},
        "backgroundRemovedIds": [sid for sid in range(1, 51) if metas[sid]["backgroundRemoved"]],
        "faceBoundsIds": [it["sourceId"] for it in ordered if "faceBounds" in it],
        "manualFaceIds": sorted(FACE_OVERRIDES.keys()),
        "validationErrors": errors,
        "quantizedSha256": digest,
    }
    (WORK / "quantize-report.json").write_text(
        json.dumps(report, ensure_ascii=False, indent=2), encoding="utf-8"
    )
    print(f"OK: 50 matrices validated; sha256={digest}")


if __name__ == "__main__":
    main()
