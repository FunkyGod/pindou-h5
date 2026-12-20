"""Build a local, reviewed commercial catalog; never upload or replace old releases."""

import argparse
import hashlib
import json
import os
import re
import shutil
import subprocess
import tempfile
from html.parser import HTMLParser
from pathlib import Path
from zipfile import ZIP_DEFLATED, ZipFile

from build_ip50_levels import ROOT


BASE = ROOT / "dist" / "xiaohongshu-1.0.0" / "bundle" / "critical"
HIGHRES = ROOT / "artwork" / "ip50-highres"
WANTED = {
    "art/auto.webp", "art/fit.webp", "art/hint.webp", "art/logo.webp", "art/undo.webp",
    "css/style.css", "js/audio.js", "js/data.js", "js/import.js", "js/input.js",
    "js/main.js", "js/render.js", "js/rules.js", "js/storage.js",
}


def highres_preflight():
    """Incomplete visual review must fail before creating a release directory."""
    required = ("quantized.json", "manifest.json", "face-review.json", "retouch.json", "credits.json")
    for name in required:
        if not (HIGHRES / name).is_file():
            raise FileNotFoundError(f"Missing high-resolution release input: {name}")
    review = json.loads((HIGHRES / "face-review.json").read_text(encoding="utf-8-sig"))
    entries = review.get("items", [])
    ids = [item.get("sourceId") for item in entries]
    if len(ids) != 50 or set(ids) != set(range(1, 51)):
        raise ValueError("The visual review must identify all 50 source images exactly once")
    pending = [item["sourceId"] for item in entries if item.get("accepted") is not True]
    if pending:
        raise ValueError(f"Visual acceptance is pending for high-resolution images: {pending}")
    matrices = json.loads((HIGHRES / "quantized.json").read_text(encoding="utf-8-sig"))
    manifest = json.loads((HIGHRES / "manifest.json").read_text(encoding="utf-8-sig"))
    patches = json.loads((HIGHRES / "retouch.json").read_text(encoding="utf-8-sig"))
    by_id = {item["sourceId"]: item for item in matrices}
    metadata = {item["sourceId"]: item for item in manifest["items"]}
    revisions = {item["sourceId"]: item for item in patches}
    if (len(matrices) != 50 or len(metadata) != 50 or len(manifest["items"]) != 50 or
            set(by_id) != set(ids) or set(metadata) != set(ids) or
            len(revisions) != len(patches) or not set(revisions) <= set(ids)):
        raise ValueError("High-resolution input IDs are missing or duplicated")

    def matrix_hash(pattern, palette):
        encoded = json.dumps({"pattern": pattern, "palette": palette},
                             sort_keys=True, ensure_ascii=False, separators=(",", ":"))
        return hashlib.sha256(encoded.encode("utf-8")).hexdigest()

    for entry in entries:
        number = entry["sourceId"]
        current = by_id[number]
        checked = entry.get("highresReview") or entry.get("finalMatrixReview") or {}
        digest = matrix_hash(current["pattern"], current["palette"])
        source = ROOT / "artwork" / "ip50" / f"{number:02d}.png"
        source_hash = hashlib.sha256(source.read_bytes()).hexdigest()
        if (checked.get("matrixSha256") != digest or metadata[number].get("matrixSha256") != digest or
                current.get("sourceHash") != source_hash or checked.get("sourceHash") != source_hash or
                metadata[number].get("sourceHash") != source_hash):
            raise ValueError(f"{number:02d}: visual acceptance does not match the current matrix/source")
        if (current.get("cols") not in (108, 144) or current.get("rows") != current.get("cols") or
                checked.get("cols") != current["cols"] or checked.get("rows") != current["rows"] or
                not str(current.get("resolutionReason", "")).strip()):
            raise ValueError(f"{number:02d}: invalid high-resolution review dimensions or rationale")
        revision = revisions.get(number, {})
        if revision.get("edits"):
            if revision.get("matrixSha256") != digest:
                raise ValueError(f"{number:02d}: retouch belongs to a different reviewed matrix")
            changed = [list(row) for row in current["pattern"]]
            for row, col, color in revision["edits"]:
                changed[row][col] = color
            final_digest = matrix_hash(["".join(row) for row in changed], current["palette"])
            if checked.get("finalMatrixSha256") != final_digest:
                raise ValueError(f"{number:02d}: patched output needs its own visual-review hash")

    pilots = json.loads((ROOT / "artwork" / "ip50-fidelity" / "matrices.json").read_text(encoding="utf-8-sig"))
    approved = next(item for item in pilots if item["sourceId"] == 9 and item["variant"] == "relief144")
    if (matrix_hash(by_id[9]["pattern"], by_id[9]["palette"]) !=
            matrix_hash(approved["pattern"], approved["palette"]) or revisions.get(9, {}).get("edits")):
        raise ValueError("Fly 09 must retain the user's approved relief144 matrix and palette")
    for name in ("storage.js", "audio.js"):
        if not (HIGHRES / "platform-xhs" / "js" / name).is_file():
            raise FileNotFoundError(f"Missing current XHS adapter: {name}")


