# Run after opening the installed Desktop shortcut. Inspect only the CadLink profile.
$ErrorActionPreference = 'Stop'
Add-Type -AssemblyName UIAutomationClient,UIAutomationTypes
$apps = @(Get-CimInstance Win32_Process -Filter "Name='msedge.exe' OR Name='chrome.exe'" |
    Where-Object { ($_.CommandLine -like '*CadLinkAppProfile*' -or $_.CommandLine -like '*SynapseAppProfile*' -or $_.CommandLine -like '*3DPortalAppProfile*') -and $_.CommandLine -notlike '*--type=*' })
if ($apps.Count -ne 1) { throw 'Open the CadLink Desktop window first.' }
$app = $apps[0]
$process = Get-Process -Id $app.ProcessId
if (!$process.MainWindowHandle -or $process.MainWindowTitle -notlike 'CadLink*') {
    throw 'The Desktop window is not ready.'
}
$window = [Windows.Automation.AutomationElement]::FromHandle($process.MainWindowHandle)
$elements = $window.FindAll([Windows.Automation.TreeScope]::Descendants, [Windows.Automation.Condition]::TrueCondition)
foreach ($element in $elements) {
    if ($element.Current.Name -like '*--host-resolver-rules*') { throw $element.Current.Name }
}
if ($app.CommandLine -match '--host-resolver-rules|--disable-infobars|--test-type') {
    throw 'Unsupported resolver flag or suppressed browser warnings.'
}
if ($app.CommandLine -notlike '*--app=http://127.0.0.1:8775/*' -or
    $app.CommandLine -notmatch '--proxy-server=http://127\.0\.0\.1:1(\s|$)') {
    throw 'Missing local CadLink address or local proxy restriction.'
}
Write-Output "Desktop OK: $($process.MainWindowTitle) (PID $($process.Id))"
