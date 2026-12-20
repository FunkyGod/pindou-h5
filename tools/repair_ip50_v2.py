"""Second-pass repair candidates for IP50 high-res matrices.

Independent of the frozen quantized.json: writes only under
artwork/ip50-highres/repair-v2/.  Uses the artist's corrected
highresReview.reviewFaceBoundsMatrix (old matrix coords -> source pixels),
reserves actual key colours from each face / eye / mouth region (turquoise
gems, eye whites, pupils, pink mouth interior, skin/wood, etc.), protects
multiple faces separately, avoids thick black line expansion and does not
apply global saturation boosts.

Usage:
    python tools/repair_ip50_v2.py --batch priority-4 --ids 7,32,42,49
"""

import argparse
import hashlib
import json
import math
import sys
from collections import Counter
from pathlib import Path

import numpy as np
from PIL import Image, ImageDraw

TOOLS = Path(__file__).resolve().parent
if str(TOOLS) not in sys.path:
    sys.path.insert(0, str(TOOLS))
import quantize_ip50_fidelity as fid
import quantize_ip50_highres as hr  # reuse helpers/constants (no side effects)

ROOT = Path(__file__).resolve().parents[1]
ART = ROOT / "artwork" / "ip50"
HIGHRES = ROOT / "artwork" / "ip50-highres"
OUT = HIGHRES / "repair-v2"
SOURCE_SIZE = 1254
ALNUM = "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789"

REPAIR_IDS = [1, 2, 3, 4, 5, 6, 7, 8, 10, 12, 16, 17, 18, 19, 20, 21, 22, 23,
              25, 26, 29, 32, 33, 36, 37, 38, 42, 47, 48, 49, 50]
PRIORITY_IDS = [7, 32, 42, 49]
UPGRADE_TO_144 = {7, 29, 32, 38, 42}

# Extra face boxes in 54-grid reference coordinates (multi-face images).
EXTRA_FACES_54 = {
    42: [[6, 6, 6, 7], [35, 7, 8, 8], [11, 20, 8, 8]],  # left woman, right man, bottom girl
    12: [[12, 8, 6, 7], [11, 20, 6, 7], [41, 7, 6, 7], [39, 20, 6, 7]],  # 4 other musicians
    23: [[11, 12, 6, 7]],  # second woman (left)
    25: [[28, 7, 7, 8], [6, 34, 6, 6]],  # weaver + child in basket
    29: [[27, 17, 8, 9]],  # monkey king face (besides main dragon king review box)
}
# Feature sub-regions in 54-grid coords: actual eye / mouth areas for key colours.
FEATURE_REGIONS_54 = {
    7: {"eye_left": [15, 20, 5, 5], "eye_right": [33, 20, 5, 5]},
    49: {"mouth": [22, 17, 4, 4]},
}
# Per-image repair reason / target notes.
REPAIR_REASON = {
    7: "第二轮修复：108→144；强制预留原画青绿宝石眼与高光/深色边，避免暗橄榄金吞掉宝石色",
    32: "第二轮修复：108→144；局部保留龙头口腔/眼点/长须的深蓝线与白底负空间，避免连续蓝块",
    42: "第二轮修复：108→144；四人脸分别保护（主吉他手+左女+右男+下女），强制预留眼白/瞳孔/嘴线/肤色",
    49: "第二轮修复：144；强制预留原画粉色口内、红瞳、眼白与金发肤色边界，避免口内变肤色",
}


def sha256_bytes(b):
    return hashlib.sha256(b).hexdigest()


def sha256_file(path):
    return sha256_bytes(Path(path).read_bytes())


def matrix_digest(pattern, palette):
    payload = json.dumps({"pattern": pattern, "palette": palette},
                         ensure_ascii=False, sort_keys=True, separators=(",", ":"))
    return sha256_bytes(payload.encode("utf-8"))


