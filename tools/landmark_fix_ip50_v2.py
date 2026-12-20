"""Landmark-level fix candidates (repair-v2/landmark-fix1).

Applies a small, sourced set of cell edits on top of an existing repair-v2
base candidate.  Every edit records its source point (original 1254 px),
sampled 3x3 median hex, matrix row/col, palette char/hex and reason.
No whole-image reclustering; frozen base directories are never modified.

Usage:
    python tools/landmark_fix_ip50_v2.py --ids 42
    python tools/landmark_fix_ip50_v2.py --ids 1,3,4,5,6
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
OUT = REPAIR / "landmark-fix1"
SOURCE_SIZE = 1254
ALNUM = "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789"

# Base candidate file for each source.
BASE_FILES = {
    42: REPAIR / "priority-4" / "quantized.json",
    1: REPAIR / "batch-2-animal" / "quantized.json",
    3: REPAIR / "batch-2-animal" / "quantized.json",
    4: REPAIR / "batch-2-animal" / "quantized.json",
    5: REPAIR / "batch-2-animal" / "quantized.json",
    6: REPAIR / "batch-2-animal" / "quantized.json",
}

# Extra functional palette entries needed by landmark fixes.
PALETTE_ADDITIONS = {
    42: {"o": {"hex": "#F8885D", "name": "口内粉"}},
}

# Patch specs: (row, col, newChar, reason, sourcePoint or None)
# sourcePoint is in original 1254x1254 pixels; if None, cell center is used.
PATCHES = {
    42: [
        # --- Guitarist (main face [526,155,132,155]) ---
        (25, 67, "S", "吉他手左眼黑瞳（原画闭/睁眼黑点，替换暗灰 c）", (586, 219)),
        (28, 69, "J", "吉他手白牙（原画上排牙白，替换橄榄 m）", (603, 244)),
        (29, 69, "S", "吉他手黑口腔（替换棕色 n）", (603, 258)),
        (29, 70, "S", "吉他手黑口腔（替换棕色 j）", (611, 258)),
        # --- Left woman (face [193,275,133,135]) ---
        (37, 29, "H", "左女左闭眼弧延伸（原画闭眼弧，替换肤色 C）", (255, 329)),
        (35, 33, "S", "左女右闭眼弧（原画闭眼弧，替换肤色 C）", (291, 312)),
        (40, 32, "S", "左女笑嘴短线（与吸管分开，替换肤色 C）", (282, 353)),
        # --- Glasses man (face [983,254,160,143]) ---
        (35, 117, "S", "眼镜男左镜环上弧", (1023, 312)),
        (36, 115, "S", "眼镜男左镜环左弧", (1005, 321)),
        (37, 115, "S", "眼镜男左镜环左弧", (1005, 330)),
        (38, 115, "S", "眼镜男左镜环左弧", (1005, 338)),
        (39, 118, "S", "眼镜男左镜环下弧", (1032, 347)),
        (39, 119, "S", "眼镜男左镜环下弧", (1041, 347)),
        (37, 119, "S", "眼镜男左镜环右弧", (1041, 330)),
        (38, 119, "S", "眼镜男左镜环右弧", (1041, 338)),
        (33, 122, "S", "眼镜男右镜环上弧", (1066, 295)),
        (33, 123, "a", "眼镜男右镜环上弧", (1075, 295)),
        (34, 120, "S", "眼镜男右镜环左弧", (1049, 304)),
        (35, 120, "S", "眼镜男右镜环左弧", (1049, 312)),
        (36, 120, "S", "眼镜男右镜环左弧", (1049, 321)),
        (36, 124, "S", "眼镜男右镜环右弧", (1084, 321)),
        (37, 121, "a", "眼镜男右镜环下弧", (1058, 330)),
        (37, 122, "S", "眼镜男右镜环下弧", (1066, 330)),
        (37, 123, "a", "眼镜男右镜环下弧", (1075, 330)),
        (35, 122, "H", "眼镜男右眼黑瞳", (1066, 312)),
        (36, 122, "a", "眼镜男右眼黑瞳下缘", (1066, 321)),
        (40, 121, "S", "眼镜男笑嘴弧", (1058, 356)),
        (40, 122, "S", "眼镜男笑嘴弧", (1066, 356)),
        (39, 123, "S", "眼镜男笑嘴右端", (1075, 347)),
        # --- Front orange-haired girl (face [351,653,153,151]) ---
        (81, 50, "H", "前景女孩左眼黑点（原画双点眼）", (444, 708)),
        (81, 51, "S", "前景女孩左眼黑点右缘", (453, 708)),
        (80, 55, "H", "前景女孩右眼黑点", (479, 703)),
        (81, 55, "a", "前景女孩右眼下缘", (479, 712)),
        (85, 52, "A", "前景女孩白牙（替换深色 a）", (461, 747)),
        (86, 52, "o", "前景女孩粉色口内（原画口内粉，替换深色 S）", (461, 755)),
    ],
    1: [
        (47, 70, "A", "狐右眼外侧去宽红棕块，恢复白粉毛", None),
        (47, 71, "Q", "狐右眼金虹膜（琥珀金）", None),
        (48, 71, "R", "狐右眼金虹膜亮部", None),
        (47, 72, "T", "狐右眼上睫线/深瞳线", None),
        (48, 70, "T", "狐右眼下睫线", None),
        (49, 69, "A", "狐右眼下方去多余棕块，恢复白毛", None),
        (49, 64, "Q", "狐左眼金虹膜", None),
        (49, 65, "T", "狐左眼深瞳/睫线", None),
        (50, 65, "R", "狐左眼金虹膜亮部", None),
        (50, 66, "T", "狐左眼下睫线", None),
        (54, 66, "W", "狐鼻头砖红", None),
        (54, 67, "e", "狐鼻头暗红", None),
        (55, 66, "e", "狐鼻下缘", None),
        (55, 68, "e", "狐嘴线（鼻下短弧）", None),
        (54, 69, "M", "狐嘴线右端", None),
    ],
    3: [
        (21, 125, "Y", "鹏眼深色外缘（与亮羽分离）", None),
        (21, 126, "H", "鹏单眼深瞳（原画深眼点）", None),
    ],
    4: [
        (45, 66, "V", "白泽右向单眼金棕眼缘", None),
        (45, 67, "P", "白泽单眼蓝虹膜", None),
        (45, 68, "e", "白泽单眼深瞳", None),
        (47, 74, "f", "白泽鼻端暗部", None),
        (50, 72, "V", "白泽嘴端短线", None),
        (50, 73, "f", "白泽嘴端短线", None),
    ],
    5: [
        (55, 85, "X", "俯龙左眼深瞳/暗线", None),
        (56, 86, "V", "俯龙左眼金虹膜", None),
        (55, 91, "V", "俯龙右眼金虹膜", None),
        (55, 92, "X", "俯龙右眼深瞳", None),
        (56, 92, "V", "俯龙右眼金虹膜下部", None),
    ],
    6: [
        (22, 90, "h", "麒麟单眼深瞳/上睫线", None),
        (23, 89, "L", "麒麟右向单眼金虹膜", None),
        (23, 90, "h", "麒麟单眼深瞳", None),
        (23, 91, "S", "麒麟单眼金棕虹膜外缘", None),
    ],
}

# Extra face boxes / feature boxes from feature-plan.json (source pixels).
EXTRA_FACES_SOURCE = {
    42: [
        ("主脸·吉他手", [526, 155, 132, 155]),
        ("次脸·左女", [193, 275, 133, 135]),
        ("次脸·眼镜男", [983, 254, 160, 143]),
        ("次脸·前景女孩", [351, 653, 153, 151]),
    ],
}
EXTRA_FACES_SOURCE[1] = [("主脸", [505, 322, 218, 261])]
EXTRA_FACES_SOURCE[3] = [("主脸", [1019, 131, 165, 157]), ("次区域·鲸头", [350, 470, 430, 330])]
EXTRA_FACES_SOURCE[4] = [("主脸", [549, 322, 270, 235])]
EXTRA_FACES_SOURCE[5] = [("主脸", [697, 296, 218, 314])]
EXTRA_FACES_SOURCE[6] = [("主脸", [653, 131, 296, 244])]


def sha256_bytes(b):
    return hashlib.sha256(b).hexdigest()


def sha256_file(p):
    return sha256_bytes(Path(p).read_bytes())


def matrix_digest(pattern, palette):
    payload = json.dumps({"pattern": pattern, "palette": palette},
                         ensure_ascii=False, sort_keys=True, separators=(",", ":"))
    return sha256_bytes(payload.encode("utf-8"))


def sample_3x3_median(src_img, px, py):
    arr = np.asarray(src_img.convert("RGB"))
    h, w, _ = arr.shape
    x0, x1 = max(0, int(px) - 1), min(w, int(px) + 2)
    y0, y1 = max(0, int(py) - 1), min(h, int(py) + 2)
    patch = arr[y0:y1, x0:x1].reshape(-1, 3)
    med = np.median(patch, axis=0).astype(int)
    return "#{:02X}{:02X}{:02X}".format(*med)


def best_source_point(src_img, row, col, cols, rows, target_hex):
    """Pick a source pixel inside the target cell whose 3x3 median is closest
    (RGB distance) to the intended functional colour sampled from the art."""
    arr = np.asarray(src_img.convert("RGB")).astype(np.float64)
    h, w, _ = arr.shape
    hx = target_hex.lstrip("#")
    target = np.array([int(hx[0:2], 16), int(hx[2:4], 16), int(hx[4:6], 16)], dtype=np.float64)
    px0 = max(1, int(math.ceil(col * SOURCE_SIZE / cols)))
    px1 = min(w - 2, int(math.ceil((col + 1) * SOURCE_SIZE / cols)))
    py0 = max(1, int(math.ceil(row * SOURCE_SIZE / rows)))
    py1 = min(h - 2, int(math.ceil((row + 1) * SOURCE_SIZE / rows)))
    best = None
    for py in range(py0, py1):
        for px in range(px0, px1):
            med = np.median(arr[py - 1:py + 2, px - 1:px + 2].reshape(-1, 3), axis=0)
            score = float(np.sqrt(((med - target) ** 2).sum()))
            if best is None or score < best[0]:
                best = (score, px, py, med)
    _, px, py, med = best
    med_hex = "#{:02X}{:02X}{:02X}".format(*np.clip(np.round(med), 0, 255).astype(int))
    pix = arr[py, px].astype(int)
    pix_hex = "#{:02X}{:02X}{:02X}".format(*pix)
    return px, py, med_hex, pix_hex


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


def build_face_sheet(sid, old_item, new_item, src_img, faces, path):
    """Rows = faces; columns = source | old base | new landmark-fix."""
    panel = 250
    pad = 10
    label_w = 150
    width = label_w + 3 * (panel + pad) + pad
    height = pad + len(faces) * (panel + 26)
    canvas = Image.new("RGB", (width, height), (250, 247, 240))
    d = ImageDraw.Draw(canvas)
    font = fid.get_font(13)
    for i, (name, box) in enumerate(faces):
        y = pad + i * (panel + 26)
        d.text((6, y + panel // 2 - 8), f"{sid:02d} {name}", fill=(40, 36, 30), font=font)
        ims = [crop_source_box(src_img, box, panel),
               crop_flat_box(old_item, box, panel),
               crop_flat_box(new_item, box, panel)]
        for j, im in enumerate(ims):
            x = label_w + j * (panel + pad)
            canvas.paste(im, (x, y))
        d.text((label_w, y + panel + 3), f"{name} box={box}", fill=(90, 80, 70), font=fid.get_font(11))
    canvas.save(path)


def build_full_compare(sid, title, old_item, new_item, src_img, path):
    panel = 330
    pad = 12
    header = 46
    canvas = Image.new("RGB", (pad * 4 + panel * 3, header + panel + 28), (250, 247, 240))
    d = ImageDraw.Draw(canvas)
    d.text((pad, 6), f"{sid:02d} · {title} · landmark-fix1 · 原画 / 旧 base {old_item['cols']}×{old_item['rows']} {len(old_item['palette'])}色 / 新 {new_item['cols']}×{new_item['rows']} {len(new_item['palette'])}色",
           fill=(40, 36, 30), font=fid.get_font(15))
    imgs = [src_img.resize((panel, panel), Image.Resampling.LANCZOS),
            render_flat(old_item, 4).resize((panel, panel), Image.Resampling.LANCZOS),
            render_flat(new_item, 4).resize((panel, panel), Image.Resampling.LANCZOS)]
    labels = ["原画同裁切", "旧 base 平色", "新 landmark-fix 平色"]
    for i, (im, lab) in enumerate(zip(imgs, labels)):
        x = pad + i * (panel + pad)
        canvas.paste(im, (x, header))
        d.text((x, header + panel + 4), lab, fill=(80, 70, 60), font=fid.get_font(12))
    canvas.save(path)


def main():
    ap = argparse.ArgumentParser(description=__doc__)
    ap.add_argument("--ids", required=True)
    args = ap.parse_args()
    ids = [int(x) for x in args.ids.split(",") if x.strip()]
    OUT.mkdir(parents=True, exist_ok=True)
    (OUT / "comparisons").mkdir(exist_ok=True)
    (OUT / "faces").mkdir(exist_ok=True)

    old_by_file = {}
    new_items = []
    freeze_items = []
    for sid in ids:
        base_file = BASE_FILES[sid]
        if base_file not in old_by_file:
            old_by_file[base_file] = {it["sourceId"]: it for it in json.loads(base_file.read_text(encoding="utf-8"))}
        old = old_by_file[base_file][sid]
        first_round = next(it for it in json.loads((HIGHRES / "quantized.json").read_text(encoding="utf-8")) if it["sourceId"] == sid)
        src_path = ART / f"{sid:02d}.png"
        src_img = Image.open(src_path).convert("RGB")
        new = copy.deepcopy(old)
        new["palette"] = copy.deepcopy(old["palette"])
        additions = PALETTE_ADDITIONS.get(sid, {})
        added = []
        for ch, chip in additions.items():
            if ch not in new["palette"]:
                new["palette"][ch] = chip
                added.append({"char": ch, **chip})
        # check palette capacity
        if len(new["palette"]) > 62:
            raise SystemExit(f"{sid}: palette > 62")
        pattern = [list(row) for row in new["pattern"]]
        old_digest = matrix_digest(old["pattern"], old["palette"])
        provenance = []
        for row, col, ch, reason, src_pt in PATCHES[sid]:
            if ch not in new["palette"]:
                raise SystemExit(f"{sid}: unknown patch char {ch}")
            if not (0 <= row < new["rows"] and 0 <= col < new["cols"]):
                raise SystemExit(f"{sid}: patch out of range {(row, col)}")
            old_ch = pattern[row][col]
            new_hex = new["palette"][ch]["hex"]
            hx = new_hex.lstrip("#")
            lum_new = 0.299 * int(hx[0:2], 16) + 0.587 * int(hx[2:4], 16) + 0.114 * int(hx[4:6], 16)
            px, py, sampled, pix_hex = best_source_point(src_img, row, col, new["cols"], new["rows"], new_hex)
            mapped_col = int(math.floor(px * new["cols"] / SOURCE_SIZE))
            mapped_row = int(math.floor(py * new["rows"] / SOURCE_SIZE))
            pattern[row][col] = ch
            provenance.append({
                "row": row, "col": col,
                "sourcePoint": [int(px), int(py)],
                "sourcePointMapsToCell": [mapped_row, mapped_col],
                "sampled3x3Hex": sampled,
                "sampledPixelHex": pix_hex,
                "oldChar": old_ch,
                "oldHex": new["palette"].get(old_ch, {}).get("hex"),
                "newChar": ch,
                "newHex": new_hex,
                "reason": reason,
            })
        new["pattern"] = ["".join(r) for r in pattern]
        new["resolutionReason"] = old.get("resolutionReason", "") + "；landmark-fix1：按 feature-plan 原画采样点少量关键格/短线重绘"
        new_digest = matrix_digest(new["pattern"], new["palette"])
        faces = EXTRA_FACES_SOURCE[sid]
        main_box = faces[0][1]
        new["faceBounds"] = main_box
        new["faceBoundsSpace"] = "source_pixels"
        new_items.append(new)
        freeze_items.append({
            "sourceId": sid, "title": new["title"],
            "sourceHash": new["sourceHash"],
            "firstRoundMatrixSha256": matrix_digest(first_round["pattern"], first_round["palette"]),
            "oldRepairBase": {
                "file": base_file.relative_to(ROOT).as_posix(),
                "cols": old["cols"], "rows": old["rows"],
                "paletteSize": len(old["palette"]),
                "matrixSha256": old_digest,
            },
            "new": {
                "cols": new["cols"], "rows": new["rows"],
                "paletteSize": len(new["palette"]),
                "matrixSha256": new_digest,
            },
            "faceBoundsSourcePixels": main_box,
            "faceBoundsSpace": "source_pixels",
            "reviewFacesSourcePixels": [{"name": n, "box": b} for n, b in faces],
            "paletteAdditions": added,
            "patches": provenance,
            "patchCount": len(provenance),
        })
        build_full_compare(sid, new["title"], old, new, src_img, OUT / "comparisons" / f"compare-{sid:02d}.png")
        build_face_sheet(sid, old, new, src_img, faces, OUT / "faces" / f"face-{sid:02d}.png")
        print(f"[{sid:02d}] old={old_digest[:10]} new={new_digest[:10]} patches={len(provenance)} pal={len(new['palette'])}", flush=True)

    # atomic writes: per-42 file first if only 42, else combined + preserve 42 file
    if ids == [42]:
        qpath = OUT / "quantized-42.json"
        fpath = OUT / "freeze-42.json"
        rpath = OUT / "report-42.md"
    elif sorted(ids) == [1, 3, 4, 5, 6]:
        qpath = OUT / "quantized-animals5.json"
        fpath = OUT / "freeze-animals5.json"
        rpath = OUT / "report-animals5.md"
    else:
        qpath = OUT / "quantized.json"
        fpath = OUT / "freeze.json"
        rpath = OUT / "report.md"
    tmp = qpath.with_name(qpath.name + ".writing")
    tmp.write_text(json.dumps(new_items, ensure_ascii=False, indent=2), encoding="utf-8")
    tmp.replace(qpath)
    freeze = {
        "batch": "landmark-fix1",
        "ids": ids,
        "faceBoundsSpace": "source_pixels",
        "sourceSize": [SOURCE_SIZE, SOURCE_SIZE],
        "cropBox": [0, 0, SOURCE_SIZE, SOURCE_SIZE],
        "mapping": "matrix cell (row r, col c) of cols×rows maps to source pixels [c*1254/cols, r*1254/rows, (c+1)*1254/cols, (r+1)*1254/rows]",
        "quantizedSha256": sha256_file(qpath),
        "items": freeze_items,
    }
    freeze["freezeSha256"] = sha256_bytes(json.dumps(freeze_items, sort_keys=True, ensure_ascii=False).encode())
    fpath.write_text(json.dumps(freeze, ensure_ascii=False, indent=2), encoding="utf-8")

    lines = [f"# landmark-fix1 候选（ids={ids}）", "",
             f"- 数据文件：`{qpath.relative_to(ROOT).as_posix()}` sha256 `{freeze['quantizedSha256']}`",
             f"- 冻结回执：`{fpath.relative_to(ROOT).as_posix()}` freezeSha256 `{freeze['freezeSha256']}`",
             "- 基于既有第二轮 base（priority-4 / batch-2-animal）做有来源的少量关键格/短线重绘；未修改冻结原批目录、主 quantized 或已接受 19 项。",
             "- faceBounds 为原画 1254 像素坐标 `[x,y,w,h]`；映射：矩阵 (r,c) → 原画 `[c*1254/cols, r*1254/rows, ...]`。", "",
             "| id | 旧 base 行×列/色 | 旧 base matrixSha | 新 行×列/色 | 新 matrixSha | 补丁数 |",
             "| --- | --- | --- | --- | --- | --- |"]
    for fi in freeze_items:
        lines.append(f"| {fi['sourceId']:02d} | {fi['oldRepairBase']['rows']}×{fi['oldRepairBase']['cols']}/{fi['oldRepairBase']['paletteSize']} | `{fi['oldRepairBase']['matrixSha256']}` | "
                     f"{fi['new']['rows']}×{fi['new']['cols']}/{fi['new']['paletteSize']} | `{fi['new']['matrixSha256']}` | {fi['patchCount']} |")
    lines += ["", "## 逐格来源（source point / 3×3 色样 → row,col / 色）", ""]
    for fi in freeze_items:
        lines.append(f"### {fi['sourceId']:02d} {fi['title']}")
        if fi["paletteAdditions"]:
            lines.append("- 新增功能色：" + ", ".join(f"{a['char']} {a['hex']} {a['name']}" for a in fi["paletteAdditions"]))
        lines += ["| row,col | 原画点 | 点3×3色 | 旧 | 新 | 理由 |", "| --- | --- | --- | --- | --- | --- |"]
        for p in fi["patches"]:
            lines.append(f"| {p['row']},{p['col']} | {tuple(p['sourcePoint'])} | {p['sampled3x3Hex']} | {p['oldChar']} {p['oldHex']} | {p['newChar']} {p['newHex']} | {p['reason']} |")
        lines.append("")
    lines += ["对照图：`comparisons/compare-XX.png`（原画/旧 base/新 full）、`faces/face-XX.png`（各脸原画/旧/新同框）。",
              "限制：本候选仅为 landmark 单格/短线修复，尚未经美术目视验收；需美术按真实 balanced 材质复核并回传新指纹。"]
    rpath.write_text("\n".join(lines) + "\n", encoding="utf-8")
    # if both 42 and animals5 exist, write combined all-6 files (never overwrite per-batch files)
    q42 = OUT / "quantized-42.json"; qa = OUT / "quantized-animals5.json"
    f42 = OUT / "freeze-42.json"; fa = OUT / "freeze-animals5.json"
    if q42.is_file() and qa.is_file():
        all_items = json.loads(q42.read_text(encoding="utf-8")) + json.loads(qa.read_text(encoding="utf-8"))
        all_items.sort(key=lambda x: x["sourceId"])
        all_freeze = json.loads(f42.read_text(encoding="utf-8"))["items"] + json.loads(fa.read_text(encoding="utf-8"))["items"]
        all_freeze.sort(key=lambda x: x["sourceId"])
        cq = OUT / "quantized.json"
        tmp = cq.with_name(cq.name + ".writing")
        tmp.write_text(json.dumps(all_items, ensure_ascii=False, indent=2), encoding="utf-8")
        tmp.replace(cq)
        cf = {
            "batch": "landmark-fix1",
            "ids": [x["sourceId"] for x in all_items],
            "faceBoundsSpace": "source_pixels",
            "sourceSize": [SOURCE_SIZE, SOURCE_SIZE],
            "cropBox": [0, 0, SOURCE_SIZE, SOURCE_SIZE],
            "mapping": freeze["mapping"],
            "quantizedSha256": sha256_file(cq),
            "items": all_freeze,
        }
        cf["freezeSha256"] = sha256_bytes(json.dumps(all_freeze, sort_keys=True, ensure_ascii=False).encode())
        (OUT / "freeze.json").write_text(json.dumps(cf, ensure_ascii=False, indent=2), encoding="utf-8")
        print(f"COMBINED all={len(all_items)} quantSha={cf['quantizedSha256']} freeze={cf['freezeSha256']}")
    print(f"LANDMARK OK ids={ids} quantSha={freeze['quantizedSha256']} freeze={freeze['freezeSha256']}")


if __name__ == "__main__":
    main()
