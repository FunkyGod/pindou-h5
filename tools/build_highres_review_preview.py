"""Build the self-contained IP50 high-res delivery review preview.

Reads integrated data + frozen old54 + original artwork thumbnails and writes
artwork/ip50-highres/release-preview.html (inline CSS/JS/data/material).
Optionally captures local headless Chrome screenshots at 390x844.

Usage:
    python tools/build_highres_review_preview.py
    python tools/build_highres_review_preview.py --screenshots
"""

import argparse
import base64
import hashlib
import io
import json
import math
import os
import subprocess
import sys
from pathlib import Path

from PIL import Image

ROOT = Path(__file__).resolve().parents[1]
TOOLS_DIR = Path(__file__).resolve().parent
ART = ROOT / "artwork" / "ip50"
HIGHRES = ROOT / "artwork" / "ip50-highres"
INTEGRATED = HIGHRES / "integrated"
OLD54 = ROOT / "artwork" / "ip50-levels" / "reviewed-quantized.json"
OLD_RETOUCH = ROOT / "artwork" / "ip50-levels" / "retouch.json"
MATERIAL_DIR = ROOT / "artwork" / "ip50-fidelity" / "material"
OUT_HTML = HIGHRES / "release-preview.html"
SHOT_DIR = HIGHRES / "delivery-screenshots"
SOURCE_SIZE = 1254
THUMB = 560
FACE_THUMB = 420


def sha256_bytes(b):
    return hashlib.sha256(b).hexdigest()


def sha256_file(p):
    return sha256_bytes(Path(p).read_bytes())


def canonical_json(v):
    return json.dumps(v, ensure_ascii=False, sort_keys=True, separators=(",", ":"))


def matrix_digest(pattern, palette):
    return sha256_bytes(canonical_json({"pattern": pattern, "palette": palette}).encode("utf-8"))


def apply_retouch(item, revision):
    pattern = [list(row) for row in item["pattern"]]
    cols, rows = item["cols"], item["rows"]
    base_digest = matrix_digest(item["pattern"], item["palette"])
    if revision:
        h = revision.get("matrixSha256")
        if h and h != base_digest:
            raise SystemExit(f"{item['sourceId']}: retouch hash mismatch {h[:12]} != {base_digest[:12]}")
        if revision.get("cols") is not None and revision.get("cols") != cols:
            raise SystemExit(f"{item['sourceId']}: retouch cols mismatch")
        if revision.get("rows") is not None and revision.get("rows") != rows:
            raise SystemExit(f"{item['sourceId']}: retouch rows mismatch")
        for y, x, ch in revision.get("edits", []):
            if not (0 <= y < rows and 0 <= x < cols):
                raise SystemExit(f"{item['sourceId']}: edit out of range {(y, x)}")
            if ch != "." and ch not in item["palette"]:
                raise SystemExit(f"{item['sourceId']}: edit unknown colour {ch}")
            pattern[y][x] = ch
    final_pattern = ["".join(r) for r in pattern]
    return final_pattern, matrix_digest(final_pattern, item["palette"])


def apply_old54(item, revision):
    """Apply historical 54x54 retouch with exact hash/bounds/colour validation.

    The historical patch is only ever applied to the frozen 54x54 matrix; it
    is never reused across sizes.
    """
    pattern = [list(row) for row in item["pattern"]]
    rows, cols = len(pattern), len(pattern[0])
    base_digest = matrix_digest(item["pattern"], item["palette"])
    applied = []
    if revision:
        h = revision.get("matrixSha256")
        if not h:
            raise SystemExit(f"old54 {item['sourceId']}: historical retouch missing matrixSha256")
        if h != base_digest:
            raise SystemExit(f"old54 {item['sourceId']}: historical retouch hash mismatch {h[:12]} != {base_digest[:12]}")
        if revision.get("cols") is not None and revision.get("cols") != cols:
            raise SystemExit(f"old54 {item['sourceId']}: historical retouch cols mismatch")
        if revision.get("rows") is not None and revision.get("rows") != rows:
            raise SystemExit(f"old54 {item['sourceId']}: historical retouch rows mismatch")
        seen = set()
        for y, x, ch in revision.get("edits", []):
            if not (0 <= y < rows and 0 <= x < cols):
                raise SystemExit(f"old54 {item['sourceId']}: historical edit out of range {(y, x)}")
            if (y, x) in seen:
                raise SystemExit(f"old54 {item['sourceId']}: duplicate historical edit {(y, x)}")
            if ch != "." and ch not in item["palette"]:
                raise SystemExit(f"old54 {item['sourceId']}: historical edit unknown colour {ch!r}")
            seen.add((y, x))
            old_ch = pattern[y][x]
            pattern[y][x] = ch
            applied.append({"row": y, "col": x, "oldChar": old_ch, "newChar": ch})
    final_pattern = ["".join(r) for r in pattern]
    final_digest = matrix_digest(final_pattern, item["palette"])
    return final_pattern, base_digest, final_digest, applied


def data_uri_jpeg(img, quality=80):
    buf = io.BytesIO()
    img.convert("RGB").save(buf, format="JPEG", quality=quality, optimize=True)
    return "data:image/jpeg;base64," + base64.b64encode(buf.getvalue()).decode("ascii")


def crop_source(src_img, box, size):
    x, y, w, h = box
    x0 = max(0, min(src_img.width, int(x)))
    y0 = max(0, min(src_img.height, int(y)))
    x1 = max(x0 + 1, min(src_img.width, int(x + w)))
    y1 = max(y0 + 1, min(src_img.height, int(y + h)))
    return src_img.crop((x0, y0, x1, y1)).resize((size, size), Image.Resampling.LANCZOS)


