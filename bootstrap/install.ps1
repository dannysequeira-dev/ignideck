<#
.SYNOPSIS
  Ignideck bootstrap for Windows (PowerShell 7; also starts from Windows PowerShell 5.1 to report what is missing).
.DESCRIPTION
  Checks Git and Node.js, then hands over to the shared Node installer (bin/ignideck.mjs install).
  Never changes the execution policy, never elevates, never installs Docker. Missing prerequisites are installed
  only with -InstallMissing (winget, current user scope where supported); otherwise the exact command is printed.
.EXAMPLE
  .\bootstrap\install.ps1 -SecretsFile "../secrets.env"
  .\bootstrap\install.ps1 -SecretsFile "../secrets.env" -DryRun
  .\bootstrap\install.ps1 -NonInteractive -Components claude-code,claude-auto,shell
#>
[CmdletBinding()]
param(
    [string]$SecretsFile,
    [switch]$DryRun,
    [switch]$NonInteractive,
    [switch]$Offline,
    [switch]$Resume,
    [switch]$InstallMissing,
    [switch]$StartOmniRoute,
    [string[]]$Components,
    [string[]]$Skip,
    [Parameter(ValueFromRemainingArguments = $true)][string[]]$Rest
)
$ErrorActionPreference = 'Stop'
$repo = Split-Path -Parent $PSScriptRoot

function Test-MinVersion([string]$Text, [version]$Min) {
    if ($Text -match '(\d+)\.(\d+)\.(\d+)') { return ([version]"$($Matches[1]).$($Matches[2]).$($Matches[3])") -ge $Min }
    return $false
}
function Install-Missing([string]$Name, [string]$WingetId) {
    if (-not $InstallMissing) { throw "$Name is missing. Install it (for example: winget install -e --id $WingetId), open a new terminal, and re-run." }
    if (-not (Get-Command winget -ErrorAction SilentlyContinue)) { throw "$Name is missing and winget is unavailable. Install $Name manually and re-run." }
    Write-Host "Installing $Name with winget (authorized by -InstallMissing)..."
    winget install -e --id $WingetId --accept-source-agreements
    if ($LASTEXITCODE) { throw "winget could not install $Name (exit $LASTEXITCODE). Install it manually; no elevation was attempted by this script." }
    throw "$Name was installed. Open a new terminal so PATH is refreshed, then re-run this command."
}

Write-Host "Ignideck bootstrap: Windows $([Environment]::OSVersion.Version) $env:PROCESSOR_ARCHITECTURE, PowerShell $($PSVersionTable.PSVersion)"
if ($PSVersionTable.PSVersion.Major -lt 7) {
    Write-Warning 'PowerShell 7 is required for the Ignideck commands. Install it: winget install -e --id Microsoft.PowerShell, then run this script from pwsh.'
    if (-not $DryRun) { exit 1 }
}
$git = Get-Command git -ErrorAction SilentlyContinue
if (-not $git) { Install-Missing 'Git' 'Git.Git' }
$node = Get-Command node -ErrorAction SilentlyContinue
if (-not $node) { Install-Missing 'Node.js LTS' 'OpenJS.NodeJS.LTS' }
if (-not (Test-MinVersion (& node --version) ([version]'20.10.0'))) { throw "Node.js 20.10+ is required (found $(& node --version)). Update: winget upgrade -e --id OpenJS.NodeJS.LTS" }

$argv = @((Join-Path $repo 'bin/ignideck.mjs'), 'install')
if ($SecretsFile) { $argv += @('--secrets-file', (Resolve-Path -LiteralPath $SecretsFile).Path) }
if ($DryRun) { $argv += '--dry-run' }
if ($NonInteractive) { $argv += '--yes' }
if ($Offline) { $argv += '--offline' }
if ($Resume) { $argv += '--resume' }
if ($InstallMissing) { $argv += '--install-missing' }
if ($StartOmniRoute) { $argv += '--start-omniroute' }
if ($Components) { $argv += @('--components', ($Components -join ',')) }
if ($Skip) { $argv += @('--skip', ($Skip -join ',')) }
if ($Rest) { $argv += $Rest }
& node @argv
exit $LASTEXITCODE
