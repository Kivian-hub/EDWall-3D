# EDWall 3D · Model review / Проверка модели

## Русский

В Portable откройте IFC и выберите импорт элементов. Введите точный тег, GlobalId, RecordId или код изделия в поиске и нажмите Enter. Карточка показывает исходную точку размещения IFC в единицах модели. Для осмотра пары введите GlobalId второго элемента из того же проекта и нажмите Enter. Переключайтесь между обозначениями и кнопкой «Показать оба объекта». Даже при полном перекрытии можно увидеть каждый объект отдельно.

Перед передачей в Audit проверьте проект, выборку, список полей и количество строк. Одна строка соответствует одному физическому объекту IFC. Модель остаётся источником значений. Локальные таблицы, фрагменты, документы и их связи остаются в 3D. Пользователь Portable указывает имя самостоятельно. Отозвать сохранённые копии нельзя. Статус доставки не означает, что инженер утвердил данные.

Для ограниченного доступа на сервере администратор включает отдельный режим scope-1 и назначает права в проекте. Откройте /access на этом ПК, войдите, укажите проект и редакцию. Поиск, открытие записи, сохранение отчёта, предоставление доступа группе и выгрузка проверяются отдельно. Для личного представления оставьте получателей пустыми. Сохранение под тем же именем обновляет состав и получателей. Если изменились права, редакция или значения, запросите новую проверку. При отзыве повторный вход с прежними правами невозможен. Полная геометрия доступна только в доверенной локальной копии.

## English

Search for an exact tag, GlobalId, RecordId or equipment ID and press Enter. The card shows the placement in project units. Enter a second GlobalId and use the two tag buttons or Show both objects. For Audit, confirm the project, field list and row count. Portable uses a declared identity. Its saved copies cannot be revoked. Review acceptance is separate from transport.

### Local training tools

Run offline with Node 24 and the project dependencies. Keep a separate folder for each project. Output folders and report files must be new.

    node scripts/export-model-facts.mjs model.ifc export.json output
    node scripts/inspect-model-revisions.mjs pairs.json old.ifc new.ifc changes.json

The export plan contains projectId (exact IFC project), revision, createdAt (UTC), sourceSha256 and exports. Each request has a unique packageId, selection (an array of GlobalIds or "all") and fields (for example Module, Discipline and RecordId). This produces synthetic E10 review inputs with an XLSX preview. It is a trusted host tool. Never expose a raw model or this command to a scoped client.

The pair plan contains project, before and after (SHA-256 of each IFC) and pairs of the form {"id":"CL-001","ids":["first GlobalId","second GlobalId"]}. Results retain added and removed IDs, duplicate identifiers, changed placement and mixed-script labels. An unresolved pair requires manual review. Mesh penetration checks assume closed solids. Treat boundary contact and incomplete geometry separately. Do not automatically accept a response based on its text.

### Named local sessions

Install the private configuration outside the served folders. Set TECTUM_ROLE_POLICY_FILE to the policy path before starting the service on loopback. Legacy v1/v2 policies keep their existing access model. For restricted review use schema edwall.3d.scope-1 with actors. Give each actor a separate id, private token, active state, compatibility role reader, projects ["primary"], positive epoch and grants. A grant has account, role (R01–R17), approved_by, applied_by, epoch, scope, actions and fields. See server/model-scope.mjs for all ten mandatory scope dimensions. Use different accounts for approval, application and use. Change the epoch and all current grants together on reassignment. R17 has service events only.

The adjacent private file with suffix .models.json uses schema edwall.3d.review/1 and records with scope and data. Use only trusted host projections, including verified Audit references for the same project, revision and exact tag. Never populate it from a browser upload. Set data.id to scope.object_id. Bind model geometry to the IFC digest. For clashes attach the exact pair and result from the version comparison. For installation attach the planned tag and position separately from the measurement. Back up policy and model index securely and separately from the database. Restore the matching database, index and policy on an isolated host and require new sessions.

