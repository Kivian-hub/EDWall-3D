"""Verify and atomically stage Tectum 3D hosted reports using the standard library."""
from datetime import datetime
from pathlib import Path
import hashlib
import json
import os
import re
import shutil
import tempfile

ID_RE = re.compile(r"^[a-z0-9](?:[a-z0-9-]{0,62}[a-z0-9])?$")
SHA_RE = re.compile(r"^[0-9a-f]{64}$")


class PublishError(Exception):
    def __init__(self, code, message=""):
        super().__init__(f"{code}: {message}")
        self.code = code


def sha256_bytes(b):
    return hashlib.sha256(b).hexdigest()


def read_bytes(path):
    with open(path, "rb") as f:
        return f.read()


def check_path(p):
    if (not isinstance(p, str) or not p or len(p) > 240 or "\\" in p or p.startswith("/")
            or re.search(r"[\x00-\x1f]", p) or re.match(r"^[A-Za-z]:", p)
            or any(s in ("", ".", "..") for s in p.split("/"))):
        raise PublishError("SNAPSHOT_INVALID_FILE", f"bad path {p!r}")
    if p not in ("viewer.html", "viewer-data.json") and not re.fullmatch(
            r"models/[^/:\\]+\.(?:ifc|nwd|nwc|rvm|att)", p, re.I):
        raise PublishError("SNAPSHOT_INVALID_FILE", p)
    return p


def checked(root, *parts):
    path = Path(root).absolute().joinpath(*parts)
    if path.resolve() != path or path.is_symlink():
        raise PublishError("UNSAFE_LINK", str(path))
    return str(path)


def load_json(path, code):
    try:
        return json.loads(read_bytes(path).decode("utf-8"))
    except (OSError, ValueError) as e:
        raise PublishError(code, f"{path}: {e}")


def validate_inputs(inbox):
    """inbox/inputs.json is the allowlist: files with sha256+bytes. Returns (spec, {path: bytes})."""
    spec = load_json(checked(inbox, "inputs.json"), "INPUT_SPEC_UNREADABLE")
    if not isinstance(spec, dict) or spec.get("schema") != 1:
        raise PublishError("INPUT_SPEC_UNREADABLE", "not an object")
    sid, rev = spec.get("snapshotId"), spec.get("revision")
    if not isinstance(sid, str) or not ID_RE.fullmatch(sid):
        raise PublishError("SNAPSHOT_INVALID_ID", repr(sid))
    if not isinstance(rev, int) or isinstance(rev, bool) or not 1 <= rev < 2**53:
        raise PublishError("SNAPSHOT_INVALID_REVISION", repr(rev))
    try:
        datetime.fromisoformat(spec["createdAt"].replace("Z", "+00:00"))
    except (ValueError, TypeError, KeyError, AttributeError):
        raise PublishError("SNAPSHOT_INVALID_DATE")
    if not isinstance(spec.get("source"), str) or not 1 <= len(spec["source"].strip()) <= 80:
        raise PublishError("SNAPSHOT_INVALID_SOURCE")
    entries = spec.get("files")
    if not isinstance(entries, list) or not entries:
        raise PublishError("SNAPSHOT_INVALID_FILE", "files must be a non-empty list")
    seen, data = set(), {}
    for e in entries:
        if not isinstance(e, dict) or type(e.get("bytes")) is not int or e["bytes"] < 0:
            raise PublishError("SNAPSHOT_INVALID_FILE")
        p = check_path(e.get("path"))
        if p.lower() in seen:
            raise PublishError("SNAPSHOT_DUPLICATE_FILE", p)
        seen.add(p.lower())
        if not SHA_RE.fullmatch(str(e.get("sha256", ""))):
            raise PublishError("SNAPSHOT_INVALID_FILE", f"sha256 of {p}")
        fp = checked(inbox, "files", *p.split("/"))
        if not os.path.isfile(fp):
            raise PublishError("INPUT_MISSING", p)
        b = read_bytes(fp)
        if len(b) != e.get("bytes"):
            raise PublishError("INPUT_SIZE_MISMATCH", p)
        if sha256_bytes(b) != e["sha256"]:
            raise PublishError("INPUT_HASH_MISMATCH", p)
        data[p] = b
    root = checked(inbox, "files")
    for dp, dirs, fns in os.walk(root):
        for child in dirs:
            checked(dp, child)
        for fn in fns:
            rel = os.path.relpath(os.path.join(dp, fn), root).replace(os.sep, "/")
            if rel.lower() not in seen:
                raise PublishError("INPUT_NOT_ALLOWLISTED", rel)
    if not {"viewer.html", "viewer-data.json"}.issubset(data):
        raise PublishError("MISSING_VIEWER")
    for name in seen:
        if name.endswith(".att") and name[:-4] + ".rvm" not in seen:
            raise PublishError("UNPAIRED_ATT", name)
    return spec, data


