# Offline snapshot integrations

The three integrations use the Dashboard 3D Viewer through the same loopback
server and immutable revision URL. The sample is restricted to a synthetic
single-owner stand. Access to the BI application by itself does not grant access
to the Viewer. Its server-side access policy controls each snapshot resource.

## Prepare the two-revision fixture

Use an isolated, empty workspace and a writable artifact directory. Point the
generator at the unpacked snapshot series directory containing revisions 1 and 2
from two Hosted report ZIPs (r/<snapshotId>/1 and r/<snapshotId>/2). Use trusted exports only. Checksums detect corruption but do not authenticate their author.

```text
node bi/prepare-viewer-demo.mjs <series-dir> <workspace> <artifacts> [tag1 tag2]
```

The generator verifies the archive manifest and the embedded checksums of
viewer.html and viewer-data.json. It includes those two generated files in the
publication inventory. It creates inboxes r1, r2 and corrupt-r1. The last has
a same-length alteration of viewer-data.json. The exported CSV and Grafana JSON
default to r1/EL201 and r2/EL202 and embed no credentials.

## Airflow

The offline reference environment uses Apache Airflow 2.10.5 on Linux,
Grafana OSS 12.4.0, Power BI Desktop 2.161.851.0, Metabase OSS 0.66.1.2
and Apache Superset 6.0.0. Supply an offline image or installation separately.

Copy bi/airflow/tectum_pipeline.py, the DAG and the complete tectum_publish
package to the isolated DAG folder. Add that folder to PYTHONPATH.
For a standard-library smoke test, set TECTUM_BI_ARTIFACTS to the generated
artifact directory and run python -B bi/airflow/check-local-pipeline.py in a
separate fresh workspace. For Airflow, set
TECTUM_SNAPSHOT_WORKSPACE to the workspace visible to both scheduler and worker.
Use an isolated AIRFLOW_HOME, local SQLite metadata, SequentialExecutor and
example DAGs disabled (AIRFLOW__CORE__LOAD_EXAMPLES=False).
Set AIRFLOW__CORE__DAG_RUN_CONF_OVERRIDES_PARAMS=True. Keep the stand
offline and retain CLI output, exit codes and task logs.

```text
airflow db migrate
airflow dags list-import-errors
airflow dags test tectum_snapshot_publish --conf '{"inbox":"r1"}'
airflow dags test tectum_snapshot_publish --conf '{"inbox":"r1"}'
airflow dags test tectum_snapshot_publish --conf '{"inbox":"r2"}'
airflow dags test tectum_snapshot_publish --conf '{"inbox":"corrupt-r1"}'
```

Use a read-only inbox for DAG runs. Only the worker writes the published
directory. The first r1 run and the r2 run should publish a revision, the second
r1 run should report unchanged, and corrupt-r1 should fail validation with
INPUT_HASH_MISMATCH. Check the final task output and the JSON under
published/links. Retain proof that the negative run does not change either
published bundle. An Airflow scheduler acceptance run can trigger the same
configurations through the local scheduler and verify task states and XComs.

Host the publication through Tectum 3D on 127.0.0.1:18804. Under the data
directory make snapshots a directory junction (Windows) or symlink (Linux)
to workspace/published/r. Place snapshot-access.json beside the server DB.
Grant local-owner access only for the intended snapshot ID, revisions and time.
See docs/SNAPSHOT-CONTRACT.md. Open the link from the receipt, then open the
BI row URLs to verify the exact tag and 20 m context. bi/check-viewer-demo.mjs
sets up this topology in an empty app directory, uses Edge, checks the links
and verifies revocation across server restart. It stops its test server.

## Grafana OSS

Use a pinned offline installation with the built-in TestData data source.
Provision bi/grafana/datasource.yaml or create a TestData source with UID
tectum-offline. Import the generated grafana-dashboard.json, open the table and
use each tag's Open scene data link. In the same browser verify the tag,
revision, context and return to the dashboard. Revoke r1 and verify its data
link and underlying model request return 403 while r2 remains available.
Do not enable anonymous or remote use of this synthetic local-owner arrangement.
Capture the runtime version, dashboard export and browser results.

## Power BI Desktop

Use an offline Windows installation of Power BI Desktop. Set a text parameter
ViewerRowsPath to the absolute path to the generated viewer-rows.csv. Create a
blank query with the contents of bi/power-bi/viewer-rows.pq. Add a table visual
with Tag, Revision and Viewer URL. Set Revision to Don't summarize and mark
Viewer URL as the Web URL data category. Click both URLs in the table to open
the local browser. Save the report as a local PBIX and retain its hash, Desktop
version and browser results. Do not publish the report to a cloud service.
The M query and CSV are source templates and require this Desktop step.
