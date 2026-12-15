#Requires -Version 5.1
<#
  Signed Windows release build for AuditSample Pro.

  Prerequisites:
    - PowerShell started "as Administrator" (SimplySign signing hangs in a non-elevated console on this machine)
    - SimplySign Desktop connected
    - electron-builder signing configured in package.json -> build.win (certificateSha1 etc.)

  Usage (from project root, elevated PowerShell - not the VS Code terminal,
  which runs without elevation unless VS Code itself was started elevated):
    npm run release:win

  `npm run dist` on Windows refuses to start unless this script started it
  (scripts/check-release-env.cjs), so the checks below cannot be bypassed.
#>
$ErrorActionPreference = 'Stop'

$Thumbprint = 'C82BE4B3CE82514C9D9E7142EC03FB72715FE2A0'
$SignTool   = 'C:\Program Files (x86)\Windows Kits\10\bin\10.0.28000.0\x64\signtool.exe'
$BuildCmd   = 'dist'   # name of the existing npm build script (package.json -> scripts)

$Root    = Split-Path $PSScriptRoot -Parent
$Release = Join-Path $Root 'release'
$Version = (Get-Content (Join-Path $Root 'package.json') -Raw | ConvertFrom-Json).version

# 1. Elevation
$principal = [Security.Principal.WindowsPrincipal][Security.Principal.WindowsIdentity]::GetCurrent()
if (-not $principal.IsInRole([Security.Principal.WindowsBuiltInRole]::Administrator)) {
    throw 'Run this script from PowerShell as Administrator.'
}

# 2. Certificate and private key
$cert = Get-Item "Cert:\CurrentUser\My\$Thumbprint" -ErrorAction SilentlyContinue
if (-not $cert)               { throw "Certificate $Thumbprint not found. Is SimplySign Desktop connected?" }
if (-not $cert.HasPrivateKey) { throw 'Private key not available. Reconnect SimplySign Desktop.' }
if ($cert.NotAfter -lt (Get-Date).AddDays(30)) {
    Write-Warning "Code signing certificate expires on $($cert.NotAfter). Plan renewal."
}
if (-not (Test-Path $SignTool)) { throw "signtool not found: $SignTool" }

# Build tools from devDependencies must be installed (node_modules\.bin)
foreach ($tool in 'vite', 'esbuild', 'electron-builder') {
    if (-not (Test-Path (Join-Path $Root "node_modules\.bin\$tool.cmd"))) {
        throw "Build tool '$tool' not found in node_modules. Run 'npm ci' in $Root (dev dependencies are required)."
    }
}

# 3. Remove this version's previous artifacts. A file held by another process
#    (the app or installer still running, an Explorer preview, an antivirus
#    scan) would otherwise fail signing minutes into the build with
#    "The file is being used by another process"; stop here and name it.
#    Installers of other versions are kept.
$stale = @()
$stale += Get-Item (Join-Path $Release 'win-unpacked') -ErrorAction SilentlyContinue
$stale += Get-ChildItem $Release -File -ErrorAction SilentlyContinue |
    Where-Object { $_.Name -like "* $Version.exe" -or $_.Name -like "* $Version.exe.blockmap" }
foreach ($item in $stale) {
    try {
        Remove-Item -LiteralPath $item.FullName -Recurse -Force -ErrorAction Stop
    } catch {
        throw ("Cannot remove '{0}': {1}`n" -f $item.FullName, $_.Exception.Message) +
              "Close AuditSample Pro and its installer, and Explorer windows on the release folder, then run again. " +
              "To see which process holds it: Resource Monitor -> CPU -> Associated Handles -> search 'AuditSample'."
    }
}

# 4. Prevent electron-builder from switching to a .pfx file; use the signtool proven to work
Remove-Item Env:CSC_LINK, Env:CSC_KEY_PASSWORD, Env:WIN_CSC_LINK, Env:WIN_CSC_KEY_PASSWORD -ErrorAction SilentlyContinue
$env:SIGNTOOL_PATH = $SignTool
# Lets `npm run dist` through scripts/check-release-env.cjs.
$env:AUDITSAMPLE_RELEASE = '1'

Write-Host "Building AuditSample Pro $Version (signed)..." -ForegroundColor Cyan

# 5. Build
Push-Location $Root
try {
    npm run $BuildCmd
    if ($LASTEXITCODE -ne 0) { throw "Build failed with exit code $LASTEXITCODE" }
} finally {
    Pop-Location
    Remove-Item Env:AUDITSAMPLE_RELEASE -ErrorAction SilentlyContinue
}

# 6. Verify every shipped executable of this version
$files = @()
$files += Get-ChildItem (Join-Path $Release 'win-unpacked') -Filter '*.exe' -ErrorAction SilentlyContinue
$files += Get-ChildItem $Release -Filter "*$Version*.exe" -ErrorAction SilentlyContinue

if (-not $files) { throw "No executables found for version $Version in $Release" }

$failed = $false
foreach ($f in $files) {
    $sig = Get-AuthenticodeSignature $f.FullName
    $ok  = $sig.Status -eq 'Valid' -and
           $sig.SignerCertificate.Thumbprint -eq $Thumbprint -and
           $null -ne $sig.TimeStamperCertificate
    if ($ok) { $mark = 'OK  ' } else { $mark = 'FAIL'; $failed = $true }
    Write-Host ("[{0}] {1}  status={2}  timestamp={3}" -f $mark, $f.Name, $sig.Status, [bool]$sig.TimeStamperCertificate)
}

if ($failed) { throw 'Signature verification failed. Do NOT publish this build.' }
Write-Host "`nRelease $Version signed and verified." -ForegroundColor Green
