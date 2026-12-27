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
#define MyAppId "EDWall3DAlpha"

[Setup]
AppId={#MyAppId}
AppName={#MyAppName} Alpha
Uninstallable=not IsExtract
UsePreviousAppDir=no
AppVersion={#AppVersion}
AppVerName={#MyAppName} {#AppVersion}
AppPublisher=EDWall-3D contributors
AppPublisherURL=https://github.com/Kivian-hub/EDWall-3D-Alpha
AppSupportURL=https://github.com/Kivian-hub/EDWall-3D-Alpha/blob/main/SUPPORT.md
AppUpdatesURL=https://github.com/Kivian-hub/EDWall-3D-Alpha/releases
AppCopyright=Copyright (c) EDWall-3D contributors
VersionInfoVersion={#AppVersionNumeric}
VersionInfoProductVersion={#AppVersionNumeric}
VersionInfoProductTextVersion={#AppVersion}
VersionInfoTextVersion={#AppVersion}
VersionInfoProductName={#MyAppName}
VersionInfoDescription={#MyAppName} installer
VersionInfoCompany=EDWall-3D contributors
DefaultDirName={autopf}\EDWall-3D Alpha
DefaultGroupName={#MyAppName} Alpha
UsePreviousGroup=no
DisableProgramGroupPage=yes
PrivilegesRequired=lowest
ArchitecturesAllowed=x64compatible
ArchitecturesInstallIn64BitMode=x64compatible
OutputDir={#OutputDir}
OutputBaseFilename=EDWall-3D-Setup-Alpha
SetupIconFile=..\launcher\portal.ico
UninstallDisplayIcon={app}\EDWall-3D.exe
UninstallDisplayName={#MyAppName} {#AppVersion}
AppMutex=Local\EDWall3DAlphaTrayLauncherMutex_8775,Local\Tectum3DTrayLauncherMutex_8775
CloseApplications=no
RestartApplications=no
Compression=lzma2
SolidCompression=yes
WizardStyle=modern
LicenseFile=..\LICENSE
InfoBeforeFile=alpha-before.txt
AllowNoIcons=yes

[Languages]
Name: "english"; MessagesFile: "compiler:Default.isl"
Name: "russian"; MessagesFile: "compiler:Languages\Russian.isl"

[Tasks]
Name: "desktopicon"; Description: "{cm:CreateDesktopIcon}"; GroupDescription: "{cm:AdditionalIcons}"; Flags: unchecked

[Files]
Source: "{#StageDir}\*"; DestDir: "{app}"; Flags: ignoreversion recursesubdirs createallsubdirs


[Icons]
Name: "{group}\{#MyAppName}"; Filename: "{app}\EDWall-3D.exe"; WorkingDir: "{app}"; IconFilename: "{app}\EDWall-3D.exe"
Name: "{group}\Uninstall {#MyAppName}"; Filename: "{uninstallexe}"
Name: "{autodesktop}\{#MyAppName} Alpha"; Filename: "{app}\EDWall-3D.exe"; WorkingDir: "{app}"; IconFilename: "{app}\EDWall-3D.exe"; Tasks: desktopicon

[Code]
function IsExtract(): Boolean;
begin
  Result := ExpandConstant('{param:EXTRACTONLY|0}') = '1';
end;

function PrepareToInstall(var NeedsRestart: Boolean): String;
var
  D: String;
begin
  D := AddBackslash(WizardDirValue);
  Result := '';
  if FileExists(D + 'Kladis3D.exe') or FileExists(D + 'Tectum3D.exe') or
     (FileExists(D + 'EDWall-3D.exe') and not FileExists(D + 'alpha-desktop.ini') and
      not FileExists(D + 'tectum-installed.ini')) or FileExists(D + 'data\tags.sqlite') then
    Result := 'Choose a new folder for Alpha. Выберите новую папку для Alpha.';
end;
