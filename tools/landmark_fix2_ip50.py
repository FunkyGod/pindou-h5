"""Landmark-fix2 candidates for remaining portrait repairs.

Applies a small, sourced set of cell edits on top of an existing repair-v2
base candidate using the artist's per-image sourceRepairRegions (source
pixels) and nextAction notes in batch-2-faces1/2 review.json.  No whole-image
reclustering; frozen base directories are never modified.

Usage:
    python tools/landmark_fix2_ip50.py --batch batch-a --ids 2,8,12,16,17,18
"""

import argparse
import copy
import hashlib
import json
import math
import sys
from pathlib import Path

import numpy as np
from PIL import Image, ImageDraw

TOOLS = Path(__file__).resolve().parent
if str(TOOLS) not in sys.path:
    sys.path.insert(0, str(TOOLS))
import quantize_ip50_fidelity as fid

ROOT = Path(__file__).resolve().parents[1]
ART = ROOT / "artwork" / "ip50"
HIGHRES = ROOT / "artwork" / "ip50-highres"
REPAIR = HIGHRES / "repair-v2"
OUT = REPAIR / "landmark-fix2"
SOURCE_SIZE = 1254
ALNUM = "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789"

BASE_FILES = {
    2: REPAIR / "batch-2-faces1" / "quantized.json",
    8: REPAIR / "batch-2-faces1" / "quantized.json",
    12: REPAIR / "batch-2-faces1" / "quantized.json",
    16: REPAIR / "batch-2-faces1" / "quantized.json",
    17: REPAIR / "batch-2-faces1" / "quantized.json",
    18: REPAIR / "batch-2-faces1" / "quantized.json",
    19: REPAIR / "batch-2-faces1" / "quantized.json",
    20: REPAIR / "batch-2-faces1" / "quantized.json",
    21: REPAIR / "batch-2-faces1" / "quantized.json",
    22: REPAIR / "batch-2-faces1" / "quantized.json",
    23: REPAIR / "batch-2-faces1" / "quantized.json",
    25: REPAIR / "batch-2-faces1" / "quantized.json",
    26: REPAIR / "batch-2-faces2" / "quantized.json",
    29: REPAIR / "batch-2-faces2" / "quantized.json",
    33: REPAIR / "batch-2-faces2" / "quantized.json",
    36: REPAIR / "batch-2-faces2" / "quantized.json",
    37: REPAIR / "batch-2-faces2" / "quantized.json",
    50: REPAIR / "batch-2-faces2" / "quantized.json",
}
REVIEW_FILES = {
    **{k: REPAIR / "batch-2-faces1" / "review.json" for k in (2, 8, 12, 16, 17, 18, 19, 20, 21, 22, 23, 25)},
    **{k: REPAIR / "batch-2-faces2" / "review.json" for k in (26, 29, 33, 36, 37, 50)},
}


def sha256_bytes(b):
    return hashlib.sha256(b).hexdigest()


def sha256_file(p):
    return sha256_bytes(Path(p).read_bytes())


def matrix_digest(pattern, palette):
    payload = json.dumps({"pattern": pattern, "palette": palette},
                         ensure_ascii=False, sort_keys=True, separators=(",", ":"))
    return sha256_bytes(payload.encode("utf-8"))


def hex_to_rgb(h):
    h = h.lstrip("#")
    return np.array([int(h[0:2], 16), int(h[2:4], 16), int(h[4:6], 16)], dtype=np.float64)


def rgb_to_hex(rgb):
    rgb = np.clip(np.round(np.asarray(rgb)), 0, 255).astype(int)
    return "#{:02X}{:02X}{:02X}".format(*rgb)


def nearest_or_add_color(palette, rgb, name):
    """Return (char, added_bool, added_entry)."""
    target = np.asarray(rgb, dtype=np.float64)
    best = None
    for ch, chip in palette.items():
        d = float(np.sqrt(((hex_to_rgb(chip["hex"]) - target) ** 2).sum()))
        if best is None or d < best[0]:
            best = (d, ch)
    if best[0] <= 38.0:
        return best[1], False, None
    used = set(palette.keys())
    ch = next((c for c in ALNUM if c not in used), None)
    if ch is None or len(palette) >= 62:
        return best[1], False, None
    hexv = rgb_to_hex(rgb)
    palette[ch] = {"hex": hexv, "name": name}
    return ch, True, {"char": ch, "hex": hexv, "name": name}


