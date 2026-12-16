[Русский](CONCEPT.ru.md) · **English**

# Kladis 3D Constitution

**First edition · approved by the owner on 16 December 2026**

**Kladis 3D** is being developed in a new project whose development history starts from scratch. The source codebase is material for the transfer only; its earlier history does not enter the new project. This is the first edition of the new project’s constitution. The owner approved it on 16 December 2026; approval is recorded in the header. Later changes are made in a new edition with the date, reason, and consequences for all three editions. Earlier editions are retained.

**Kladis 3D is a simple tool for combining 3D models with tags and attributes from multiple sources.** An engineer can select equipment in the model, see its details, and verify where each value came from. From any linked row, the engineer can return to the equipment.

**The main measure of usefulness.** An engineer opens a model and a register, indicates where the tags are stored, and immediately sees which rows could be linked to equipment without writing code, knowing SQL, or reformatting files to a Kladis 3D template. For example, selecting a pump in 3D shows its model designation from the specification, delivery date from the procurement database, and installation status from the site register in one card. Each value links to its original record.

This document sets requirements for product development. The actual capabilities and limitations of a given release are described by its README and release notes. Where the release text conflicts with the constitution, the constitution governs.

---

## 1. Two purposes, three editions, and the Live Demo

The product has two purposes:

1. **Single-user local work** — an engineer builds a project on their computer, links 3D models to registers, and verifies where values originated (Desktop and Portable HTML).
2. **Metabase integration** — linking a 3D model to a database and dashboards on a Metabase server, saved selections, and publication of verifiable versioned data marts from a local project.

| Edition | Purpose | Mandatory condition |
| --- | --- | --- |
| **Desktop** | One engineer works on a project on their PC, connects models and sources, verifies links, and updates data. | Core work with local files requires no internet, cloud accounts, or Metabase. The local server listens only on `127.0.0.1` by default; the PC owner enables LAN access manually for their personal phone. |
| **Portable HTML** | One engineer works where only a web browser is allowed. | One HTML file opens by double-clicking in a supported browser: no installation, separate EXE, scripts, server process, admin rights, or network. The project is stored outside the HTML and moves with its data. |
| **Metabase 3D Viewer** | Analysts and readers work with reports and databases on a Metabase server beside a 3D model and verify exact numbers. | The viewer links the model to Metabase records and saved selections under Metabase permissions. Local Kladis 3D publishes a data mart — a snapshot of selected data with its project, version, and refresh time — from which the source row of that version and its linked 3D object open. |

The **Live Demo** is not a fourth edition. It is an owner-authorized static client-side publication on GitHub Pages. It may use WASM and parse files in the browser, displays licenses and limitations, does not upload user data to a server, and makes zero network requests after the page has loaded. The Live Demo does not replace offline acceptance of Desktop and Portable.

**Portable is a full local edition, not a demonstration of Desktop.** It must keep a project across browser restarts, reuse parsed geometry, and export a verifiable versioned data mart for the same data. If a browser cannot grant persistent folder access, the available persistent browser storage is used with its honest limit stated; if no persistent storage is available, the limitation is shown in advance. Direct TCP to PostgreSQL, an inbound LAN server, external converters, and models that do not fit in the tab’s memory may be unavailable — these are declared limits of the connection method.

Editions may differ in connection methods, performance, and supported file sizes. **Given the same data and settings, link decisions, tag membership, attribute values and their origins, set membership, and totals must match.** Limits are shown before an operation starts. An unsupported file is never presented as an empty model.

---

## 2. From a row to an object and back

The primary flow is short and reversible:

1. Open a project, add one or more models, and choose a data source.
2. Before saving, see with concrete examples which model name or property will become a tag, which register column matches it, and which attributes enter the card. If there is no register yet, start from the model’s own tags.
3. Before saving, see three row groups with counts — **Linked**, **Needs review**, and **No 3D** — and inspect particular rows in each.
4. Select a row to see the equipment and its attributes. Select an object in 3D to see linked records from every connected source.
5. Return to the same table row with its previous filters, sort order, and scroll position.

The table remains useful without loaded geometry, and a model can be explored before connecting a register. A missing 3D link never hides a record from the user.

---

## 3. Accuracy matters more than match rate

A **Tag** is the identifier of an equipment item or object within a project. A **Link** defines which model objects belong to that code. An **Attribute** is a value from a specific source, such as model designation, mass, or installation status.