def main():
    ap = argparse.ArgumentParser(description=__doc__)
    ap.add_argument("--screenshots", action="store_true", help="capture local headless Chrome 390x844 screenshots")
    ap.add_argument("--verify-old54", action="store_true", help="validate/apply historical 54 retouch and print hashes only")
    ap.add_argument("--output", type=Path, default=None, help="optional alternate HTML output path for dry-run verification")
    args = ap.parse_args()

    integrated_files = {
        "quantized": INTEGRATED / "quantized.json",
        "retouch": INTEGRATED / "retouch.json",
        "manifest": INTEGRATED / "manifest.json",
        "face-review": INTEGRATED / "face-review.json",
        "selection": INTEGRATED / "selection.json",
    }
    inputs = {k: p for k, p in integrated_files.items()}
    inputs["old54-reviewed-quantized"] = OLD54
    inputs["old54-retouch"] = OLD_RETOUCH
    inputs["original-manifest"] = ART / "manifest.json"
    inputs["material.js"] = MATERIAL_DIR / "material.js"
    inputs["material-beta.js"] = MATERIAL_DIR / "material-beta.js"
    input_hashes = {str(p.relative_to(ROOT)).replace("\\", "/"): sha256_file(p) for p in inputs.values()}

    quantized = json.loads(integrated_files["quantized"].read_text(encoding="utf-8"))
    retouch_list = json.loads(integrated_files["retouch"].read_text(encoding="utf-8"))
    manifest = json.loads(integrated_files["manifest"].read_text(encoding="utf-8"))
    review = json.loads(integrated_files["face-review"].read_text(encoding="utf-8"))
    selection = json.loads(integrated_files["selection"].read_text(encoding="utf-8"))
    old54_list = json.loads(OLD54.read_text(encoding="utf-8"))
    old_retouch_list = json.loads(OLD_RETOUCH.read_text(encoding="utf-8"))
    orig_manifest = json.loads((ART / "manifest.json").read_text(encoding="utf-8"))

    q_by = {it["sourceId"]: it for it in quantized}
    old_by = {it["sourceId"]: it for it in old54_list}
    old_retouch_by = {it["sourceId"]: it for it in old_retouch_list}
    retouch_by = {it["sourceId"]: it for it in retouch_list}
    review_by = {it["sourceId"]: it for it in review["items"]}
    orig_by = {it["id"]: it for it in orig_manifest["items"]}
    pending_ids = set(selection.get("pendingIds", [])) | set(review.get("pendingIds", []))
    accepted_ids = set(selection.get("acceptedIds", [])) & set(review.get("acceptedIds", []))

    material_js = (MATERIAL_DIR / "material.js").read_text(encoding="utf-8")
    material_beta_js = (MATERIAL_DIR / "material-beta.js").read_text(encoding="utf-8")

    items = []
    warnings = []
    for sid in range(1, 51):
        base = q_by[sid]
        if base.get("commercial") is not True:
            continue  # 47–50 非商业同人关卡已禁用，不进入交付预览
        rev = retouch_by.get(sid)
        final_pattern, final_digest = apply_retouch(base, rev)
        base_digest = matrix_digest(base["pattern"], base["palette"])
        src_path = ART / f"{sid:02d}.png"
        src_img = Image.open(src_path).convert("RGB")
        if src_img.size != (SOURCE_SIZE, SOURCE_SIZE):
            warnings.append(f"{sid:02d}: source size {src_img.size}")
        # thumbnail full + face/focus crop
        thumb_img = src_img.resize((THUMB, THUMB), Image.Resampling.LANCZOS)
        face_box = base.get("faceBounds")
        if not face_box:
            s = SOURCE_SIZE / 54.0
            face_box = [int(round(14 * s)), int(round(10 * s)), int(round(26 * s)), int(round(26 * s))]
        face_img = crop_source(src_img, face_box, FACE_THUMB)
        # status from integrated review + selection
        rv = review_by.get(sid, {})
        is_accepted = (sid in accepted_ids) and rv.get("accepted") is True and (sid not in pending_ids)
        hr = rv.get("highresReview", {})
        final_review_hash = hr.get("finalMatrixSha256") or hr.get("matrixSha256")
        if is_accepted and final_review_hash and final_review_hash != final_digest:
            warnings.append(f"{sid:02d}: accepted final hash {final_review_hash[:12]} != applied {final_digest[:12]}")
        if not is_accepted and sid not in pending_ids:
            warnings.append(f"{sid:02d}: neither accepted nor pending in integrated selection")
        old = old_by[sid]
        old_pattern, old_base_digest, old_final_digest, old_applied = apply_old54(old, old_retouch_by.get(sid))
        old_palette = old["palette"]
        old_cols = len(old_pattern[0])
        old_rows = len(old_pattern)
        used = sorted(set("".join(final_pattern)) - {"."})
        items.append({
            "sourceId": sid,
            "title": base.get("title") or orig_by[sid]["title"],
            "commercial": base.get("commercial") is True,
            "accepted": is_accepted,
            "pending": not is_accepted,
            "statusText": "已接受" if is_accepted else "待复核（未通过）",
            "cols": base["cols"], "rows": base["rows"],
            "paletteSize": len(base["palette"]), "usedColors": len(used),
            "resolutionReason": base.get("resolutionReason", ""),
            "faceBounds": base.get("faceBounds"),
            "faceBoundsSpace": base.get("faceBoundsSpace", "source_pixels"),
            "sourceHash": base.get("sourceHash") or orig_by[sid].get("sha256"),
            "baseMatrixSha256": base_digest,
            "finalMatrixSha256": final_digest,
            "retouchCount": len(rev.get("edits", [])) if rev else 0,
            "highresStatus": rv.get("highresStatus") or ("accepted" if is_accepted else "pending_review"),
            "sourceThumb": data_uri_jpeg(thumb_img, 80),
            "faceThumb": data_uri_jpeg(face_img, 84),
            "old54BaseMatrixSha256": old_base_digest,
            "old54FinalMatrixSha256": old_final_digest,
            "old54RetouchCount": len(old_applied),
            "old54RetouchEdits": old_applied,
            "current": {"cols": base["cols"], "rows": base["rows"], "pattern": final_pattern, "palette": base["palette"]},
            "old54": {"cols": old_cols, "rows": old_rows, "pattern": old_pattern, "palette": old_palette},
        })

    payload = {
        "generatedBy": "tools/build_highres_review_preview.py",
        "count": len(items),
        "acceptedCount": sum(1 for x in items if x["accepted"]),
        "pendingCount": sum(1 for x in items if x["pending"]),
        "pendingIds": sorted(x["sourceId"] for x in items if x["pending"]),
        "nonCommercialIds": [x["sourceId"] for x in items if not x["commercial"]],
        "inputHashes": input_hashes,
        "inputBindingSha256": sha256_bytes(canonical_json(input_hashes).encode("utf-8")),
        "warnings": warnings,
        "items": items,
    }
    if args.verify_old54:
        summary = {
            "inputBindingSha256": payload["inputBindingSha256"],
            "old54RetouchInputSha256": input_hashes["artwork/ip50-levels/retouch.json"],
            "old54PatchedItems": [
                {
                    "sourceId": it["sourceId"],
                    "cols": it["old54"]["cols"], "rows": it["old54"]["rows"],
                    "baseMatrixSha256": it["old54BaseMatrixSha256"],
                    "finalMatrixSha256": it["old54FinalMatrixSha256"],
                    "patchCount": it["old54RetouchCount"],
                    "edits": it["old54RetouchEdits"],
                    "currentFinalMatrixSha256": it["finalMatrixSha256"],
                }
                for it in items if it["old54RetouchCount"] > 0
            ],
            "warnings": warnings,
        }
        print(json.dumps(summary, ensure_ascii=False, indent=2))
        return

    payload_json = json.dumps(payload, ensure_ascii=False, separators=(",", ":")).replace("</", "<\\/")

    html = f"""<!doctype html>
<html lang="zh-CN">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width,initial-scale=1,viewport-fit=cover">
<title>拼豆乐园 · IP50 高保真交付预览</title>
<style>
*{{box-sizing:border-box}}
html,body{{margin:0;padding:0;max-width:100%;overflow-x:hidden;background:#f6f2ea;color:#2e2822;font:14px/1.45 -apple-system,BlinkMacSystemFont,"Segoe UI","Microsoft YaHei",sans-serif;-webkit-text-size-adjust:100%}}
button,select{{font:inherit;color:inherit}}
.top{{position:sticky;top:0;z-index:20;background:#fbf8f1f2;backdrop-filter:blur(6px);border-bottom:1px solid #ddd2c0;padding:8px 10px}}
.top h1{{font-size:16px;line-height:1.25;margin:0 0 4px;display:flex;align-items:center;gap:6px;flex-wrap:wrap}}
.badge{{display:inline-flex;align-items:center;border-radius:999px;padding:1px 7px;font-size:11px;font-weight:600;border:1px solid transparent;white-space:nowrap}}
.b-ok{{background:#e4f3e6;color:#1c6b33;border-color:#a9d8b4}}
.b-warn{{background:#fff1d6;color:#8a5200;border-color:#e9c37a}}
.b-nc{{background:#f3e7ff;color:#62349a;border-color:#cfb2ec}}
.b-info{{background:#e8f0fa;color:#23517d;border-color:#b6cfe8}}
.bar{{display:flex;gap:6px;align-items:center;flex-wrap:wrap;margin-top:6px}}
.bar button,.bar select{{min-height:36px;border:1px solid #cfc3b0;background:#fff;border-radius:8px;padding:4px 9px;cursor:pointer}}
.bar button:active{{transform:scale(.98)}}
.bar select{{max-width:min(62vw,300px);flex:1 1 160px}}
.pill{{border-radius:8px;padding:3px 8px;font-size:12px;border:1px solid #cfc3b0;background:#fff;cursor:pointer}}
.pill.on{{background:#3f6b4f;color:#fff;border-color:#3f6b4f}}
.notice{{margin:8px 10px 0;padding:8px 10px;border-radius:10px;background:#eef4ec;border:1px solid #c8dcc4;font-size:12px;line-height:1.5}}
.notice.pending{{background:#fff6e5;border-color:#e8c887}}
.wrap{{padding:10px;max-width:1180px;margin:0 auto}}
.card{{background:#fffdf8;border:1px solid #ddd2c0;border-radius:12px;padding:10px;margin-bottom:10px}}
.meta{{display:flex;flex-wrap:wrap;gap:5px 8px;align-items:center;font-size:12px;color:#5d5145;margin-top:5px}}
.meta b{{color:#2e2822}}
.detail-toggle{{margin-top:6px}}
.detail-toggle summary{{cursor:pointer;font-size:12px;color:#6b5c4c;min-height:28px}}
.kv{{display:grid;grid-template-columns:auto minmax(0,1fr);gap:2px 8px;font-size:11px;margin-top:6px;word-break:break-all}}
.kv code{{font-size:10px;color:#4b4137}}
.strip{{display:grid;grid-template-columns:repeat(3,minmax(0,1fr));gap:6px;margin-top:8px}}
.mini{{border:1px solid #d9cfbf;border-radius:8px;overflow:hidden;background:#f4f0e7;cursor:zoom-in;padding:0;display:block;min-width:0}}
.mini .lab{{font-size:10px;padding:2px 4px;background:#f0e9dc;color:#5d5145;text-align:center;white-space:nowrap;overflow:hidden;text-overflow:ellipsis}}
.mini img,.mini canvas{{display:block;width:100% !important;height:auto !important;max-width:100%;aspect-ratio:1/1;object-fit:contain}}
.tabs{{display:flex;gap:5px;flex-wrap:wrap;margin:8px 0 6px}}
.tab{{flex:1 1 auto;min-height:38px;border-radius:8px;border:1px solid #cfc3b0;background:#fff;padding:4px 8px;font-size:12px;cursor:pointer}}
.tab.on{{background:#3f6b4f;color:#fff;border-color:#3f6b4f}}
.stage{{border:1px solid #e2d8c8;border-radius:10px;background:#faf7f1;padding:6px}}
.stage .cap{{font-size:11px;color:#6b5c4c;display:flex;justify-content:space-between;gap:6px;flex-wrap:wrap;margin-bottom:4px}}
.stage img,.stage canvas{{display:block;width:100%;height:auto;max-width:100%;border-radius:6px;cursor:zoom-in;background:#f4f0e7}}
.side .stage{{margin-bottom:8px}}
@media(min-width:900px){{.side{{display:grid;grid-template-columns:repeat(3,minmax(0,1fr));gap:8px}}.side .stage{{margin-bottom:0}}}}
.zoombtn{{min-height:36px;border-radius:8px;border:1px solid #cfc3b0;background:#fff;padding:4px 10px;cursor:pointer;margin-top:6px}}
.modal{{position:fixed;inset:0;z-index:60;background:#221c16d9;display:none;padding:8px;overflow:auto}}
.modal.on{{display:block}}
.modal-box{{max-width:560px;width:100%;margin:0 auto;background:#fbf8f1;border-radius:12px;padding:8px;border:1px solid #d8ccb8}}
.modal-head{{display:flex;gap:6px;align-items:center;justify-content:space-between;flex-wrap:wrap;margin-bottom:6px}}
.modal-head h2{{font-size:14px;margin:0}}
.modal-head button{{min-height:36px;border-radius:8px;border:1px solid #cfc3b0;background:#fff;padding:4px 9px;cursor:pointer}}
.zoom-panels{{display:grid;grid-template-columns:minmax(0,1fr);gap:8px}}
.zoom-panel{{background:#fffdf8;border:1px solid #ddd2c0;border-radius:8px;padding:6px}}
.zoom-panel .cap{{font-size:11px;color:#5d5145;margin-bottom:4px}}
.zoom-panel canvas{{display:block;width:100%;height:auto;max-width:100%;border-radius:6px;background:#f4f0e7}}
.foot{{font-size:11px;color:#746655;padding:4px 2px 24px;line-height:1.6}}
.small{{font-size:11px;color:#746655}}
#debugMetrics{{display:none}}
</style>
</head>
<body>
<div class="top">
  <h1>拼豆乐园 · IP50 高保真交付预览 <span class="badge b-ok" id="bAccepted"></span> <span class="badge b-warn" id="bPending"></span> <span class="badge b-nc" id="bNc"></span></h1>
  <div class="bar">
    <button id="btnPrev" aria-label="上一张">‹ 上一张</button>
    <select id="selItem" aria-label="选择关卡"></select>
    <button id="btnNext" aria-label="下一张">下一张 ›</button>
    <button class="pill" id="fAll">全部</button>
    <button class="pill" id="fPending">待复核</button>
    <button class="pill" id="fNc">非商业</button>
  </div>
</div>
<div class="notice" id="topNotice"></div>
<div class="wrap">
  <div class="card" id="itemCard">
    <div id="itemTitle" style="font-weight:700;font-size:15px"></div>
    <div class="meta" id="itemMeta"></div>
    <details class="detail-toggle"><summary>显示数据/哈希/原画与补丁绑定</summary><div class="kv" id="itemDetail"></div></details>
    <div class="strip" id="strip"></div>
    <div class="tabs" id="modeTabs">
      <button class="tab on" data-mode="tabs">页签对照（大图）</button>
      <button class="tab" data-mode="side">并排对照（同宽）</button>
      <button class="zoombtn" id="btnZoom" style="margin:0;flex:0 1 auto">局部放大</button>
    </div>
    <div id="mainTabs">
      <div class="tabs" id="viewTabs">
        <button class="tab" data-view="source">原画</button>
        <button class="tab" data-view="old">旧 54×54</button>
        <button class="tab on" data-view="current">当前精修</button>
      </div>
      <div class="stage" id="stageTabs">
        <div class="cap" id="capTabs"></div>
        <div id="panelTabs"></div>
      </div>
    </div>
    <div id="mainSide" class="side" hidden></div>
  </div>
  <div class="foot" id="foot"></div>
</div>
<div class="modal" id="modal">
  <div class="modal-box">
    <div class="modal-head">
      <h2 id="modalTitle">局部放大</h2>
      <div style="display:flex;gap:6px;flex-wrap:wrap">
        <button id="btnCropFace">脸/重点局部</button>
        <button id="btnCropFull">全幅对照</button>
        <button id="btnClose">关闭</button>
      </div>
    </div>
    <div class="small" id="modalSub" style="margin-bottom:6px"></div>
    <div class="zoom-panels" id="zoomPanels"></div>
  </div>
</div>
<div id="debugMetrics"></div>
<script>
{material_js}
</script>
<script>
{material_beta_js}
</script>
<script>
window.PREVIEW_DATA = {payload_json};
</script>
<script>
(function(){{
  'use strict';
  var DATA = window.PREVIEW_DATA;
  var ITEMS = DATA.items;
  var state = {{id: 9, mode: 'tabs', view: 'current', filter: 'all', zoom: false, crop: 'face'}};
  var $ = function(id){{ return document.getElementById(id); }};
  var params = new URLSearchParams(location.search || '');
  if (params.get('id')) {{ var p = parseInt(params.get('id'),10); if (p>=1 && p<=50) state.id = p; }}
  if (params.get('mode') === 'side') state.mode = 'side';
  if (params.get('view')) state.view = params.get('view');
  if (params.get('zoom') === '1') state.zoom = true;
  if (params.get('crop') === 'full') state.crop = 'full';
  if (params.get('filter')) state.filter = params.get('filter');

  function byId(id){{ for (var i=0;i<ITEMS.length;i++) if (ITEMS[i].sourceId===id) return ITEMS[i]; return ITEMS[0]; }}
  function filtered(){{
    if (state.filter==='pending') return ITEMS.filter(function(x){{return x.pending;}});
    if (state.filter==='nc') return ITEMS.filter(function(x){{return !x.commercial;}});
    return ITEMS;
  }}
  function hexShort(h){{ return h ? h.slice(0,12)+'…' : '-'; }}
  function el(tag, cls, text){{ var e=document.createElement(tag); if(cls) e.className=cls; if(text!==undefined) e.textContent=text; return e; }}
  function thumbCrop(img, box, size, canvas){{
    var n = img.naturalWidth || 1;
    var sx = box[0]*n/1254, sy = box[1]*n/1254, sw = box[2]*n/1254, sh = box[3]*n/1254;
    var dpr = Math.min(2, window.devicePixelRatio || 1);
    canvas.width = Math.round(size*dpr); canvas.height = Math.round(size*dpr);
    canvas.style.width = size+'px'; canvas.style.height = size+'px';
    var c = canvas.getContext('2d');
    c.setTransform(dpr,0,0,dpr,0,0);
    c.fillStyle = '#f4f0e7'; c.fillRect(0,0,size,size);
    c.imageSmoothingEnabled = true;
    c.drawImage(img, sx, sy, sw, sh, 0, 0, size, size);
  }}
  function drawBalanced(canvas, level, widthCss, crop){{
    var cols = crop ? crop[2] : level.cols;
    var cell = widthCss / cols;
    var dpr = Math.min(2, window.devicePixelRatio || 1);
    var info = window.FidelityMaterialBeta.draw(canvas, level, 'balanced', {{crop: crop || [0,0,level.cols,level.rows], cellCss: cell, dpr: dpr}});
    canvas.style.width = (crop ? crop[2] : level.cols) * cell + 'px';
    canvas.style.height = (crop ? crop[3] : level.rows) * cell + 'px';
    canvas.style.maxWidth = '100%';
    return info;
  }}
  function boxCrop(item, box){{
    var n = item.current.cols, s = n / 1254;
    var x0 = Math.max(0, Math.floor(box[0]*s)), y0 = Math.max(0, Math.floor(box[1]*s));
    var x1 = Math.min(n, Math.ceil((box[0]+box[2])*s)), y1 = Math.min(n, Math.ceil((box[1]+box[3])*s));
    return [x0, y0, Math.max(1, x1-x0), Math.max(1, y1-y0)];
  }}
  function oldBoxCrop(item, box){{
    var n = item.old54.cols, s = n / 1254;
    var x0 = Math.max(0, Math.floor(box[0]*s)), y0 = Math.max(0, Math.floor(box[1]*s));
    var x1 = Math.min(n, Math.ceil((box[0]+box[2])*s)), y1 = Math.min(n, Math.ceil((box[1]+box[3])*s));
    return [x0, y0, Math.max(1, x1-x0), Math.max(1, y1-y0)];
  }}
  function stageWidth(){{
    var card = document.getElementById('itemCard');
    var cw = card ? card.clientWidth : (window.innerWidth - 24);
    return Math.max(150, Math.min(Math.floor(cw - 40), 540));
  }}
  function renderHeader(){{
    $('bAccepted').textContent = '已接受 '+DATA.acceptedCount+'/'+DATA.count;
    $('bPending').textContent = DATA.pendingCount ? ('待复核 '+DATA.pendingCount+'（'+DATA.pendingIds.map(function(n){{return String(n).padStart(2,'0');}}).join('/')+'）') : '待复核 0 · 全部已接受';
    $('bNc').textContent = '非商业 '+DATA.nonCommercialIds.length+' 张';
    $('topNotice').className = 'notice' + (DATA.pendingCount ? ' pending' : '');
    var pendingText = DATA.pendingCount ? (DATA.pendingCount+' 张待复核（'+DATA.pendingIds.map(function(n){{return String(n).padStart(2,'0');}}).join(', ')+'）不标为通过') : (DATA.count+'/'+DATA.count+' 已接受（无待复核项）');
    $('topNotice').innerHTML = '本页展示<strong>完整作品 100% 完成态</strong>（所有有效格均已拼豆，含真实 balanced 材质），与游戏<strong>新开局默认 35% 有效格预填 / 65% 待拼</strong>不同。当前 '+DATA.acceptedCount+'/50 已接受，'+pendingText+'；最终验收以 integrated/face-review.json 为准。';
    $('foot').innerHTML = '交付附件 · 不写入正式小工具 ZIP · 数据绑定 SHA256 <code>'+DATA.inputBindingSha256.slice(0,16)+'…</code> · 旧54=冻结 reviewed-quantized.json + 历史 artwork/ip50-levels/retouch.json（按历史 matrixSha256 校验后仅应用 54×54，不跨尺寸复用） · 原画仅嵌入缩略图 dataURI，原 PNG 未改 · 材质复用 material.js + material-beta.js 的 balanced 参数（与游戏一致） · 点击任意图或“局部放大”查看同裁切局部/全幅。';
  }}
  function populateSelect(){{
    var sel = $('selItem'); sel.innerHTML='';
    filtered().forEach(function(it){{
      var o=document.createElement('option'); o.value=String(it.sourceId);
      o.textContent = String(it.sourceId).padStart(2,'0')+' · '+it.title+' · '+it.cols+'×'+it.rows+' · '+(it.accepted?'已接受':'待复核')+(!it.commercial?' · 非商业':'');
      if (it.sourceId===state.id) o.selected=true;
      sel.appendChild(o);
    }});
    if (!filtered().some(function(x){{return x.sourceId===state.id;}})) {{
      var list=filtered(); if(list.length) state.id=list[0].sourceId;
    }}
  }}
  function renderItem(){{
    var it = byId(state.id);
    $('itemTitle').textContent = String(it.sourceId).padStart(2,'0')+' · '+it.title;
    var meta = $('itemMeta'); meta.innerHTML='';
    meta.appendChild(el('span','badge '+(it.accepted?'b-ok':'b-warn'), it.accepted?'已接受':'待复核（未通过）'));
    if(!it.commercial) meta.appendChild(el('span','badge b-nc','非商业 · 仅同人展示'));
    meta.appendChild(el('span','badge b-info', it.cols+'×'+it.rows+' · 实际 '+it.usedColors+' 色'));
    meta.appendChild(el('span','small','实际行列 '+it.rows+' 行 × '+it.cols+' 列 · 调色板 '+it.paletteSize+' 色 / 使用 '+it.usedColors+' 色 · 补丁 '+it.retouchCount+' 格'));
    var det=$('itemDetail'); det.innerHTML='';
    function add(k,v){{ det.appendChild(el('span',null,k)); var c=document.createElement('code'); c.textContent=v; det.appendChild(c); }}
    add('sourceHash', it.sourceHash || '-');
    add('baseMatrixSha256', it.baseMatrixSha256);
    add('finalMatrixSha256', it.finalMatrixSha256);
    add('old54BaseMatrixSha256', it.old54BaseMatrixSha256);
    add('old54FinalMatrixSha256', it.old54FinalMatrixSha256);
    add('old54RetouchCount', String(it.old54RetouchCount)+' 格（仅应用于冻结 54×54，历史 retouch 绑定哈希校验；不跨尺寸复用）');
    add('faceBounds', it.faceBounds ? JSON.stringify(it.faceBounds)+' ('+it.faceBoundsSpace+')' : '无焦点脸/未标注');
    add('resolutionReason', it.resolutionReason || '-');
    add('highresStatus', it.highresStatus || '-');
    add('inputBinding', DATA.inputBindingSha256);
    // strip 3-up
    var strip=$('strip'); strip.innerHTML='';
    var cardEl = document.getElementById('itemCard');
    var cw0 = cardEl ? cardEl.clientWidth : (window.innerWidth - 24);
    var miniW = Math.max(72, Math.floor((Math.min(cw0, 1180) - 36 - 12) / 3));
    function makeMini(label, kind){{
      var b=el('button','mini'); b.type='button'; b.setAttribute('aria-label',label+'，点击局部放大');
      var lab=el('div','lab',label); b.appendChild(lab);
      var node;
      if(kind==='source'){{ node=document.createElement('img'); node.src=it.sourceThumb; node.alt=label; node.loading='eager'; }}
      else {{ node=document.createElement('canvas'); }}
      b.appendChild(node);
      b.addEventListener('click', function(){{ openZoom(kind); }});
      strip.appendChild(b);
      if(kind==='old'){{ requestAnimationFrame(function(){{ drawBalanced(node, it.old54, miniW, null); }}); }}
      if(kind==='current'){{ requestAnimationFrame(function(){{ drawBalanced(node, it.current, miniW, null); }}); }}
    }}
    makeMini('原画 1254×1254','source');
    makeMini('旧54 '+it.old54.cols+'×'+it.old54.rows+(it.old54RetouchCount?'·补'+it.old54RetouchCount+'格':''),'old');
    makeMini('当前精修 '+it.cols+'×'+it.rows,'current');
    // tabs view
    document.querySelectorAll('#viewTabs .tab').forEach(function(t){{ t.classList.toggle('on', t.getAttribute('data-view')===state.view); }});
    $('mainTabs').hidden = state.mode!=='tabs';
    $('mainSide').hidden = state.mode!=='side';
    document.querySelectorAll('#modeTabs .tab').forEach(function(t){{ t.classList.toggle('on', t.getAttribute('data-mode')===state.mode); }});
    var w = stageWidth();
    if(state.mode==='tabs'){{
      var panel=$('panelTabs'); panel.innerHTML='';
      var cap=$('capTabs');
      if(state.view==='source'){{
        cap.textContent='原画（同裁切，同显示宽度 '+w+'px，仅缩略图 dataURI）';
        var img=document.createElement('img'); img.src=it.sourceThumb; img.alt='原画'; img.addEventListener('click',function(){{openZoom('source');}}); panel.appendChild(img);
      }} else if(state.view==='old'){{
        cap.textContent='旧 54×54 · '+it.old54.cols+'×'+it.old54.rows+' · 历史游戏版（冻结 reviewed-quantized + 历史 retouch '+it.old54RetouchCount+' 格） · balanced 材质';
        var cv=document.createElement('canvas'); cv.addEventListener('click',function(){{openZoom('old');}}); panel.appendChild(cv);
        requestAnimationFrame(function(){{ drawBalanced(cv, it.old54, w, null); }});
      }} else {{
        cap.textContent='当前精修 '+it.cols+'×'+it.rows+' · 实际 '+it.usedColors+' 色 · 完整作品 100% · balanced 材质（同显示宽度 '+w+'px）';
        var cv2=document.createElement('canvas'); cv2.addEventListener('click',function(){{openZoom('current');}}); panel.appendChild(cv2);
        requestAnimationFrame(function(){{ drawBalanced(cv2, it.current, w, null); }});
      }}
    }} else {{
      var side=$('mainSide'); side.innerHTML='';
      [['source','原画（同裁切，同显示宽度 '+w+'px）'],['old','旧 54×54 · 历史游戏版（历史 retouch '+it.old54RetouchCount+' 格） · balanced 材质'],['current','当前精修 '+it.cols+'×'+it.rows+' · 完整 100% · balanced 材质']].forEach(function(pair){{
        var kind=pair[0], label=pair[1];
        var box=el('div','stage'); var cap=el('div','cap',label); box.appendChild(cap);
        var node;
        if(kind==='source'){{ node=document.createElement('img'); node.src=it.sourceThumb; node.alt='原画'; node.addEventListener('click',function(){{openZoom('source');}}); }}
        else {{ node=document.createElement('canvas'); node.addEventListener('click',function(){{openZoom(kind);}}); }}
        box.appendChild(node); side.appendChild(box);
        if(kind==='old') requestAnimationFrame(function(){{ drawBalanced(node, it.old54, w, null); }});
        if(kind==='current') requestAnimationFrame(function(){{ drawBalanced(node, it.current, w, null); }});
      }});
    }}
    $('selItem').value = String(it.sourceId);
    document.title = '拼豆乐园 · ' + String(it.sourceId).padStart(2,'0') + ' ' + it.title + ' · 交付预览';
    updateDebug();
  }}
  var zoomItem = null;
  function openZoom(prefer){{
    var it = byId(state.id); zoomItem = it;
    state.zoom = true;
    $('modalTitle').textContent = String(it.sourceId).padStart(2,'0')+' · '+it.title+' · 局部放大';
    $('modal').classList.add('on');
    renderZoom(prefer || 'current');
    updateDebug();
  }}
  function closeZoom(){{ state.zoom=false; $('modal').classList.remove('on'); updateDebug(); }}
  function renderZoom(prefer){{
    var it = zoomItem || byId(state.id);
    var box = state.crop==='full' ? [0,0,1254,1254] : (it.faceBounds || [int54(14),int54(10),int54(26),int54(26)]);
    var panelW = Math.max(180, Math.min(480, Math.floor(window.innerWidth - 56)));
    $('modalSub').textContent = (state.crop==='full'?'全幅 1254×1254':'脸/重点局部 '+JSON.stringify(box)+'（source_pixels）') + ' · 同裁切同显示宽度 '+panelW+'px · balanced 真实材质';
    var wrap=$('zoomPanels'); wrap.innerHTML='';
    var srcImg = new Image(); srcImg.src = it.sourceThumb;
    var panels=[
      ['source','原画（缩略图真实裁切）'],
      ['old','旧 54×54 · balanced'],
      ['current','当前精修 '+it.cols+'×'+it.rows+' · balanced']
    ];
    panels.forEach(function(pair){{
      var kind=pair[0];
      var p=el('div','zoom-panel'); p.appendChild(el('div','cap',pair[1]));
      var cv=document.createElement('canvas'); p.appendChild(cv); wrap.appendChild(p);
      if(kind==='source'){{
        var draw=function(){{ try{{ thumbCrop(srcImg, box, panelW, cv); }}catch(e){{}} }};
        if(srcImg.complete && srcImg.naturalWidth) draw();
        else {{ srcImg.onload=draw; if(srcImg.decode) srcImg.decode().then(draw).catch(function(){{}}); setTimeout(draw, 120); }}
      }} else if(kind==='old'){{
        var c = oldBoxCrop(it, box);
        requestAnimationFrame(function(){{ drawBalanced(cv, it.old54, panelW, c); }});
      }} else {{
        var c2 = boxCrop(it, box);
        requestAnimationFrame(function(){{ drawBalanced(cv, it.current, panelW, c2); }});
      }}
    }});
  }}
  function int54(v){{ return Math.round(v*1254/54); }}
  function updateDebug(){{
    var de=document.getElementById('debugMetrics');
    if(de) de.textContent = 'innerWidth='+window.innerWidth+' scrollWidth='+document.documentElement.scrollWidth+' bodyScrollWidth='+document.body.scrollWidth+' id='+state.id+' mode='+state.mode+' zoom='+(state.zoom?'1':'0');
  }}
  function setFilter(f){{
    state.filter=f;
    document.querySelectorAll('.pill').forEach(function(b){{ b.classList.remove('on'); }});
    if(f==='all') $('fAll').classList.add('on'); if(f==='pending') $('fPending').classList.add('on'); if(f==='nc') $('fNc').classList.add('on');
    populateSelect();
    var list=filtered(); if(!list.some(function(x){{return x.sourceId===state.id;}}) && list.length) state.id=list[0].sourceId;
    renderItem();
  }}
  function step(delta){{
    var list=filtered(); if(!list.length) return;
    var idx=0; for(var i=0;i<list.length;i++) if(list[i].sourceId===state.id) idx=i;
    idx=(idx+delta+list.length)%list.length; state.id=list[idx].sourceId; renderItem();
  }}
  $('btnPrev').addEventListener('click',function(){{step(-1);}});
  $('btnNext').addEventListener('click',function(){{step(1);}});
  $('selItem').addEventListener('change',function(e){{state.id=parseInt(e.target.value,10); renderItem();}});
  $('fAll').addEventListener('click',function(){{setFilter('all');}});
  $('fPending').addEventListener('click',function(){{setFilter('pending');}});
  $('fNc').addEventListener('click',function(){{setFilter('nc');}});
  document.querySelectorAll('#modeTabs .tab').forEach(function(t){{ t.addEventListener('click',function(){{state.mode=t.getAttribute('data-mode'); renderItem();}}); }});
  document.querySelectorAll('#viewTabs .tab').forEach(function(t){{ t.addEventListener('click',function(){{state.view=t.getAttribute('data-view'); renderItem();}}); }});
  $('btnZoom').addEventListener('click',function(){{openZoom(state.view);}});
  $('btnClose').addEventListener('click',closeZoom);
  $('btnCropFace').addEventListener('click',function(){{state.crop='face'; renderZoom();}});
  $('btnCropFull').addEventListener('click',function(){{state.crop='full'; renderZoom();}});
  $('modal').addEventListener('click',function(e){{ if(e.target===$('modal')) closeZoom(); }});
  window.addEventListener('keydown',function(e){{ if(e.key==='Escape' && state.zoom) closeZoom(); else if(!state.zoom && e.key==='ArrowLeft') step(-1); else if(!state.zoom && e.key==='ArrowRight') step(1); }});
  window.addEventListener('resize',function(){{ renderItem(); if(state.zoom) renderZoom(); updateDebug(); }});
  renderHeader(); populateSelect(); setFilter(state.filter); if(state.zoom) openZoom(state.view); else renderItem();
}})();
</script>
</body>
</html>
"""
    out_html = args.output or OUT_HTML
    out_html.parent.mkdir(parents=True, exist_ok=True)
    tmp = out_html.with_name(out_html.name + ".writing")
    tmp.write_text(html, encoding="utf-8")
    tmp.replace(out_html)
    print(f"wrote {out_html} ({out_html.stat().st_size} bytes)")
    print(json.dumps({
        "inputBindingSha256": payload["inputBindingSha256"],
        "inputHashes": input_hashes,
        "acceptedCount": payload["acceptedCount"],
        "pendingCount": payload["pendingCount"],
        "pendingIds": payload["pendingIds"],
        "warnings": warnings,
        "outputSha256": sha256_file(out_html),
    }, ensure_ascii=False, indent=2))

    if args.screenshots:
        if args.output is not None and args.output.resolve() != OUT_HTML.resolve():
            raise SystemExit("--screenshots requires the default output path")
        capture_screenshots(payload, input_hashes)


