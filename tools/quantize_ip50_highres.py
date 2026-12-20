"""Generate the 50 high-resolution IP50 bead matrices (108x108 / 144x144).

Extends the fidelity experiment into a reproducible full-set generator:
  * per-image resolution (108 or 144) with explicit resolutionReason
  * per-image functional OKLab palette (16-48 colours, no shared palette)
  * face-aware accent reservation (dark eye/brow, bright highlight, lip/chroma)
  * plain uniform background -> transparent '.' (kept distinct from white fur)
  * 09 inherits the user-approved relief144 final matrix unchanged
  * outputs artwork/ip50-highres/{quantized.json,manifest.json,metrics.json,
    comparisons/,faces/,contact-*.png} with source-pixel faceBounds.

Usage:
    python tools/quantize_ip50_highres.py --only 2,8,9,12,16,18,19,23,26,27,30,33,37,48,50
    python tools/quantize_ip50_highres.py --all
"""

import argparse
import hashlib
import json
import math
import re
import string
import sys
from collections import Counter
from pathlib import Path

import numpy as np
from PIL import Image, ImageDraw

TOOLS = Path(__file__).resolve().parent
if str(TOOLS) not in sys.path:
    sys.path.insert(0, str(TOOLS))
import quantize_ip50_fidelity as fid  # shared OKLab / kmeans / rendering helpers

ROOT = Path(__file__).resolve().parents[1]
ART = ROOT / "artwork" / "ip50"
LEVELS = ROOT / "artwork" / "ip50-levels"
FID_WORK = ROOT / "artwork" / "ip50-fidelity"
WORK = ROOT / "artwork" / "ip50-highres"
SIZE54 = 54
SUP = 4
ALNUM = string.ascii_uppercase + string.ascii_lowercase + string.digits
BG_REMOVE_IDS = {28, 30, 31, 38, 40, 47}
HIGH_RISK_IDS = [2, 8, 9, 12, 16, 18, 19, 23, 26, 27, 30, 33, 37, 48, 50]

# Face boxes in 54-grid reference coordinates.  Most come from the artist's
# verified sourceFaceBounds54 in artwork/ip50-levels/face-review.json; 09 uses
# the independently verified side-profile box [15,5,8,8].
FACE_BOXES_54 = {
    1: [22, 14, 9, 11], 2: [22, 4, 10, 10], 3: [44, 6, 7, 6],
    4: [24, 14, 11, 10], 5: [30, 13, 9, 13], 6: [30, 8, 12, 12],
    7: [11, 19, 32, 18], 8: [36, 12, 9, 10], 9: [15, 5, 8, 8],
    10: [20, 16, 10, 11], 11: [17, 18, 22, 19], 12: [22, 13, 8, 10],
    13: [41, 16, 9, 11], 16: [25, 4, 9, 10], 17: [25, 6, 8, 10],
    18: [37, 25, 8, 9], 19: [23, 15, 8, 8], 20: [27, 9, 8, 10],
    21: [24, 7, 9, 10], 22: [19, 5, 10, 11], 23: [24, 9, 7, 10],
    25: [10, 9, 7, 8], 26: [24, 12, 11, 11], 27: [22, 13, 10, 12],
    28: [23, 4, 21, 16], 29: [43, 10, 8, 11], 30: [16, 5, 20, 15],
    31: [23, 13, 10, 11], 32: [15, 8, 16, 13], 33: [24, 14, 7, 9],
    34: [6, 23, 8, 7], 36: [26, 13, 9, 10], 37: [22, 12, 6, 6],
    38: [27, 28, 8, 8], 40: [16, 12, 19, 16], 41: [19, 16, 17, 11],
    42: [27, 5, 8, 10], 43: [29, 16, 7, 8], 44: [17, 20, 16, 13],
    45: [20, 14, 17, 17], 46: [21, 11, 13, 16], 47: [22, 9, 12, 13],
    48: [24, 11, 9, 10], 49: [18, 12, 20, 15], 50: [29, 17, 9, 10],
}