def review_face_to_source(hr_review):
    old_cols = hr_review["cols"]
    old_rows = hr_review["rows"]
    x, y, w, h = hr_review["reviewFaceBoundsMatrix"]
    sx, sy = SOURCE_SIZE / old_cols, SOURCE_SIZE / old_rows
    x0 = max(0, min(SOURCE_SIZE, int(round(x * sx))))
    y0 = max(0, min(SOURCE_SIZE, int(round(y * sy))))
    x1 = max(0, min(SOURCE_SIZE, int(round((x + w) * sx))))
    y1 = max(0, min(SOURCE_SIZE, int(round((y + h) * sy))))
    return [x0, y0, max(1, x1 - x0), max(1, y1 - y0)]


def box54_to_source(box):
    s = SOURCE_SIZE / 54.0
    x, y, w, h = box
    return [int(round(x * s)), int(round(y * s)), int(round(w * s)), int(round(h * s))]


def box_source_to_matrix(box, cols, rows):
    sx, sy = cols / SOURCE_SIZE, rows / SOURCE_SIZE
    x, y, w, h = box
    return [x * sx, y * sy, w * sx, h * sy]


def region_mask_from_source_box(box, size):
    m = np.zeros((size, size), dtype=bool)
    s = size / SOURCE_SIZE
    x, y, w, h = box
    x0, x1 = max(0, int(math.floor(x * s))), min(size, int(math.ceil((x + w) * s)))
    y0, y1 = max(0, int(math.floor(y * s))), min(size, int(math.ceil((y + h) * s)))
    m[y0:y1, x0:x1] = True
    return m


def face_mask_internal(boxes_source, size):
    m = np.zeros((size, size), dtype=bool)
    for b in boxes_source:
        m |= region_mask_from_source_box(b, size)
    return m


def color_class(lab):
    L, a, b = lab[:, 0], lab[:, 1], lab[:, 2]
    C = np.hypot(a, b)
    teal = (a < -0.004) & (b < 0.012) & (C > 0.018)
    redpink = (a > 0.035) & (b < 0.075) & (C > 0.045)
    gold = (b > 0.07) & (a > -0.01) & (a < 0.06) & (L > 0.55) & (C > 0.06)
    return {"teal": teal, "redpink": redpink, "gold": gold}


