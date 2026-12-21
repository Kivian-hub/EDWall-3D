"""Exercise the same task functions without an Airflow installation."""
import json
import os
from pathlib import Path

from tectum_publish.core import PublishError
from tectum_pipeline import link, publish, validate

workspace = Path(os.environ["TECTUM_SNAPSHOT_WORKSPACE"])
out = workspace / "published"
demo = Path(os.environ["TECTUM_BI_ARTIFACTS"])
revisions = json.loads((demo / "viewer-revisions.json").read_text())
for row in revisions:
    name = f"r{row['revision']}"
    digest = validate(name)
    assert digest == row["sha256"]
    result = publish(name, digest)
    assert result["status"] == "published", result
    receipt = json.loads(Path(link(name, result)).read_text())
    assert receipt["href"] == row["url"].split("#")[0]
    assert receipt["digest"] == digest
    print(receipt, flush=True)
    bundle = Path(result["path"])
    before = {p: p.stat().st_mtime_ns for p in bundle.rglob("*") if p.is_file()}
    repeated = publish(name, digest)
    assert repeated["status"] == "unchanged"
    assert json.loads(Path(link(name, repeated)).read_text())["status"] == "unchanged"
    assert before == {p: p.stat().st_mtime_ns for p in bundle.rglob("*") if p.is_file()}
    print(repeated, flush=True)
before = {p: p.stat().st_mtime_ns for p in out.rglob("*") if p.is_file()}
try:
    validate("corrupt-r1")
except PublishError as error:
    assert error.code == "INPUT_HASH_MISMATCH", error
    print(error, flush=True)
else:
    raise AssertionError("Corrupted input was accepted")
assert before == {p: p.stat().st_mtime_ns for p in out.rglob("*") if p.is_file()}
