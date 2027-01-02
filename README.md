**English** · [Русский](README.ru.md)

# EDWall-3D

### Check model objects against records

Use a model and equipment register to locate valve V3_NE_HI. Compare the status in two sources and identify the cells that need review.

**[Download for Windows](https://github.com/Kivian-hub/EDWall-3D/releases/download/v2027.01.02.2/EDWall-3D-1.3.0-rc.14-Setup.exe) · [Run without installing](https://github.com/Kivian-hub/EDWall-3D/releases/download/v2027.01.02.2/EDWall-3D-Portable.zip) · [All five applications](https://github.com/Kivian-hub/EDWall-Hub/releases/download/v2027.01.02.2/EDWall-Portable.zip) · [Other versions](docs/DOWNLOADS.md) · [First steps](docs/FIRST-STEPS.md#en)**

Choose Portable for practice. Ask the administrator for the server address and individual permissions for team work. Keep practice data separate.

**Engineers** can use the [worked example](docs/FIRST-STEPS.md#en). **Administrators** manage [server access](docs/SERVER.md). **Developers** use [build and test instructions](CONTRIBUTING.md). Source files, tests and automation are optional for engineers.

[Linux v2027.01.02.1](https://github.com/Kivian-hub/EDWall-3D/releases/tag/v2027.01.02.1)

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

## Local documents and model data

Use Documents to find model tags in drawings and tables, compare them with objects and make 3D sets. Pages without text are read locally with OCR. Check the highlights against the drawing.

Documents and their links stay in 3D. Open the original in Audit to create or review records for the engineering information system. In Portable, Send register to Audit submits only tags and attributes from loaded models. Check the preview and folder permissions first. You can load the resulting Audit register back into Document links. In a drawing, expand the list of tags and choose Documents from Audit beside a tag to see other references, revisions, pages and decisions for the same project.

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
- **Inspect equipment.** Hide nearby objects, [cut a section](docs/images/section-en.png) or save a view. The screenshots use [the light theme in an earlier release](docs/QUICKSTART.md#choose-a-layout).
- **Review model revisions.** Follow the [model review guide](docs/MODEL-REVIEW.md) to assign issues, check replies and review the next revision.
- **Share a view.** A [read-only report](docs/VIEWER-QUICKSTART.md#english) focused on one valve can contain the entire model. Check the [report contents](docs/SNAPSHOT-REPORT.md) before sharing. [Dashboard integrations](docs/INTEGRATIONS.md)

## Help and development

[Common problems](docs/README.md#troubleshooting) · [Supported formats and limits](docs/LIMITS.md) · [Report a problem](https://github.com/Kivian-hub/EDWall-3D/issues/new/choose) · [Security and privacy](SECURITY.md)

Use a small example when reporting a problem. Keep real project files, private paths and credentials out of public issues.

[Build and test](docs/DEVELOPMENT.md) · [Benchmarks](docs/BENCHMARK.md) · [Release notes](docs/RELEASE-NOTES.md) · [Changelog](CHANGELOG.md) · [Contributing](CONTRIBUTING.md) · [Code of conduct](CODE_OF_CONDUCT.md) · [Support](SUPPORT.md)

[Apache License 2.0](LICENSE) · [Notices](NOTICE) · [Third-party licenses](docs/COMPONENTS.md)

EDWall-3D is independent of Autodesk, AVEVA, Microsoft and the dashboard vendors.

## Sharing a project

**With Hub.** On the same computer, configure one project per server and set the process variable `EDWALL_HUB_CONFIG` to that module's private connection file. Use the same project name throughout. Restart the server. Restoring the connection retries pending changes. Check the displayed connection status before using cached data.

**Without Hub, including Portable.** In Audit, review the PDF and mark it as checked. Choose **Excel** or **CSV** under **Register format**. Save confirmed links for Handover separately. In the receiving module, open **Document links**, load the register, check the project and confirm. Transfer the original file without editing or resaving it. Use the PDF or Excel review report for comments. Documents and links created in 3D stay there. Export model tags separately for Audit. Keep all files in storage authorized for the project.

## Обмен данными проекта

**С Hub.** На одном компьютере настройте один проект на каждый сервер. Задайте каждому процессу свою переменную `EDWALL_HUB_CONFIG` с путём к закрытому файлу подключения этого модуля. Название проекта должно совпадать. Перезапустите сервер. При восстановлении связи сервер повторит передачу. Перед работой с сохранёнными записями проверьте состояние подключения.

**Без Hub, в том числе в Portable.** В Audit завершите проверку PDF и нажмите «Проверен». В поле «Формат реестра» выберите **Excel** или **CSV**. Отдельно сохраните подтверждённые связи для Handover. В принимающем модуле откройте «Связи с документами», выберите файл, проверьте проект и подтвердите загрузку. Передавайте исходную выгрузку без правок и пересохранения. Для замечаний используйте отчёт в PDF или Excel. Документы и связи из 3D остаются в 3D. Теги модели для Audit можно сохранить отдельно. Храните файлы только в разрешённой папке проекта.

## Project selection and revisions

Choose the project before opening a model. In document links, use the tag passport and revision selector to compare the model with checked Audit documents. Local drawings and their links remain in this project in 3D. Only source model records can be shared with Hub.

## Выбор проекта и ревизии

Выберите проект перед открытием модели. В связях с документами откройте паспорт тега и выберите ревизию для сверки модели с документами Audit. Загруженные в 3D чертежи и их связи остаются в этом проекте 3D. В Hub передаются только записи из самой модели.