The server checks POST /api/model-review per operation. Actions include search, card, count, link, save_view, open_view, export_view, distribution, history, assign, reply, verify, confirm and record_actual. Updates carry the current version and a reason. View recipients require their own current permissions. The scoped page exposes search, view management and export. Workflow updates use the host API. The host-side E17 function requires an active project binding, independent authorizations and exact E04, E16, E10 and IFC references. It does not export local documents or E11 contents.

### Duplicate tags and returns

In Portable, type the complete original GlobalId and press Enter. For an IFC tag shared by two EDWall elements the card lists both records. Select one to see its own placement and export that object. Select all to retain both GUIDs. The register counts distinct tags separately from physical objects. A model export counts one row per GUID.

For a CT-3 E19 request, run the following on an isolated host with local copies. The older return-model profile remains available separately.

    node scripts/accept-model-return.mjs E19 local-release model.ifc approved-pins.json receipt.json

The local release directory contains E17, evidence.json and snapshot.json. Supply projectCode, projectId (Standard UUID), e17 and e19 (manifest hashes), and evidence (local appendix hash) from independently verified inventories. The command compares both revisions, location, source IFC and full parent reference before writing an immutable receipt. An exact repeat is harmless. Keep the original receipt and release. A response requires another approved grant bound to the return and a later E16. A property recheck never authorizes complete delivery.

## Named coordination on this PC

Sign in at /access and open Model coordination. Select the project and original revision. Model quality reads the authorized IFC properties and the design source. Each cell shows valid fields divided by applicable fields. The delay chart shows the longest outstanding delay per assigned author in calendar days on the chosen date. Save analysis creates a private, immutable view. Choose the same project, revision and name to open it again. Explore in 3D displays only authorized triangles in the selected module. Drag, use arrow keys or press + and − to navigate. A recipient opens an issued image by its snapshot ID. Already saved external copies cannot be revoked.

Host API: POST /api/auth/login then POST /api/model-review using the named session on loopback. The trusted host adds coordination to the private index. Store design JSON, the RecordId to GlobalId map, IFC revisions, verified Audit reference index and viewer captures under <policy>.inputs by SHA-256 plus the extension .json, .ifc or .png. Keep this directory, the index and credentials outside web roots. Back them up separately with the matching database. Bind grants via coordinationScope and deliveryScope. Only include approved property names, document reference digests, capture recipients and current account epochs. The server reads geometric solids itself. A clear result covers the selected pair only.

Use project, revision and sourceSha256 from the original release for the following actions. R04 calls scan_model, then assign_issues with items (id, version, responsible, due, reason). R01 opens issue_inbox and uses receive_issues with id and version, then reply_issues with a reason per item and target (revision, phase and sha256 of the next authorized local IFC). R04 calls verify_issues with that target, current versions and reasons. Reassign unresolved issues before requesting a later revision. Read issue_report with asOf in YYYY-MM-DD. Changes in a batch commit together. The coordinator cannot edit the submitted design or answer on behalf of a discipline.

Use export_audit with approved id, guid, fields and lang (en or ru) for one model-only E10 and workbook. audit_links requires the exact ID, GUID and tag of a verified Audit reference. Snapshot actions use project, revision and id. R04 submits a pinned capture with submit_snapshot. R05 reads its bytes via preview_snapshot before issue_snapshot. Each step requires version, sha256 and sourceSha256. Only the designated R08 can open_snapshot. R04 or R05 may revoke_snapshot or inspect snapshot_log. Authorization is checked on every access.

## Именная координация на ПК

Войдите через /access, укажите проект и редакцию. В разделе «Координация модели» откройте «Качество модели». Карта показывает долю верных полей по модулю и дисциплине. График показывает наибольшую просрочку по открытым замечаниям каждого автора в календарных днях. Для личного среза введите имя и нажмите «Сохранить анализ». Чтобы увидеть его снова, укажите тот же проект, редакцию и имя. Для просмотра геометрии укажите модуль и нажмите «Открыть в 3D». Вращайте модель мышью или стрелками, меняйте масштаб плюсом и минусом. Получатель вводит код согласованного снимка и нажимает «Просмотреть выданный снимок».

