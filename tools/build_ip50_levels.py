"""Assemble reviewed IP50 bead matrices into the game's classic data script.

Supports both:
  * high-resolution matrices (artwork/ip50-highres/quantized.json): dynamic
    rows/cols, per-image palettes up to 62 ASCII alnum keys, source-pixel
    faceBounds, default fillRatio 0.65 (35% pre-filled), retouch bound by
    exact matrixSha256 (+ optional cols/rows) so old 54 patches never apply.
  * legacy 54x54 matrices (artwork/ip50-levels/reviewed-quantized.json):
    rebuilt unchanged with the historical fillRatio formula.
"""

import argparse
import hashlib
import json
import re
from pathlib import Path


ROOT = Path(__file__).resolve().parents[1]
WORK = ROOT / "artwork" / "ip50-levels"
HIGHRES = ROOT / "artwork" / "ip50-highres"
ART = ROOT / "artwork" / "ip50"
SIZE = 54
COUNT = 50
MAX_PALETTE = 62
PALETTE_KEY = re.compile(r"[A-Za-z0-9]")
HEX = re.compile(r"#[\da-fA-F]{6}", re.ASCII)
DEFAULT_HIGHRES_FILL = 0.65


def read_json(path):
    return json.loads(path.read_text(encoding="utf-8-sig"))


def index_by_id(rows, key):
    indexed = {}
    for row in rows:
        number = row[key]
        if type(number) is not int or not 1 <= number <= COUNT or number in indexed:
            raise ValueError(f"Invalid or duplicate {key}: {number!r}")
        indexed[number] = row
    return indexed


def matrix_digest(pattern, palette):
    payload = json.dumps(
        {"pattern": pattern, "palette": palette},
        ensure_ascii=False,
        sort_keys=True,
        separators=(",", ":"),
    )
    return hashlib.sha256(payload.encode("utf-8")).hexdigest()