def cell_bounds(col, row, cols, rows):
    px0 = max(1, int(math.ceil(col * SOURCE_SIZE / cols)))
    px1 = min(SOURCE_SIZE - 1, int(math.ceil((col + 1) * SOURCE_SIZE / cols)))
    py0 = max(1, int(math.ceil(row * SOURCE_SIZE / rows)))
    py1 = min(SOURCE_SIZE - 1, int(math.ceil((row + 1) * SOURCE_SIZE / rows)))
    return px0, px1, py0, py1


def cell_stats(arr, col, row, cols, rows):
    px0, px1, py0, py1 = cell_bounds(col, row, cols, rows)
    blk = arr[py0:py1, px0:px1].reshape(-1, 3)
    r, g, b = blk[:, 0], blk[:, 1], blk[:, 2]
    lum = 0.299 * r + 0.587 * g + 0.114 * b
    med = np.median(blk, axis=0)
    return {
        "med": med,
        "lum_med": float(0.299 * med[0] + 0.587 * med[1] + 0.114 * med[2]),
        "dark": float((lum < 105).mean()),
        "bright": float((blk.min(1) > 185).mean()),
        "red": float(((r - g > 38) & (r > 140)).mean()),
        "chroma": float(np.std(blk, axis=0).mean()),
        "blk": blk,
        "lum": lum,
    }


def best_pixel_for_color(arr, col, row, cols, rows, target_rgb):
    px0, px1, py0, py1 = cell_bounds(col, row, cols, rows)
    h, w, _ = arr.shape
    best = None
    for py in range(py0, py1):
        for px in range(px0, px1):
            med = np.median(arr[py - 1:py + 2, px - 1:px + 2].reshape(-1, 3), axis=0)
            score = float(np.sqrt(((med - target_rgb) ** 2).sum()))
            if best is None or score < best[0]:
                best = (score, px, py, med)
    _, px, py, med = best
    pix = arr[py, px]
    return int(px), int(py), rgb_to_hex(med), rgb_to_hex(pix)


def region_cells(box):
    x, y, w, h = box
    s = 144 / SOURCE_SIZE
    x0, x1 = int(math.floor(x * s)), int(math.ceil((x + w) * s))
    y0, y1 = int(math.floor(y * s)), int(math.ceil((y + h) * s))
    return max(0, x0), min(144, x1), max(0, y0), min(144, y1)


