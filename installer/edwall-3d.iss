; EDWall-3D per-user Windows installer (Inno Setup 6).
; Build with: npm run build:installer
; The build script supplies StageDir, OutputDir, AppVersion and AppVersionNumeric.
; StageDir must be the prepared application tree (EDWall-3D.exe at its root); it is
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

#define MyAppName "EDWall-3D"
#define MyAppId "Tectum3D"
#define LegacyMutex "Local\Kladis3DTrayLauncherMutex_8775"
#define LauncherMutex "Local\Tectum3DTrayLauncherMutex_8775"

[Setup]
AppId={#MyAppId}
AppName={#MyAppName}
AppVersion={#AppVersion}
AppVerName={#MyAppName} {#AppVersion}
AppPublisher=EDWall-3D contributors
AppPublisherURL=https://github.com/Kivian-hub/EDWall-3D
AppSupportURL=https://github.com/Kivian-hub/EDWall-3D/issues
AppUpdatesURL=https://github.com/Kivian-hub/EDWall-3D/releases
AppCopyright=Copyright (c) EDWall-3D contributors
VersionInfoVersion={#AppVersionNumeric}
VersionInfoProductVersion={#AppVersionNumeric}
VersionInfoProductTextVersion={#AppVersion}
VersionInfoTextVersion={#AppVersion}
VersionInfoProductName={#MyAppName}
VersionInfoDescription={#MyAppName} installer
VersionInfoCompany=EDWall-3D contributors
DefaultDirName={autopf}\EDWall-3D
DefaultGroupName={#MyAppName}
UsePreviousGroup=no
DisableProgramGroupPage=yes
PrivilegesRequired=lowest
PrivilegesRequiredOverridesAllowed=dialog
ArchitecturesAllowed=x64compatible
ArchitecturesInstallIn64BitMode=x64compatible
OutputDir={#OutputDir}
OutputBaseFilename=EDWall-3D-{#AppVersion}-Setup
SetupIconFile=..\launcher\portal.ico
UninstallDisplayIcon={app}\EDWall-3D.exe
UninstallDisplayName={#MyAppName} {#AppVersion}
AppMutex={#LauncherMutex},{#LegacyMutex}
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
Source: "tectum-installed.ini"; DestDir: "{app}"; Flags: ignoreversion

[Icons]
Name: "{group}\{#MyAppName}"; Filename: "{app}\EDWall-3D.exe"; WorkingDir: "{app}"; IconFilename: "{app}\EDWall-3D.exe"
Name: "{group}\Uninstall {#MyAppName}"; Filename: "{uninstallexe}"
Name: "{autodesktop}\{#MyAppName}"; Filename: "{app}\EDWall-3D.exe"; WorkingDir: "{app}"; IconFilename: "{app}\EDWall-3D.exe"; Tasks: desktopicon
Name: "{autodesktop}\{#MyAppName}"; Filename: "{app}\EDWall-3D.exe"; WorkingDir: "{app}"; IconFilename: "{app}\EDWall-3D.exe"; Tasks: not desktopicon; Check: PreserveSilentLegacyIcon

[Run]
Filename: "{app}\EDWall-3D.exe"; Description: "Launch {#MyAppName}"; Flags: nowait postinstall skipifsilent

[Code]
const
  LegacyKey = 'Software\Microsoft\Windows\CurrentVersion\Uninstall\Kladis3D_is1';
  RunKey = 'Software\Microsoft\Windows\CurrentVersion\Run';
  EventModifyState = 2;

function OpenEvent(Access: LongWord; Inherit: Boolean; Name: String): THandle;
  external 'OpenEventW@kernel32 stdcall';
function SetEvent(EventHandle: THandle): Boolean;
  external 'SetEvent@kernel32 stdcall';
function CloseHandle(Handle: THandle): Boolean;
  external 'CloseHandle@kernel32 stdcall';

{ Send the same signal as --stop without executing an old user-writable program
  from Setup. Never terminate a listener by port, process name or guessed PID. }
function StopRunningLauncher(const MutexName, EventName, Product: String): Boolean;
var
  StopHandle: THandle;
  Waited: Integer;
begin
  Result := True;
  if not CheckForMutexes(MutexName) then
    Exit;
  Result := False;
  if SuppressibleMsgBox(Product + ' is running. Save your work first. Close it and continue?',
    mbConfirmation, MB_YESNO or MB_DEFBUTTON1, IDYES) <> IDYES then
    Exit;
  StopHandle := OpenEvent(EventModifyState, False, EventName);
  if StopHandle <> 0 then
  begin
    SetEvent(StopHandle);
    CloseHandle(StopHandle);
  end;
  Waited := 0;
  while CheckForMutexes(MutexName) and (Waited < 60) do
  begin
    Sleep(250);
    Waited := Waited + 1;
  end;
  Result := not CheckForMutexes(MutexName);
  if not Result then
    SuppressibleMsgBox('Exit ' + Product + ' from the notification area and try again.', mbError, MB_OK, IDOK);
end;

function StopCurrent(): Boolean;
begin
  Result := StopRunningLauncher('{#LauncherMutex}', 'Local\Tectum3DTrayLauncherStop_8775', 'EDWall-3D');
end;

function InitializeSetup(): Boolean;
begin
  Result := StopCurrent();
  if Result then
    Result := StopRunningLauncher('{#LegacyMutex}', 'Local\Kladis3DTrayLauncherStop_8775', 'Kladis 3D');
end;

function InitializeUninstall(): Boolean;
begin
  Result := StopCurrent();
end;

function PrepareToInstall(var NeedsRestart: Boolean): String;
begin
  Result := '';
  if FileExists(AddBackslash(WizardDirValue) + 'Kladis3D.exe') then
    Result := 'Choose a separate folder for EDWall-3D. Keep the Kladis 3D installation for rollback.';
end;

function LegacyInstallDir(): String;
var
  Location: String;
begin
  if not RegQueryStringValue(HKA, LegacyKey, 'InstallLocation', Location) then
    Location := ExpandConstant('{autopf}\Kladis 3D');
  Result := AddBackslash(Location);
end;

function IsLegacyShortcut(const LinkPath, Expected: String): Boolean;
var
  Shell, Link: Variant;
begin
  Result := False;
  if not FileExists(LinkPath) then
    Exit;
  try
    Shell := CreateOleObject('WScript.Shell');
    Link := Shell.CreateShortcut(LinkPath);
    Result := CompareText(Link.TargetPath, Expected) = 0;
  except
    Log('Keeping unrecognized shortcut ' + LinkPath);
  end;
end;

function HasPreviousIcon(): Boolean;
begin
  Result := IsLegacyShortcut(ExpandConstant('{autodesktop}\Tectum 3D.lnk'),
    ExpandConstant('{app}\Tectum3D.exe'));
end;

function PreserveSilentLegacyIcon(): Boolean;
var
  I: Integer;
  Arg: String;
begin
  Result := False;
  if not WizardSilent then Exit;
  for I := 1 to ParamCount do
  begin
    Arg := Uppercase(ParamStr(I));
    if (Pos('/TASKS=', Arg) = 1) or
       ((Pos('/MERGETASKS=', Arg) = 1) and (Pos('!DESKTOPICON', Arg) > 0)) then Exit;
  end;
  Result := HasPreviousIcon() or IsLegacyShortcut(ExpandConstant('{autodesktop}\Kladis 3D.lnk'), LegacyInstallDir() + 'Kladis3D.exe');
end;

procedure InitializeWizard();
begin
  if IsLegacyShortcut(ExpandConstant('{autodesktop}\Kladis 3D.lnk'), LegacyInstallDir() + 'Kladis3D.exe') then
    WizardSelectTasks('desktopicon');
end;

procedure RemoveLegacyShortcut(const LinkPath, Expected: String);
begin
  if IsLegacyShortcut(LinkPath, Expected) then
    DeleteFile(LinkPath);
end;

procedure RemoveObsoleteAsset(const Name, Digest: String);
var
  FileName: String;
begin
  FileName := ExpandConstant('{app}\dist\assets\') + Name;
  if not FileExists(FileName) then Exit;
  try
    if CompareText(GetSHA256OfFile(FileName), Digest) = 0 then
      if not DeleteFile(FileName) then Log('Could not remove obsolete asset ' + Name);
  except
    Log('Keeping unverified asset ' + Name);
  end;
end;

procedure CleanRc4Assets();
begin
#if !FileExists(StageDir + "\dist\assets\document-pdf-worker-BnwxnFCE.js")
  RemoveObsoleteAsset('document-pdf-worker-BnwxnFCE.js', '7213ba7232cb294d5b60a2eed084a9642f0cf93d45a1387305e75d2cbf5befc4');
#endif
#if !FileExists(StageDir + "\dist\assets\excel-worker-C-pUZzuX.js")
  RemoveObsoleteAsset('excel-worker-C-pUZzuX.js', '8d480edfcbfdca05b557a77c0ad5cc6bd4a4de634bde6d30425f8e14f06f05cb');
#endif
#if !FileExists(StageDir + "\dist\assets\ifc-worker-IDWqfYxY.js")
  RemoveObsoleteAsset('ifc-worker-IDWqfYxY.js', 'f05033ba2e73e9e877271d6ff0f56c3e676ae998f3f7fd90999dfeaa97ef005f');
#endif
#if !FileExists(StageDir + "\dist\assets\index-Ctpd6AFp.css")
  RemoveObsoleteAsset('index-Ctpd6AFp.css', '89efe38901662df115c3dadabbd7d7476ed07c590bff885966d27adb77a70761');
#endif
#if !FileExists(StageDir + "\dist\assets\index-I-Vy8ZCR.js")
  RemoveObsoleteAsset('index-I-Vy8ZCR.js', '1d663c9b22faaec8edf32cc7727a413fef365473f61d73335f0288ece383b8ad');
#endif
#if !FileExists(StageDir + "\dist\assets\nwd-search-runtime-DPu5oifE.js")
  RemoveObsoleteAsset('nwd-search-runtime-DPu5oifE.js', '756da1af48823da431069a45669b3f793b9dc3dcb76a9bc4862be7765720d244');
#endif
#if !FileExists(StageDir + "\dist\assets\soma-worker-B7WO86oP.js")
  RemoveObsoleteAsset('soma-worker-B7WO86oP.js', '2b9630029af138c22d3bf3e0248b6f38d86fffd840825ad75178660685291241');
#endif
end;

procedure CurStepChanged(CurStep: TSetupStep);
var
  Previous, GroupDir, RunCommand: String;
begin
  if CurStep <> ssPostInstall then
    Exit;
  CleanRc4Assets();
  Previous := ExpandConstant('{app}\');
  GroupDir := ExpandConstant('{autoprograms}\Tectum 3D\');
  RemoveLegacyShortcut(GroupDir + 'Tectum 3D.lnk', Previous + 'Tectum3D.exe');
  RemoveLegacyShortcut(GroupDir + 'Uninstall Tectum 3D.lnk', Previous + 'unins000.exe');
  RemoveLegacyShortcut(ExpandConstant('{autodesktop}\Tectum 3D.lnk'), Previous + 'Tectum3D.exe');
  RemoveDir(GroupDir);
  if not IsAdminInstallMode then
    if RegQueryStringValue(HKCU, RunKey, 'Tectum 3D', RunCommand) then
      if CompareText(RunCommand, '"' + Previous + 'Tectum3D.exe" --minimized') = 0 then
        if not RegValueExists(HKCU, RunKey, 'EDWall-3D') then
          if RegWriteStringValue(HKCU, RunKey, 'EDWall-3D', '"' + Previous + 'EDWall-3D.exe" --minimized') then
            RegDeleteValue(HKCU, RunKey, 'Tectum 3D');
  if FileExists(Previous + 'Tectum3D.exe') then
    if CompareText(GetSHA256OfFile(Previous + 'Tectum3D.exe'), '7ffb1cb0a904fab729c5c5be773ef15cc0b52829c140676a4f81016151d07383') = 0 then
      DeleteFile(Previous + 'Tectum3D.exe');
  Previous := LegacyInstallDir();
  GroupDir := ExpandConstant('{autoprograms}\Kladis 3D\');
  RemoveLegacyShortcut(GroupDir + 'Kladis 3D.lnk', Previous + 'Kladis3D.exe');
  RemoveLegacyShortcut(GroupDir + 'Uninstall Kladis 3D.lnk', Previous + 'unins000.exe');
  if FileExists(ExpandConstant('{autodesktop}\EDWall-3D.lnk')) or
     (not PreserveSilentLegacyIcon()) then
    RemoveLegacyShortcut(ExpandConstant('{autodesktop}\Kladis 3D.lnk'), Previous + 'Kladis3D.exe');
  RemoveDir(GroupDir);
  if IsAdminInstallMode then
    Exit;
  if RegQueryStringValue(HKCU, RunKey, 'Kladis 3D', RunCommand) then
    if CompareText(RunCommand, '"' + Previous + 'Kladis3D.exe" --minimized') = 0 then
    begin
      if not RegValueExists(HKCU, RunKey, 'EDWall-3D') then
        RegWriteStringValue(HKCU, RunKey, 'EDWall-3D', '"' + ExpandConstant('{app}\EDWall-3D.exe') + '" --minimized');
      if RegValueExists(HKCU, RunKey, 'EDWall-3D') then
        RegDeleteValue(HKCU, RunKey, 'Kladis 3D');
    end;
end;

{ Uninstall keeps user data by default. Deleting it requires the explicit Yes
  answer below; silent uninstall takes the safe default (No). }
procedure CurUninstallStepChanged(CurUninstallStep: TUninstallStep);
var
  DataRoot, RunCommand: String;
begin
  if CurUninstallStep = usPostUninstall then
  begin
    if RegQueryStringValue(HKCU, RunKey, 'EDWall-3D', RunCommand) then
      if CompareText(RunCommand, '"' + ExpandConstant('{app}\EDWall-3D.exe') + '" --minimized') = 0 then
        RegDeleteValue(HKCU, RunKey, 'EDWall-3D');
    DataRoot := ExpandConstant('{localappdata}\Tectum3D');
    if DirExists(DataRoot) then
    begin
      if SuppressibleMsgBox('EDWall-3D keeps your projects, settings and backups in:' + #13#10 + DataRoot + #13#10#13#10 + 'Delete this EDWall-3D data now? Choose No to keep it.', mbConfirmation, MB_YESNO or MB_DEFBUTTON2, IDNO) = IDYES then
        DelTree(DataRoot, True, True, True);
    end;
  end;
end;