- By default, codes are compared strictly: case, leading zeros, and internal punctuation are significant. Original spelling is preserved. Similar spellings can be found by search, but similarity never authorizes merging records.
- For NWD, an exact name match is checked first; otherwise the full code is searched in property values. When several candidates exist, all are shown with the basis for each match; a human decides.
- One tag may represent an assembly of several objects, and one tag may have several work orders. A confirmed assembly and ambiguous candidates remain visually and structurally distinct.
- A user can verify, change, and revoke a link. After replacing a model, Kladis 3D shows which confirmations remain valid and which need re-verification.

**Control case.** A register lists `1140-UX-001`, while the model contains `1140-UP-001`. These are different tags. If the source code appears in the properties of two other objects, both enter review; until the engineer decides, neither is treated as confirmed.

---

## 4. Every value has a source

Every card value opens its origin: a model property, a spreadsheet cell, a database record, or a document excerpt. Source and version are visible. Manual edits and calculated fields are marked separately.

If two registers report different statuses for the same pump, Kladis 3D shows both values with their source names and lets the user choose the priority for that field. Import order alone never settles a conflict. An empty cell, zero, and a missing record mean different things.

On re-import, Kladis 3D reuses saved settings and previews additions, changes, deletions, and conflicts before applying them. Re-importing the same data creates no duplicates. Source files remain untouched.

---

## 5. Totals are verifiable

Every metric states what is counted: equipment items, work orders, rows, or 3D objects. Joining other tables or geometry never silently inflates counts. Unlinked records remain visible in the source totals. Any exclusion is explained by a visible filter or calculation rule.

**Control case.** A pump has two work orders costing 100 and 200, and consists of three model objects. Kladis 3D and Metabase both show 1 pump, 2 work orders, and a total of 300. Removing the 3D link preserves both orders and the cost.

Users see the date and revision of every published data mart. Working-project changes reach a report only with the next publication. If publication fails, the previous version remains available. An old link opens the specified revision or reports that it is unavailable; silently substituting newer live data is forbidden.

---

## 6. Simplicity, sets, and scale

- Model, search, table, and card stay in the foreground, with a clear entry to 3D tools. Source setup, complex calculations, and publishing open on demand.
- **Save to set** captures the current search or filter result, recognized document tags, selected Excel-sheet tags, a database-query selection, or a tree/3D selection. The result can be narrowed before saving; in Excel, all recognized sheet tags can be saved at once. Plain import does not create sets automatically.
- A set spans all pages of the selection and deduplicates each exact code, including tags without 3D. A selected untagged object is saved as the object itself. Results can be saved as a new set or appended to an existing one without duplicating tags or objects. Saved sets open and are edited in **Sets**; changing a source does not silently recalculate a set.
- These rules are the same in Desktop and Portable; Portable receives database data from local exports. Saving a set never changes source rows, source totals, or previously published Metabase data marts. There is no standalone table-comparison tool; the re-import diff preview remains.
- On large models, users choose the parts they need. NWD branches stay unloaded on open and after reload and are enabled in the tree or opened through a confirmed link. Unloaded, hidden, and unlinked states are distinguishable on screen.
- Long operations show progress. Errors explain what has been saved and what to do next; partial results are explicitly marked.
- Working with several models, registers, and revisions does not require reconfiguring every mapping. Project data is isolated.

---

## 7. Data under the owner’s control: network and boundaries

**Kladis 3D must not make internet requests in any mode.** Desktop runs locally on `127.0.0.1` by default. The owner enables LAN access manually for their personal phone or local Metabase integration.

Connections to data and services are restricted to local infrastructure. Loopback, private IPv4 addresses, and internal hostnames explicitly enabled by the owner in an allowlist are permitted only if the name resolves to private IPv4 addresses on every check. HTTPS preserves TLS SNI. The rule is checked for every new connection and every redirect: a public address, a mixed DNS answer, or a redirect outside the allowlist is rejected. The HTTP headers `Forwarded` and `X-Forwarded-For` are accepted only from an explicitly trusted proxy in the configured list; a local sender address alone earns no trust. An invalid chain is rejected.

Internet tunnels, cloud intermediaries, and downloading missing components from the internet are not used. The Live Demo makes no network requests after its initial page load. Optional local AI may assist the main flow, but the flow must work without it; weights and models are not included in Portable.

By default, data stays with the owner, who chooses folders, sources, recipients, and published fields. Connecting one source does not grant access to sibling folders or the whole project. Passwords and connection strings are never written into portable projects, exports, logs, or URLs. Publication sends only selected data and preserves Metabase permissions.

Projects can be saved, transferred, restored from backups, and exported in standard formats. Before an irreversible action, the user sees its consequences and can preserve the original state. New versions are verified on copies. Changing the application’s name or version must not orphan existing projects: legacy environment variables, identifiers, and data directories are supported by a transition layer, and migration uses a backup without modifying the old directory. Removing the transition layer is a separate owner decision.

