"""Offline tests using only the same files deployed with the DAG."""
import json
import os
from pathlib import Path
from tempfile import TemporaryDirectory
import unittest
from unittest.mock import patch

from tectum_pipeline import link, publish, validate
from tectum_publish import core


class Publication(unittest.TestCase):
    def setUp(self):
        tmp = TemporaryDirectory()
        self.addCleanup(tmp.cleanup)
        self.root = Path(tmp.name).resolve()
        env = patch.dict(os.environ, {"TECTUM_SNAPSHOT_WORKSPACE": str(self.root)})
        env.start()
        self.addCleanup(env.stop)
        self.inbox = self.root / "inboxes" / "demo"
        self.files = self.inbox / "files"
        self.files.mkdir(parents=True)
        self.spec = dict(schema=1, snapshotId="demo", revision=1, createdAt="2026-12-01T00:00:00Z",
                         source="test", counts=dict(tags=2, documents=0, objects=0), files=[])
        data = dict(manifest=self.spec, tags=[{"code": "A"}, {"code": "A "}])
        self.write("viewer-data.json", json.dumps(data).encode())
        self.write("viewer.html", b"first")

    def write(self, name, data):
        (self.files / name).write_bytes(data)
        entries = [f for f in self.spec["files"] if f["path"] != name]
        entries.append(dict(path=name, bytes=len(data), sha256=core.sha256_bytes(data)))
        self.spec["files"] = entries
        (self.inbox / "inputs.json").write_text(json.dumps(self.spec), encoding="utf-8")

    def test_idempotence_and_immutable_history(self):
        digest = validate("demo")
        result = publish("demo", digest)
        self.assertEqual(result["status"], "published")
        self.assertIn("/r/demo/1/viewer.html", Path(link("demo", result)).read_text())
        self.assertEqual(publish("demo", digest)["status"], "unchanged")
        self.write("viewer.html", b"other")
        with self.assertRaisesRegex(core.PublishError, "INPUT_CHANGED"):
            publish("demo", digest)
        with self.assertRaisesRegex(core.PublishError, "REVISION_CONFLICT"):
            publish("demo", validate("demo"))
        self.assertEqual((Path(result["path"]) / "viewer.html").read_bytes(), b"first")

    def test_reject_private_files(self):
        self.write("project.sqlite", b"private")
        with self.assertRaisesRegex(core.PublishError, "SNAPSHOT_INVALID_FILE"):
            validate("demo")

    def test_corruption(self):
        (self.files / "viewer.html").write_bytes(b"other")
        with self.assertRaisesRegex(core.PublishError, "INPUT_HASH_MISMATCH"):
            validate("demo")
        self.assertFalse((self.root / "published").exists())
