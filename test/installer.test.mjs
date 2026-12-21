import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { buildIsccArgs, validateInstallerStage } from '../scripts/build-installer.mjs';
import { ARTIFACTS, PUBLIC_VERSION } from '../scripts/release-identity.mjs';

const root = resolve(import.meta.dirname, '..');
const read = (name) => readFileSync(join(root, name), 'utf8');

test('installer uses a per-user default, AppMutex, shortcuts and consent-based uninstall', () => {
  const iss = read('installer/edwall-3d.iss');
  const setup = iss.slice(iss.indexOf('[Setup]'), iss.indexOf('[Languages]'));
  assert.match(iss, /#define MyAppName "EDWall-3D"/);
  assert.match(iss, /#define MyAppId "Tectum3D"/);
  assert.match(iss, /#define LauncherMutex "Local\\Tectum3DTrayLauncherMutex_8775"/);
  assert.match(setup, /^AppId=\{?#MyAppId\}?$/m);
  assert.match(setup, /^AppName=\{?#MyAppName\}?$/m);
  assert.match(setup, /^PrivilegesRequired=lowest$/m);
  assert.match(setup, /^PrivilegesRequiredOverridesAllowed=dialog$/m);
  assert.match(setup, /^DefaultDirName=\{autopf\}\\EDWall-3D$/m);
  assert.match(setup, /^AppMutex=\{#LauncherMutex\},\{#LegacyMutex\}$/m);
  assert.match(setup, /^CloseApplications=yes$/m);
  assert.match(setup, /^UsePreviousGroup=no$/m);
  assert.match(setup, /^OutputBaseFilename=EDWall-3D-\{#AppVersion\}-Setup$/m);
  assert.match(iss, /Source: "\{#StageDir\}\\\*"; DestDir: "\{app\}"/);
  const icons = iss.slice(iss.indexOf('[Icons]'), iss.indexOf('[Run]'));
  assert.match(icons, /\{group\}\\\{#MyAppName\}/);
  assert.match(icons, /\{autodesktop\}\\\{#MyAppName\}/);
  assert.match(icons, /Tasks: desktopicon/);
  assert.match(icons, /Tasks: not desktopicon; Check: PreserveSilentLegacyIcon/);
  assert.match(iss, /if not WizardSilent then Exit;/);
  assert.match(iss, /Pos\('\/TASKS=', Arg\)/);
  assert.match(iss, /GetSHA256OfFile\(FileName\)/);
  assert.equal((iss.match(/RemoveObsoleteAsset\('[\w.-]+', '[0-9a-f]{64}'\);/g) ?? []).length, 7);
  assert.match(iss, /^[^\n]*desktopicon[^\n]*Flags: unchecked$/m);
  assert.match(iss, /^\[Run\]\nFilename: "\{app\}\\EDWall-3D\.exe"[^\n]*Flags: nowait postinstall skipifsilent$/m);
  assert.match(iss, /ExpandConstant\('\{localappdata\}\\Tectum3D'\)/);
  assert.match(iss, /MB_YESNO or MB_DEFBUTTON2, IDNO/);
  assert.match(iss, /DelTree\(DataRoot, True, True, True\)/);
  assert.doesNotMatch(iss, /^\[UninstallDelete\]$/m);
  assert.match(iss, /function InitializeSetup\(\): Boolean;/);
  assert.match(iss, /function InitializeUninstall\(\): Boolean;/);
  const code = iss.slice(iss.indexOf('[Code]'));
  assert.doesNotMatch(code, /ExpandConstant\('\{app\}'\)/, 'InitializeSetup must not expand {app} before the wizard exists');
  assert.match(code, /CheckForMutexes/);
  assert.match(code, /--stop/);
  assert.match(code, /Kladis3DTrayLauncherStop_8775/);
  assert.match(code, /Tectum3DTrayLauncherStop_8775/);
  assert.match(code, /SetEvent/);
  assert.match(code, /Link.TargetPath/);
  assert.match(code, /Kladis 3D\.lnk/);
  assert.doesNotMatch(code, /Exec\(AppExe/);
  const launcher = read('launcher/PortalLauncher.cs');
  assert.match(launcher, /--installed-upgrade/);
  assert.match(iss, /Source: "tectum-installed.ini"/);
  assert.match(read('installer/tectum-installed.ini'), /AppId=Tectum3D/);
  assert.ok(launcher.indexOf('PortalController.PrepareUpgrade(') < launcher.indexOf('new PortalAppContext('));
  assert.match(launcher, /Kladis3DAppProfile/);
  assert.doesNotMatch(launcher, /KillPortalListenersOnPort|GetProcessesByName/);
});

test('installer builder validates the stage, derives names and rejects user data', () => {
  const temp = mkdtempSync(join(tmpdir(), 'tectum-installer-test-'));
  try {
    for (const relative of [
      'EDWall-3D.exe', 'runtime/node.exe', 'runtime/LICENSE.txt', 'LICENSE', 'THIRD-PARTY-NOTICES.txt',
      'server/server.mjs', 'server/api-routes.mjs', 'core/catalog/schema-version.mjs', 'dist/index.html',
      'server/data-directory.mjs', 'scripts/migrate-data-dir.mjs', 'scripts/release-identity.mjs', 'package.json',
      'core/ifc/ifc-preprocess-worker.mjs', 'src/navisworks-conversion-hint.js',
      'src/text-i18n.js', 'src/locale-core.js', 'src/locales/packed.js', 'node_modules/fflate/package.json',
      'Demo-Project/project.sqlite', 'Examples/review.ifc'
    ]) {
      const full = join(temp, ...relative.split('/'));
      mkdirSync(dirname(full), { recursive: true });
      writeFileSync(full, 'x');
    }
    assert.equal(validateInstallerStage(temp), resolve(temp));
    rmSync(join(temp, 'scripts/migrate-data-dir.mjs'));
    assert.throws(() => validateInstallerStage(temp), /migrate-data-dir/);
    writeFileSync(join(temp, 'scripts/migrate-data-dir.mjs'), 'x');
    mkdirSync(join(temp, 'data'), { recursive: true });
    writeFileSync(join(temp, 'data', 'tags.sqlite'), 'user data');
    assert.throws(() => validateInstallerStage(temp), /user data/);
  } finally {
    rmSync(temp, { recursive: true, force: true });
  }
  const args = buildIsccArgs({ iss: 'installer/edwall-3d.iss', stage: 'stage', output: 'out' });
  assert.ok(args.includes('/DAppVersion=' + PUBLIC_VERSION));
  assert.ok(args.includes('/DAppVersionNumeric=1.3.0.0'));
  assert.ok(args.includes('/DStageDir=' + resolve('stage')));
  assert.ok(args.includes('/DOutputDir=' + resolve('out')));
  assert.equal(args.at(-1), resolve('installer/edwall-3d.iss'));
  const release = read('scripts/release-windows.mjs');
  assert.match(release, /build-installer\.mjs/);
  assert.match(release, /installer-stage/);
  assert.match(release, /ARTIFACTS\.setup/);
  assert.ok(release.includes("'scripts/release-identity.mjs'"));
  assert.ok(release.includes("'Demo-Project/project.sqlite'"));
  assert.ok(release.includes("'Portable'"));
  assert.ok(release.includes("'Windows-x64'"));
  assert.equal(typeof ARTIFACTS.setup, 'string');
});