def referenced_assets():
    """Include newly added local material/classic-data scripts referenced by the entry."""
    class References(HTMLParser):
        def __init__(self):
            super().__init__()
            self.assets = set()

        def handle_starttag(self, tag, attributes):
            for key, value in attributes:
                if key not in {"src", "href"} or not value or not value.startswith("./assets/"):
                    continue
                relative = value[len("./assets/"):]
                source = (ROOT / "assets" / relative).resolve()
                if not source.is_relative_to((ROOT / "assets").resolve()) or not source.is_file():
                    raise ValueError(f"Invalid entry asset: {value}")
                self.assets.add(relative)

    parser = References()
    parser.feed((ROOT / "index.html").read_text(encoding="utf-8"))
    return parser.assets


class Entry(HTMLParser):
    def __init__(self, bundle):
        super().__init__()
        self.bundle = bundle
        self.scripts = []

    def handle_starttag(self, tag, attributes):
        attrs = dict(attributes)
        if tag in {"base", "iframe", "object"} or any(key.startswith("on") for key in attrs):
            raise ValueError(f"Unsupported HTML element or event: {tag}")
        if tag == "script":
            if not attrs.get("src") or attrs.get("type") == "module":
                raise ValueError("The entry requires external classic scripts")
            self.scripts.append(attrs["src"])
        for key in ("src", "href"):
            value = attrs.get(key)
            if value and (not value.startswith("./") or
                          not (self.bundle / value).resolve().is_relative_to(self.bundle.resolve()) or
                          not (self.bundle / value).is_file()):
                raise ValueError(f"Unbundled resource: {value}")


def make_entry(bundle):
    html = (ROOT / "index.html").read_text(encoding="utf-8")
    html = html.replace("./assets/", "./critical/")
    html = re.sub(r"<script\s+(?!defer\b)(?=[^>]*\bsrc=)", "<script defer ", html)
    if 'id="startupStatus"' not in html:
        html = html.replace(
            '<main id="boardWrap" class="board-wrap">',
            '<main id="boardWrap" class="board-wrap" aria-busy="true">\n'
            '    <p id="startupStatus" class="startup-status" role="status">正在准备棋盘…'
            '<br>选择颜色，填入同色空槽。</p>',
            1,
        )
    if 'id="startupStatus"' not in html or 'aria-busy="true"' not in html:
        raise ValueError("Missing static board startup status")
    # Validate self-referencing startup retry links against the actual staged entry.
    (bundle / "index.html").write_text(html, encoding="utf-8")
    entry = Entry(bundle)
    entry.feed(html)
    data_script = "./critical/js/ip50-levels.js"
    if data_script not in entry.scripts or entry.scripts.index(data_script) >= entry.scripts.index("./critical/js/data.js"):
        raise ValueError("IP50 data must load before the game catalog")


def adapt_image_import(path):
    source = path.read_text(encoding="utf-8")
    source = source.replace("    ...color,", "    hex: color.hex, name: color.name,")
    source = source.replace(
        "Object.fromEntries(candidates.map((color) => [color.key, color]))",
        "candidates.reduce((entries, color) => { entries[color.key] = color; return entries; }, Object.create(null))",
    )
    source = re.sub(r"\bcatch\s*\{", "catch (error) {", source)
    source = source.replace(
        "const url = URL.createObjectURL(file);\n    try {",
        "let url;\n    try {\n      if (file.size > 20 * 1024 * 1024) throw new Error('Image too large');"
        "\n      url = URL.createObjectURL(file);",
    )
    source = source.replace(
        "next.src = url;\n      await next.decode();",
        "await new Promise((resolve, reject) => {\n        next.onload = resolve; next.onerror = reject;"
        "\n        next.src = url;\n      });",
    ).replace("      URL.revokeObjectURL(url);", "      if (url) URL.revokeObjectURL(url);")
    path.write_text(source, encoding="utf-8")