def build_manifest(spec, data):
    # Preserve the order canonicalized by the JS exporter, including Unicode names.
    files = [{"path": p, "sha256": sha256_bytes(b), "bytes": len(b)} for p, b in data.items()]
    c = spec.get("counts") or {}
    for k in ("tags", "documents", "objects"):
        if not isinstance(c.get(k), int) or isinstance(c.get(k), bool) or c[k] < 0:
            raise PublishError("SNAPSHOT_INVALID_COUNT", k)
    if "viewer-data.json" in data:
        vd = json.loads(data["viewer-data.json"])
        inner = vd.get("manifest", {})
        if any(inner.get(k) != spec.get(k) for k in ("schema", "snapshotId", "revision", "createdAt", "source", "counts")):
            raise PublishError("VIEWER_MANIFEST_MISMATCH")
        if inner.get("files") != [f for f in files if f["path"].startswith("models/")]:
            raise PublishError("VIEWER_MODEL_MISMATCH")
        if len(vd.get("tags", [])) != c["tags"]:
            raise PublishError("COUNT_MISMATCH", "tags")
    return {"schema": 1, "snapshotId": spec["snapshotId"], "revision": spec["revision"],
            "createdAt": spec["createdAt"], "source": spec["source"],
            "counts": {"tags": c["tags"], "documents": c["documents"], "objects": c["objects"]},
            "files": files}


def manifest_digest(m):
    return sha256_bytes(json.dumps(m, separators=(",", ":"), ensure_ascii=False).encode("utf-8"))


def verify_bundle(bundle_dir):
    """Re-read published bundle: manifest vs bytes on disk."""
    m = load_json(checked(bundle_dir, "snapshot.json"), "MANIFEST_UNREADABLE")
    if m.get("schema") != 1:
        raise PublishError("SNAPSHOT_INVALID_SCHEMA")
    listed = {f["path"] for f in m["files"]}
    for f in m["files"]:
        check_path(f["path"])
        fp = checked(bundle_dir, *f["path"].split("/"))
        if not os.path.isfile(fp):
            raise PublishError("BUNDLE_FILE_MISSING", f["path"])
        b = read_bytes(fp)
        if len(b) != f["bytes"] or sha256_bytes(b) != f["sha256"]:
            raise PublishError("BUNDLE_HASH_MISMATCH", f["path"])
    for dp, dirs, fns in os.walk(bundle_dir):
        for child in dirs:
            checked(dp, child)
        for fn in fns:
            rel = os.path.relpath(os.path.join(dp, fn), bundle_dir).replace(os.sep, "/")
            if rel != "snapshot.json" and rel not in listed:
                raise PublishError("BUNDLE_EXTRA_FILE", rel)
    return m


def publish(inbox, out_root, *, expected_digest):
    """Idempotent publish to <out_root>/r/<id>/<rev>/. Returns result dict.

    Same content again -> status 'unchanged' (no duplicate, no rewrite).
    Same id/revision with different content -> REVISION_CONFLICT (old bundle untouched).
    Writes are staged in a temp dir and renamed; nothing is left on failure.
    """
    spec, data = validate_inputs(inbox)
    m = build_manifest(spec, data)
    sid, rev = m["snapshotId"], m["revision"]
    final = checked(out_root, "r", sid, str(rev))
    digest = manifest_digest(m)
    if digest != expected_digest:
        raise PublishError("INPUT_CHANGED", "Snapshot changed after validation")
    url = f"/r/{sid}/{rev}/viewer.html"
    if os.path.isdir(final):
        old = verify_bundle(final)
        if manifest_digest(old) != digest:
            raise PublishError("REVISION_CONFLICT", f"{sid}/{rev} exists with different content")
        return {"status": "unchanged", "url": url, "digest": digest, "path": final}
    os.makedirs(os.path.dirname(final), exist_ok=True)
    stage = tempfile.mkdtemp(prefix=".stage-", dir=os.path.dirname(final))
    try:
        for p, b in data.items():
            fp = os.path.join(stage, *p.split("/"))
            os.makedirs(os.path.dirname(fp), exist_ok=True)
            with open(fp, "wb") as f:
                f.write(b)
        with open(os.path.join(stage, "snapshot.json"), "w", encoding="utf-8", newline="\n") as f:
            f.write(json.dumps(m, indent=2, ensure_ascii=False) + "\n")
        verify_bundle(stage)
        os.rename(stage, final)
    except BaseException:
        shutil.rmtree(stage, ignore_errors=True)
        raise
    return {"status": "published", "url": url, "digest": digest, "path": final}


def write_link(result, out_root, base="http://127.0.0.1:8099"):
    link = {"url": result["url"], "href": base + result["url"], "digest": result["digest"],
            "status": result["status"]}
    os.makedirs(checked(out_root, "links"), exist_ok=True)
    path = checked(out_root, "links", result["url"].strip("/").replace("/", "_") + ".json")
    with open(path, "w", encoding="utf-8", newline="\n") as f:
        f.write(json.dumps(link, indent=2) + "\n")
    return path
