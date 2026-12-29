**English** · [Русский](README.ru.md)

# EDWall-3D

EDWall-3D connects the equipment you see in a 3D model to the engineering records that describe it. Engineers and model coordinators can check which physical object a register entry refers to, trace a value back to its source and review what changed when a new model arrived.

**[Download Portable for Edge or Chrome](https://github.com/Kivian-hub/EDWall-3D/releases/latest/download/EDWall-3D-Portable.zip)** · [Other downloads](#downloads) · [User guide](docs/README.md)

## What you can check in the model

- **Does the register match the model?** Link Excel or CSV rows to equipment by tag. Select a row to locate its object, or select the object to see its records. Rows with several possible matches and rows with no geometry stay visible for review.
- **Where did a value come from?** If sources disagree, compare the original cells and open the relevant page of an attached PDF. You can see the evidence before choosing which value to use.
- **Did a link survive a revision?** Compare two IFC files, inspect objects that disappeared from the newer version and review proposed replacements before accepting them.
- **Can a colleague see the same issue?** Isolate the equipment, cut a section and save the viewpoint. Share the view with a comment or export an interactive HTML report that opens offline.
- **Who suggested a change and why?** Open **Project → Project history** in Portable to record proposals, decisions and their reasons. The history travels with the project backup. If your register lives in a database, you can work offline with a CSV, Excel or SQLite export.

You can work directly with your own model, register and documents. In an EDWall project, [Standard](https://github.com/Kivian-hub/EDWall-Standard) supplies the data definitions. [Audit](https://github.com/Kivian-hub/EDWall-Audit) is where the team reviews the engineering values. In 3D, the team checks that those records point to the right objects.

**This is an early alpha version of the product, tested on synthetic data.** Work on copies of your files.

## Open a project

Extract the whole ZIP to a writable folder and open `EDWall-3D.html` in Edge or Chrome. Portable works offline without installation or administrator rights. Choose a project folder to keep your work, or select **Demo** under **Built-in examples** to explore the interface.

![In Portable, find V3_NE_HI, compare its status in Excel and CSV, then open the original Excel row](docs/images/demo-walkthrough.gif)

[Model overview](docs/images/overview-en.png) · [Valve card](docs/images/valve-en.png) · [Status sources](docs/images/conflict-origins-en.png) · [Passport, page 2](docs/images/passport-pdf-en.png)

If you chose an in-memory project, use **Download backup** before closing the tab. Keep the archive with the models and attachments. [Restore a project](docs/PORTABLE-PROJECT-ARCHIVE.md)

## Document links and PDF checks

Open Documents and apply your Standard rules before adding PDFs. PDF tag check uses offline OCR for pages without text. Review the highlights against the drawing, especially letters that resemble digits. Audit can capture missed labels, record decisions and export PDF and Excel reports. Only accepted matches from checked reviews are eligible for Handover. Check saved PDFs to apply new rules to earlier revisions. Choose Save report for Audit and open the report in Audit to record comments and proposed corrections. Findings do not create equipment tags.

Document links shows the source page, revision and decision history for each tag. Confirm or reject a finding, or link a document to several tags, one per line. Save the register to exchange it with the same project in Audit, Handover or Hub. The register and the PDF report include excerpts and comments, without the original files. Share them only with authorized recipients.

## Downloads

| File | When to use it |
| --- | --- |
| [Portable ZIP](https://github.com/Kivian-hub/EDWall-3D/releases/latest/download/EDWall-3D-Portable.zip) | Start here for offline work on one computer. Open `EDWall-3D.html` after extraction. |
| [Server for Windows](https://github.com/Kivian-hub/EDWall-3D/releases/latest/download/EDWall-3D-Server-Windows.zip) | For a dedicated Windows x64 workstation. Extract to a new writable folder and follow `START.html`. The unsigned server runs locally on `127.0.0.1`. |
| [EDWall Portable Suite](https://github.com/Kivian-hub/EDWall-Hub/releases/latest/download/EDWall-Portable.zip) | Work with Hub, Standard, Audit and Handover alongside 3D. |

The **Source code** archives on the [release page](https://github.com/Kivian-hub/EDWall-3D/releases/latest) are for developers. To verify either 3D ZIP, compare its SHA-256 with [SHA256SUMS.txt](https://github.com/Kivian-hub/EDWall-3D/releases/latest/download/SHA256SUMS.txt) from the same release.

[Windows server instructions](docs/QUICKSTART.md#server-on-windows-x64) · [Earlier Desktop installations](docs/UPGRADING.md) · [Network settings](docs/NETWORK-MODES.md)

## Working with your own model

- **Open a model.** Use IFC2x3 or IFC4, Navisworks NWD/NWC with embedded geometry (DbCache), or AVEVA RVM with optional ATT. Export a self-contained model first if you have an NWF. [Try your own files](docs/QUICKSTART.md#try-your-own-files) · [Examples and format limits](examples/README.md)
- **Match a register.** Import Excel or CSV. Check case, spaces and leading zeros before accepting a match. Keep unmatched rows for review. [Review ambiguous links](docs/images/linking-review-en.png) · [Import an EDWall-Standard package](docs/SOMA.md)
- **Inspect equipment.** Hide nearby objects, [cut a section](docs/images/section-en.png) or save a view. The screenshots use [Atlas with the light theme](docs/QUICKSTART.md#choose-a-layout).
- **Share a view.** A [read-only report](docs/VIEWER-QUICKSTART.md#english) focused on one valve can contain the entire model. Check the [report contents](docs/SNAPSHOT-REPORT.md) before sharing. [Dashboard integrations](docs/INTEGRATIONS.md)

## Help and development

[Common problems](docs/README.md#troubleshooting) · [Supported formats and limits](docs/LIMITS.md) · [Report a problem](https://github.com/Kivian-hub/EDWall-3D/issues/new/choose) · [Security and privacy](SECURITY.md)

Use a small example when reporting a problem. Keep real project files, private paths and credentials out of public issues.

[Build and test](docs/DEVELOPMENT.md) · [Benchmarks](docs/BENCHMARK.md) · [Release notes](docs/RELEASE-NOTES.md) · [Changelog](CHANGELOG.md) · [Contributing](CONTRIBUTING.md) · [Code of conduct](CODE_OF_CONDUCT.md) · [Support](SUPPORT.md)

[Apache License 2.0](LICENSE) · [Notices](NOTICE) · [Third-party licenses](docs/COMPONENTS.md)

EDWall-3D is independent of Autodesk, AVEVA, Microsoft and the dashboard vendors.