def adapt_styles(path):
    css = path.read_text(encoding="utf-8")
    css = re.sub(
        r"(?<![\w-])inset:(0|1px 0 auto auto);",
        lambda m: "top:0; right:0; bottom:0; left:0;" if m[1] == "0" else "top:1px; right:0;",
        css,
    )
    for prop in ("padding", "margin"):
        for axis, sides in (("inline", ("left", "right")), ("block", ("top", "bottom"))):
            css = re.sub(
                rf"{prop}-{axis}:\s*([^;}}]+)",
                lambda m: "; ".join(f"{prop}-{side}:{m[1]}" for side in sides),
                css,
            )
    css = re.sub(
        r"(\.aux-btn):is\(([^)]+)\)([^,{]+)",
        lambda m: ", ".join(m[1] + alternative.strip() + m[3] for alternative in m[2].split(",")),
        css,
    )
    css = css.replace(".aux-btn:focus-visible{", ".aux-btn:focus{")
    css = css.replace("height:min(100vh,920px);", "height:100vh; max-height:920px;")
    css = css.replace("width:clamp(104px, 40vw, 165px);", "width:156px;")
    css = css.replace("width:min(84vw, 360px);", "width:84vw; max-width:360px;")
    css = css.replace("max-height:calc(100dvh", "max-height:calc(100vh - 24px); max-height:calc(100dvh")
    css = css.replace("width:min(100%, 300px, 36dvh);", "width:100%; max-width:300px;")
    css = re.sub(r"(\.level-modal\s*\{)", r"\1\n  padding:10px;", css)
    css = re.sub(r"(\.picker-grid\s*\{[^}]*?)(?<![-\w])gap:\s*([^;}]*)", r"\1grid-gap:\2; gap:\2", css)
    css += "\n".join([
        "", ".startup-status{position:absolute; top:42%; left:0; right:0; text-align:center; color:#64388f; font-weight:700;}",
        ".no-flex-gap .topbar > * + *, .no-flex-gap .top-left > * + *{margin-left:4px;}",
        ".no-flex-gap .top-mid > * + *, .no-flex-gap .aux-btn > * + *{margin-top:4px;}",
        ".no-flex-gap .level-pill > * + *, .no-flex-gap .palette-row > * + *{margin-left:5px;}",
        ".no-flex-gap .modal-actions > * + *{margin-left:10px;}",
        ".no-flex-gap .result-card > * + *{margin-top:5px;}", "",
        ".no-flex-gap .level-picker-card > * + *{margin-top:6px;}",
        ".no-flex-gap .picker-tabs > * + *, .no-flex-gap .picker-head > * + *{margin-left:6px;}",
        ".no-flex-gap .picker-head-actions > * + *{margin-left:5px;}",
        ".no-flex-gap .level-card > * + *, .no-flex-gap .picker-resume-btn > * + *{margin-left:6px;}",
        ".no-flex-gap .pr-info > * + *, .no-flex-gap .lc-info > * + *{margin-top:2px;}",
        ".no-flex-gap .lc-top > * + *, .no-flex-gap .lc-badges > * + *{margin-left:3px;}",
        ".no-flex-gap .credits-card > * + *{margin-top:6px;}", "",
        ".no-flex-gap .le-info > * + *, .no-flex-gap .picker-summary > * + *{margin-top:3px;}",
        ".no-flex-gap .credit-meta > * + *, .no-flex-gap .credit-fields > * + *{margin-top:4px;}", "",
    ])
    path.write_text(css, encoding="utf-8")


def audit_bundle(bundle, audit):
    scripts = sorted(bundle.rglob("*.js"))
    blocked = re.compile(r"\blocalStorage\b|navigator\.vibrate|\bfetch\s*\(|\bXMLHttpRequest\b"
                         r"|\beval\s*\(|window\.open|Object\.fromEntries|\.decode\s*\("
                         r"|window\.prompt|\bnew\s+Function\s*\(|\bWebAssembly\b|navigator\.geolocation"
                         r"|\b(?:clipboard|execCommand|WebSocket|EventSource|RTCPeerConnection)\b"
                         r"|\{\s*\.\.\.|,\s*\.\.\.|\?\.|\?\?|\bcatch\s*\{")
    for script in scripts:
        subprocess.run(["node", "--check", str(script)], check=True)
        if blocked.search(script.read_text(encoding="utf-8")):
            raise ValueError(f"Unadapted Web API in {script.name}")
    subprocess.run(["node", str(audit), str(bundle)], check=True)