---

## 8. Boundaries and priorities

Kladis 3D links and explains data. Geometry authoring stays in CAD, primary data management stays in source systems, and team access, permissions, and analytical dashboards stay on the Metabase server. Local Kladis 3D is designed for one user and is not intended for simultaneous multi-user editing inside the application. Personal mobile viewing, presentations, and AI may assist the main flow, which must work without them.

Priority order: first eliminating risks of data loss, false links, and wrong totals; then simplifying the path from raw files to a verified result. Every new capability is judged by a concrete engineer’s or analyst’s task and its effect on that path. The owner fixes which capabilities are in a release scope; scope decisions do not override these priorities.

---

## 9. How we verify and what counts as ready

For every affected edition, the corresponding scenario is verified on a reproducible fixture with a known expected result.

| Check | Success criterion |
| --- | --- |
| First project in Desktop and Portable | Without developer help, an engineer links a model to a register, finds review items, and navigates from 3D to the right row and back; after saving and reopening, the data is present. |
| Multiple sources | On identical data, Desktop and Portable match in card values, origins, disputed links, and totals; import order does not change the outcome. |
| Sets | Filter, search, documents, Excel, and DB export produce the same exact codes; saving from page 2 takes the whole filtered result without duplicates; reopening selects the same items; appending does not change membership. |
| Updates | Re-importing identical data preserves row counts; source replacement previews differences; an open project retains confirmed links, and a model replacement shows what needs re-verification. |
| Portable | On a PC without installed Kladis 3D and without network, the user opens the HTML from a moved folder, links data, saves the project, and opens it again; after a browser restart the project, geometry cache, and data mart are still available. |
| Metabase | Clicking a row or tag on a dashboard highlights the corresponding 3D object; saved selections restore; two separate publications open their own revisions and objects, and sums and counts match the source. |
| Migration from an earlier version | After migration, an existing project yields the same links, attributes, origins, and totals; the old directory is unchanged; rerunning migration creates no duplicates. |
| Bad input and limits | A corrupt, truncated, or unsupported file gets a clear error and is not shown as an empty model; a limit is visible before an operation; exceeding a parsing budget stops work without a hang, memory exhaustion, or project damage. |
| Network | Desktop, Portable, and the Metabase contour make no internet requests; the Live Demo makes none after page load; a forged non-trusted-proxy header, a redirect, or a DNS answer to a public address is rejected. |
| Installation and integrity | Installation without admin rights, update, and uninstall preserve data and require explicit consent to delete it; downloaded artifacts match the published SHA-256, and version, tag, filenames, and application information are consistent. |

**Evidence rules.** Every blocking defect has a reproducing test or command before the fix and a regression check after it. Claims such as “zero-dependency”, “10 million triangles”, or “N times faster” are published only with a fixture, method, and measured result; otherwise they are goals, not facts. An unsupported capability is named explicitly. A green unit-test suite does not replace an end-to-end scenario on the final artifact.

**Release rule.** A release gets GO only when all applicable scenarios pass on the final artifacts, automated checks are green on the same commit, no blocking defects remain open, and known limitations are published. For manual checks, the date, tester, artifact SHA-256, and result are retained. The owner records the release decision.

**Release integrity.** Final files are built once from the verified commit; after signing, attestation, and verification they are not rebuilt. Publication runs from a protected environment with least privilege and a modern trusted-publishing flow, without a long-lived token. Version, name, and filenames come from one source and are checked in CI. A failed release is fixed in a new prerelease version, not by overwriting a tag or already published bytes. Secrets and personal data must not enter the public tree or its history; after a leak the affected credentials are considered compromised and replaced.

---

## 10. Language

**The language of development and of the application is English.** Source code, comments, error messages, commits, public technical documentation, and new project materials are written in English. The Desktop, Portable HTML, and Metabase 3D Viewer interfaces are in English by default. Russian is available to the user in settings. Changing the language does not change data, links, origins of values, or totals. The Live Demo follows this policy within its available settings.

**Approval.** The owner approved the first edition on 16 December 2026. The change from the draft records that the language of development and of the application is English and that Russian is available in interface settings. Consequences for the three editions: Desktop, Portable HTML, and Metabase 3D Viewer use English by default and offer a Russian language choice in settings. The Russian edition of the constitution is retained.

This document changes principles only by an explicit owner decision recorded in a new edition with the date, reason, and consequences for all three editions. Earlier editions are retained.
