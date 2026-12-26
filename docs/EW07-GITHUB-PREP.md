# EDWall-3D — EW-07 GitHub preparation (local only)

25.12.2026. Scope: expose the current candidate truthfully, freeze publication actions, and leave a clean local commit/tag. No fetch, push, publication or network operation was performed for this preparation.

## Frozen publication workflows
- `.github/workflows/deploy-demo.yml`, `release.yml`, `verify-published.yml` were replaced by inert `workflow_dispatch` stubs with top-level and job `permissions: {}` and `if: ${{ false }}`; they contain no checkout, deploy, download or gh command.
- Original workflow files are preserved in EW-07 local evidence outside tracked files. Do not re-enable without explicit lead approval.
- `.github/workflows/check.yml` remains the read-only CI definition; this candidate did not run hosted actions.

## Candidate content
- Clean tree includes current EW-03/05/06 source, tests and documentation, and excludes `.local` evidence and temporary EW-05 diagnostic scripts (with local test passwords/absolute paths) from tracked files.
- LICENSE is Apache-2.0 (matches package.json). README EN/RU, CHANGELOG, SECURITY, CONTRIBUTING, CODE_OF_CONDUCT and issue templates remain tracked.
- Local candidate branch/tag and the exact clean-run evidence are recorded in `.local/codex/exchange/ew07-gh-3d`; they are not remote references.

## Limits
- Local preparation only; no GitHub-hosted CI run is claimed.
- Training-structural only; not product acceptance, not published. The accepted EW-06 archive e44965d3... remains unchanged.
- The Windows x64 rc9 baseline predates the later training source changes.
