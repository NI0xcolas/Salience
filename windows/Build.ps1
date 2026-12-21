[CmdletBinding()]
param(
    [switch] $Install,
    [ValidateSet('Inbox','Argus')][string] $OpenTo = 'Inbox',
    [string] $Settings,
    [string] $Output
)
$ErrorActionPreference = 'Stop'
if (-not $Settings) { $Settings = Join-Path $PSScriptRoot 'Settings.cs' }
if (-not $Output) { $Output = Join-Path (Split-Path -Parent $PSScriptRoot) 'Salience.exe' }
$compiler = @('Framework64', 'Framework') | ForEach-Object {
    Join-Path $env:WINDIR "Microsoft.NET\$_\v4.0.30319\csc.exe"
} | Where-Object { Test-Path -LiteralPath $_ -PathType Leaf } | Select-Object -First 1
if (-not $compiler) { throw 'Windows .NET Framework 4.x compiler was not found.' }

$source = Join-Path $PSScriptRoot 'Launcher.cs'
$icon = Join-Path $PSScriptRoot 'Salience.ico'
$originalTemp = $env:TEMP
$originalTmp = $env:TMP
try {
    $env:TEMP = $env:TMP = $PSScriptRoot
    & $compiler /nologo /target:winexe /platform:anycpu /optimize+ /warnaserror+ "/win32icon:$icon" "/out:$Output" $source $Settings
    if ($LASTEXITCODE -ne 0) { throw 'Could not build Salience.exe.' }
} finally {
    $env:TEMP = $originalTemp
    $env:TMP = $originalTmp
}
Write-Output "Built $Output"
if ($Install) {
    $option = if ($OpenTo -eq 'Argus') { '--install-argus' } else { '--install' }
    $process = Start-Process -FilePath $Output -ArgumentList $option -WindowStyle Hidden -PassThru -Wait
    if ($process.ExitCode -ne 0) { throw 'Could not install the shortcut. Check for an existing Salience shortcut pointing to another folder and check Start menu permissions.' }
    Write-Output 'Installed Salience for the current user in the Start menu.'
}
