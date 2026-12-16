param([string]$OutputPath)
$ErrorActionPreference = 'Stop'

$launcherDir = Split-Path -Parent $MyInvocation.MyCommand.Path
$portalDir = Split-Path -Parent $launcherDir
$rootDir = Split-Path -Parent $portalDir

$srcPath = Join-Path $launcherDir 'PortalLauncher.cs'
$icoPath = Join-Path $launcherDir 'portal.ico'
$releaseDir = Join-Path $portalDir 'release'
$defaultExe = Join-Path $releaseDir 'Kladis3D.exe'
$outExe = if ($OutputPath) { $OutputPath } else { $defaultExe }

New-Item -ItemType Directory -Force -Path (Split-Path -Parent $outExe) | Out-Null

# Use the versioned Kladis 3D icon shared with the local site.
if (-not (Test-Path -LiteralPath $icoPath)) { throw 'Missing launcher/portal.ico' }

# Locate .NET Framework C# compiler
$csc = Get-ChildItem "C:\Windows\Microsoft.NET\Framework64\v4.*\csc.exe" -ErrorAction SilentlyContinue |
    Select-Object -First 1 -ExpandProperty FullName
if (-not $csc) {
    $csc = Get-ChildItem "C:\Windows\Microsoft.NET\Framework\v4.*\csc.exe" -ErrorAction SilentlyContinue |
        Select-Object -First 1 -ExpandProperty FullName
}
if (-not $csc) {
    throw "Не найден компилятор csc.exe (.NET Framework 4)."
}

# Compile native Windows GUI executable
& $csc `
    /nologo `
    /target:winexe `
    /optimize+ `
    /utf8output `
    /platform:anycpu `
    "/win32icon:$icoPath" `
    "/out:$outExe" `
    /r:System.dll `
    /r:System.Drawing.dll `
    /r:System.Windows.Forms.dll `
    "$srcPath"

if ($LASTEXITCODE -ne 0) {
    throw "Ошибка компиляции Kladis3D.exe (код $LASTEXITCODE)."
}

$info = Get-Item $outExe
Write-Host ("Собрано: {0} ({1:N1} КБ)" -f $info.FullName, ($info.Length / 1KB))
