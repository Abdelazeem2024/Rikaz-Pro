# tools/fetch-llama-engine.ps1 — Rikaz 1.3.5 note 40: bundle the llama.cpp
# engine (sidecar) in the light MSI so the downloaded assistant pack
# actually runs. Pinned upstream release + SHA-256 verified BEFORE anything
# is copied; only the allowlisted llama-cli.exe + its DLLs are staged.
# The binaries are never committed: CI fetches them here, tauri.light.conf.json
# packs them (externalBin + flat resources beside the app exe).
$ErrorActionPreference = 'Stop'
$PSNativeCommandUseErrorActionPreference = $true

$LlamaBuild = 'b12977'
$LlamaUrl = "https://github.com/ggml-org/llama.cpp/releases/download/$LlamaBuild/llama-$LlamaBuild-bin-win-cpu-x64.zip"
$LlamaSha256 = '1c61e1b217253870cd32b1f8b066c8d9873776b30a3f26720f33468361dd78f8'

# llama-cli.exe links llama-cli-impl, which links llama-server-impl (b12977:
# omitting it = 0xC0000135 DLL_NOT_FOUND at --version), plus llama-common/llama/mtmd/ggml/ggml-base/
# libomp, and ggml loads the best ggml-cpu-<variant>.dll for the machine at
# runtime — every variant ships, or old CPUs lose the engine entirely.
$Dlls = @(
  'ggml-base.dll', 'ggml.dll', 'libomp.dll',
  'ggml-cpu-alderlake.dll', 'ggml-cpu-cannonlake.dll', 'ggml-cpu-cascadelake.dll',
  'ggml-cpu-cooperlake.dll', 'ggml-cpu-haswell.dll', 'ggml-cpu-icelake.dll',
  'ggml-cpu-ivybridge.dll', 'ggml-cpu-piledriver.dll', 'ggml-cpu-sandybridge.dll',
  'ggml-cpu-sapphirerapids.dll', 'ggml-cpu-skylakex.dll', 'ggml-cpu-sse42.dll',
  'ggml-cpu-x64.dll', 'ggml-cpu-zen4.dll',
  'llama-cli-impl.dll', 'llama-server-impl.dll', 'llama-common.dll', 'llama.dll', 'mtmd.dll'
)

$root = Split-Path -Parent $PSScriptRoot
$binDir = Join-Path $root 'src-tauri\binaries'
$dllDir = Join-Path $binDir 'llama'
$work = Join-Path ([IO.Path]::GetTempPath()) "rikaz-llama-$LlamaBuild"
$zip = Join-Path $work 'llama-win-cpu-x64.zip'
$extract = Join-Path $work 'extract'
New-Item -ItemType Directory -Force -Path $work, $binDir, $dllDir | Out-Null

Write-Host "fetching llama.cpp $LlamaBuild (win cpu x64)..."
# note57: bounded retry on transient download failure; SHA-256 below is
# still the only acceptance test, a retried file is verified the same way.
$downloaded = $false
foreach ($attempt in 1..3) {
  try {
    Invoke-WebRequest -Uri $LlamaUrl -OutFile $zip -UseBasicParsing -TimeoutSec 300
    $downloaded = $true; break
  } catch {
    Write-Host "llama.cpp download attempt $attempt failed: $($_.Exception.Message)"
    if ($attempt -lt 3) { Start-Sleep -Seconds (10 * $attempt) }
  }
}
if (-not $downloaded) { throw "llama.cpp engine download failed after 3 attempts: $LlamaUrl" }
$hash = (Get-FileHash -LiteralPath $zip -Algorithm SHA256).Hash.ToLowerInvariant()
if ($hash -ne $LlamaSha256) {
  throw "llama.cpp engine SHA-256 mismatch: got $hash, pinned $LlamaSha256 - refusing to bundle an unverified engine"
}
if (Test-Path $extract) { Remove-Item $extract -Recurse -Force }
Expand-Archive -LiteralPath $zip -DestinationPath $extract -Force