Эксперт R04 направляет замечание автору R01 своей дисциплины. Автор получает задание, исправляет модель в САПР и отвечает с новой редакцией. Только повторная проверка по исходному GUID и фактическому полю либо по двум телам позволяет подтвердить устранение. Непроверенные пары остаются открытыми. В Audit выдаются только согласованные свойства модели. Адресный снимок от R04 просматривает и выдаёт R05. Доступ R08 к снимку можно отозвать. Уже сохранённые копии остаются у получателя.

## My objects and views · M01

Use /access to sign in as the assigned contractor A (R11) or site specialist (R12). Enter the project and revision and choose My objects and views · M01. Select your objects and show them in 3D. Drag or use the arrow keys to turn the model. Use + and − to zoom. Enter a new name and save the view. Open the list again to recall a saved camera or download its PNG. Export uses the saved camera, even after unsaved changes. Each view is private. A new authorization after revocation starts with a new selection. An already downloaded copy cannot be recalled.

The host configures proposals in coordination.cameras. Each entry has key, account, role, id (analytics row ID), approver and operator. Preserve the original card and inspect grant on the complete issued assignment. The server checks its IFC hash, dimensions, record ID and GUID. Add a separate R05 approve grant on cameraControlScope(plan,ref,entry,row) with field id and an R17 maintain grant on cameraControlScope(plan,ref,entry,row,true) with field event. R17 receives only the service event. The proposal by itself gives no image permission.

Use separate named sessions for POST /api/model-review. Include project and revision with every request. R05 calls approve_camera with key, stamp (the control scope package) and version 0. R17 calls apply_camera with the returned version. R05 can revoke_camera at the current version. A new approval and application use the next versions. In the assigned account call camera_targets. Pass selection as an array of the returned opaque choice IDs to personal_scene and save_camera. For save_camera include a unique name and pose [azimuth, elevation, zoom], angles in radians. The returned viewId is valid only for the same owner, permission and model. Use it for open_camera, camera_history or export_camera. The last operation returns the authorized geometry and saved camera. The EDWall page renders this view and checks camera_access with the returned access fingerprint before downloading a PNG. There are no recipients, client-provided images or shared view URLs. The R08 presentation remains separate.

## Мои объекты и виды · M01

Войдите под своей учётной записью через /access. Укажите проект и редакцию. Нажмите «Мои объекты и виды · M01». Выберите свои объекты и нажмите «Показать выбранное в 3D». Поверните модель мышью или стрелками. Для изменения масштаба используйте плюс и минус. Введите новое имя и нажмите «Сохранить мой вид». Для повторного открытия нажмите «Мои объекты и виды · M01» и выберите сохранённый вид. PNG формируется по сохранённому ракурсу. Для выгрузки изменённого положения сначала сохраните его под новым именем.

Вид доступен только владельцу в рамках согласованного назначения на выбранную редакцию. Право утверждает менеджер IM, затем его применяет администратор. После отзыва прежние ссылки недействительны даже при новом согласовании. Ранее выгруженные файлы остаются у получателя. Выдача презентации R08 выполняется отдельно.

## Редакции IFC и замечания

Для нового изолированного проекта администратор установки вызывает `provisionDirectory(file, options)` из `server/office-directory.mjs`. Укажите закрытый путь для новой настройки, проект, организацию, договор, справочник сотрудников с участками ответственности, исходные данные проектирования и соответствия GUID, контрольные суммы двух исходных редакций и книг, разрешённые поля модели. Задайте этот путь в `TECTUM_ROLE_POLICY_FILE`. Храните конфигурацию и выданные персональные ключи вне опубликованных папок. Передайте каждому сотруднику только его ключ. Справочник сам по себе не разрешает работу с моделью.

