"""Stage individually accepted artwork revisions; apply only a complete reviewed set."""

import argparse
import copy
import hashlib
import json
import math
from collections import Counter
from pathlib import Path

from build_ip50_levels import matrix_digest

ROOT = Path(__file__).resolve().parents[1]
WORK = ROOT / "artwork" / "ip50-highres"
BATCHES = [
    ("repair-v2/priority-4", "quantized.json", "review.json", "retouch.json"),
    ("repair-v2/batch-2-animal", "quantized.json", "review.json", "retouch.json"),
    ("repair-v2/batch-2-faces1", "quantized.json", "review.json", "retouch.json"),
    ("repair-v2/batch-2-faces2", "quantized.json", "review.json", "retouch.json"),
    ("repair-v2/landmark-fix1", "quantized-42.json", "review-42.json", "retouch-42.json"),
    ("repair-v2/landmark-fix1", "quantized-animals5.json", "review-animals5.json", "retouch-animals5.json"),
    ("repair-v2/landmark-fix2/batch-a", "quantized.json", "review.json", "retouch.json"),
    ("repair-v2/landmark-fix2/batch-b", "quantized.json", "review.json", "retouch.json"),
    ("repair-v2/landmark-fix2/batch-c", "quantized.json", "review.json", "retouch.json"),
]


def sha(path):
    return hashlib.sha256(path.read_bytes()).hexdigest()


def load(path, inputs):
    raw = path.read_bytes()
    inputs[path] = hashlib.sha256(raw).hexdigest()
    return json.loads(raw.decode("utf-8-sig"))


def records(value):
    if isinstance(value, list):
        return value
    return value["items"] if "items" in value else [value]


def index(value):
    rows = records(value)
    by_id = {item["sourceId"]: item for item in rows}
    if len(by_id) != len(rows) or not set(by_id) <= set(range(1, 51)):
        raise ValueError("Duplicate or invalid review/matrix IDs")
    return by_id


def patched(item, patch):
    digest = matrix_digest(item["pattern"], item["palette"])
    board = [list(row) for row in item["pattern"]]
    seen = set()
    if patch and patch.get("matrixSha256") != digest:
        raise ValueError(f"{item['sourceId']:02d}: patch belongs to another matrix")
    for row, col, key in patch.get("edits", []):
        if (type(row) is not int or type(col) is not int or
                not 0 <= row < item["rows"] or not 0 <= col < item["cols"] or
                (row, col) in seen or (key != "." and key not in item["palette"])):
            raise ValueError(f"{item['sourceId']:02d}: invalid/duplicate patch cell")
        seen.add((row, col))
        board[row][col] = key
    return ["".join(row) for row in board]


def checked(item, review, patch):
    number = item["sourceId"]
    h = review.get("highresReview") or review.get("finalMatrixReview") or {}
    digest = matrix_digest(item["pattern"], item["palette"])
    source_hash = sha(ROOT / "artwork" / "ip50" / f"{number:02d}.png")
    if (review.get("accepted") is not True or h.get("matrixSha256") != digest or
            h.get("sourceHash") != source_hash or item.get("sourceHash") != source_hash or
            h.get("cols") != item.get("cols") or h.get("rows") != item.get("rows") or
            item.get("cols") not in (108, 144) or item.get("rows") != item.get("cols")):
        raise ValueError(f"{number:02d}: accepted review does not identify this artwork revision")
    if len(item["pattern"]) != item["rows"] or any(len(row) != item["cols"] for row in item["pattern"]):
        raise ValueError(f"{number:02d}: wrong matrix shape")
    if not str(item.get("resolutionReason", "")).strip() or item.get("faceBoundsSpace") != "source_pixels":
        raise ValueError(f"{number:02d}: missing resolution reason or source-pixel coordinate system")
    if h.get("sourceCrop", [0, 0, 1254, 1254]) != [0, 0, 1254, 1254]:
        raise ValueError(f"{number:02d}: acceptance uses another crop")
    if item.get("faceBounds"):
        x, y, width, height = item["faceBounds"]
        if min(x, y) < 0 or min(width, height) <= 0 or x + width > 1254 or y + height > 1254:
            raise ValueError(f"{number:02d}: invalid source-pixel face bounds")
    final = patched(item, patch)
    final_hash = matrix_digest(final, item["palette"])
    if h.get("finalMatrixSha256", digest if not patch.get("edits") else None) != final_hash:
        raise ValueError(f"{number:02d}: patched result differs from the accepted picture")
    return final, digest, final_hash