def plan_region_edits(arr, region, next_action):
    """Return list of (row, col, target_rgb, mode, reason) for one region."""
    name = region["name"]
    box = region["sourceBox"]
    x0, x1, y0, y1 = region_cells(box)
    cells = []
    for row in range(y0, y1):
        for col in range(x0, x1):
            st = cell_stats(arr, col, row, 144, 144)
            st.update({"row": row, "col": col})
            cells.append(st)
    if not cells:
        return []
    is_closed = ("闭眼" in name) or ("闭" in name)
    is_eye = any(k in name for k in ("眼", "瞳", "虹膜"))
    is_lip = ("唇" in name) and not ("鼻唇" in name or "鼻嘴" in name)
    is_mouth = any(k in name for k in ("嘴", "口腔", "口线", "口缘", "笑嘴")) or ("鼻唇" in name)
    edits = []

    def add_cell(st, target_rgb, mode, reason):
        edits.append((st["row"], st["col"], target_rgb, mode, reason))

    if is_closed:
        ranked = sorted(cells, key=lambda s: -s["dark"])
        picked = [s for s in ranked if s["dark"] > 0.06][:3] or ranked[:2]
        for s in picked:
            # dark line colour from darkest pixels in this cell
            dark_pix = s["blk"][s["lum"] <= np.percentile(s["lum"], 25)]
            rgb = np.median(dark_pix, axis=0) if len(dark_pix) else s["med"]
            add_cell(s, rgb, "闭眼短弧", f"{name}：{next_action[:40]}")
        return edits

    if is_eye:
        # 1) dark pupil/eye line from darkest cell(s)
        dark_rank = sorted(cells, key=lambda s: -s["dark"])
        if dark_rank[0]["dark"] > 0.04:
            s = dark_rank[0]
            dark_pix = s["blk"][s["lum"] <= np.percentile(s["lum"], 20)]
            rgb = np.median(dark_pix, axis=0) if len(dark_pix) else s["med"]
            add_cell(s, rgb, "深瞳/眼线", f"{name}：{next_action[:40]}")
        # 2) eye white / highlight if requested or available
        if ("眼白" in name) or ("眼白" in next_action) or ("高光" in next_action):
            bright_rank = sorted(cells, key=lambda s: -s["bright"])
            if bright_rank[0]["bright"] > 0.05:
                s = bright_rank[0]
                bpix = s["blk"][s["blk"].min(1) >= np.percentile(s["blk"].min(1), 70)]
                rgb = np.median(bpix, axis=0) if len(bpix) else np.array([245, 242, 235])
                if (s["row"], s["col"]) not in [(e[0], e[1]) for e in edits]:
                    add_cell(s, rgb, "眼白/高光", f"{name}：{next_action[:40]}")
        # 3) chromatic iris (red/purple/gold/blue) if region/action calls for it
        chroma_kw = any(k in name + next_action for k in ("紫", "红瞳", "虹膜", "金", "蓝", "青瞳", "红眼"))
        if chroma_kw:
            def chroma_score(s):
                if "紫" in name + next_action:
                    r, g, b = s["med"]
                    return max(0.0, (b - g) + (r - g) * 0.5) + s["chroma"]
                if "红" in name + next_action:
                    return max(0.0, s["med"][0] - s["med"][1])
                return s["chroma"]
            c_rank = sorted(cells, key=lambda s: -chroma_score(s))
            s = c_rank[0]
            if (s["row"], s["col"]) not in [(e[0], e[1]) for e in edits]:
                # pick most chromatic pixels in cell
                sat = s["blk"].max(1) - s["blk"].min(1)
                sel = s["blk"][sat >= np.percentile(sat, 70)]
                rgb = np.median(sel, axis=0) if len(sel) else s["med"]
                add_cell(s, rgb, "虹膜/眼色", f"{name}：{next_action[:40]}")
        # generic eye: if only 1 edit and bright available, add small highlight
        if len(edits) == 1 and "眼白" not in next_action:
            bright_rank = sorted(cells, key=lambda s: -s["bright"])
            if bright_rank[0]["bright"] > 0.08 and (bright_rank[0]["row"], bright_rank[0]["col"]) != (edits[0][0], edits[0][1]):
                s = bright_rank[0]
                add_cell(s, np.array([240, 235, 225]), "小高光", f"{name}：{next_action[:40]}")
        return edits

    if is_lip or (is_mouth and ("唇" in name or "唇" in next_action)):
        red_rank = sorted(cells, key=lambda s: -s["red"])
        picked = [s for s in red_rank if s["red"] > 0.03][:2] or red_rank[:1]
        for s in picked:
            rpix = s["blk"][(s["blk"][:, 0] - s["blk"][:, 1]) >= np.percentile(s["blk"][:, 0] - s["blk"][:, 1], 75)]
            rgb = np.median(rpix, axis=0) if len(rpix) else s["med"]
            add_cell(s, rgb, "唇红", f"{name}：{next_action[:40]}")
        return edits

    if is_mouth:
        # dark mouth line / interior
        dark_rank = sorted(cells, key=lambda s: -s["dark"])
        if dark_rank[0]["dark"] > 0.03:
            s = dark_rank[0]
            dark_pix = s["blk"][s["lum"] <= np.percentile(s["lum"], 20)]
            rgb = np.median(dark_pix, axis=0) if len(dark_pix) else s["med"]
            add_cell(s, rgb, "口线/口腔", f"{name}：{next_action[:40]}")
        # red/pink mouth interior or lip
        red_rank = sorted(cells, key=lambda s: -s["red"])
        if red_rank[0]["red"] > 0.05:
            s = red_rank[0]
            rpix = s["blk"][(s["blk"][:, 0] - s["blk"][:, 1]) >= np.percentile(s["blk"][:, 0] - s["blk"][:, 1], 75)]
            rgb = np.median(rpix, axis=0) if len(rpix) else s["med"]
            if (s["row"], s["col"]) not in [(e[0], e[1]) for e in edits]:
                add_cell(s, rgb, "口内/唇色", f"{name}：{next_action[:40]}")
        # white tooth if present
        bright_rank = sorted(cells, key=lambda s: -s["bright"])
        if bright_rank[0]["bright"] > 0.12:
            s = bright_rank[0]
            if (s["row"], s["col"]) not in [(e[0], e[1]) for e in edits]:
                bpix = s["blk"][s["blk"].min(1) >= np.percentile(s["blk"].min(1), 75)]
                rgb = np.median(bpix, axis=0) if len(bpix) else s["med"]
                add_cell(s, rgb, "白牙/口缘高光", f"{name}：{next_action[:40]}")
        return edits

    # nose or fallback: darkest cell as short line
    dark_rank = sorted(cells, key=lambda s: -s["dark"])
    s = dark_rank[0]
    dark_pix = s["blk"][s["lum"] <= np.percentile(s["lum"], 25)]
    rgb = np.median(dark_pix, axis=0) if len(dark_pix) else s["med"]
    add_cell(s, rgb, "鼻/口短线", f"{name}：{next_action[:40]}")
    return edits


