**English** · [Русский](SOMA.ru.md)

# Import an EDWall-Standard package

Choose **Advanced → EDWall-Standard** to view a standard and its revision history. Keep the original export and the profile recorded in its manifest.

EDWall-3D supports exchange schema **1.0.0** and profile **1** (`Tectum`; legacy profiles are accepted on import only, see [UPGRADING.md](UPGRADING.md)). The imported standard package and manual mapping decisions are stored locally inside the open project's SQLite database. No network connection to EDWall-Standard is required. Projects without an EDWall-Standard package continue using regular cards unchanged. Upgrading an older database (schema 1–24) happens automatically on open; the schema 23→24 Soma migration does not activate Soma by itself. Always back up your project before opening a newer schema.

## Importing an EDWall-Standard package

1. Open your project and choose **Table → Import EDWall-Standard**.
2. Pick **Choose XLSX** for a single workbook or **CSV folder** for the complete 22-file CSV set (all tables are required, including empty tables with headers). Do not use the regular register import for an EDWall-Standard package.
3. Review the EDWall-Standard project ID, revision, row counts, additions, changes, removals, and objects without an unambiguous class. Detailed preview shows up to 80 changed records. Close the dialog to cancel before applying.
4. Click **Apply**. Re-importing the same revision creates no duplicates. Once active, the button changes to **EDWall-Standard · …**, providing **Revision history** and **Activate saved revision**.

If validation fails, fix the package at its source and re-run the check. Modifying a package with an already used `package_id` requires a new identifier. Compatible manual attribute mappings carry over to newer revisions of the same project; review mappings whose units, types, or lookup lists changed.

Existing **Synapse 1.0.0** and **Kladis 1.0.0** packages can be imported unchanged. An identical package is skipped even when an older project used a different spelling of the profile in its schema dictionary. The stored digest, original package ID, history and active revision are preserved. To switch to an earlier revision, activate it from history. Schema 2.0.0 is outside this import contract.

Register imports and automatic geometry links preserve tag case and leading or trailing spaces. For example, ⟦A-1⟧ and ⟦ A-1⟧ identify different tags, where the brackets show the cell boundaries. A cell containing only whitespace is empty. Existing links in previously saved projects are retained.

## Object card behavior

- Mapping matches exact field names from `Mappings` dynamically against current model properties and imported rows, so import order does not require re-importing registers. Stored source values remain the basis for search, reports, and totals.
- Pick a **Standard class** manually if the class cannot be determined unambiguously. Switching **Stage** or **Discipline** updates the displayed requirements. **Requirements & rationale** shows constraints and override reasons.
- Standard fields are grouped in the main card body. When sources disagree, both values appear with clickable cell links back to each source row. Fields outside the standard remain accessible in the collapsed **Unmapped attributes** section with inline search.
- **Mapping** lets you override the source attribute for a specific field and object (**Auto** clears the override). Incompatible units are never silently converted.
- **In progress** marks tag codes that do not match the assigned class's tag mask; the tag remains linkable. Unknown class, missing rule, and validation errors have distinct messages. Passing a tag mask never confirms a 3D link by itself.
- In Desktop, connected database tables are evaluated like imported sheets; in Portable, local exports are used. Published data-mart snapshots include `soma_standard`, `soma_tags`, `soma_fields`, and `soma_requirements`, preserving the revision frozen in each snapshot.

## Limits and testing

- Package limits: up to **32 MiB**, **100,000 rows**, bounded XML expansion, plain text cells (formulas rejected), mask regex up to **2,048 characters**, 1.5 s worker timeout per validation batch.
- The synthetic `DEMO-02` fixture in `test/fixtures/soma-demo.zip` is for verification only. Run unit tests with `node --test test/soma.test.mjs`, and browser tests (after `npm run build:all`) with `node --test test/soma-browser.test.mjs`.