1. Войдите через «Доступ», выберите свой проект и откройте «Редакции IFC и замечания». Менеджер R05 проверяет состав группы и утверждает назначения. Администратор R17 применяет решение в своём профиле. В том же порядке отзывают и восстанавливают доступ по коду сотрудника.
2. Эксперт R04 загружает книги с сообщениями и формой повторной проверки, затем исходный IFC. Сверьте обозначения, положение и свойства по обеим сторонам каждой пары. Направьте замечания ответственным. Каждый автор должен получить свою часть. Только после получения разберите ответы и вторую редакцию. Заявление об исправлении проверьте по фактической геометрии.
3. Автор передаёт исправленную редакцию и ответы. Эксперт повторяет проверку, фиксирует решения и скачивает заполненную книгу. Для сверки после входа откройте ту же редакцию и именованный отчёт. По изменившимся участкам передайте извещения в монтаж и проверьте получение.
4. Для сверки листов выберите местные PDF. Их содержимое остаётся в текущем браузере. Отдельно выберите разрешённые поля самой модели для передачи в Audit. Сохраните пакет, квитанцию и соответствующую книгу. Для презентации направьте вид менеджеру R05. Получатель R08 увидит снимок после согласования.

## IFC revisions and issues

For a new isolated deployment, use `provisionDirectory(file, options)` in `server/office-directory.mjs` with the project, organization, contract, staff scopes, design and GUID map, original revision and workbook hashes and permitted model fields. Set `TECTUM_ROLE_POLICY_FILE` to this new private path. Keep the directory and individual keys outside all served folders. Give each participant only their own key.

Sign in, select the project and open **IFC revisions and issues**. R05 approves the roster and R17 applies the decision independently. Use the same order to withdraw or restore a named assignment. R04 loads the clash and recheck workbooks and the first IFC, inspects both objects in each pair and assigns issues. Each author acknowledges receipt. Compare responses with the second IFC. After the author delivers the corrected revision and replies, verify the geometry again and download the completed workbook. Reopen the saved report for the same revision. Check each site's acknowledgement of changes.

PDFs selected for comparison stay in the browser. Export only the permitted model fields to Audit and keep the receipt and workbook with the package. Submit a view to R05 for review before R08 can download the approved image.

### Два объекта на одном компьютере

Для нового проекта с фиксированным составом при развёртывании можно указать `assignments: "directory"` в параметрах `provisionDirectory`. Этот режим использует заданные при установке области работ. Он поддерживает проектировщика, эксперта 3D, менеджера IM, ведущего инженера, руководителя проекта и проектного подрядчика. Отдельные каталоги данных и настроек, порты и ключи входа относятся к конкретным проектам. Перед обновлением остановите сервер и сохраните обе папки целиком. Для действующих проектов с ручной выдачей прав прежние команды и журнал остаются у уполномоченных лиц в разделе «Состав группы».

После входа выберите свой проект. В разделе «Редакции IFC и замечания» откройте рабочее место. Проверьте пару по двум GlobalId и координатам. Укажите получателя, срок и требуемое изменение. Автор подтверждает получение, исправляет исходник в САПР и отвечает с указанием зарегистрированной редакции. Эксперт отдельно проверяет её по первоначальным идентификаторам. Книга перепроверки требует проверки всех исходных пар по второй редакции. Сохранившиеся пересечения останутся открытыми. Публикация личного вида подрядчику требует отдельного решения менеджера IM.

### Two projects on one computer

For a new project with a fixed team, deployment can set `assignments: "directory"` in the `provisionDirectory` options. The installation defines the scope for each designer, 3D specialist, IM manager, lead engineer, project manager and design contractor. Keep separate data and configuration folders, ports and sign-in keys for each project. Stop the server and back up both folders in full before an upgrade. Existing projects retain manual assignment controls and history under **Assigned staff** for authorized users.

Sign in, choose the project and open the workspace under **IFC revisions and issues**. Inspect both GlobalIds and their coordinates. Specify the recipient, due date and requested change. The designer acknowledges receipt, corrects the CAD source and replies against a registered revision. The specialist independently verifies it against the original identifiers. The recheck workbook requires a geometry review of all original pairs against the second revision. Persistent clashes remain open. The IM manager must separately authorize the contractor's personal view.