def render_flat(item, cell=4, transparent=(244, 241, 234)):
    n = item["cols"]
    img = Image.new("RGB", (n * cell, n * cell), transparent)
    d = ImageDraw.Draw(img)
    for y, row in enumerate(item["pattern"]):
        for x, ch in enumerate(row):
            if ch == ".":
                continue
            hx = item["palette"][ch]["hex"].lstrip("#")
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


def build_compare(sid, title, old, new, src_img, regions, main_box, path):
    panel = 280
    reg_panel = 190
    pad = 10
    header = 42
    width = pad + 3 * (panel + pad)
    height = header + panel + 26 + len(regions) * (reg_panel + 26) + pad
    canvas = Image.new("RGB", (width, height), (250, 247, 240))
    d = ImageDraw.Draw(canvas)
    d.text((pad, 5), f"{sid:02d} · {title} · landmark-fix2 · 旧 base {old['cols']}×{old['rows']} {len(old['palette'])}色 → 新 {new['cols']}×{new['rows']} {len(new['palette'])}色",
           fill=(40, 36, 30), font=fid.get_font(14))
    d.text((pad, 23), f"faceBounds(src px)={main_box} · 同裁切原画/旧/新平色 + sourceRepairRegions 小区域", fill=(90, 80, 70), font=fid.get_font(11))
    imgs = [src_img.resize((panel, panel), Image.Resampling.LANCZOS),
            render_flat(old, 4).resize((panel, panel), Image.Resampling.LANCZOS),
            render_flat(new, 4).resize((panel, panel), Image.Resampling.LANCZOS)]
    for i, im in enumerate(imgs):
        canvas.paste(im, (pad + i * (panel + pad), header))
    y = header + panel + 26
    for reg in regions:
        box = reg["sourceBox"]
        d.text((pad, y), f"{reg['name']} box={box}", fill=(40, 36, 30), font=fid.get_font(12))
        y += 18
        canvas.paste(crop_source_box(src_img, box, reg_panel), (pad, y))
        canvas.paste(crop_flat_box(old, box, reg_panel), (pad + reg_panel + pad, y))
        canvas.paste(crop_flat_box(new, box, reg_panel), (pad + 2 * (reg_panel + pad), y))
        y += reg_panel + 8
    canvas.save(path)


def build_face_sheet(sid, old, new, src_img, main_box, path):
    panel = 300
    pad = 12
    canvas = Image.new("RGB", (panel * 3 + pad * 4, panel + 40), (250, 247, 240))
    d = ImageDraw.Draw(canvas)
    d.text((pad, 6), f"{sid:02d} main face box={main_box} · 原画 / 旧 base / 新 landmark-fix2", fill=(40, 36, 30), font=fid.get_font(13))
    canvas.paste(crop_source_box(src_img, main_box, panel), (pad, 32))
    canvas.paste(crop_flat_box(old, main_box, panel), (pad * 2 + panel, 32))
    canvas.paste(crop_flat_box(new, main_box, panel), (pad * 3 + panel * 2, 32))
    canvas.save(path)


