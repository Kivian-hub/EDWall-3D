# EDWall-3D EW-07 local production-candidate

This is a local-only candidate preparation on the current training worktree. It is not product-accepted and not published. The tracked source version remains 1.3.0-rc.9; the local candidate tag is not a public release tag.

## Included in source since the accepted rc9 baseline
- EW-03 scene review API and UI with evidence.
- EW-05 collaboration role policy, If-Match conflict control, durable jobs, in-flight revoke, persisted proposals/decisions and backup role-policy/generation validation.
- EW-06 named login sessions (opaque HttpOnly cookies, TTL, logout, reboot invalidation) and project-scoped role-policy v2 ACL, role-specific publish/export/recover tests; training docs/evidence.
- AU8 wire acceptance fixtures and tests.

## Boundaries
- Training-structural, synthetic data only; not production acceptance or publication.
- Named sessions are ephemeral memory with TTL 8h; no SSO, password reset, durable session store or per-object ACL.
- The accepted Windows x64 rc9 archive predates these source changes; the accepted EW-06 canonical archive e44965d3... was not rewritten.
- GitHub publication/deploy/release workflows are frozen and disposable only after lead approval.