def kmeans_centers(points, k, fixed=(), seed=0, iterations=18):
    if len(points) == 0:
        return []
    if len(points) > 6000:
        stride = max(1, len(points) // 6000)
        points = points[::stride]
    fixed = [np.asarray(c, dtype=np.float64) for c in fixed]
    k = max(k, len(fixed))
    if k <= 0:
        return []
    centers = fid.weighted_kmeans(points, np.ones(len(points)), k, fixed,
                                  seed=seed, iterations=iterations)
    return [np.asarray(c, dtype=np.float64) for c in centers]


def extract_face_centers(lab, box_src, internal, k_face, seed, priority=False):
    """Extract functional colors inside one face box: dark/pupil, bright/eye-white,
    teal/cyan, red/pink, gold, plus k-means skin/hair distribution."""
    mask = region_mask_from_source_box(box_src, internal)
    ys, xs = np.nonzero(mask)
    if len(ys) == 0:
        return [], {}
    if len(ys) > 9000:
        stride = max(1, len(ys) // 9000)
        ys, xs = ys[::stride], xs[::stride]
    pts = lab[ys, xs]
    L = pts[:, 0]
    order = np.argsort(L)
    fixed = []
    info = {}
    # dark pupil / brow / outline
    dark = pts[order[:max(3, int(len(order) * 0.012))]].mean(axis=0)
    fixed.append(dark)
    # bright eye white / highlight: prefer low-chroma bright pixels
    C = np.hypot(pts[:, 1], pts[:, 2])
    lowc = pts[(C < 0.07) & (L > np.percentile(L, 75))]
    if len(lowc) >= 5:
        lo = np.argsort(lowc[:, 0])
        bright = lowc[lo[-max(3, int(len(lo) * 0.25)):]].mean(axis=0)
    else:
        bright = pts[order[-max(3, int(len(order) * 0.015)):]].mean(axis=0)
    fixed.append(bright)
    # chromatic functional classes
    cls = color_class(pts)
    for name, count_k, off in (("teal", 2, 11), ("redpink", 2, 22), ("gold", 1, 33)):
        sel = pts[cls[name]]
        if len(sel) >= max(12, len(pts) * 0.004):
            kc = kmeans_centers(sel, count_k, seed=seed + off)
            fixed.extend(kc)
            info[name] = [fid.rgb01_to_hex(fid.oklab_to_rgb(c)) for c in kc]
    # dedupe fixed centres
    uniq = []
    for c in fixed:
        if all(np.sqrt(((c - u) ** 2).sum()) > 0.025 for u in uniq):
            uniq.append(c)
    kk = max(k_face, len(uniq) + 2)
    centers = kmeans_centers(pts, kk, fixed=uniq, seed=seed, iterations=18)
    return centers, info


def extract_feature_centers(lab, source_id, internal):
    """Explicit eye/mouth feature colours (07 turquoise gems, 49 pink mouth)."""
    feats = FEATURE_REGIONS_54.get(source_id, {})
    out = []
    info = {}
    for name, box54 in feats.items():
        box = box54_to_source(box54)
        mask = region_mask_from_source_box(box, internal)
        ys, xs = np.nonzero(mask)
        if len(ys) == 0:
            continue
        pts = lab[ys, xs]
        cls = color_class(pts)
        if name.startswith("eye"):
            sel = pts[cls["teal"]]
            if len(sel) < 8:
                sel = pts
            kc = kmeans_centers(sel, 2, seed=source_id * 100 + len(out))
        elif name == "mouth":
            sel = pts[cls["redpink"]]
            if len(sel) < 8:
                sel = pts
            kc = kmeans_centers(sel, 2, seed=source_id * 100 + len(out))
        else:
            kc = kmeans_centers(pts, 2, seed=source_id * 100 + len(out))
        out.extend(kc)
        info[name] = {"box54": box54, "boxSource": box,
                      "hex": [fid.rgb01_to_hex(fid.oklab_to_rgb(c)) for c in kc]}
    return out, info


def dedupe_centers(items, max_colors=48):
    """items: list of (center, priority, tag).  priority high=keep."""
    kept = []
    for c, pr, tag in items:
        c = np.asarray(c, dtype=np.float64)
        merged = False
        for i, (kc, kp, kt) in enumerate(kept):
            if np.sqrt(((c - kc) ** 2).sum()) < 0.022:
                if pr > kp:
                    kept[i] = (c, pr, tag)
                merged = True
                break
        if not merged:
            kept.append((c, pr, tag))
    if len(kept) > max_colors:
        # drop lowest priority centers (global first), preserving key/feature
        kept.sort(key=lambda x: -x[1])
        kept = kept[:max_colors]
    return kept


def quantize_repair(source_id, src_img, face_boxes_source, new_cols, seed_extra=0):
    internal = new_cols * 4
    small = src_img.resize((internal, internal), Image.Resampling.LANCZOS)
    rgb = np.asarray(small).astype(np.float64) / 255.0
    lab = fid.rgb_to_oklab(rgb)
    bgmask = fid.border_background_mask(rgb, lab) if source_id in hr.BG_REMOVE_IDS else None
    subject = ~bgmask if bgmask is not None else np.ones((internal, internal), dtype=bool)

    # global palette: fewer centers for many-face images
    n_faces = len(face_boxes_source)
    k_global = 24 if n_faces >= 3 else 28
    ys, xs = np.nonzero(subject)
    if len(ys) > 10000:
        stride = max(1, len(ys) // 10000)
        ys, xs = ys[::stride], xs[::stride]
    pts = lab[ys, xs]
    w = np.ones(len(pts), dtype=np.float64)
    # weight all face pixels
    fmask_all = face_mask_internal(face_boxes_source, internal)
    in_face = fmask_all[ys, xs]
    w[in_face] *= 2.0
    # global fixed dark/bright from central focus
    fys, fxs = np.nonzero(fmask_all)
    if len(fys) == 0:
        fys, fxs = ys, xs
    fpts = lab[fys, fxs]
    order = np.argsort(fpts[:, 0])
    gdark = fpts[order[:max(3, int(len(order) * 0.008))]].mean(axis=0)
    gbright = fpts[order[-max(3, int(len(order) * 0.015)):]].mean(axis=0)
    gfixed = [gdark] + ([gbright] if np.sqrt(((gdark - gbright) ** 2).sum()) > 0.06 else [])
    global_centers = kmeans_centers(pts, k_global, fixed=gfixed,
                                    seed=source_id * 100 + new_cols + seed_extra)

    items = []
    for c in global_centers:
        items.append((c, 1, "global"))
    face_info = []
    face_k = 6 if n_faces >= 3 else 10
    for fi, box in enumerate(face_boxes_source):
        fcenters, info = extract_face_centers(lab, box, internal, face_k,
                                              seed=source_id * 1000 + fi * 37 + seed_extra)
        for c in fcenters:
            items.append((c, 2, f"face{fi}"))
        face_info.append({"boxSource": box, "keyColors": info})
    fcenters, feat_info = extract_feature_centers(lab, source_id, internal)
    for c in fcenters:
        items.append((c, 3, "feature"))
    kept = dedupe_centers(items, max_colors=48)
    centers = np.asarray([k[0] for k in kept], dtype=np.float64)
    tags = [k[2] for k in kept]

    # pixel -> nearest center
    k = len(centers)
    c32 = centers.astype(np.float32)
    labels = np.empty((internal, internal), dtype=np.int32)
    pts_all = lab.astype(np.float32).reshape(-1, 3)
    out = np.empty(len(pts_all), dtype=np.int32)
    chunk = 40000
    for start in range(0, len(pts_all), chunk):
        p = pts_all[start:start + chunk]
        d = ((p[:, None, :] - c32[None, :, :]) ** 2).sum(-1)
        out[start:start + len(p)] = np.argmin(d, axis=1)
    labels = out.reshape(internal, internal)

    face_cells = np.zeros((new_cols, new_cols), dtype=bool)
    for box in face_boxes_source:
        bm = region_mask_from_source_box(box, new_cols)
        face_cells |= bm
    dark_idx = int(np.argmin(c32[:, 0]))
    bright_idx = int(np.argmax(c32[:, 0]))
    grid = np.full((new_cols, new_cols), -1, dtype=np.int32)
    for gy in range(new_cols):
        for gx in range(new_cols):
            blk = labels[gy * 4:(gy + 1) * 4, gx * 4:(gx + 1) * 4]
            if bgmask is not None:
                bb = bgmask[gy * 4:(gy + 1) * 4, gx * 4:(gx + 1) * 4]
                if bb.mean() >= 0.55:
                    grid[gy, gx] = -1
                    continue
            counts = np.bincount(blk.ravel(), minlength=k)
            major = int(np.argmax(counts))
            choice = major
            if face_cells[gy, gx]:
                major_lab = c32[major]
                major_L = float(major_lab[0])
                major_C = float(np.hypot(major_lab[1], major_lab[2]))
                best_score = 0.0
                best_idx = None
                for idx in range(k):
                    cnt = int(counts[idx])
                    if idx == major or cnt < 2:
                        continue
                    c_lab = c32[idx]
                    dist = float(np.sqrt(((c_lab - major_lab) ** 2).sum()))
                    if dist < 0.12:
                        continue
                    c_L = float(c_lab[0])
                    c_C = float(np.hypot(c_lab[1], c_lab[2]))
                    darker = c_L < major_L - 0.10 and cnt >= 2
                    brighter = c_L > major_L + 0.10 and cnt >= 2 and c_C < 0.09
                    more_chromatic = c_C > major_C + 0.08 and cnt >= 2
                    if not (darker or brighter or more_chromatic):
                        continue
                    score = cnt * dist
                    if score > best_score:
                        best_score = score
                        best_idx = idx
                if best_idx is not None:
                    choice = best_idx
            grid[gy, gx] = choice

    # very gentle despeckle outside face only (never remove key bright/dark)
    for _ in range(1):
        changed = False
        new_grid = grid.copy()
        for gy in range(new_cols):
            for gx in range(new_cols):
                if face_cells[gy, gx]:
                    continue
                v = int(grid[gy, gx])
                neigh = [int(grid[ny, nx]) for ny, nx in
                         ((gy - 1, gx), (gy + 1, gx), (gy, gx - 1), (gy, gx + 1))
                         if 0 <= ny < new_cols and 0 <= nx < new_cols]
                if not neigh:
                    continue
                if v == -1:
                    if all(x >= 0 for x in neigh) and len(set(neigh)) == 1:
                        new_grid[gy, gx] = neigh[0]
                        changed = True
                    continue
                if v in (dark_idx, bright_idx):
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

    used = Counter(int(v) for v in grid.ravel() if v >= 0)
    order = sorted(used.keys(), key=lambda i: (-used[i], float(c32[i, 0]), i))
    if len(order) > len(ALNUM):
        raise RuntimeError("palette overflow")
    idx_to_char = {idx: ALNUM[pos] for pos, idx in enumerate(order)}
    hexes = [fid.rgb01_to_hex(fid.oklab_to_rgb(centers[idx])) for idx in order]
    names = fid.unique_names(hexes)
    palette = {idx_to_char[idx]: {"hex": hexes[pos], "name": names[pos]}
               for pos, idx in enumerate(order)}
    pattern = []
    for gy in range(new_cols):
        row = []
        for gx in range(new_cols):
            v = int(grid[gy, gx])
            row.append("." if v < 0 else idx_to_char[v])
        pattern.append("".join(row))
    return pattern, palette, {"faceInfo": face_info, "featureInfo": feat_info,
                              "paletteSizeBeforeUse": k}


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


def crop_source_box(src_img, box, size):
    x, y, w, h = box
    crop = src_img.crop((x, y, min(src_img.width, x + w), min(src_img.height, y + h)))
    return crop.resize((size, size), Image.Resampling.LANCZOS)


def crop_flat_box(item, box, size, cell=4):
    n = item["cols"]
    s = n / SOURCE_SIZE
    x, y, w, h = box
    x0 = max(0, int(math.floor(x * s)))
    y0 = max(0, int(math.floor(y * s)))
    x1 = min(n, int(math.ceil((x + w) * s)))
    y1 = min(n, int(math.ceil((y + h) * s)))
    flat = render_flat(item, cell)
    crop = flat.crop((x0 * cell, y0 * cell, x1 * cell, y1 * cell))
    return crop.resize((size, size), Image.Resampling.NEAREST)


def build_comparison(sid, title, old_item, new_item, src_img, face_boxes_source, path):
    panel = 330
    face_panel = 280
    pad = 12
    header = 48
    width = pad * 4 + panel * 3
    height = header + panel + 28 + face_panel + 34
    canvas = Image.new("RGB", (width, height), (250, 247, 240))
    d = ImageDraw.Draw(canvas)
    font = fid.get_font(15)
    small = fid.get_font(12)
    d.text((pad, 5),
           f"{sid:02d} · {title} · OLD {old_item['cols']}×{old_item['rows']} {len(old_item['palette'])}色 → NEW {new_item['cols']}×{new_item['rows']} {len(new_item['palette'])}色",
           fill=(40, 36, 30), font=font)
    d.text((pad, 26),
           f"faceBounds(source px)={face_boxes_source[0]} · all faces={face_boxes_source} · 同裁切原画/旧/新平色",
           fill=(90, 80, 70), font=small)
    imgs = [("原画", src_img.resize((panel, panel), Image.Resampling.LANCZOS)),
            (f"旧 {old_item['cols']}×{old_item['rows']}", render_flat(old_item, 4).resize((panel, panel), Image.Resampling.LANCZOS)),
            (f"新 {new_item['cols']}×{new_item['rows']}", render_flat(new_item, 4).resize((panel, panel), Image.Resampling.LANCZOS))]
    for i, (label, im) in enumerate(imgs):
        x = pad + i * (panel + pad)
        canvas.paste(im, (x, header))
        d.text((x, header + panel + 4), label, fill=(80, 70, 60), font=small)
    # face crop (main face) row
    y2 = header + panel + 28
    box = face_boxes_source[0]
    f_imgs = [("脸局部·原画", crop_source_box(src_img, box, face_panel)),
              (f"旧脸 {old_item['cols']}格", crop_flat_box(old_item, box, face_panel)),
              (f"新脸 {new_item['cols']}格", crop_flat_box(new_item, box, face_panel))]
    for i, (label, im) in enumerate(f_imgs):
        x = pad + i * (panel + pad) + (panel - face_panel) // 2
        canvas.paste(im, (x, y2))
        d.text((x, y2 + face_panel + 3), label, fill=(80, 70, 60), font=small)
    canvas.save(path)


def build_batch_contact(ids, q_by, new_by, src_by, path):
    """Contact sheet: each row one item = source | old flat | new flat."""
    panel = 240
    pad = 10
    row_h = panel + 26
    width = pad + 3 * (panel + pad)
    height = pad + len(ids) * row_h
    canvas = Image.new("RGB", (width, height), (250, 247, 240))
    d = ImageDraw.Draw(canvas)
    font = fid.get_font(13)
    for i, sid in enumerate(ids):
        y = pad + i * row_h
        old = q_by[sid]
        new = new_by[sid]
        src = src_by[sid].resize((panel, panel), Image.Resampling.LANCZOS)
        old_im = render_flat(old, 4).resize((panel, panel), Image.Resampling.LANCZOS)
        new_im = render_flat(new, 4).resize((panel, panel), Image.Resampling.LANCZOS)
        for j, im in enumerate((src, old_im, new_im)):
            canvas.paste(im, (pad + j * (panel + pad), y))
        d.text((pad, y + panel + 3),
               f"{sid:02d} {new['title']} · 原画 | 旧 {old['cols']}×{old['rows']} {len(old['palette'])}色 | 新 {new['cols']}×{new['rows']} {len(new['palette'])}色",
               fill=(40, 36, 30), font=font)
    canvas.save(path)


def main():
    ap = argparse.ArgumentParser(description=__doc__)
    ap.add_argument("--batch", required=True)
    ap.add_argument("--ids", required=True)
    args = ap.parse_args()
    ids = [int(x) for x in args.ids.split(",") if x.strip()]
    for sid in ids:
        if sid not in REPAIR_IDS:
            raise SystemExit(f"{sid} is not in repair list")
    batch_dir = OUT / args.batch
    (batch_dir / "comparisons").mkdir(parents=True, exist_ok=True)
    (batch_dir / "faces").mkdir(parents=True, exist_ok=True)

    quantized = json.loads((HIGHRES / "quantized.json").read_text(encoding="utf-8"))
    q_by = {it["sourceId"]: it for it in quantized}
    review = json.loads((HIGHRES / "face-review.json").read_text(encoding="utf-8"))
    rev_by = {it["sourceId"]: it for it in review["items"]}
    data = json.loads((ROOT / "docs" / "ip50_data.json").read_text(encoding="utf-8"))
    data_by = {it["id"]: it for it in data["items"]}

    new_items = []
    freeze_items = []
    for sid in ids:
        old = q_by[sid]
        rev = rev_by[sid]
        hr_rev = rev.get("highresReview", {})
        if "reviewFaceBoundsMatrix" not in hr_rev:
            raise SystemExit(f"{sid}: missing reviewFaceBoundsMatrix")
        main_box = review_face_to_source(hr_rev)
        faces_src = [main_box]
        for b54 in EXTRA_FACES_54.get(sid, []):
            faces_src.append(box54_to_source(b54))
        src_path = ART / f"{sid:02d}.png"
        src_img = Image.open(src_path).convert("RGB")
        new_cols = 144
        pattern, palette, meta = quantize_repair(sid, src_img, faces_src, new_cols)
        new_item = {
            "sourceId": sid,
            "title": old["title"],
            "commercial": old["commercial"],
            "cols": new_cols,
            "rows": new_cols,
            "resolutionReason": REPAIR_REASON.get(sid, "第二轮局部修复：144×144，按美术纠正脸框预留关键功能色并限制细线扩张"),
            "sourceHash": old["sourceHash"],
            "faceBounds": main_box,
            "faceBoundsSpace": "source_pixels",
            "pattern": pattern,
            "palette": palette,
        }
        new_items.append(new_item)
        old_digest = matrix_digest(old["pattern"], old["palette"])
        new_digest = matrix_digest(pattern, palette)
        old_box_matrix = [old["cols"] * main_box[0] / SOURCE_SIZE, old["rows"] * main_box[1] / SOURCE_SIZE,
                          old["cols"] * main_box[2] / SOURCE_SIZE, old["rows"] * main_box[3] / SOURCE_SIZE]
        new_box_matrix = box_source_to_matrix(main_box, new_cols, new_cols)
        freeze_items.append({
            "sourceId": sid,
            "title": old["title"],
            "sourceHash": old["sourceHash"],
            "old": {"cols": old["cols"], "rows": old["rows"], "paletteSize": len(old["palette"]),
                    "matrixSha256": old_digest,
                    "reviewFaceBoundsMatrix": hr_rev.get("reviewFaceBoundsMatrix")},
            "new": {"cols": new_cols, "rows": new_cols, "paletteSize": len(palette),
                    "matrixSha256": new_digest},
            "faceBoundsSourcePixels": main_box,
            "faceBoundsSpace": "source_pixels",
            "reviewFacesSourcePixels": faces_src,
            "oldFaceBoundsMatrix": old_box_matrix,
            "newFaceBoundsMatrix": new_box_matrix,
            "oldFaceBoxesMatrix": [box_source_to_matrix(b, old["cols"], old["rows"]) for b in faces_src],
            "newFaceBoxesMatrix": [box_source_to_matrix(b, new_cols, new_cols) for b in faces_src],
            "extraFaces54": EXTRA_FACES_54.get(sid, []),
            "featureRegions54": FEATURE_REGIONS_54.get(sid, {}),
            "keyColors": {"faces": meta["faceInfo"], "features": meta["featureInfo"]},
        })
        build_comparison(sid, old["title"], old, new_item, src_img, faces_src,
                         batch_dir / "comparisons" / f"compare-{sid:02d}.png")
        # face crop sheet for each face (main + extras)
        for fi, box in enumerate(faces_src):
            panel = 280
            canvas = Image.new("RGB", (panel * 2 + 36, panel + 42), (250, 247, 240))
            d = ImageDraw.Draw(canvas)
            d.text((12, 6), f"{sid:02d} face{fi} box(src px)={box}", fill=(40, 36, 30), font=fid.get_font(13))
            canvas.paste(crop_source_box(src_img, box, panel), (12, 32))
            canvas.paste(crop_flat_box(new_item, box, panel), (24 + panel, 32))
            canvas.save(batch_dir / "faces" / f"face-{sid:02d}-{fi}.png")
        print(f"[{sid:02d}] {old['cols']}→{new_cols} old={old_digest[:10]} new={new_digest[:10]} "
              f"pal={len(palette)} faces={len(faces_src)} keys={meta['featureInfo']}", flush=True)

    quant_path = batch_dir / "quantized.json"
    tmp = quant_path.with_name(quant_path.name + ".writing")
    tmp.write_text(json.dumps(new_items, ensure_ascii=False, indent=2), encoding="utf-8")
    tmp.replace(quant_path)
    freeze = {
        "batch": args.batch,
        "ids": ids,
        "faceBoundsSpace": "source_pixels",
        "sourceSize": [SOURCE_SIZE, SOURCE_SIZE],
        "cropBox": [0, 0, SOURCE_SIZE, SOURCE_SIZE],
        "mapping": "matrix cell (row r, col c) of cols×rows maps to source pixels [c*1254/cols, r*1254/rows, (c+1)*1254/cols, (r+1)*1254/rows]",
        "quantizedSha256": sha256_file(quant_path),
        "items": freeze_items,
    }
    freeze["freezeSha256"] = sha256_bytes(json.dumps(freeze_items, sort_keys=True, ensure_ascii=False).encode())
    (batch_dir / "freeze.json").write_text(json.dumps(freeze, ensure_ascii=False, indent=2), encoding="utf-8")
    new_by = {it["sourceId"]: it for it in new_items}
    src_by = {sid: Image.open(ART / f"{sid:02d}.png").convert("RGB") for sid in ids}
    build_batch_contact(ids, q_by, new_by, src_by, batch_dir / "contact.png")
    # report
    lines = [f"# repair-v2 {args.batch} 冻结候选", "",
             f"- quantized.json sha256: `{freeze['quantizedSha256']}`",
             f"- freezeSha256: `{freeze['freezeSha256']}`",
             "- 取景：原画全幅 1254×1254，未裁切；faceBounds 使用原画像素坐标 `[x,y,w,h]`，`faceBoundsSpace: source_pixels`。",
             "- 所有候选新尺寸 144×144（07/29/32/38/42 由 108 升级；其余维持 144），未覆盖主 quantized.json 或已接受 19 项。", "",
             "| id | 旧 行×列 | 旧色 | 旧 matrixSha | 新 行×列 | 新色 | 新 matrixSha | sourceHash | 主脸框(source px) |",
             "| --- | --- | --- | --- | --- | --- | --- | --- | --- |"]
    for fi in freeze_items:
        lines.append(f"| {fi['sourceId']:02d} | {fi['old']['rows']}×{fi['old']['cols']} | {fi['old']['paletteSize']} | `{fi['old']['matrixSha256']}` | "
                     f"{fi['new']['rows']}×{fi['new']['cols']} | {fi['new']['paletteSize']} | `{fi['new']['matrixSha256']}` | "
                     f"`{fi['sourceHash']}` | {fi['faceBoundsSourcePixels']} |")
    lines += ["", "## 关键功能色预留记录", ""]
    for fi in freeze_items:
        lines.append(f"- {fi['sourceId']:02d}: feature={fi['keyColors']['features']}; faces={[(f['boxSource'], f['keyColors']) for f in fi['keyColors']['faces']]}")
    lines += ["", "对照图：`comparisons/compare-XX.png`（原画/旧平色/新平色 + 同源像素脸局部）、`faces/face-XX-N.png`（每张脸原画/新平色）。",
              "限制：本批仅为量化候选，尚未经美术目视/补格/接受；需美术实看原画/旧/新平色与真实材质后给出新指纹与补丁。"]
    (batch_dir / "report.md").write_text("\n".join(lines) + "\n", encoding="utf-8")
    print(f"BATCH {args.batch} written: {len(new_items)} items; quantSha={freeze['quantizedSha256']} freeze={freeze['freezeSha256']}")


if __name__ == "__main__":
    main()
