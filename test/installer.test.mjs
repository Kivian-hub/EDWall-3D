import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { buildIsccArgs, validateInstallerStage } from '../scripts/build-installer.mjs';
import { ARTIFACTS } from '../scripts/release-identity.mjs';

const root = resolve(import.meta.dirname, '..');
const read = (name) => readFileSync(join(root, name), 'utf8');

test('installer uses a per-user default, AppMutex, shortcuts and consent-based uninstall', () => {
  const iss = read('installer/kladis-3d.iss');
  const setup = iss.slice(iss.indexOf('[Setup]'), iss.indexOf('[Languages]'));
  assert.match(iss, /#define MyAppName "Kladis 3D"/);
  assert.match(iss, /#define MyAppId "Kladis3D"/);
  assert.match(iss, /#define LauncherMutex "Local\\Kladis3DTrayLauncherMutex_8775"/);
  assert.match(setup, /^AppId=\{?#MyAppId\}?$/m);
  assert.match(setup, /^AppName=\{?#MyAppName\}?$/m);
  assert.match(setup, /^PrivilegesRequired=lowest$/m);
  assert.match(setup, /^PrivilegesRequiredOverridesAllowed=dialog$/m);
  assert.match(setup, /^DefaultDirName=\{autopf\}\\Kladis 3D$/m);
  assert.match(setup, /^AppMutex=\{?#LauncherMutex\}?$/m);
  assert.match(setup, /^CloseApplications=yes$/m);
  assert.match(setup, /^OutputBaseFilename=Kladis-3D-\{#AppVersion\}-Setup$/m);
  assert.match(iss, /Source: "\{#StageDir\}\\\*"; DestDir: "\{app\}"/);
  const icons = iss.slice(iss.indexOf('[Icons]'), iss.indexOf('[Run]'));
  assert.match(icons, /\{group\}\\Kladis 3D/);
  assert.match(icons, /\{autodesktop\}\\Kladis 3D/);
  assert.match(icons, /Tasks: desktopicon/);
  assert.match(iss, /^[^\n]*desktopicon[^\n]*Flags: unchecked$/m);
  assert.match(iss, /^\[Run\]\nFilename: "\{app\}\\Kladis3D\.exe"[^\n]*Flags: nowait postinstall skipifsilent$/m);
  assert.match(iss, /ExpandConstant\('\{localappdata\}\\Kladis3D'\)/);
  assert.match(iss, /MB_YESNO or MB_DEFBUTTON2, IDNO/);
  assert.match(iss, /DelTree\(DataRoot, True, True, True\)/);
  assert.doesNotMatch(iss, /^\[UninstallDelete\]$/m);
  assert.match(iss, /function InitializeSetup\(\): Boolean;/);
  assert.match(iss, /function InitializeUninstall\(\): Boolean;/);
  const code = iss.slice(iss.indexOf('[Code]'));
  assert.doesNotMatch(code, /ExpandConstant\('\{app\}'\)/, 'InitializeSetup must not expand {app} before the wizard exists');
  assert.match(code, /CheckForMutexes/);
  assert.match(code, /--stop/);
  assert.match(code, /HKCU.*Kladis3D_is1/);
});

test('installer builder validates the stage, derives names and rejects user data', () => {
  const temp = mkdtempSync(join(tmpdir(), 'kladis-installer-test-'));
  try {
    for (const relative of [
      'Kladis3D.exe', 'runtime/node.exe', 'runtime/LICENSE.txt', 'LICENSE', 'THIRD-PARTY-NOTICES.txt',
      'server/server.mjs', 'server/api-routes.mjs', 'core/catalog/schema-version.mjs', 'dist/index.html',
      'Demo-Project/project.sqlite', 'Examples/review.ifc'
    ]) {
      const full = join(temp, ...relative.split('/'));
      mkdirSync(dirname(full), { recursive: true });
      writeFileSync(full, 'x');
    }
    mkdirSync(join(temp, 'node_modules'));
    assert.equal(validateInstallerStage(temp), resolve(temp));
    mkdirSync(join(temp, 'data'), { recursive: true });
    writeFileSync(join(temp, 'data', 'tags.sqlite'), 'user data');
    assert.throws(() => validateInstallerStage(temp), /user data/);
  } finally {
    rmSync(temp, { recursive: true, force: true });
  }
  const args = buildIsccArgs({ iss: 'installer/kladis-3d.iss', stage: 'stage', output: 'out' });
  assert.ok(args.includes('/DAppVersion=0.1-beta'));
  assert.ok(args.includes('/DAppVersionNumeric=0.1.0.0'));
  assert.ok(args.includes('/DStageDir=' + resolve('stage')));
  assert.ok(args.includes('/DOutputDir=' + resolve('out')));
  assert.equal(args.at(-1), resolve('installer/kladis-3d.iss'));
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
