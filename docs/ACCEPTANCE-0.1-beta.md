# Kladis 3D 0.1-beta — local acceptance record

**Candidate baseline:** `f85a679` plus this acceptance-record refresh. **Status:** automated checks passed; public release / owner GO not recorded.

This record stores what was actually run and what remains open. It is not a GO decision. The owner makes that decision on the final artifacts after the full section 9A acceptance.

## Automated evidence (16 December 2026)

Environment: Windows, Node.js 24.21.0, npm 11.19.0, Edge 159.0.4402.55, AMD Ryzen 5 7500F, 32 GB RAM.

| Check | Result |
| --- | --- |
| `npm run build:all`, `npm run build:demo` | passed |
| `npm test` | 289 tests: 288 pass, 1 optional skip |
| `npm run test:local` | 15/15 pass |
| `npm run test:browser` | 35/35 pass |
| `npm run test:portable` | 34/34 pass |
| `npm run test:packages` and `node scripts/test-packages-isolated.mjs` | pass (Tarballs, NWC/RVM fixtures, strict tsc) |
| `npm run verify:public`, `npm run verify:identity` | pass (372 files after the latest snapshot/benchmark updates) |
| ESLint | 0 errors, 1 pre-existing unused-disable warning in vendored Earcut |
| `npm audit --audit-level=high` | 0 vulnerabilities |
| `npm run typecheck:packages` | pass |

Additional local evidence: the Windows installer smoke on a temporary build exercised install, launch, API import/search, update while the app was running, and uninstall while keeping the data record. The test does not replace an independent clean-VM acceptance.

## Measured limits and caveats

- [BENCHMARK.md](BENCHMARK.md) records the synthetic 130-product fixture only. Rebuilt `dist-demo`: median ready 950 ms, FCP median 716 ms, 8,644,511 uncompressed response-body bytes; the static HTML+entry JS+CSS shell is 2,035,193 bytes. A supplementary gzip-served run measured 2,035,634 encoded response-body bytes and median ready 969 ms. The plan's `<5 MB initial load` target is met only under this compressed-transfer interpretation; the uncompressed reading still exceeds it. The owner must choose which measurement is the gate, and GitHub Pages/CDN behaviour is still unmeasured.
- Portable cache, recent folders, OPFS fallback, versioned data-mart publishing, and the explicit 5M/10M NWD geometry budget are covered by browser tests. A real memory-exhaustion fixture and production-scale model measurements were not done.
- Network checks use loopback/mocked DNS/redirect cases. Docker and Caddy were not started in this environment; their wiring is covered by static regression tests only.

## Open gates before GO

1. **4B.3 worker offload — implemented, performance measurement open:** Portable autosave exports snapshots in a Web Worker through a shadow `sql.js` connection; browser tests cover byte-identity with the main connection and the main-thread fallback. The plan's expected effect (no micro-freezes on 30–100 MB projects) is still unmeasured.
2. **Stage 4 budget:** raw response bodies total 8,644,511 bytes; gzip-encoded bodies total 2,035,634 bytes. The plan's initial-load target is therefore met only under the compressed-transfer interpretation. Further optimisation or an explicit owner decision on the metric is needed.
3. **Actual publication:** no GitHub remote, authenticated `gh` session, protected `release` environment/reviewers, or npm trusted-publisher configuration was available. The release workflow, provenance, draft release and OIDC npm publishing have therefore not executed in GitHub. Downloaded-artifact SHA-256 verification (A10) was not performed.
4. **Full section 9A manual acceptance:** automated and local smoke checks cover many scenarios, but the complete clean-machine/manual acceptance, including real Metabase Docker authorization and multi-revision dashboard checks, has not been recorded.
5. **Owner GO:** not given. `0.1-beta` remains a release candidate, not a published release.

The publication snapshot was also exercised to a scratch target: 372 files, a manifest without a source-commit field, no internal root documents, and `verify:public` ran first. The temporary snapshot was removed.