def main():
    ap = argparse.ArgumentParser(description=__doc__)
    ap.add_argument("--batch", required=True)
    ap.add_argument("--ids", required=True)
    args = ap.parse_args()
    ids = [int(x) for x in args.ids.split(",") if x.strip()]
    batch_dir = OUT / args.batch
    (batch_dir / "comparisons").mkdir(parents=True, exist_ok=True)
    (batch_dir / "faces").mkdir(parents=True, exist_ok=True)

    old_cache = {}
    review_cache = {}
    plan = {it["sourceId"]: it for it in json.loads((REPAIR / "feature-plan.json").read_text(encoding="utf-8"))["items"]}
    new_items = []
    freeze_items = []
    for sid in ids:
        bf = BASE_FILES[sid]
        if bf not in old_cache:
            old_cache[bf] = {it["sourceId"]: it for it in json.loads(bf.read_text(encoding="utf-8"))}
        old = old_cache[bf][sid]
        rf = REVIEW_FILES[sid]
        if rf not in review_cache:
            review_cache[rf] = {it["sourceId"]: it for it in json.loads(rf.read_text(encoding="utf-8"))["items"]}
        rev = review_cache[rf][sid]
        hr = rev.get("highresReview", {})
        regions = hr.get("sourceRepairRegions", [])
        next_action = hr.get("nextAction", "")
        src_path = ART / f"{sid:02d}.png"
        src_img = Image.open(src_path).convert("RGB")
        arr = np.asarray(src_img).astype(np.float64)
        new = copy.deepcopy(old)
        new["palette"] = copy.deepcopy(old["palette"])
        pattern = [list(row) for row in new["pattern"]]
        old_digest = matrix_digest(old["pattern"], old["palette"])
        provenance = []
        palette_additions = []
        for reg in regions:
            planned = plan_region_edits(arr, reg, next_action)
            for row, col, rgb, mode, reason in planned:
                if not (0 <= row < new["rows"] and 0 <= col < new["cols"]):
                    continue
                ch, added, add_entry = nearest_or_add_color(new["palette"], rgb, mode)
                if added:
                    palette_additions.append(add_entry)
                old_ch = pattern[row][col]
                if old_ch == ch:
                    continue
                px, py, med_hex, pix_hex = best_pixel_for_color(arr, col, row, new["cols"], new["rows"], hex_to_rgb(new["palette"][ch]["hex"]))
                pattern[row][col] = ch
                provenance.append({
                    "row": row, "col": col,
                    "region": reg["name"],
                    "sourceBox": reg["sourceBox"],
                    "sourcePoint": [px, py],
                    "sourcePointMapsToCell": [int(math.floor(py * new["rows"] / SOURCE_SIZE)), int(math.floor(px * new["cols"] / SOURCE_SIZE))],
                    "sampled3x3Hex": med_hex,
                    "sampledPixelHex": pix_hex,
                    "oldChar": old_ch, "oldHex": new["palette"].get(old_ch, {}).get("hex"),
                    "newChar": ch, "newHex": new["palette"][ch]["hex"],
                    "mode": mode,
                    "reason": reason,
                })
        if len(new["palette"]) > 62:
            raise SystemExit(f"{sid}: palette overflow")
        new["pattern"] = ["".join(r) for r in pattern]
        new["resolutionReason"] = old.get("resolutionReason", "") + "；landmark-fix2：按 review sourceRepairRegions 小区域少量关键格修复"
        new_digest = matrix_digest(new["pattern"], new["palette"])
        main_box = plan.get(sid, {}).get("primaryFaceSourceBox") or old.get("faceBounds")
        new["faceBounds"] = main_box
        new["faceBoundsSpace"] = "source_pixels"
        new_items.append(new)
        freeze_items.append({
            "sourceId": sid, "title": new["title"], "sourceHash": new["sourceHash"],
            "oldRepairBase": {
                "file": bf.relative_to(ROOT).as_posix(),
                "cols": old["cols"], "rows": old["rows"], "paletteSize": len(old["palette"]),
                "matrixSha256": old_digest,
                "reviewMatrixSha256": hr.get("matrixSha256"),
            },
            "new": {"cols": new["cols"], "rows": new["rows"], "paletteSize": len(new["palette"]),
                    "matrixSha256": new_digest},
            "faceBoundsSourcePixels": main_box,
            "faceBoundsSpace": "source_pixels",
            "nextAction": next_action,
            "sourceRepairRegions": regions,
            "paletteAdditions": palette_additions,
            "patches": provenance,
            "patchCount": len(provenance),
        })
        build_compare(sid, new["title"], old, new, src_img, regions, main_box,
                      batch_dir / "comparisons" / f"compare-{sid:02d}.png")
        build_face_sheet(sid, old, new, src_img, main_box,
                         batch_dir / "faces" / f"face-{sid:02d}.png")
        print(f"[{sid:02d}] old={old_digest[:10]} new={new_digest[:10]} patches={len(provenance)} pal={len(new['palette'])} regions={len(regions)}", flush=True)

    qpath = batch_dir / "quantized.json"
    tmp = qpath.with_name(qpath.name + ".writing")
    tmp.write_text(json.dumps(new_items, ensure_ascii=False, indent=2), encoding="utf-8")
    tmp.replace(qpath)
    freeze = {
        "batch": f"landmark-fix2-{args.batch}",
        "ids": ids,
        "faceBoundsSpace": "source_pixels",
        "sourceSize": [SOURCE_SIZE, SOURCE_SIZE],
        "cropBox": [0, 0, SOURCE_SIZE, SOURCE_SIZE],
        "mapping": "matrix cell (row r, col c) of cols×rows maps to source pixels [c*1254/cols, r*1254/rows, (c+1)*1254/cols, (r+1)*1254/rows]",
        "quantizedSha256": sha256_file(qpath),
        "items": freeze_items,
    }
    freeze["freezeSha256"] = sha256_bytes(json.dumps(freeze_items, sort_keys=True, ensure_ascii=False).encode())
    (batch_dir / "freeze.json").write_text(json.dumps(freeze, ensure_ascii=False, indent=2), encoding="utf-8")
    lines = [f"# landmark-fix2 {args.batch} 候选", "",
             f"- 数据：`{qpath.relative_to(ROOT).as_posix()}` sha256 `{freeze['quantizedSha256']}`",
             f"- 冻结：`{(batch_dir / 'freeze.json').relative_to(ROOT).as_posix()}` freezeSha `{freeze['freezeSha256']}`",
             "- 基于既有第二轮 base 做有来源的少量关键格修复；未修改冻结原批目录、主 quantized/retouch/face-review 或已接受项。",
             "- faceBounds 为原画 1254 像素坐标 `[x,y,w,h]`；映射：矩阵 (r,c) → 原画 `[c*1254/cols, r*1254/rows, ...]`。", "",
             "| id | 旧 base 行×列/色 | 旧 base matrixSha | 新 行×列/色 | 新 matrixSha | 补丁数 |",
             "| --- | --- | --- | --- | --- | --- |"]
    for fi in freeze_items:
        lines.append(f"| {fi['sourceId']:02d} | {fi['oldRepairBase']['rows']}×{fi['oldRepairBase']['cols']}/{fi['oldRepairBase']['paletteSize']} | `{fi['oldRepairBase']['matrixSha256']}` | "
                     f"{fi['new']['rows']}×{fi['new']['cols']}/{fi['new']['paletteSize']} | `{fi['new']['matrixSha256']}` | {fi['patchCount']} |")
    lines += ["", "## 逐格来源（source point / 3×3 色样 → row,col / 色）", ""]
    for fi in freeze_items:
        lines.append(f"### {fi['sourceId']:02d} {fi['title']}")
        lines.append(f"- nextAction: {fi['nextAction']}")
        if fi["paletteAdditions"]:
            lines.append("- 新增功能色：" + ", ".join(f"{a['char']} {a['hex']} {a['name']}" for a in fi["paletteAdditions"]))
        lines += ["| row,col | 区域 | 原画点 | 3×3色 | 旧 | 新 | 理由 |", "| --- | --- | --- | --- | --- | --- | --- |"]
        for p in fi["patches"]:
            lines.append(f"| {p['row']},{p['col']} | {p['region']} | {tuple(p['sourcePoint'])} | {p['sampled3x3Hex']} | {p['oldChar']} {p['oldHex']} | {p['newChar']} {p['newHex']} | {p['mode']} |")
        lines.append("")
    lines += ["对照图：`comparisons/compare-XX.png`（原画/旧/新全图 + 各 sourceRepairRegion 原画/旧/新局部）、`faces/face-XX.png`（主脸原画/旧/新）。",
              "限制：本候选仅为 landmark 少量关键格修复，尚未经美术验收；多脸/侧脸按 review 的各自 sourceRepairRegions 处理，未套统一正面模板。"]
    (batch_dir / "report.md").write_text("\n".join(lines) + "\n", encoding="utf-8")
    print(f"FIX2 OK batch={args.batch} ids={ids} quantSha={freeze['quantizedSha256']} freeze={freeze['freezeSha256']}")


if __name__ == "__main__":
    main()
