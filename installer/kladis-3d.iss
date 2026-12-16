; Kladis 3D per-user Windows installer (Inno Setup 6).
; Build with: npm run build:installer
; The build script supplies StageDir, OutputDir, AppVersion and AppVersionNumeric.
; StageDir must be the prepared application tree (Kladis3D.exe at its root); it is
; never the user's data directory. Runtime data lives in %LOCALAPPDATA%\Kladis3D\data.

#ifndef StageDir
  #error StageDir is not defined. Run "npm run build:installer" (or pass /DStageDir=<directory>).
#endif
#ifndef OutputDir
  #define OutputDir "..\release"
#endif
#ifndef AppVersion
  #define AppVersion "0.1-beta"
#endif
#ifndef AppVersionNumeric
  #define AppVersionNumeric "0.1.0.0"
#endif

#define MyAppName "Kladis 3D"
#define MyAppId "Kladis3D"
#define LauncherMutex "Local\Kladis3DTrayLauncherMutex_8775"

[Setup]
AppId={#MyAppId}
AppName={#MyAppName}
AppVersion={#AppVersion}
AppVerName={#MyAppName} {#AppVersion}
AppPublisher=Kladis 3D contributors
AppPublisherURL=https://github.com/kladis-eng/kladis-3d
AppSupportURL=https://github.com/kladis-eng/kladis-3d/issues
AppUpdatesURL=https://github.com/kladis-eng/kladis-3d/releases
AppCopyright=Copyright (c) Kladis 3D contributors
VersionInfoVersion={#AppVersionNumeric}
VersionInfoProductVersion={#AppVersionNumeric}
VersionInfoTextVersion={#AppVersion}
VersionInfoProductName={#MyAppName}
VersionInfoDescription={#MyAppName} installer
VersionInfoCompany=Kladis 3D contributors
DefaultDirName={autopf}\Kladis 3D
DefaultGroupName={#MyAppName}
DisableProgramGroupPage=yes
PrivilegesRequired=lowest
PrivilegesRequiredOverridesAllowed=dialog
ArchitecturesAllowed=x64compatible
ArchitecturesInstallIn64BitMode=x64compatible
OutputDir={#OutputDir}
OutputBaseFilename=Kladis-3D-{#AppVersion}-Setup
SetupIconFile=..\launcher\portal.ico
UninstallDisplayIcon={app}\Kladis3D.exe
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
Name: "{group}\Kladis 3D"; Filename: "{app}\Kladis3D.exe"; WorkingDir: "{app}"; IconFilename: "{app}\Kladis3D.exe"
Name: "{group}\Uninstall Kladis 3D"; Filename: "{uninstallexe}"
Name: "{autodesktop}\Kladis 3D"; Filename: "{app}\Kladis3D.exe"; WorkingDir: "{app}"; IconFilename: "{app}\Kladis3D.exe"; Tasks: desktopicon

[Run]
Filename: "{app}\Kladis3D.exe"; Description: "Launch Kladis 3D"; Flags: nowait postinstall skipifsilent

[Code]
const
  LauncherMutexName = 'Local\Kladis3DTrayLauncherMutex_8775';

{ Locate a registered Kladis 3D install. The application-directory constant is not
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
  if FileExists(Dir + 'Kladis3D.exe') then
    Result := Dir + 'Kladis3D.exe';
end;

function InstalledLauncher(): String;
var
  Location: String;
begin
  Result := '';
  if Result = '' then
    if RegQueryStringValue(HKCU, 'Software\Microsoft\Windows\CurrentVersion\Uninstall\Kladis3D_is1', 'InstallLocation', Location) then
      Result := LauncherAt(Location);
  if Result = '' then
    if RegQueryStringValue(HKCU32, 'Software\Microsoft\Windows\CurrentVersion\Uninstall\Kladis3D_is1', 'InstallLocation', Location) then
      Result := LauncherAt(Location);
  if Result = '' then
    if RegQueryStringValue(HKLM, 'Software\Microsoft\Windows\CurrentVersion\Uninstall\Kladis3D_is1', 'InstallLocation', Location) then
      Result := LauncherAt(Location);
  if Result = '' then
    if RegQueryStringValue(HKLM32, 'Software\Microsoft\Windows\CurrentVersion\Uninstall\Kladis3D_is1', 'InstallLocation', Location) then
      Result := LauncherAt(Location);
  if Result = '' then
    Result := LauncherAt(GetEnv('LOCALAPPDATA') + '\Programs\Kladis 3D');
end;

{ Ask Kladis 3D to stop through its own --stop path before Inno Setup's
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
  Result := StopRunningLauncher('Kladis 3D is running. Save your work, then close Kladis 3D and continue the setup?');
end;

function InitializeUninstall(): Boolean;
begin
  Result := StopRunningLauncher('Kladis 3D is running. Close Kladis 3D and continue uninstalling?');
end;

{ Uninstall keeps user data by default. Deleting it requires the explicit Yes
  answer below; silent uninstall takes the safe default (No). }
procedure CurUninstallStepChanged(CurUninstallStep: TUninstallStep);
var
  DataRoot: String;
begin
  if CurUninstallStep = usPostUninstall then
  begin
    DataRoot := ExpandConstant('{localappdata}\Kladis3D');
    if DirExists(DataRoot) then
    begin
      if SuppressibleMsgBox('Kladis 3D keeps your projects, settings and backups in:' + #13#10 + DataRoot + #13#10#13#10 + 'Delete this Kladis 3D data now? Choose No to keep it.', mbConfirmation, MB_YESNO or MB_DEFBUTTON2, IDNO) = IDYES then
        DelTree(DataRoot, True, True, True);
    end;
  end;
end;