def assemble(quantized, retouch, manifest, credits=(), fill_ratio=DEFAULT_HIGHRES_FILL):
    sources = index_by_id(manifest["items"], "id")
    matrices = index_by_id(quantized, "sourceId")
    revisions = index_by_id(retouch, "sourceId")
    attributions = index_by_id(credits, "sourceId")
    expected = set(range(1, COUNT + 1))
    if set(sources) != expected or set(matrices) != expected:
        raise ValueError("The manifest and quantized data must both contain IDs 1–50")
    levels = []
    for number in sorted(expected):
        source = sources[number]
        item = matrices[number]
        highres = ("cols" in item) or ("rows" in item)
        if highres:
            cols = item.get("cols")
            rows = item.get("rows")
            if type(cols) is not int or type(rows) is not int or cols < 2 or rows < 2:
                raise ValueError(f"{number:02d}: invalid cols/rows {cols!r}/{rows!r}")
        else:
            cols = rows = SIZE
        pattern = item["pattern"]
        if (not isinstance(pattern, list) or len(pattern) != rows or
                any(type(row) is not str or len(row) != cols for row in pattern)):
            raise ValueError(f"{number:02d}: expected a {rows}×{cols} matrix")
        palette = item["palette"]
        for key, chip in palette.items():
            if not isinstance(key, str) or not PALETTE_KEY.fullmatch(key):
                raise ValueError(f"{number:02d}: invalid palette entry {key!r}")
            if not isinstance(chip, dict) or not HEX.fullmatch(str(chip.get("hex", ""))):
                raise ValueError(f"{number:02d}: invalid hex for {key}")
            if not str(chip.get("name", "")).strip():
                raise ValueError(f"{number:02d}: missing color name for {key}")

        revision = revisions.get(number, {})
        expected_hash = revision.get("matrixSha256")
        if expected_hash and expected_hash != matrix_digest(pattern, palette):
            raise ValueError(f"{number:02d}: retouch was reviewed against a different matrix or palette")
        if highres and revision:
            if revision.get("cols") is not None and revision.get("cols") != cols:
                raise ValueError(f"{number:02d}: retouch cols {revision.get('cols')!r} != matrix cols {cols}")
            if revision.get("rows") is not None and revision.get("rows") != rows:
                raise ValueError(f"{number:02d}: retouch rows {revision.get('rows')!r} != matrix rows {rows}")
            if revision.get("edits") and not expected_hash:
                raise ValueError(f"{number:02d}: high-res retouch requires matrixSha256")
        board = [list(row) for row in pattern]
        touched = set()
        for edit in revision.get("edits", []):
            if len(edit) != 3:
                raise ValueError(f"{number:02d}: invalid retouch edit {edit!r}")
            y, x, color = edit
            if (type(y) is not int or type(x) is not int or not 0 <= y < rows
                    or not 0 <= x < cols or (y, x) in touched):
                raise ValueError(f"{number:02d}: invalid or duplicate retouch cell {(y, x)}")
            if color != "." and color not in palette:
                raise ValueError(f"{number:02d}: retouch introduces an unknown color {color!r}")
            touched.add((y, x))
            board[y][x] = color
        pattern = ["".join(row) for row in board]
        cells = "".join(pattern)
        used = set(cells) - {"."}
        if not 2 <= len(used) <= MAX_PALETTE or not used <= palette.keys():
            raise ValueError(f"{number:02d}: invalid final palette {sorted(used)}")
        total = len(cells) - cells.count(".")
        if total < 24:
            raise ValueError(f"{number:02d}: only {total} playable cells")

        if highres:
            fr = round(float(fill_ratio), 5)
            if not 0.60 <= fr <= 0.70:
                raise ValueError(f"fillRatio must be in 0.60–0.70 (prefill 30%–40%), got {fr}")
            fill_value = fr
        else:
            # legacy 54 formula kept for rebuilding the old baseline unchanged
            fill_value = round(min(0.28, max(0.10, 280 / total)), 5)

        level = {
            "id": f"ip50-{number:02d}",
            "num": 14 + number,
            "name": source["title"],
            "tier": "简单" if len(used) <= 9 else "普通",
            "fillRatio": fill_value,
            "palette": {key: chip for key, chip in palette.items() if key in used},
            "pattern": pattern,
            "commercial": source.get("commercial") is True,
            "sourceId": number,
        }
        if highres:
            level["cols"] = cols
            level["rows"] = rows
            level["prefillRatio"] = round(1.0 - fill_value, 5)
            if "resolutionReason" in item:
                level["resolutionReason"] = item["resolutionReason"]
            if "sourceHash" in item:
                level["sourceHash"] = item["sourceHash"]
            if "faceBounds" in item:
                level["faceBounds"] = item["faceBounds"]
            level["faceBoundsSpace"] = item.get("faceBoundsSpace", "source_pixels")
        if number in attributions:
            credit = attributions[number]
            fields = ("author", "license", "url", "sourceUrl", "modified")
            if any(not isinstance(credit.get(field), str) or not credit[field].strip()
                   for field in fields):
                raise ValueError(f"{number:02d}: incomplete credit")
            if any(not credit[field].startswith("https://") for field in ("url", "sourceUrl")):
                raise ValueError(f"{number:02d}: credit requires HTTPS source and license links")
            level["credit"] = {field: credit[field] for field in fields}
        levels.append(level)
    return levels


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--profile", choices=["highres", "legacy"], default="highres")
    parser.add_argument("--quantized", type=Path, default=None)
    parser.add_argument("--review", type=Path, default=None)
    parser.add_argument("--retouch", type=Path, default=None)
    parser.add_argument("--credits", type=Path, default=None)
    parser.add_argument("--fill-ratio", type=float, default=DEFAULT_HIGHRES_FILL,
                        help="unfilled ratio for high-res levels (0.60–0.70; default 0.65 = 35%% prefill)")
    parser.add_argument("--output", type=Path, default=ROOT / "assets" / "js" / "ip50-levels.js")
    parser.add_argument("--commercial-only", action="store_true")
    parser.add_argument("--include-noncommercial", action="store_true")
    parser.add_argument("--development-candidate", type=Path, default=None,
                        help="write an explicitly DEVELOPMENT_UNREVIEWED test bundle (never assets/dist; formal build remains gated)")
    args = parser.parse_args()

    if args.profile == "highres":
        base = HIGHRES
    else:
        base = WORK
    quantized_path = args.quantized or (base / ("quantized.json" if args.profile == "highres" else "reviewed-quantized.json"))
    review_path = args.review or (base / "face-review.json")
    retouch_path = args.retouch or (base / "retouch.json")
    credits_path = args.credits or (base / "credits.json")

    manifest = read_json(ROOT / "artwork" / "ip50" / "manifest.json")
    quantized = read_json(quantized_path)

    if args.development_candidate is not None:
        if args.profile != "highres":
            raise SystemExit("--development-candidate is only valid for --profile highres")
        dev_path = args.development_candidate.resolve()
        for forbidden in ((ROOT / "assets").resolve(), (ROOT / "dist").resolve()):
            try:
                dev_path.relative_to(forbidden)
            except ValueError:
                continue
            raise SystemExit(f"refusing to write development candidate inside {forbidden}")
        levels = assemble(
            quantized,
            read_json(retouch_path) if retouch_path.is_file() else [],
            manifest,
            read_json(credits_path) if credits_path.is_file() else (),
            fill_ratio=args.fill_ratio,
        )
        text = json.dumps(levels, ensure_ascii=False, separators=(",", ":"))
        dev_path.parent.mkdir(parents=True, exist_ok=True)
        tmp = dev_path.with_name(dev_path.name + ".writing")
        tmp.write_text(
            "/* DEVELOPMENT_UNREVIEWED — assembled from real artwork/ip50-highres/quantized.json, "
            "credits.json and current retouch.json at fillRatio=" + str(round(float(args.fill_ratio), 5)) +
            "; NOT visually accepted/reviewed; for developer-2 variable-size integration testing only; "
            "do not ship. Formal build requires face-review accepted===true and matching matrixSha256. */\n"
            "window.PLIP50_LEVELS = " + text + ";\n",
            encoding="utf-8",
        )
        tmp.replace(dev_path)
        print(f"{len(levels)} DEVELOPMENT_UNREVIEWED levels written to {dev_path}")
        return

    review_by_id = index_by_id(read_json(review_path)["items"], "sourceId")
    retouch_rows = read_json(retouch_path) if retouch_path.is_file() else []
    if args.profile == "highres":
        # Canonical high-res review fields live in items[].highresReview
        # (finalMatrixReview is accepted only as a compatibility fallback).
        hr_manifest_path = HIGHRES / "manifest.json"
        if not hr_manifest_path.is_file():
            raise ValueError(f"missing high-res manifest: {hr_manifest_path}")
        hr_manifest = read_json(hr_manifest_path)
        hr_manifest_by = index_by_id(hr_manifest["items"], "sourceId")
        retouch_by = index_by_id(retouch_rows, "sourceId")
        src_manifest_by = index_by_id(manifest["items"], "id")
        not_accepted = []
        for entry in quantized:
            number = entry["sourceId"]
            cols, rows = entry.get("cols"), entry.get("rows")
            if type(cols) is not int or type(rows) is not int or cols != rows or cols not in (108, 144):
                raise ValueError(f"{number:02d}: high-res cols/rows must be equal and in {{108,144}}, got {cols!r}/{rows!r}")
            if not isinstance(entry.get("resolutionReason"), str) or not entry["resolutionReason"].strip():
                raise ValueError(f"{number:02d}: missing resolutionReason")
            if not isinstance(entry.get("sourceHash"), str) or not entry["sourceHash"].strip():
                raise ValueError(f"{number:02d}: missing sourceHash")
            actual_source = ART / f"{number:02d}.png"
            actual_hash = hashlib.sha256(actual_source.read_bytes()).hexdigest()
            src_hash = src_manifest_by[number].get("sha256")
            if entry["sourceHash"] != src_hash or actual_hash != src_hash:
                raise ValueError(f"{number:02d}: sourceHash mismatch (quantized/manifest/actual original)")
            hmi = hr_manifest_by.get(number)
            if hmi is None:
                raise ValueError(f"{number:02d}: missing high-res manifest item")
            if (hmi.get("sourceHash") != entry["sourceHash"] or
                    hmi.get("cols") != cols or hmi.get("rows") != rows or
                    hmi.get("matrixSha256") != matrix_digest(entry["pattern"], entry["palette"]) or
                    not isinstance(hmi.get("resolutionReason"), str) or not hmi["resolutionReason"].strip()):
                raise ValueError(f"{number:02d}: high-res manifest does not match quantized data")
            review = review_by_id.get(number, {})
            hr = review.get("highresReview") or review.get("finalMatrixReview") or {}
            base_digest = matrix_digest(entry["pattern"], entry["palette"])
            if hr.get("matrixSha256") != base_digest:
                raise ValueError(f"{number:02d}: matrix and palette do not match the visual review")
            if hr.get("sourceHash") != entry["sourceHash"]:
                raise ValueError(f"{number:02d}: review sourceHash does not match quantized/manifest")
            if hr.get("cols") != cols or hr.get("rows") != rows or hr.get("cols") not in (108, 144) or hr.get("rows") not in (108, 144):
                raise ValueError(f"{number:02d}: review cols/rows do not match matrix")
            if "sourceCrop" in hr and hr["sourceCrop"] != [0, 0, 1254, 1254]:
                raise ValueError(f"{number:02d}: review sourceCrop {hr.get('sourceCrop')!r} is not the full original frame")
            if "sourceFaceBounds" in hr and hr["sourceFaceBounds"] != entry.get("faceBounds"):
                raise ValueError(f"{number:02d}: review sourceFaceBounds does not match quantized faceBounds")
            if review.get("accepted") is not True:
                not_accepted.append(number)
            # compute retouch-applied matrix hash for patch binding
            revision = retouch_by.get(number, {})
            if revision:
                if revision.get("cols") is not None and revision.get("cols") != cols:
                    raise ValueError(f"{number:02d}: retouch cols {revision.get('cols')!r} != matrix cols {cols}")
                if revision.get("rows") is not None and revision.get("rows") != rows:
                    raise ValueError(f"{number:02d}: retouch rows {revision.get('rows')!r} != matrix rows {rows}")
                if revision.get("matrixSha256") and revision["matrixSha256"] != base_digest:
                    raise ValueError(f"{number:02d}: retouch was reviewed against a different matrix or palette")
            board = [list(row) for row in entry["pattern"]]
            touched = set()
            for edit in revision.get("edits", []):
                if len(edit) != 3:
                    raise ValueError(f"{number:02d}: invalid retouch edit {edit!r}")
                y, x, color = edit
                if (type(y) is not int or type(x) is not int or not 0 <= y < rows or
                        not 0 <= x < cols or (y, x) in touched):
                    raise ValueError(f"{number:02d}: invalid or duplicate retouch cell {(y, x)}")
                if color != "." and color not in entry["palette"]:
                    raise ValueError(f"{number:02d}: retouch introduces an unknown color {color!r}")
                touched.add((y, x))
                board[y][x] = color
            applied_digest = matrix_digest(["".join(r) for r in board], entry["palette"])
            has_edits = bool(revision.get("edits"))
            final_digest = hr.get("finalMatrixSha256")
            if has_edits and not final_digest:
                raise ValueError(f"{number:02d}: retouch exists but review highresReview.finalMatrixSha256 is missing")
            if final_digest is not None and final_digest != applied_digest:
                raise ValueError(f"{number:02d}: review finalMatrixSha256 does not match retouch-applied matrix")
        if not_accepted:
            raise ValueError(
                "High-res visual review not accepted for levels: "
                + ", ".join(f"{n:02d}" for n in not_accepted)
                + " (each item must have accepted===true with matching matrixSha256)")
    else:
        for entry in quantized:
            number = entry["sourceId"]
            verified = review_by_id.get(number, {}).get("finalMatrixReview", {}).get("matrixSha256")
            if verified != matrix_digest(entry["pattern"], entry["palette"]):
                raise ValueError(f"{number:02d}: matrix and palette do not match the visual review")
    levels = assemble(
        quantized,
        retouch_rows,
        manifest,
        read_json(credits_path) if credits_path.is_file() else (),
        fill_ratio=args.fill_ratio,
    )
    if args.profile == "highres" and not args.include_noncommercial:
        # 侵权/非商业同人关卡（47–50）禁止进入游戏数据；仅保留可商用 01–46。
        levels = [level for level in levels if level.get("commercial") is not False]
    if args.commercial_only:
        levels = [level for level in levels if level["commercial"]]
        needs_credit = {item["id"] for item in manifest["items"] if item.get("license_level") == "B"}
        missing = [level["sourceId"] for level in levels
                   if level["sourceId"] in needs_credit and not level.get("credit")]
        if missing:
            raise ValueError(f"Release credits not verified for levels: {missing}")
    text = json.dumps(levels, ensure_ascii=False, separators=(",", ":"))
    output = args.output
    output.parent.mkdir(parents=True, exist_ok=True)
    temporary = output.with_name(output.name + ".writing")
    temporary.write_text(
        "/* Generated by tools/build_ip50_levels.py. */\nwindow.PLIP50_LEVELS = " + text + ";\n",
        encoding="utf-8",
    )
    temporary.replace(output)
    print(f"{len(levels)} reviewed levels written to {output}")


if __name__ == "__main__":
    main()