def find_chrome():
    candidates = [
        os.environ.get("CHROME_PATH", ""),
        r"C:\Program Files\Google\Chrome\Application\chrome.exe",
        r"C:\Program Files (x86)\Google\Chrome\Application\chrome.exe",
        r"C:\Program Files (x86)\Microsoft\Edge\Application\msedge.exe",
    ]
    for c in candidates:
        if c and Path(c).is_file():
            return c
    raise SystemExit("No local Chrome/Edge found for screenshots")


def chrome_version(chrome):
    try:
        out = subprocess.check_output([chrome, "--version"], text=True, timeout=20)
        return out.strip()
    except Exception:
        return "unknown"


def capture_screenshots(payload, input_hashes):
    chrome = find_chrome()
    SHOT_DIR.mkdir(parents=True, exist_ok=True)
    helper = TOOLS_DIR / "capture_highres_preview.cjs"
    env = dict(os.environ)
    env["CHROME_PATH"] = chrome
    r = subprocess.run(["node", str(helper)], capture_output=True, text=True, timeout=240, env=env)
    if r.returncode != 0:
        raise SystemExit("screenshot helper failed: " + (r.stderr or r.stdout)[-2000:])
    data = json.loads(r.stdout)
    results = data["results"]
    checks = data["checks"]
    readme = ["# 交付预览阶段对照截图", "",
              "- 生成命令：`python tools/build_highres_review_preview.py --screenshots`",
              f"- 预览文件：`artwork/ip50-highres/release-preview.html`（sha256 `{sha256_file(OUT_HTML)}`）",
              f"- 输入绑定：`{payload['inputBindingSha256']}`（逐文件 SHA 见下）",
              f"- 实际环境：本地 Windows，Chrome headless CDP `--headless=new`，`{chrome_version(chrome)}`；通过 DevTools `Emulation.setDeviceMetricsOverride` 设置真实 CSS 视口 390×844（DPR=1，mobile=true），非真机/非创服模拟器；截图仅代表本地桌面浏览器 headless 渲染，不声明手机或真机验收通过。",
              (f"- 数据状态：已接受 {payload['acceptedCount']}/{payload['count']}，待复核 {payload['pendingCount']} 张（{payload['pendingIds']}）；待复核项在页面中标“待复核（未通过）”，不造 {payload['count']}/{payload['count']} 通过。" if payload['pendingCount'] else f"- 数据状态：已接受 {payload['acceptedCount']}/{payload['count']}，待复核 0（全部已接受，pending=[]）；页面显示 {payload['count']}/{payload['count']} 已接受，旧54按历史 retouch 21 格补丁公平对照。"), "",
              "## 截图", "",
              "| 文件 | 内容 | 视口 |", "| --- | --- | --- |"]
    for r in results:
        readme.append(f"| `{r['file']}` | {r['name']} (`{r['url']}`) | 390×844 |")
    readme += ["", "## 320/390 无横向溢出检查（CDP 实测 innerWidth / scrollWidth）", ""]
    for c in checks:
        ok = "PASS" if c["docSW"] <= c["inner"] and c["bodySW"] <= c["inner"] else "FAIL"
        readme.append(f"- [{ok}] {c['viewport']} id={c['sid']} mode={c['mode']} zoom={c['zoom']}: inner={c['inner']} docScrollWidth={c['docSW']} bodyScrollWidth={c['bodySW']}")
    readme += ["", "## 输入文件 SHA256", "", "```json", json.dumps(input_hashes, ensure_ascii=False, indent=2), "```", ""]
    (SHOT_DIR / "README.md").write_text("\n".join(readme) + "\n", encoding="utf-8")
    # remove temporary cdp result json if present
    try:
        (SHOT_DIR / "_cdp-result.json").unlink()
    except FileNotFoundError:
        pass
    print(f"screenshots + README written to {SHOT_DIR}")


if __name__ == "__main__":
    main()
