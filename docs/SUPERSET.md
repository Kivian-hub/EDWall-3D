**English** · Common contract: [SNAPSHOT-CONTRACT.md](SNAPSHOT-CONTRACT.md)

# Apache Superset — local snapshot viewer integration contract

The local test uses Superset 6.0.0 with synthetic data and a single trusted user. Supply one of the following local inputs.

- an offline pinned `apache/superset` image loaded into WSL Docker (exact tag and digest) plus its local metadata database; or
- an offline Python wheelhouse with a pinned `apache-superset` release and dependencies matching the local CPython.

Do not pull from the internet for the integration run; load the pinned artifact locally first.

## Mechanism and common link contract

Superset reads a local synthetic dataset (for example SQLite table `registry` with columns `code`, `display_name`, `kind`). The scene URL is built with the same pinned link contract as Metabase and Airflow:

```text
http://127.0.0.1:<VIEWER_PORT>/r/<SNAPSHOT_ID>/<REVISION>/viewer.html#tag=<TAG>&side=20&mode=context&view=iso&opacity=26
```

`superset/td03-scene-links.sql` is the ready SQL template for the row link (`scene_url`). It never uses `latest`, `access_token` or a permanent token; the fragment carries only the tag and view state. The viewer never changes snapshot or revision bytes when the tag/filter changes.

Recommended local dashboard layout (verify on the pinned Superset build before claiming coverage):

1. Add the local SQLite dataset and run `superset/td03-scene-links.sql` as a virtual dataset/query.
2. Put the registry table and the snapshot metrics/registry counts on the dashboard.
3. Open the same scene from a table row using the row URL (`scene_url`), or keep a local iframe/HTML chart whose URL is the pinned scene URL; a second card for revision 2 demonstrates that both revisions remain readable at the same time.
4. Configure a dashboard filter for the tag if the chosen Superset build supports parameterized iframe/URL templates; otherwise row URL links open the same interactive Viewer directly.
5. Save the dashboard configuration/export and browser screenshots as evidence.

## Offline operation

Block outbound traffic independently of the app settings. In the pinned Superset 6.0.0 build, the web shell can still try to load the Scarf pixel and error pages can request Google Fonts even with analytics disabled and no custom fonts configured. Restrict the Superset origin with a Content Security Policy. The local test limits images to `'self' data: blob:`, styles to `'self' 'unsafe-inline'`, fonts to `'self' data:`, connections to `'self'` and frames to the explicit local Viewer origin. Preserve the other protections in your existing policy. Check login, embedded views and denied requests in an isolated browser before use.

Dashboard permissions alone do not restrict a direct Viewer URL. With local owner access enabled, any process able to reach the loopback listener can use that grant. Disable local owner access on shared workstations and verify identity on every request.

## Local origins, embedding and access guard

- Start EDWall-3D Server with `TECTUM_VIEWER_PARENT_ORIGINS` set to the exact local Superset origin (comma-separated, no wildcard), so `frame-ancestors` and `window.__TECTUM_VIEWER_PARENT_ORIGINS__` allow only that origin.
- Protect every `/r/<snapshotId>/<revision>/` resource with `TECTUM_SNAPSHOT_ACCESS_FILE` (see [SNAPSHOT-CONTRACT.md](SNAPSHOT-CONTRACT.md)). The policy grants each principal a project, snapshot id, exact revisions and `expiresAt`; missing/malformed policy fails closed. A second user, a foreign revision, an expired grant and a revoked grant get `403`; anonymous loopback gets `401` when local owner access is disabled.
- The current guard verifies the `metabase.SESSION` cookie through the local Metabase API or an explicit `local-owner` principal (`"localOwner": "allow"`). Before Superset is used with multiple users, add a Superset session identity adapter following the same pattern (verify the local Superset session/current-user endpoint and map the user email to policy principal) or run the single-user local stand with `localOwner` bounded by project/revision/expiry. A Superset identity adapter is not included.
- Keep all endpoints on loopback/LAN (`127.0.0.1` or private IPv4) and capture the browser network log; no external CDN, cloud account or public internet is allowed.

## Verified local scope

Superset 6.0.0 displayed two revision-pinned scenes in Markdown and opened the corresponding links in separate tabs. The local test checked both tag selections, return events, unknown tags, denied revisions and the effect of changing the grant. For another dataset, use the counts in its own manifests. These totals can change between revisions.

The dashboard role did not restrict a direct Viewer URL when the single local owner had a grant. Disabling local owner access required authentication. Use this setup only on a trusted single-user stand. Multi-user Superset identity and a native dynamic dashboard filter remain outside the verified scope. See the [integration matrix](INTEGRATIONS.md).
