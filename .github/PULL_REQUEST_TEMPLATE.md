## Summary / Описание

- What problem does this change solve? / Какую задачу решает изменение?
- Which mode is affected (`Desktop`, `Portable HTML`, `Metabase viewer`)? / Какие режимы затронуты?

## Checklist / Чеклист

- [ ] No internet requests, CDNs, telemetry, or external downloads added (`CONCEPT.md` §7)
- [ ] Exact tag identity, ambiguity review, provenance, and totals verified on both `node:sqlite` and `sql.js`
- [ ] EN and RU UI labels updated (`src/locales/{en,ru}.json` + `npm run pack:locales`) and checked in both languages
- [ ] Synthetic data only — no private models, credentials, paths, or operational registers
- [ ] Verified with `npm run verify:public`, `npm test`, and relevant browser tests