$cli = Join-Path $extract 'llama-cli.exe'
if (-not (Test-Path $cli)) { throw 'llama-cli.exe missing from the pinned llama.cpp archive' }
foreach ($dll in $Dlls) {
  if (-not (Test-Path (Join-Path $extract $dll))) {
    throw "llama.cpp engine DLL missing from the pinned archive: $dll"
  }
}
# Tauri externalBin expects the target-triple suffix in the source tree and
# strips it in the installer, landing llama-cli.exe beside Rikaz Pro.exe.
Copy-Item $cli (Join-Path $binDir 'llama-cli-x86_64-pc-windows-msvc.exe') -Force
foreach ($dll in $Dlls) { Copy-Item (Join-Path $extract $dll) (Join-Path $dllDir $dll) -Force }
# note57: the OpenMP licence ships with libomp.dll or the build stops —
# required, checked here before staging/smoke, never silently absent.
$ompLicense = Join-Path $extract 'LICENSE-LLVM-OpenMP'
if (-not (Test-Path $ompLicense)) { throw 'LICENSE-LLVM-OpenMP missing from the pinned llama.cpp archive - refusing to bundle libomp.dll without its licence' }
Copy-Item $ompLicense (Join-Path $dllDir 'LICENSE-LLVM-OpenMP') -Force

# 1.3.19: llama-cli/espeak-ng link the MSVC runtime dynamically; a customer
# PC without the VC++ redistributable dies with a VCRUNTIME140.dll system
# popup. Bundle the CRT DLLs beside the engines (app-local deployment,
# allowed by the VS licence).
# 1.3.20: CI failed here - the search hard-coded the VS2022 folder and the
# runner image no longer has it (VS moves: 2019/2022/18, Community/
# Enterprise/BuildTools, Program Files vs Program Files (x86)). Never
# again one guessed path: search, in order, (1) vswhere-reported installs,
# (2) VS env vars, (3) every VS version/edition under both Program Files
# roots, (4) System32 (the runner's installed x64 CRT), and only then
# (5) a pinned Microsoft VC redist download (SHA-256 verified, Burn
# /layout + MSI administrative extract - nothing is installed). Every
# candidate DLL must be a real x64 PE, so an x86/arm64 folder can never
# be picked by a wildcard.
$CrtDlls = @('vcruntime140.dll', 'vcruntime140_1.dll', 'msvcp140.dll')
$VcRedistVersion = '14.44.35211'
$VcRedistUrl = 'https://download.visualstudio.microsoft.com/download/pr/ced55bd0-7b56-4221-832d-ba87f2f40e8c/CC0FF0EB1DC3F5188AE6300FAEF32BF5BEEBA4BDD6E8E445A9184072096B713B/VC_redist.x64.exe'
$VcRedistSha256 = 'cc0ff0eb1dc3f5188ae6300faef32bf5beeba4bdd6e8e445a9184072096b713b'

function Test-X64Pe([string]$Path) {
  try {
    $fs = [IO.File]::OpenRead($Path)
    try {
      $head = New-Object byte[] 0x40
      if ($fs.Read($head, 0, 0x40) -lt 0x40) { return $false }
      if ($head[0] -ne 0x4D -or $head[1] -ne 0x5A) { return $false } # MZ
      $peOff = [BitConverter]::ToInt32($head, 0x3C)
      if ($peOff -le 0 -or $peOff -gt 4096) { return $false }
      $fs.Position = $peOff
      $pe = New-Object byte[] 6
      if ($fs.Read($pe, 0, 6) -lt 6) { return $false }
      if ($pe[0] -ne 0x50 -or $pe[1] -ne 0x45) { return $false } # PE\0\0
      return ([BitConverter]::ToUInt16($pe, 4) -eq 0x8664) # IMAGE_FILE_MACHINE_AMD64
    } finally { $fs.Dispose() }
  } catch { return $false }
}
function Test-CrtDir([string]$Dir) {
  if (-not $Dir -or -not (Test-Path -LiteralPath $Dir -PathType Container)) { return $false }
  foreach ($dll in $CrtDlls) {
    $p = Join-Path $Dir $dll
    if (-not (Test-Path -LiteralPath $p -PathType Leaf)) { return $false }
    if ((Get-Item -LiteralPath $p).Length -le 0) { return $false }
    if (-not (Test-X64Pe $p)) { return $false }
  }
  return $true
}
$script:crtCandidates = @()
function Add-CrtCandidates([string]$Pattern) {
  if (-not $Pattern) { return }
  Get-ChildItem -Path $Pattern -Directory -ErrorAction SilentlyContinue | ForEach-Object {
    if ($script:crtCandidates -notcontains $_.FullName) { $script:crtCandidates += $_.FullName }
  }
}
function Add-CrtRedistTree([string]$VsRoot) {
  # Any VC\Redist\MSVC\<ver>\x64\Microsoft.VC*.CRT under one VS install,
  # plus a bounded recursive sweep of that Redist tree in case the layout
  # changes again (Redist is small; the whole VS tree is never scanned).
  if (-not $VsRoot -or -not (Test-Path -LiteralPath $VsRoot -PathType Container)) { return }
  Add-CrtCandidates (Join-Path $VsRoot 'VC\Redist\MSVC\*\x64\Microsoft.VC*.CRT')
  $redist = Join-Path $VsRoot 'VC\Redist'
  if (Test-Path -LiteralPath $redist -PathType Container) {
    Get-ChildItem -LiteralPath $redist -Recurse -File -Filter 'vcruntime140.dll' -ErrorAction SilentlyContinue |
      Where-Object { $_.FullName -match '\\x64\\' -and $_.FullName -notmatch 'Debug_NonRedist' } |
      ForEach-Object {
        if ($script:crtCandidates -notcontains $_.DirectoryName) { $script:crtCandidates += $_.DirectoryName }
      }
  }
}

