**English** · [Русский](SOMA.ru.md)

# Import an EDWall-Standard package

In **Portable**, choose **Advanced → EDWall-Standard** (in **Desktop**, open **Tables and data → Import EDWall-Standard**) to view a standard and its revision history. Keep the original export and the profile recorded in its manifest.

The preview shows **Basic format 1.0.0** for a 22-table package and **EDWall-3D** profile version **1** for schema **1.1.0**. The original profile stays in the manifest. The imported standard package and manual mapping decisions are stored locally inside the open project's SQLite database. No network connection to EDWall-Standard is required. Projects without an EDWall-Standard package continue using regular cards unchanged. Upgrading an older database (schema 1–24) happens automatically on open; the schema 23→24 Soma migration does not activate Soma by itself. Always back up your project before opening a newer schema.

## Importing an EDWall-Standard package

1. Open your project and choose **Tables and data → Import EDWall-Standard** (Desktop) or **Advanced → EDWall-Standard** (Portable).
2. Pick **Choose XLSX** for a single workbook or **CSV folder** for the complete CSV set (23 tables for 1.1.0, 22 for 1.0.0). All tables are required, including empty tables with headers. Do not use the regular register import for an EDWall-Standard package.
3. Review the EDWall-Standard project ID, revision, row counts, additions, changes, removals, and objects without an unambiguous class. Detailed preview shows up to 80 changed records. Close the dialog to cancel before applying.
4. Click **Apply**. Re-importing the same revision creates no duplicates. Once active, the button changes to **EDWall-Standard · …**, providing **Revision history** and **Activate saved revision**.

For schema 1.1.0, the importer verifies table counts, keys, references, ordered mask lists, the package content checksum and the full publication checksum before applying. The exact `StandardSnapshot` text is retained in every saved revision in the project's SQLite database. Selecting a saved revision restores its snapshot and rules while retaining the project's 3D links. If validation fails, the active revision and history stay intact. Export the corrected publication again. Compatible manual attribute mappings carry over to newer revisions of the same project; review mappings whose units, types, or lookup lists changed.

Existing **Synapse 1.0.0** and **Kladis 1.0.0** packages can be imported unchanged. An identical package is skipped even when an older project used a different spelling of the profile in its schema dictionary. The stored digest, original package ID, history and active revision are preserved. To switch to an earlier revision, activate it from history. Schema 2.0.0 is outside this import contract.

Register imports and automatic geometry links preserve tag case and leading or trailing spaces. For example, ⟦A-1⟧ and ⟦ A-1⟧ identify different tags, where the brackets show the cell boundaries. A cell containing only whitespace is empty. Existing links in previously saved projects are retained.

## Object card behavior

- Mapping matches exact field names from `Mappings` dynamically against current model properties and imported rows, so import order does not require re-importing registers. Stored source values remain the basis for search, reports, and totals.
- Pick a **Standard class** manually if the class cannot be determined unambiguously. Switching **Stage** or **Discipline** updates the displayed requirements. **Requirements & rationale** shows constraints and override reasons.
- Standard fields are grouped in the main card body. When sources disagree, both values appear with clickable cell links back to each source row. Fields outside the standard remain accessible in the collapsed **Unmapped attributes** section with inline search.
- **Mapping** lets you override the source attribute for a specific field and object (**Auto** clears the override). Incompatible units are never silently converted.
- A tag passes when its full text matches any available mask for the class, with case and whitespace preserved. **Designation rules** shows the masks in order and the class where each list was assigned. If no mask matches and one could not be evaluated, the card shows **Designation check incomplete**. **In progress** marks a definite mismatch. Tags remain linkable in either case.
- In Desktop, connected database tables are evaluated like imported sheets; in Portable, local exports are used. Published data-mart snapshots include `soma_standard`, `soma_tags`, `soma_fields`, and `soma_requirements`, preserving the revision and validation results for the published selection. The complete standard stays in the project database.

## Limits and testing

- Package limits: up to **32 MiB**, **100,000 rows**, up to 32 MiB per expanded XML part and 64 MiB for the entire expanded XML input, plain text cells (formulas rejected), mask regex up to **2,048 characters**, 1.5 s worker timeout per validation batch.
- The synthetic `DEMO-02` fixture in `test/fixtures/soma-demo.zip` is for verification only. Run unit tests with `node --test test/soma.test.mjs`, and browser tests (after `npm run build:all`) with `node --test test/soma-browser.test.mjs`.