# Per-image resolution decision: complex multi-person / fine faces / dense
# ornament -> 144; bold blocks / flat vectors / simple subjects -> 108.
RES_144 = {
    1, 2, 3, 4, 5, 6, 8, 9, 10, 12, 15, 16, 17, 18, 19, 20, 21, 22, 23,
    25, 26, 27, 30, 33, 36, 37, 39, 47, 48, 49, 50,
}
RES_108 = set(range(1, 51)) - RES_144
REASON = {
    9: "继承用户已认可 relief144 最终图（144×144，20 色功能色板，含 11 格侧脸关键补丁），不退回 fixed144",
    30: "年画娃娃双眼/笑嘴/鱼鳞细节密集，144×144 优先保五官、人物与锦鲤分界",
    47: "二次元细脸与服饰纹样，144×144 保留五官与衣饰轮廓",
    48: "初音未来细脸/双马尾/舞台细节，144×144 优先保五官与发丝",
    49: "可莉细脸/帽子/炸弹装饰，144×144 优先保五官与焦点道具",
    50: "幽幽子细脸/樱花与衣饰层次，144×144 优先保五官与花瓣细节",
    26: "夸父侧头须发包围脸部且肤色与岩石接近，144×144 优先保侧脸轮廓、鼻端与伸手区分",
    28: "醒狮红金大色块与白毛轮廓清晰，108×108 保留狮头/透明留白并控制待填规模",
    31: "剪纸团花大色块与对称镂空，108×108 保留轮廓且不增加碎点",
    32: "青花单色阶与纹样以线条为主，108×108 保留龙纹与蓝白层次",
    38: "编钟排列规律、色块清晰，108×108 足够保留结构",
    7: "饕餮青铜纹章对称大色块，108×108 保留纹章轮廓与青铜层次",
}
for _sid in RES_144:
    if _sid not in REASON:
        REASON[_sid] = "复杂人物/细脸或细密纹饰，144×144 优先保五官、主体轮廓与细线层次"
for _sid in RES_108:
    if _sid not in REASON:
        REASON[_sid] = "主体色块/剪影清晰、细节密度较低，108×108 保留主轮廓与原画色系，控制待填规模"


def sha256_file(path):
    return hashlib.sha256(Path(path).read_bytes()).hexdigest()


def matrix_digest(pattern, palette):
    payload = json.dumps({"pattern": pattern, "palette": palette},
                         ensure_ascii=False, sort_keys=True, separators=(",", ":"))
    return hashlib.sha256(payload.encode("utf-8")).hexdigest()


def face_box_source_pixels(box54):
    s = 1254.0 / 54.0
    x, y, w, h = box54
    x0 = max(0, min(1254, int(round(x * s))))
    y0 = max(0, min(1254, int(round(y * s))))
    x1 = max(0, min(1254, int(round((x + w) * s))))
    y1 = max(0, min(1254, int(round((y + h) * s))))
    return [x0, y0, max(1, x1 - x0), max(1, y1 - y0)]


def complexity_and_k(sid, src_img, cols, bead_colors):
    small = src_img.resize((144, 144), Image.Resampling.LANCZOS)
    lab = fid.rgb_to_oklab(np.asarray(small).astype(np.float64) / 255.0)
    dx = np.abs(np.diff(lab, axis=1)).mean()
    dy = np.abs(np.diff(lab, axis=0)).mean()
    edge = float(dx + dy)
    chroma = np.sqrt(lab[..., 1] ** 2 + lab[..., 2] ** 2)
    cstd = float(chroma.std())
    complexity = 0.5 * np.clip((edge - 0.04) / 0.06, 0, 1) + 0.5 * np.clip((cstd - 0.02) / 0.05, 0, 1)
    if cols == 144:
        k = 28 + int(round((bead_colors - 10) * 1.2)) + int(round(complexity * 10))
        k = int(np.clip(k, 24, 48))
    else:
        k = 20 + int(round((bead_colors - 10) * 1.0)) + int(round(complexity * 8))
        k = int(np.clip(k, 18, 40))
    return round(float(complexity), 3), int(k), round(edge, 4), round(cstd, 4)


def face_mask_internal(face_box54, size):
    m = np.zeros((size, size), dtype=bool)
    if not face_box54:
        return m
    s = size / 54.0
    x, y, w, h = face_box54
    x0, x1 = max(0, int(x * s)), min(size, int(math.ceil((x + w) * s)))
    y0, y1 = max(0, int(y * s)), min(size, int(math.ceil((y + h) * s)))
    m[y0:y1, x0:x1] = True
    return m