# (1) vswhere: the supported way to find VS, any version/edition.
$vswhere = if (${env:ProgramFiles(x86)}) { Join-Path ${env:ProgramFiles(x86)} 'Microsoft Visual Studio\Installer\vswhere.exe' } else { $null }
if ($vswhere -and (Test-Path -LiteralPath $vswhere -PathType Leaf)) {
  try {
    $vsInstalls = & $vswhere -all -products * -property installationPath 2>$null
    foreach ($install in @($vsInstalls)) { Add-CrtRedistTree ([string]$install).Trim() }
  } catch { Write-Host "vswhere lookup failed, continuing search: $($_.Exception.Message)" }
}
# (2) VS environment variables (set by dev shells / some runner images).
foreach ($envRoot in @($env:VSINSTALLDIR, $env:VCINSTALLDIR)) { Add-CrtRedistTree $envRoot }
if ($env:VCToolsInstallDir) {
  # ...\VC\Tools\MSVC\<ver>\ -> install root is four levels up.
  $toolsRoot = $env:VCToolsInstallDir.TrimEnd('\')
  foreach ($i in 1..4) { if ($toolsRoot -match '\\') { $toolsRoot = Split-Path -Parent $toolsRoot } }
  Add-CrtRedistTree $toolsRoot
}
# (3) Every VS version/edition under both Program Files roots. The two
# wildcards cover 2019\Community, 2022\Enterprise, 18\BuildTools, Preview...
foreach ($pf in @($env:ProgramFiles, ${env:ProgramFiles(x86)})) {
  if (-not $pf) { continue }
  Add-CrtCandidates (Join-Path $pf 'Microsoft Visual Studio\*\*\VC\Redist\MSVC\*\x64\Microsoft.VC*.CRT')
  Add-CrtCandidates (Join-Path $pf 'Microsoft Visual Studio\*\VC\Redist\MSVC\*\x64\Microsoft.VC*.CRT')
  Get-ChildItem -Path (Join-Path $pf 'Microsoft Visual Studio\*\*') -Directory -ErrorAction SilentlyContinue |
    ForEach-Object { Add-CrtRedistTree $_.FullName }
}
# Newest CRT first, by the DLL's own file version - not by folder name
# (lexically '2022' > '18', which would pick the older VS).
$crtDir = $script:crtCandidates | Where-Object { Test-CrtDir $_ } | Sort-Object {
  try { [version](Get-Item -LiteralPath (Join-Path $_ 'vcruntime140.dll')).VersionInfo.FileVersion } catch { [version]'0.0' }
} -Descending | Select-Object -First 1
$crtSource = $null
if ($crtDir) { $crtSource = "VS redist folder $crtDir" }
# (4) System32: the runner's installed x64 CRT (SysWOW64 is x86, never used;
# the x64 PE check above would reject it anyway).
if (-not $crtDir -and $env:SystemRoot) {
  $system32 = Join-Path $env:SystemRoot 'System32'
  if (Test-CrtDir $system32) { $crtDir = $system32; $crtSource = "System32 $system32" }
}
if ($crtDir) {
  foreach ($dll in $CrtDlls) { Copy-Item (Join-Path $crtDir $dll) (Join-Path $dllDir $dll) -Force }
} else {
  # (5) Pinned download, last resort: official VC redist $VcRedistVersion,
  # SHA-256 verified before use, extracted (never installed) via Burn
  # /layout then MSI administrative install, DLLs picked individually
  # (Minimum MSI has vcruntime*, Additional MSI has msvcp140).
  Write-Host "no VS redist/System32 CRT found; downloading pinned VC redist $VcRedistVersion..."
  $crtWork = Join-Path $work 'vcredist'
  $crtExe = Join-Path $crtWork 'VC_redist.x64.exe'
  $crtLayout = Join-Path $crtWork 'layout'
  $crtExtract = Join-Path $crtWork 'extract'
  New-Item -ItemType Directory -Force -Path $crtWork, $crtLayout, $crtExtract | Out-Null
  $crtDownloaded = $false
  foreach ($attempt in 1..3) {
    try {
      Invoke-WebRequest -Uri $VcRedistUrl -OutFile $crtExe -UseBasicParsing -TimeoutSec 300
      $crtDownloaded = $true; break
    } catch {
      Write-Host "VC redist download attempt $attempt failed: $($_.Exception.Message)"
      if ($attempt -lt 3) { Start-Sleep -Seconds (10 * $attempt) }
    }
  }
  if (-not $crtDownloaded) { throw "VC redist download failed after 3 attempts - cannot bundle VCRUNTIME140.dll" }
  $crtHash = (Get-FileHash -LiteralPath $crtExe -Algorithm SHA256).Hash.ToLowerInvariant()
  if ($crtHash -ne $VcRedistSha256) {
    throw "VC redist SHA-256 mismatch: got $crtHash, pinned $VcRedistSha256 - cannot bundle VCRUNTIME140.dll"
  }
  $layoutProc = Start-Process -FilePath $crtExe -Wait -PassThru -NoNewWindow `
    -ArgumentList '/layout', ('"' + $crtLayout + '"'), '/quiet', '/norestart'
  if ($layoutProc.ExitCode -ne 0) { throw "VC redist /layout failed with $($layoutProc.ExitCode) - cannot bundle VCRUNTIME140.dll" }
  $msis = @(Get-ChildItem -LiteralPath $crtLayout -Recurse -File -Filter '*.msi' -ErrorAction SilentlyContinue)
  if ($msis.Count -eq 0) { throw 'VC redist layout contained no MSI - cannot bundle VCRUNTIME140.dll' }
  foreach ($msi in $msis) {
    $target = Join-Path $crtExtract ([IO.Path]::GetFileNameWithoutExtension($msi.Name))
    New-Item -ItemType Directory -Force -Path $target | Out-Null
    $msiProc = Start-Process -FilePath 'msiexec.exe' -Wait -PassThru -NoNewWindow `
      -ArgumentList '/a', ('"' + $msi.FullName + '"'), '/qn', ('TARGETDIR="' + $target + '"')
    if ($msiProc.ExitCode -notin @(0, 3010)) {
      throw "VC redist MSI extract failed for $($msi.Name) with $($msiProc.ExitCode) - cannot bundle VCRUNTIME140.dll"
    }
  }
  foreach ($dll in $CrtDlls) {
    $found = Get-ChildItem -LiteralPath $crtExtract -Recurse -File -Filter $dll -ErrorAction SilentlyContinue |
      Where-Object { Test-X64Pe $_.FullName } | Select-Object -First 1
    if (-not $found) { throw "VC redist extract missing x64 $dll - cannot bundle VCRUNTIME140.dll" }
    Copy-Item $found.FullName (Join-Path $dllDir $dll) -Force
  }
  $crtSource = "pinned VC redist $VcRedistVersion download (SHA-256 verified, extracted not installed)"
}
# Whatever the source, the staged copies themselves must be x64 PEs.
foreach ($dll in $CrtDlls) {
  $staged = Join-Path $dllDir $dll
  if (-not (Test-Path -LiteralPath $staged) -or -not (Test-X64Pe $staged)) {
    throw "staged VC++ CRT DLL missing or not x64: $dll - cannot bundle VCRUNTIME140.dll"
  }
}
Write-Host "VC++ CRT bundled beside engines from $crtSource"

# Smoke: the staged engine must actually load its DLLs and answer --version
# on this runner, in the same flat layout the installer will ship.
$smokeExe = Join-Path $dllDir 'llama-cli.exe'
Copy-Item $cli $smokeExe -Force
try {
  $ver = & $smokeExe --version 2>&1 | Out-String
  if ($LASTEXITCODE -ne 0) { throw "llama-cli --version failed with $LASTEXITCODE`: $ver" }
  Write-Host "llama engine staged and loads: $($ver.Trim() -split "`n" | Select-Object -First 1)"
} finally {
  Remove-Item $smokeExe -Force -ErrorAction SilentlyContinue
}
$total = (Get-ChildItem $binDir -Recurse -File | Measure-Object Length -Sum).Sum
Write-Host ("llama engine staged: {0} files, {1:N1} MB uncompressed" -f ($Dlls.Count + 1), ($total / 1MB))
