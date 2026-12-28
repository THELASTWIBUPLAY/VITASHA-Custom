param(
  [string]$Version = ""
)

$ErrorActionPreference = "Stop"
$RepoRoot = Split-Path -Parent $PSScriptRoot
$Pkg = Get-Content (Join-Path $RepoRoot "package.json") -Raw | ConvertFrom-Json
if (-not $Version) {
  $Version = [string]$Pkg.version
}

$AsiPath = Join-Path $RepoRoot "asi\build\Release\VITASHA.asi"
$ProbePath = Join-Path $RepoRoot "asi\build\Release\vitasha_asi_probe.exe"
$AsiDocPath = Join-Path $RepoRoot "asi\README.md"

if (-not (Test-Path $AsiPath)) {
  throw "VITASHA.asi not found at $AsiPath. Build Release first: cmake -S asi -B asi/build; cmake --build asi/build --config Release"
}

$OutDir = Join-Path $RepoRoot "dist_releases"
New-Item -ItemType Directory -Path $OutDir -Force | Out-Null

$ZipName = "VITASHA-v$Version.zip"
$ZipPath = Join-Path $OutDir $ZipName
$ShaPath = "$ZipPath.sha256"

$Stage = Join-Path $env:TEMP ("vitasha-rel-" + [Guid]::NewGuid().ToString("N").Substring(0, 8))
$StageMods = Join-Path $Stage "mods"
$StageTools = Join-Path $Stage "tools"
New-Item -ItemType Directory -Path $StageMods,$StageTools -Force | Out-Null

try {
  Copy-Item $AsiPath (Join-Path $StageMods "VITASHA.asi") -Force
  if (Test-Path $ProbePath) {
    Copy-Item $ProbePath (Join-Path $StageTools "vitasha_asi_probe.exe") -Force
  }
  if (Test-Path $AsiDocPath) {
    Copy-Item $AsiDocPath (Join-Path $Stage "ASI-README.md") -Force
  }

  $QuickInstall = @"
VITASHA v$Version (Prebuilt In-Game Plugin - Zero Compiling Required)
====================================================================

1. Install Requirements:
   - ViceHook v0.36.0+ (https://github.com/0x000NULL/vicehook/releases)
     -> Also bundles prebuilt vicerpf.exe (v0.16.0+) in %LOCALAPPDATA%\ViceHook\vicerpf\vicerpf.exe!

2. Install VITASHA.asi:
   - Copy mods\VITASHA.asi into your runner's mods folder:
     * VODKA: %LOCALAPPDATA%\VODKA\mods\VITASHA.asi
     * larp:  %LOCALAPPDATA%\larp\mods\VITASHA.asi
   - Note: Keep original game RPF files untouched. VITASHA is 0 GB & Save-Safe!

3. Open In-Game Drawer:
   - Keyboard:   F12  (avoids VODKA/larp F5-F10 & Garage F11)
   - Controller: RB + D-Pad Down (Xbox) / R1 + Down (PlayStation)

4. Web Studio & Custom GLB Review (Zero Rockstar Assets Hosted):
   - Launch Web Studio locally (`npm run studio`) or hosted demo.
   - Drag & drop ANY car `.glb` exported via prebuilt `vicerpf.exe convert <car>_hi.zft --format glb`
     directly onto the Studio viewport to auto-build 2D UV2 Wireframe + Heatmap + 3D preview!
"@
  Set-Content -Path (Join-Path $Stage "INSTALL.txt") -Value $QuickInstall -Encoding UTF8

  if (Test-Path $ZipPath) { Remove-Item $ZipPath -Force }
  Compress-Archive -Path (Join-Path $Stage "*") -DestinationPath $ZipPath -CompressionLevel Optimal -Force

  $Hash = (Get-FileHash -Path $ZipPath -Algorithm SHA256).Hash.ToLower()
  Set-Content -Path $ShaPath -Value "$Hash  $ZipName" -Encoding Ascii

  Write-Output "Created release archive: $ZipPath"
  Write-Output "SHA256 ($ZipName): $Hash"
} finally {
  if (Test-Path $Stage) {
    Remove-Item $Stage -Recurse -Force -ErrorAction SilentlyContinue
  }
}