def build_palette(src_img, face_box54, k, sid):
    internal = 108 * SUP  # 432: palette learned once from source at 432
    small = src_img.resize((internal, internal), Image.Resampling.LANCZOS)
    rgb = np.asarray(small).astype(np.float64) / 255.0
    lab = fid.rgb_to_oklab(rgb)
    bgmask = fid.border_background_mask(rgb, lab) if sid in BG_REMOVE_IDS else None
    subject = ~bgmask if bgmask is not None else np.ones((internal, internal), dtype=bool)
    face_mask = face_mask_internal(face_box54, internal)
    # central focus region for accent extraction when face box is absent
    focus = np.zeros((internal, internal), dtype=bool)
    s = internal / 54.0
    focus[int(10 * s):int(36 * s), int(14 * s):int(40 * s)] = True
    focus |= face_mask
    focus &= subject
    ys, xs = np.nonzero(subject)
    if len(ys) > 10000:
        stride = max(1, len(ys) // 10000)
        ys, xs = ys[::stride], xs[::stride]
    pts = lab[ys, xs]
    w = np.ones(len(pts), dtype=np.float64)
    in_face = face_mask[ys, xs]
    in_focus = focus[ys, xs]
    w[in_face] *= 2.0
    w[in_focus & ~in_face] *= 1.35
    # accents from face/focus region
    fys, fxs = np.nonzero(focus)
    if len(fys) == 0:
        fys, fxs = ys, xs
    f_lab = lab[fys, fxs]
    order = np.argsort(f_lab[:, 0])
    dark = f_lab[order[:max(3, int(len(order) * 0.008))]].mean(axis=0)
    bright = f_lab[order[-max(3, int(len(order) * 0.014)):]].mean(axis=0)
    fixed = [dark]
    if np.sqrt(((dark - bright) ** 2).sum()) > 0.06:
        fixed.append(bright)
    fixed = fixed[:max(1, min(len(fixed), k - 2))]
    centers = fid.weighted_kmeans(pts, w, k, fixed, seed=sid * 1000 + k, iterations=20)
    return np.asarray(centers, dtype=np.float64)


def quantize_matrix(src_img, centers, n, face_box54, sid):
    internal = n * SUP
    small = src_img.resize((internal, internal), Image.Resampling.LANCZOS)
    rgb = np.asarray(small).astype(np.float64) / 255.0
    lab = fid.rgb_to_oklab(rgb)
    bgmask = fid.border_background_mask(rgb, lab) if sid in BG_REMOVE_IDS else None
    k = len(centers)
    c32 = np.asarray(centers, dtype=np.float32)
    labels = np.empty((internal, internal), dtype=np.int32)
    pts_all = lab.astype(np.float32).reshape(-1, 3)
    out_flat = np.empty(len(pts_all), dtype=np.int32)
    chunk = 40000
    for start in range(0, len(pts_all), chunk):
        p = pts_all[start:start + chunk]
        d = ((p[:, None, :] - c32[None, :, :]) ** 2).sum(-1)
        out_flat[start:start + len(p)] = np.argmin(d, axis=1)
    labels = out_flat.reshape(internal, internal)

    face_mask = fid.face_cell_mask(face_box54, n)
    dark_idx = int(np.argmin(c32[:, 0]))
    bright_idx = int(np.argmax(c32[:, 0]))
    grid = np.full((n, n), -1, dtype=np.int32)
    for gy in range(n):
        for gx in range(n):
            blk = labels[gy * SUP:(gy + 1) * SUP, gx * SUP:(gx + 1) * SUP]
            if bgmask is not None:
                bb = bgmask[gy * SUP:(gy + 1) * SUP, gx * SUP:(gx + 1) * SUP]
                if bb.mean() >= 0.55:
                    grid[gy, gx] = -1
                    continue
            counts = np.bincount(blk.ravel(), minlength=k)
            major = int(np.argmax(counts))
            choice = major
            if face_mask[gy, gx]:
                major_lab = c32[major]
                major_L = float(major_lab[0])
                major_C = float(np.hypot(major_lab[1], major_lab[2]))
                best_score = 0.0
                best_idx = None
                for idx in range(k):
                    cnt = int(counts[idx])
                    if idx == major or cnt < 1:
                        continue
                    c_lab = c32[idx]
                    dist = float(np.sqrt(((c_lab - major_lab) ** 2).sum()))
                    if dist < 0.10:
                        continue
                    c_L = float(c_lab[0])
                    c_C = float(np.hypot(c_lab[1], c_lab[2]))
                    darker = c_L < major_L - 0.08 and cnt >= 1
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
            elif choice != dark_idx and not face_mask[gy, gx]:
                # preserve deep outlines / strings outside face when clearly dark
                cnt = int(counts[dark_idx])
                if cnt >= 3:
                    d_lab = c32[dark_idx]
                    m_lab = c32[major]
                    dist = float(np.sqrt(((d_lab - m_lab) ** 2).sum()))
                    if dist >= 0.15 and float(d_lab[0]) < float(m_lab[0]) - 0.12:
                        choice = dark_idx
            grid[gy, gx] = choice

    # minimal despeckle outside face: only fully isolated cells
    for _ in range(2):
        changed = False
        new_grid = grid.copy()
        for gy in range(n):
            for gx in range(n):
                if face_mask[gy, gx]:
                    continue
                v = int(grid[gy, gx])
                neigh = []
                for dy, dx in ((-1, 0), (1, 0), (0, -1), (0, 1)):
                    ny, nx = gy + dy, gx + dx
                    if 0 <= ny < n and 0 <= nx < n:
                        neigh.append(int(grid[ny, nx]))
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
                    if cnt >= 3 and top != v and top not in (dark_idx, bright_idx):
                        new_grid[gy, gx] = top
                        changed = True
        grid = new_grid
        if not changed:
            break

    # keep only used centres; assign single ASCII alnum chars deterministically
    used = Counter(int(v) for v in grid.ravel() if v >= 0)
    order = sorted(used.keys(), key=lambda i: (-used[i], float(c32[i, 0]), i))
    if len(order) > len(ALNUM):
        raise RuntimeError(f"{sid}: palette overflow {len(order)}")
    idx_to_char = {idx: ALNUM[pos] for pos, idx in enumerate(order)}
    hexes = [fid.rgb01_to_hex(fid.oklab_to_rgb(centers[idx])) for idx in order]
    names = fid.unique_names(hexes)
    palette = {idx_to_char[idx]: {"hex": hexes[pos], "name": names[pos]}
               for pos, idx in enumerate(order)}
    pattern = []
    for gy in range(n):
        row = []
        for gx in range(n):
            v = int(grid[gy, gx])
            row.append("." if v < 0 else idx_to_char[v])
        pattern.append("".join(row))
    return pattern, palette


def load_relief144():
    mats = json.loads((FID_WORK / "matrices.json").read_text(encoding="utf-8"))
    it = next(x for x in mats if x["sourceId"] == 9 and x["variant"] == "relief144")
    return it


def color_error(item, src_img):
    n = item["cols"]
    src = src_img.resize((n, n), Image.Resampling.LANCZOS)
    src_lab = fid.rgb_to_oklab(np.asarray(src).astype(np.float64) / 255.0)
    pat, pal = item["pattern"], item["palette"]
    hex_to_lab = {ch: fid.rgb_to_oklab(fid.hex_to_rgb01(chip["hex"])) for ch, chip in pal.items()}
    fb = item.get("faceBounds")
    if fb:
        s = 54.0 / 1254.0
        fx, fy, fw, fh = fb
        face54 = [fx * s, fy * s, fw * s, fh * s]
    else:
        face54 = None
    regions = {"full": [0, 0, 54, 54]}
    if face54:
        regions["face"] = face54
    out = {}
    for name, (x, y, w, h) in regions.items():
        s = n / 54.0
        x0, x1 = max(0, int(x * s)), min(n, int(math.ceil((x + w) * s)))
        y0, y1 = max(0, int(y * s)), min(n, int(math.ceil((y + h) * s)))
        total, cnt = 0.0, 0
        for yy in range(y0, y1):
            for xx in range(x0, x1):
                ch = pat[yy][xx]
                if ch == ".":
                    continue
                total += float(np.sqrt(((hex_to_lab[ch] - src_lab[yy, xx]) ** 2).sum()))
                cnt += 1
        out[name] = round(total / max(1, cnt), 4)
    return out


def make_item(sid, src_img, manifest_item, bead_text, data_item):
    src_hash = manifest_item.get("sha256") or sha256_file(ART / f"{sid:02d}.png")
    face_box54 = FACE_BOXES_54.get(sid)
    if sid == 9:
        relief = load_relief144()
        pattern = list(relief["pattern"])
        palette = dict(relief["palette"])
        cols = rows = 144
        reason = REASON[9]
        face_box54 = [15, 5, 8, 8]
        meta_extra = {"inheritedFrom": "artwork/ip50-fidelity/matrices.json#relief144",
                      "paletteSize": len(palette)}
    else:
        cols = 144 if sid in RES_144 else 108
        rows = cols
        reason = REASON[sid]
        bead_colors = int(re.search(r"(\d+)\s*色", bead_text).group(1)) if re.search(r"(\d+)\s*色", bead_text) else 12
        complexity, k, edge, cstd = complexity_and_k(sid, src_img, cols, bead_colors)
        centers = build_palette(src_img, face_box54, k, sid)
        pattern, palette = quantize_matrix(src_img, centers, cols, face_box54, sid)
        meta_extra = {"complexity": complexity, "edge": edge, "chromaStd": cstd,
                      "requestedColors": k, "beadColors": bead_colors,
                      "paletteSize": len(palette)}
    face_px = face_box_source_pixels(face_box54) if face_box54 else None
    item = {
        "sourceId": sid,
        "title": data_item.get("title") or manifest_item.get("title"),
        "commercial": manifest_item.get("commercial") is True,
        "cols": cols,
        "rows": rows,
        "resolutionReason": reason,
        "sourceHash": src_hash,
        "faceBounds": face_px,
        "faceBoundsSpace": "source_pixels",
        "pattern": pattern,
        "palette": palette,
    }
    meta_extra["usedColors"] = len(set("".join(pattern)) - {"."})
    meta_extra["targetCells"] = sum(len(r) - r.count(".") for r in pattern)
    meta_extra["transparentCells"] = sum(r.count(".") for r in pattern)
    meta_extra["matrixSha256"] = matrix_digest(pattern, palette)
    meta_extra["faceBounds54"] = face_box54
    meta_extra["faceBoundsSourcePixels"] = face_px
    meta_extra["colorError"] = color_error(item, src_img)
    meta_extra["sourceId"] = sid
    return item, meta_extra


def render_flat(item, cell=4, transparent=(244, 241, 234)):
    n = item["cols"]
    img = Image.new("RGB", (n * cell, n * cell), transparent)
    d = ImageDraw.Draw(img)
    pal = item["palette"]
    for y, row in enumerate(item["pattern"]):
        for x, ch in enumerate(row):
            if ch == ".":
                continue
            hx = pal[ch]["hex"].lstrip("#")
            d.rectangle([x * cell, y * cell, (x + 1) * cell - 1, (y + 1) * cell - 1],
                        fill=(int(hx[0:2], 16), int(hx[2:4], 16), int(hx[4:6], 16)))
    return img


def crop_source_px(src_img, box, out_size):
    x, y, w, h = box
    crop = src_img.crop((x, y, min(src_img.width, x + w), min(src_img.height, y + h)))
    return crop.resize((out_size, out_size), Image.Resampling.LANCZOS)


def crop_flat_px(item, box, out_size, cell=4):
    n = item["cols"]
    s = n / 1254.0
    x, y, w, h = box
    x0 = max(0, int(math.floor(x * s)))
    y0 = max(0, int(math.floor(y * s)))
    x1 = min(n, int(math.ceil((x + w) * s)))
    y1 = min(n, int(math.ceil((y + h) * s)))
    flat = render_flat(item, cell)
    crop = flat.crop((x0 * cell, y0 * cell, x1 * cell, y1 * cell))
    return crop.resize((out_size, out_size), Image.Resampling.NEAREST)


def build_comparison(sid, item, meta, src_img, path):
    panel = 340
    face_panel = 260
    pad = 14
    header = 46
    width = pad * 5 + panel * 2 + face_panel * 2
    height = header + panel + 30
    canvas = Image.new("RGB", (width, height), (250, 247, 240))
    d = ImageDraw.Draw(canvas)
    font = fid.get_font(15)
    small = fid.get_font(12)
    d.text((pad, 6),
           f"{sid:02d} · {item['title']} · {item['cols']}×{item['rows']} · {meta['usedColors']}/{meta['paletteSize']}色 · {meta['targetCells']}格",
           fill=(40, 36, 30), font=font)
    d.text((pad, 25),
           f"faceBounds(source px)={item.get('faceBounds')} · 同裁切1254×1254 · 平色对照",
           fill=(100, 90, 80), font=small)
    src_full = src_img.resize((panel, panel), Image.Resampling.LANCZOS)
    flat_full = render_flat(item, 4).resize((panel, panel), Image.Resampling.LANCZOS)
    canvas.paste(src_full, (pad, header))
    canvas.paste(flat_full, (pad * 2 + panel, header))
    d.text((pad, header + panel + 4), "原画同裁切", fill=(80, 70, 60), font=small)
    d.text((pad * 2 + panel, header + panel + 4), "平色矩阵", fill=(80, 70, 60), font=small)
    box = item.get("faceBounds")
    if not box:
        s = 1254.0 / 54.0
        box = [int(14 * s), int(10 * s), int(26 * s), int(26 * s)]
    fx = pad * 3 + panel * 2
    face_src = crop_source_px(src_img, box, face_panel)
    face_flat = crop_flat_px(item, box, face_panel)
    canvas.paste(face_src, (fx, header + (panel - face_panel) // 2))
    canvas.paste(face_flat, (fx + pad + face_panel, header + (panel - face_panel) // 2))
    d.text((fx, header + panel + 4), "脸/重点局部·原画", fill=(80, 70, 60), font=small)
    d.text((fx + pad + face_panel, header + panel + 4), "脸/重点局部·平色", fill=(80, 70, 60), font=small)
    canvas.save(path)


def build_face_crop(sid, item, src_img, path):
    panel = 300
    pad = 12
    header = 34
    box = item.get("faceBounds")
    if not box:
        s = 1254.0 / 54.0
        box = [int(14 * s), int(10 * s), int(26 * s), int(26 * s)]
    canvas = Image.new("RGB", (panel * 2 + pad * 3, header + panel + pad), (250, 247, 240))
    d = ImageDraw.Draw(canvas)
    d.text((pad, 8), f"{sid:02d} face/focus box(source px)={box}", fill=(40, 36, 30), font=fid.get_font(14))
    canvas.paste(crop_source_px(src_img, box, panel), (pad, header))
    canvas.paste(crop_flat_px(item, box, panel), (pad * 2 + panel, header))
    canvas.save(path)


def build_contact_sheet(ids, items_by_id, src_by_id, path, cols=2, rows=3, thumb=170):
    pad = 10
    label_h = 26
    cell_w = thumb * 2 + pad * 2
    cell_h = thumb + label_h
    width = cols * cell_w + pad
    height = rows * cell_h + pad
    canvas = Image.new("RGB", (width, height), (250, 247, 240))
    d = ImageDraw.Draw(canvas)
    font = fid.get_font(13)
    for n, sid in enumerate(ids):
        r, c = divmod(n, cols)
        x = pad + c * cell_w
        y = pad + r * cell_h
        item = items_by_id[sid]
        src = src_by_id[sid].resize((thumb, thumb), Image.Resampling.LANCZOS)
        flat = render_flat(item, 4).resize((thumb, thumb), Image.Resampling.LANCZOS)
        canvas.paste(src, (x, y))
        canvas.paste(flat, (x + thumb + pad, y))
        d.text((x, y + thumb + 3), f"{sid:02d} {item['cols']}×{item['rows']} {len(item['palette'])}色 原画 / 平色", fill=(40, 36, 30), font=font)
    canvas.save(path)


def main():
    ap = argparse.ArgumentParser(description=__doc__)
    ap.add_argument("--only", default="", help="comma separated source ids (batch)")
    ap.add_argument("--all", action="store_true", help="generate all 50")
    ap.add_argument("--batch1", action="store_true", help="freeze 09 + high-risk batch")
    ap.add_argument("--merge", action="store_true", help="merge with existing quantized.json for other ids")
    args = ap.parse_args()
    WORK.mkdir(parents=True, exist_ok=True)
    (WORK / "comparisons").mkdir(exist_ok=True)
    (WORK / "faces").mkdir(exist_ok=True)
    (WORK / "contacts").mkdir(exist_ok=True)
    manifest = json.loads((ART / "manifest.json").read_text(encoding="utf-8"))
    data = json.loads((ROOT / "docs" / "ip50_data.json").read_text(encoding="utf-8"))
    man_by = {it["id"]: it for it in manifest["items"]}
    data_by = {it["id"]: it for it in data["items"]}

    if args.batch1:
        ids = HIGH_RISK_IDS
    elif args.all:
        ids = list(range(1, 51))
    elif args.only:
        ids = [int(x) for x in args.only.split(",") if x.strip()]
    else:
        raise SystemExit("choose --batch1, --only ids, or --all")

    existing_items = {}
    existing_meta = {}
    if args.merge and (WORK / "quantized.json").exists():
        for it in json.loads((WORK / "quantized.json").read_text(encoding="utf-8")):
            existing_items[it["sourceId"]] = it
        if (WORK / "metrics.json").exists():
            oldm = json.loads((WORK / "metrics.json").read_text(encoding="utf-8"))
            for m in oldm.get("items", []):
                existing_meta[m["sourceId"]] = m

    items_by_id = dict(existing_items)
    meta_by_id = dict(existing_meta)
    src_by_id = {}
    for sid in ids:
        src_path = ART / f"{sid:02d}.png"
        src_img = Image.open(src_path).convert("RGB")
        src_by_id[sid] = src_img
        item, meta = make_item(sid, src_img, man_by[sid], data_by[sid].get("bead", ""), data_by[sid])
        items_by_id[sid] = item
        meta_by_id[sid] = meta
        build_comparison(sid, item, meta, src_img, WORK / "comparisons" / f"level-{sid:02d}.png")
        build_face_crop(sid, item, src_img, WORK / "faces" / f"face-{sid:02d}.png")
        print(f"[{sid:02d}] {item['cols']}x{item['rows']} used={meta['usedColors']}/{meta['paletteSize']} "
              f"cells={meta['targetCells']} face={item.get('faceBounds')}", flush=True)

    ids_out = sorted(items_by_id.keys())
    items = [items_by_id[s] for s in ids_out]
    metas = [meta_by_id[s] for s in ids_out]

    def write_atomic(path, text):
        tmp = path.with_name(path.name + ".writing")
        tmp.write_text(text, encoding="utf-8")
        tmp.replace(path)

    if args.batch1 or args.only:
        # batch output (partial); freeze hashes for artist
        write_atomic(WORK / "batch-quantized.json", json.dumps(items, ensure_ascii=False, indent=2))
        freeze = {
            "batch": "batch1-high-risk" if args.batch1 else "subset",
            "ids": ids_out,
            "faceBoundsSpace": "source_pixels",
            "sourceSize": [1254, 1254],
            "cropBox": [0, 0, 1254, 1254],
            "mapping": "matrix cell (row r, col c) of cols×rows maps to source pixels [c*1254/cols, r*1254/rows, (c+1)*1254/cols, (r+1)*1254/rows]; no crop/resize distortion",
            "matrixFile": "artwork/ip50-highres/batch-quantized.json" if (args.batch1 or args.only) else "artwork/ip50-highres/quantized.json",
            "quantizedSha256": sha256_file(WORK / "batch-quantized.json"),
            "items": [
                {"sourceId": m["sourceId"], "cols": items_by_id[m["sourceId"]]["cols"],
                 "rows": items_by_id[m["sourceId"]]["rows"],
                 "sourceHash": items_by_id[m["sourceId"]]["sourceHash"],
                 "matrixSha256": m["matrixSha256"],
                 "paletteSize": m["paletteSize"], "usedColors": m["usedColors"],
                 "faceBounds": items_by_id[m["sourceId"]].get("faceBounds"),
                 "faceBoundsSpace": "source_pixels",
                 "faceBounds54": m["faceBounds54"]}
                for m in metas
            ],
        }
        freeze["freezeSha256"] = hashlib.sha256(
            json.dumps(freeze["items"], sort_keys=True, ensure_ascii=False).encode()).hexdigest()
        write_atomic(WORK / ("freeze-batch1.json" if args.batch1 else "freeze-subset.json"),
                     json.dumps(freeze, ensure_ascii=False, indent=2))
        # batch contact sheet (up to 6 per page)
        for p in range(0, len(ids_out), 6):
            chunk = ids_out[p:p + 6]
            build_contact_sheet(chunk, items_by_id,
                                {s: Image.open(ART / f"{s:02d}.png").convert("RGB") for s in chunk},
                                WORK / "contacts" / f"batch-{p // 6 + 1:02d}.png")
        print(f"batch written: {len(items)} items; freeze={freeze['freezeSha256']}")
        return

    # full run
    write_atomic(WORK / "quantized.json", json.dumps(items, ensure_ascii=False, indent=2))
    # contact sheets 5 per page (2 cols x 3 rows layout leaves 1 empty) -> 10 pages
    for p in range(0, 50, 5):
        chunk = list(range(p + 1, min(50, p + 5) + 1))
        build_contact_sheet(chunk, items_by_id,
                            {s: Image.open(ART / f"{s:02d}.png").convert("RGB") for s in chunk},
                            WORK / "contacts" / f"contact-{chunk[0]:02d}-{chunk[-1]:02d}.png")
    summary = {
        "count": len(items),
        "ids": ids_out,
        "faceBoundsSpace": "source_pixels",
        "sourceSize": [1254, 1254],
        "resolutionCounts": dict(Counter(str(it["cols"]) for it in items)),
        "paletteSizeRange": [min(len(it["palette"]) for it in items), max(len(it["palette"]) for it in items)],
        "paletteSizes": {str(it["sourceId"]): len(it["palette"]) for it in items},
        "usedColors": {str(m["sourceId"]): m["usedColors"] for m in metas},
        "targetCells": {str(m["sourceId"]): m["targetCells"] for m in metas},
        "transparentCells": {str(m["sourceId"]): m["transparentCells"] for m in metas},
        "items": metas,
        "quantizedSha256": sha256_file(WORK / "quantized.json"),
    }
    write_atomic(WORK / "metrics.json", json.dumps(summary, ensure_ascii=False, indent=2))
    manifest_out = {
        "project": "拼豆乐园 IP50 高保真改版",
        "count": len(items),
        "faceBoundsSpace": "source_pixels",
        "sourceSize": [1254, 1254],
        "notes": [
            "faceBounds 使用原画像素坐标 [x,y,w,h]（1254×1254）；54 网格参考坐标见 metrics.json 的 faceBounds54。",
            "09 继承 artwork/ip50-fidelity/matrices.json 的 relief144 最终图（pattern/palette 原样）。",
            "每图独立 OKLab 调色板，未统一锁 16 色；无全局加饱和。",
            "28/30/31/38/40/47 等纯色平涂背景为透明 '.'；白毛/白色主体仍用调色板白色，不与透明混淆。",
        ],
        "items": [
            {
                "sourceId": it["sourceId"], "title": it["title"], "commercial": it["commercial"],
                "cols": it["cols"], "rows": it["rows"], "resolutionReason": it["resolutionReason"],
                "sourceHash": it["sourceHash"], "matrixSha256": meta_by_id[it["sourceId"]]["matrixSha256"],
                "paletteSize": len(it["palette"]), "usedColors": meta_by_id[it["sourceId"]]["usedColors"],
                "targetCells": meta_by_id[it["sourceId"]]["targetCells"],
                "transparentCells": meta_by_id[it["sourceId"]]["transparentCells"],
                "faceBounds": it.get("faceBounds"), "faceBoundsSpace": "source_pixels",
                "faceBounds54": meta_by_id[it["sourceId"]]["faceBounds54"],
            }
            for it in items
        ],
    }
    write_atomic(WORK / "manifest.json", json.dumps(manifest_out, ensure_ascii=False, indent=2))
    print(f"FULL OK: {len(items)} items; sha256={summary['quantizedSha256']}")


if __name__ == "__main__":
    main()
