; Tectum 3D per-user Windows installer (Inno Setup 6).
; Build with: npm run build:installer
; The build script supplies StageDir, OutputDir, AppVersion and AppVersionNumeric.
; StageDir must be the prepared application tree (Tectum3D.exe at its root); it is
; never the user's data directory. Runtime data lives in %LOCALAPPDATA%\Tectum3D\data.

#ifndef StageDir
  #error StageDir is not defined. Run "npm run build:installer" (or pass /DStageDir=<directory>).
#endif
#ifndef OutputDir
  #define OutputDir "..\release"
#endif
#ifndef AppVersion
  #error AppVersion must be supplied by scripts/build-installer.mjs
#endif
#ifndef AppVersionNumeric
  #error AppVersionNumeric must be supplied by scripts/build-installer.mjs
#endif

#define MyAppName "Tectum 3D"
#define MyAppId "Tectum3D"
#define LauncherMutex "Local\Tectum3DTrayLauncherMutex_8775"

[Setup]
AppId={#MyAppId}
AppName={#MyAppName}
AppVersion={#AppVersion}
AppVerName={#MyAppName} {#AppVersion}
AppPublisher=Tectum 3D contributors
AppPublisherURL=https://github.com/Kivian-hub/tectum-3d
AppSupportURL=https://github.com/Kivian-hub/tectum-3d/issues
AppUpdatesURL=https://github.com/Kivian-hub/tectum-3d/releases
AppCopyright=Copyright (c) Tectum 3D contributors
VersionInfoVersion={#AppVersionNumeric}
VersionInfoProductVersion={#AppVersionNumeric}
VersionInfoProductTextVersion={#AppVersion}
VersionInfoTextVersion={#AppVersion}
VersionInfoProductName={#MyAppName}
VersionInfoDescription={#MyAppName} installer
VersionInfoCompany=Tectum 3D contributors
DefaultDirName={autopf}\Tectum 3D
DefaultGroupName={#MyAppName}
UsePreviousGroup=no
DisableProgramGroupPage=yes
PrivilegesRequired=lowest
PrivilegesRequiredOverridesAllowed=dialog
ArchitecturesAllowed=x64compatible
ArchitecturesInstallIn64BitMode=x64compatible
OutputDir={#OutputDir}
OutputBaseFilename=Tectum-3D-{#AppVersion}-Setup
SetupIconFile=..\launcher\portal.ico
UninstallDisplayIcon={app}\Tectum3D.exe
UninstallDisplayName={#MyAppName} {#AppVersion}
AppMutex={#LauncherMutex}
CloseApplications=yes
RestartApplications=no
Compression=lzma2
SolidCompression=yes
WizardStyle=modern
LicenseFile=..\LICENSE
AllowNoIcons=yes

[Languages]
Name: "english"; MessagesFile: "compiler:Default.isl"

[Tasks]
Name: "desktopicon"; Description: "{cm:CreateDesktopIcon}"; GroupDescription: "{cm:AdditionalIcons}"; Flags: unchecked

[Files]
Source: "{#StageDir}\*"; DestDir: "{app}"; Flags: ignoreversion recursesubdirs createallsubdirs

[Icons]
Name: "{group}\{#MyAppName}"; Filename: "{app}\Tectum3D.exe"; WorkingDir: "{app}"; IconFilename: "{app}\Tectum3D.exe"
Name: "{group}\Uninstall {#MyAppName}"; Filename: "{uninstallexe}"
Name: "{autodesktop}\{#MyAppName}"; Filename: "{app}\Tectum3D.exe"; WorkingDir: "{app}"; IconFilename: "{app}\Tectum3D.exe"; Tasks: desktopicon

[Run]
Filename: "{app}\Tectum3D.exe"; Description: "Launch {#MyAppName}"; Flags: nowait postinstall skipifsilent

[Code]
const
  LauncherMutexName = 'Local\Tectum3DTrayLauncherMutex_8775';

{ Locate a registered Tectum 3D install. The application-directory constant is not
  expanded before the wizard exists in InitializeSetup, so read the uninstall entry and
  also try the documented per-user default directory. }
function LauncherAt(const Location: String): String;
var
  Dir: String;
begin
  Result := '';
  if Location = '' then
    Exit;
  Dir := Location;
  if Dir[Length(Dir)] <> '\' then
    Dir := Dir + '\';
  if FileExists(Dir + 'Tectum3D.exe') then
    Result := Dir + 'Tectum3D.exe';
end;

function InstalledLauncher(): String;
var
  Location: String;
begin
  Result := '';
  if Result = '' then
    if RegQueryStringValue(HKCU, 'Software\Microsoft\Windows\CurrentVersion\Uninstall\Tectum3D_is1', 'InstallLocation', Location) then
      Result := LauncherAt(Location);
  if Result = '' then
    if RegQueryStringValue(HKCU32, 'Software\Microsoft\Windows\CurrentVersion\Uninstall\Tectum3D_is1', 'InstallLocation', Location) then
      Result := LauncherAt(Location);
  if Result = '' then
    if RegQueryStringValue(HKLM, 'Software\Microsoft\Windows\CurrentVersion\Uninstall\Tectum3D_is1', 'InstallLocation', Location) then
      Result := LauncherAt(Location);
  if Result = '' then
    if RegQueryStringValue(HKLM32, 'Software\Microsoft\Windows\CurrentVersion\Uninstall\Tectum3D_is1', 'InstallLocation', Location) then
      Result := LauncherAt(Location);
  if Result = '' then
    Result := LauncherAt(GetEnv('LOCALAPPDATA') + '\Programs\Tectum 3D');
end;

{ Ask Tectum 3D to stop through its own --stop path before Inno Setup's
  AppMutex check. The launcher's stop event shuts the server down and removes
  the mutex. If it does not disappear, the normal AppMutex prompt still runs. }
function StopRunningLauncher(const PromptText: String): Boolean;
var
  AppExe: String;
  ResultCode: Integer;
  Waited: Integer;
begin
  Result := True;
  if not CheckForMutexes(LauncherMutexName) then
    Exit;
  AppExe := InstalledLauncher();
  if not FileExists(AppExe) then
    Exit;
  if SuppressibleMsgBox(PromptText, mbConfirmation, MB_YESNO or MB_DEFBUTTON1, IDYES) <> IDYES then
  begin
    Result := False;
    Exit;
  end;
  Exec(AppExe, '--stop', ExtractFileDir(AppExe), SW_HIDE, ewWaitUntilTerminated, ResultCode);
  Waited := 0;
  while CheckForMutexes(LauncherMutexName) and (Waited < 60) do
  begin
    Sleep(250);
    Waited := Waited + 1;
  end;
end;

function InitializeSetup(): Boolean;
begin
  Result := StopRunningLauncher('Tectum 3D is running. Save your work, then close Tectum 3D and continue the setup?');
end;

function InitializeUninstall(): Boolean;
begin
  Result := StopRunningLauncher('Tectum 3D is running. Close Tectum 3D and continue uninstalling?');
end;

{ Uninstall keeps user data by default. Deleting it requires the explicit Yes
  answer below; silent uninstall takes the safe default (No). }
procedure CurUninstallStepChanged(CurUninstallStep: TUninstallStep);
var
  DataRoot: String;
begin
  if CurUninstallStep = usPostUninstall then
  begin
    DataRoot := ExpandConstant('{localappdata}\Tectum3D');
    if DirExists(DataRoot) then
    begin
      if SuppressibleMsgBox('Tectum 3D keeps your projects, settings and backups in:' + #13#10 + DataRoot + #13#10#13#10 + 'Delete this Tectum 3D data now? Choose No to keep it.', mbConfirmation, MB_YESNO or MB_DEFBUTTON2, IDNO) = IDYES then
        DelTree(DataRoot, True, True, True);
    end;
  end;
end;
