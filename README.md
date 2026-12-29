**English** · [Русский](README.ru.md)

# EDWall-3D

The equipment register says the valve is **Ready**. The crew on site says **In progress**. With EDWall-3D you can find the valve in the model, open both spreadsheet rows and check the relevant page of the equipment passport.

**[Download Portable for Edge or Chrome](https://github.com/Kivian-hub/EDWall-3D/releases/latest/download/EDWall-3D-Portable.zip)** · [Other downloads](#downloads) · [User guide](docs/README.md)

**This is an early alpha version of the product, tested on synthetic data.** Start with the included example or a copy of your files.

## Find the valve

1. Extract the entire ZIP to a folder you can write to. Open `EDWall-3D.html` in Edge or Chrome. It runs offline without an installer or administrator rights.
2. Under **Built-in examples**, choose **Demo**. When the pump station appears, open **Search** and enter `V3_NE_HI`, the valve’s equipment tag. Select that result to highlight one valve.
3. Expand **Value sources** on the valve card. Follow the cell links to compare **Ready** in `register-en.xlsx` (Register, A3) with **In progress** in `site-update.csv` (B2 and B3).

![From the pump station to the selected valve, its conflicting status values and the linked Excel row](docs/images/demo-walkthrough.gif)

[See the valve card at full size](docs/images/valve-en.png) · [Open the passport on page 2](docs/images/passport-pdf-en.png) · [Try the sample files](docs/QUICKSTART.md#try-your-own-files)

Now search for `NEW-007`. This spare pump is listed in the register. It has no geometry to highlight in the model.

**Keep your work.** Use **Choose project folder** to work in a folder. If you chose an in-memory project, click **Download backup** before closing the tab. Keep the full archive with the models and attachments. [Restore a project](docs/PORTABLE-PROJECT-ARCHIVE.md)

## Downloads

| File | When to use it |
| --- | --- |
| [Portable ZIP](https://github.com/Kivian-hub/EDWall-3D/releases/latest/download/EDWall-3D-Portable.zip) | Start here for offline work on one computer. Open `EDWall-3D.html` after extraction. |
| [Server for Windows](https://github.com/Kivian-hub/EDWall-3D/releases/latest/download/EDWall-3D-Server-Windows.zip) | For a dedicated Windows x64 workstation. Extract to a new writable folder and follow `START.html`. The unsigned server runs locally on `127.0.0.1`. |
| [EDWall Portable Suite](https://github.com/Kivian-hub/EDWall-Hub/releases/latest/download/EDWall-Portable.zip) | Work with Hub, Standard, Audit and Handover alongside 3D. |

The **Source code** archives on the [release page](https://github.com/Kivian-hub/EDWall-3D/releases/latest) are for developers. To verify either 3D ZIP, compare its SHA-256 with [SHA256SUMS.txt](https://github.com/Kivian-hub/EDWall-3D/releases/latest/download/SHA256SUMS.txt) from the same release.

[Windows server instructions](docs/QUICKSTART.md#server-on-windows-x64) · [Earlier Desktop installations](docs/UPGRADING.md) · [Network settings](docs/NETWORK-MODES.md)

## Working with your own model

- **Open a model.** Use IFC2x3 or IFC4, Navisworks NWD/NWC with embedded geometry (DbCache), or AVEVA RVM with optional ATT. Export a self-contained model first if you have an NWF. [Examples and format limits](examples/README.md)
- **Match a register.** Import Excel or CSV. Check case, spaces and leading zeros before accepting a match. Keep unmatched rows for review. [Review ambiguous links](docs/images/linking-review-en.png) · [Import an EDWall-Standard package](docs/SOMA.md)
- **Inspect equipment.** Hide nearby objects, [cut a section](docs/images/tools-dark-en.png) or save a view. Under [Themes → Interface](docs/images/chooser-en.png), try [Atlas](docs/images/overview-en.png) or [EIMS](docs/images/conflict-origins-en.png). Click **Apply** to save your choice.
- **Share a view.** A [report focused on one valve](docs/images/dashboard-viewer-en.png) can contain the entire model. Check the [report contents](docs/SNAPSHOT-REPORT.md) before sharing. [Dashboard integrations](docs/INTEGRATIONS.md)

## Help and development

[Common problems](docs/README.md#troubleshooting) · [Supported formats and limits](docs/LIMITS.md) · [Report a problem](https://github.com/Kivian-hub/EDWall-3D/issues/new/choose) · [Security and privacy](SECURITY.md)

Use a small example when reporting a problem. Keep real project files, private paths and credentials out of public issues.

[Build and test](docs/DEVELOPMENT.md) · [Benchmarks](docs/BENCHMARK.md) · [Release notes](docs/RELEASE-NOTES.md) · [Changelog](CHANGELOG.md) · [Contributing](CONTRIBUTING.md) · [Code of conduct](CODE_OF_CONDUCT.md) · [Support](SUPPORT.md)

[Apache License 2.0](LICENSE) · [Notices](NOTICE) · [Third-party licenses](docs/COMPONENTS.md)

EDWall-3D is independent of Autodesk, AVEVA, Microsoft and the dashboard vendors.
