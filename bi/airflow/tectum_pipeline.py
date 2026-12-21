"""Publish a named, staged snapshot inbox to the isolated Viewer store."""
import json
import os
import re
from pathlib import Path

from tectum_publish import core


def paths(inbox_name):
    if not isinstance(inbox_name, str) or not re.fullmatch(r"[a-z0-9][a-z0-9-]{0,39}", inbox_name):
        raise ValueError("Invalid snapshot inbox name")
    stand = Path(os.environ["TECTUM_SNAPSHOT_WORKSPACE"]).resolve(strict=True)
    inbox_root = (stand / "inboxes").resolve(strict=True)
    inbox = (inbox_root / inbox_name).resolve(strict=True)
    out = (stand / "published").resolve()
    if inbox_root.parent != stand or inbox.parent != inbox_root or out.parent != stand:
        raise ValueError("Snapshot paths must stay inside the workspace")
    return inbox, out


def validate(inbox_name):
    inbox, _ = paths(inbox_name)
    spec, data = core.validate_inputs(inbox)
    if not {"viewer.html", "viewer-data.json"}.issubset(data):
        raise ValueError("Hosted snapshot requires viewer.html and viewer-data.json")
    rows = json.loads(data["viewer-data.json"]).get("tags")
    if not isinstance(rows, list):
        raise ValueError("Invalid snapshot tag registry")
    seen = set()
    for row in rows:
        code = row.get("code") if isinstance(row, dict) else None
        if not isinstance(code, str) or not code.strip():
            raise ValueError("Invalid snapshot tag code")
        if code in seen:
            raise ValueError(f"Duplicate snapshot tag code: {code}")
        seen.add(code)
    return core.manifest_digest(core.build_manifest(spec, data))


def publish(inbox_name, validated_digest):
    inbox, out = paths(inbox_name)
    if validate(inbox_name) != validated_digest:
        raise ValueError("Snapshot input changed after validation")
    return core.publish(inbox, out)


def link(inbox_name, result):
    _, out = paths(inbox_name)
    manifest = core.verify_bundle(result["path"])
    if core.manifest_digest(manifest) != result["digest"]:
        raise ValueError("Published manifest changed before link creation")
    path = core.write_link(result, out, base="http://127.0.0.1:18804")
    return str(path)