def audit_and_zip(bundle, archive, audit):
    audit_bundle(bundle, audit)
    with ZipFile(archive, "w", ZIP_DEFLATED) as out:
        for path in sorted(bundle.rglob("*")):
            if path.is_file():
                out.write(path, path.relative_to(bundle).as_posix())
    with ZipFile(archive) as saved:
        if saved.testzip() is not None or "index.html" not in saved.namelist():
            raise ValueError("Invalid archive")
    subprocess.run(["node", str(audit), str(archive)], check=True)
    subprocess.run([os.sys.executable, str(audit.with_suffix(".py")), str(archive)], check=True)


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--version", default=None)
    parser.add_argument("--profile", choices=("highres", "legacy"), default="highres")
    args = parser.parse_args()
    if args.profile == "legacy" and args.version is None:
        parser.error("legacy rebuilds require an explicit --version; 1.0.2 is the high-resolution candidate")
    args.version = args.version or "1.0.2"
    if args.profile == "legacy" and args.version == "1.0.2":
        parser.error("version 1.0.2 is reserved for the reviewed high-resolution candidate")
    if not re.fullmatch(r"(?:0|[1-9]\d*)(?:\.(?:0|[1-9]\d*)){2}", args.version):
        parser.error("use a three-part version number")
    dest = ROOT / "dist" / f"xiaohongshu-{args.version}"
    if dest.exists():
        raise FileExistsError(f"Preserving the existing release folder: {dest}")
    if args.profile == "highres":
        highres_preflight()
        adapters = HIGHRES / "platform-xhs"
    else:
        adapters = BASE
    input_names = ("quantized.json", "manifest.json", "face-review.json", "retouch.json", "credits.json", "classic-levels.json")
    input_hashes = {name: hashlib.sha256((HIGHRES / name).read_bytes()).hexdigest()
                    for name in input_names} if args.profile == "highres" else {}
    roots = [Path.home() / ".agents" / "skills"]
    if os.environ.get("CODEX_HOME"):
        roots.insert(0, Path(os.environ["CODEX_HOME"]) / "skills" / "xdt-agents")
    paths = [root / "minitool-zip-builder" / "scripts" / "audit_artifact.mjs" for root in roots]
    audit = next((path for path in paths if path.is_file() and path.with_suffix(".py").is_file()), None)
    if audit is None:
        raise FileNotFoundError("Unable to locate both minitool-zip-builder audit scripts")
    with tempfile.TemporaryDirectory(prefix="pindou-build-", dir=dest.parent) as staging:
        work = Path(staging) / dest.name
        bundle = work / "bundle"
        critical = bundle / "critical"
        for name in sorted(WANTED | referenced_assets()):
            if name == "js/ip50-levels.js":
                continue  # Generate the commercial catalog from reviewed inputs below.
            original = (adapters if name in {"js/storage.js", "js/audio.js"} else ROOT / "assets") / name
            output = critical / name
            output.parent.mkdir(parents=True, exist_ok=True)
            shutil.copyfile(original, output)
        subprocess.run([
            os.sys.executable, str(ROOT / "tools" / "build_ip50_levels.py"),
            "--profile", args.profile,
            "--commercial-only", "--output", str(critical / "js" / "ip50-levels.js"),
        ], check=True)
        adapt_styles(critical / "css" / "style.css")
        adapt_image_import(critical / "js" / "import.js")
        make_entry(bundle)
        archive = work / f"pindou-xhs-{args.version}.zip"
        audit_and_zip(bundle, archive, audit)
        digest = hashlib.sha256(archive.read_bytes()).hexdigest()
        size = archive.stat().st_size
        files = [path for path in sorted(bundle.rglob("*")) if path.is_file()]
        receipt = {
            "version": args.version,
            "profile": args.profile,
            "releaseState": "local_candidate",
            "archive": archive.name,
            "bytes": size,
            "sha256": digest,
            "md5": hashlib.md5(archive.read_bytes()).hexdigest(),
            "fileCount": len(files),
            "expandedBytes": sum(path.stat().st_size for path in files),
            "staticAudits": {"bundleNode": "PASS", "zipNode": "PASS", "zipPython": "PASS", "crc": "PASS"},
            "runtimeValidation": "pending_independent_test",
            "platformSimulator": "not_tested",
            "androidDevice": "not_tested",
            "iosDevice": "not_tested",
            "remoteActions": [],
            "adapterSource": str(adapters.relative_to(ROOT)).replace("\\", "/"),
            "inputSha256": input_hashes,
            "files": [{"path": path.relative_to(bundle).as_posix(),
                       "bytes": path.stat().st_size,
                       "sha256": hashlib.sha256(path.read_bytes()).hexdigest()} for path in files],
        }
        if any(hashlib.sha256((HIGHRES / name).read_bytes()).hexdigest() != digest
               for name, digest in input_hashes.items()):
            raise ValueError("Release inputs changed during the build; freeze and review them before retrying")
        (work / "validation.json").write_text(json.dumps(receipt, ensure_ascii=False, indent=2), encoding="utf-8")
        work.rename(dest)
    print(f"{dest / archive.name}  {size} bytes  sha256={digest}")


if __name__ == "__main__":
    main()