def normalize_evidence(review, base):
    review = copy.deepcopy(review)
    h = review.get("highresReview") or review.get("finalMatrixReview") or {}
    for name in ("evidence", "patchEvidence"):
        value = h.get(name)
        if not value:
            continue
        candidate = base / value
        if not candidate.is_file() and (WORK / value).is_file():
            candidate = WORK / value
        if not candidate.is_file():
            raise FileNotFoundError(f"Missing accepted visual evidence: {candidate}")
        h[name] = candidate.resolve().relative_to(WORK.resolve()).as_posix()
    review["highresReview"] = h
    return review


def atomic_json(path, value):
    path.parent.mkdir(parents=True, exist_ok=True)
    writing = path.with_name(path.name + ".writing")
    writing.write_text(json.dumps(value, ensure_ascii=False, indent=2) + "\n", encoding="utf-8")
    writing.replace(path)


def stage():
    inputs = {}
    matrices = index(load(WORK / "quantized.json", inputs))
    original_review = load(WORK / "face-review.json", inputs)
    reviews = index(original_review)
    old_patches = index(load(WORK / "retouch.json", inputs))
    manifest = load(WORK / "manifest.json", inputs)
    metadata = index(manifest)
    if set(matrices) != set(range(1, 51)) or set(reviews) != set(matrices):
        raise ValueError("Expected the full set of 50 base images")
    chosen, patches, provenance, superseded = {}, {}, {}, []

    def select(number, item, review, patch, directory, input_file):
        checked(item, review, patch)
        if item.get("commercial") is not metadata[number].get("commercial"):
            raise ValueError(f"{number:02d}: commercial classification changed")
        if number in chosen:
            previous = chosen[number]["highresReview"]
            next_review = review.get("highresReview") or review.get("finalMatrixReview")
            previous_final = previous.get("finalMatrixSha256", previous["matrixSha256"])
            if previous_final != next_review.get("finalMatrixSha256", next_review["matrixSha256"]):
                superseded.append({"sourceId": number, "previousInput": provenance[number],
                                   "previousFinalMatrixSha256": previous_final,
                                   "replacementInput": input_file.relative_to(ROOT).as_posix()})
        selected = normalize_evidence(review, directory)
        selected["highresReview"]["reviewInputSha256"] = inputs[input_file]
        chosen[number] = selected
        matrices[number] = copy.deepcopy(item)
        patches.pop(number, None)
        if patch.get("edits"):
            patches[number] = copy.deepcopy(patch)
        provenance[number] = input_file.relative_to(ROOT).as_posix()

    for number, review in reviews.items():
        if review.get("accepted") is True:
            select(number, matrices[number], review, old_patches.get(number, {}), WORK, WORK / "quantized.json")
    for folder, matrix_name, review_name, patch_name in BATCHES:
        directory = WORK / folder
        review_file = directory / review_name
        if not review_file.is_file():
            continue
        matrix_file = directory / matrix_name
        candidate = index(load(matrix_file, inputs))
        batch_review = load(review_file, inputs)
        accepted = index(batch_review)
        expected = batch_review.get("inputFileSha256") if isinstance(batch_review, dict) else None
        if expected and expected != inputs[matrix_file]:
            raise ValueError(f"Review identifies an obsolete batch file: {matrix_file}")
        patch_file = directory / patch_name
        batch_patches = index(load(patch_file, inputs)) if patch_file.is_file() else {}
        for number, review in accepted.items():
            if review.get("accepted") is True:
                select(number, candidate[number], review, batch_patches.get(number, {}), directory, matrix_file)

    pending = sorted(set(matrices) - set(chosen))
    items = []
    for number in sorted(matrices):
        if number in chosen:
            reviews[number] = chosen[number]
        item = matrices[number]
        final = patched(item, patches.get(number, {}))
        values = "".join(final)
        old = metadata[number]
        old.update({key: item[key] for key in ("cols", "rows", "resolutionReason", "sourceHash", "faceBoundsSpace")})
        old.update({"faceBounds": item.get("faceBounds"),
                    "matrixSha256": matrix_digest(item["pattern"], item["palette"]),
                    "finalMatrixSha256": matrix_digest(final, item["palette"]),
                    "paletteSize": len(item["palette"]), "usedColors": len(set(values) - {"."}),
                    "targetCells": len(values) - values.count("."), "transparentCells": values.count(".")})
        if item.get("faceBounds"):
            old["faceBounds54"] = [round(value * 54 / 1254, 4) for value in item["faceBounds"]]
        else:
            old["faceBounds54"] = None
        if number in provenance:
            old["acceptedInput"] = provenance[number]
        items.append(old)
    pilots = load(ROOT / "artwork" / "ip50-fidelity" / "matrices.json", inputs)
    approved = next(x for x in pilots if x["sourceId"] == 9 and x["variant"] == "relief144")
    if (matrix_digest(matrices[9]["pattern"], matrices[9]["palette"]) !=
            matrix_digest(approved["pattern"], approved["palette"]) or patches.get(9, {}).get("edits")):
        raise ValueError("The user-approved Fly relief144 must remain unchanged")
    output_review = {key: copy.deepcopy(value) for key, value in original_review.items() if key != "items"}
    output_review.update({"status": "all_accepted" if not pending else "partial_acceptance_pending_repair",
                         "items": [reviews[n] for n in sorted(reviews)],
                         "acceptedIds": sorted(chosen), "pendingIds": pending,
                         "supersededAcceptedRevisions": superseded,
                         "evidenceRoot": "artwork/ip50-highres"})
    manifest["items"] = items
    metrics = {
        "count": len(items), "ids": sorted(matrices),
        "status": "reviewed_matrix_selection_counts",
        "resolutionCounts": dict(Counter(str(item["cols"]) for item in items)),
        "paletteSizeRange": [min(item["paletteSize"] for item in items), max(item["paletteSize"] for item in items)],
        "note": "Counts reflect selected matrices and accepted patches. Original quantization color-error scores were not recomputed; see archived original metrics.",
        "items": [{key: item[key] for key in ("sourceId", "cols", "rows", "matrixSha256", "finalMatrixSha256",
                                             "paletteSize", "usedColors", "targetCells", "transparentCells")}
                  for item in items],
    }
    for item in metrics["items"]:
        item["initialEmptyCount"] = math.floor(item["targetCells"] * 0.65 + 0.5)
        item["initialFilledCount"] = item["targetCells"] - item["initialEmptyCount"]
    return {
        "quantized.json": [matrices[n] for n in sorted(matrices)],
        "face-review.json": output_review,
        "retouch.json": [patches[n] for n in sorted(patches)],
        "manifest.json": manifest,
        "metrics.json": metrics,
    }, inputs


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--apply", action="store_true", help="Replace primary inputs only when all 50 are accepted")
    args = parser.parse_args()
    outputs, inputs = stage()
    summary = outputs["face-review.json"]
    if any(sha(path) != digest for path, digest in inputs.items()):
        raise ValueError("An input changed during selection; retry after the current review write")
    if args.apply and summary["pendingIds"]:
        raise ValueError(f"Cannot apply an incomplete release set: pending {summary['pendingIds']}")
    dest = WORK / "integrated"
    for name, value in outputs.items():
        atomic_json(dest / name, value)
    receipt = {"acceptedIds": summary["acceptedIds"], "pendingIds": summary["pendingIds"],
               "inputSha256": {path.relative_to(ROOT).as_posix(): digest for path, digest in inputs.items()},
               "outputSha256": {name: sha(dest / name) for name in outputs},
               "applied": args.apply}
    if args.apply:
        if any(sha(path) != digest for path, digest in inputs.items()):
            raise ValueError("A review input changed before applying the selected set")
        previous_bytes = {name: (WORK / name).read_bytes() for name in outputs}
        previous_hashes = {name: hashlib.sha256(raw).hexdigest() for name, raw in previous_bytes.items()}
        backup_key = hashlib.sha256(json.dumps(previous_hashes, sort_keys=True).encode()).hexdigest()[:20]
        backup = WORK / "integration-backups" / backup_key
        for name, raw in previous_bytes.items():
            saved = backup / name
            if saved.exists() and sha(saved) != previous_hashes[name]:
                raise ValueError(f"Existing backup differs from the pre-apply input: {saved}")
            if not saved.exists():
                saved.parent.mkdir(parents=True, exist_ok=True)
                saved.write_bytes(raw)
            if sha(saved) != previous_hashes[name]:
                raise OSError(f"Backup verification failed: {saved}")
        receipt["backup"] = backup.relative_to(ROOT).as_posix()
        try:
            for name, value in outputs.items():
                atomic_json(WORK / name, value)
        except Exception:
            for name, raw in previous_bytes.items():
                restoring = (WORK / name).with_name(name + ".restoring")
                restoring.write_bytes(raw)
                restoring.replace(WORK / name)
            raise
    atomic_json(dest / "selection.json", receipt)
    print(f"Accepted {len(summary['acceptedIds'])}/50; pending {summary['pendingIds']}; applied={args.apply}")


if __name__ == "__main__":
    main()
