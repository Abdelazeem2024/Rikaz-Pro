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
# allowed by the VS licence) from the runner's VS redist folder.
$CrtDlls = @('vcruntime140.dll', 'vcruntime140_1.dll', 'msvcp140.dll')
$crtDir = Get-ChildItem 'C:\Program Files\Microsoft Visual Studio\2022\*\VC\Redist\MSVC\*\x64\Microsoft.VC*.CRT' -Directory -ErrorAction SilentlyContinue |
  Sort-Object FullName -Descending | Select-Object -First 1
if (-not $crtDir) { throw 'VC++ redist CRT folder not found on runner - cannot bundle VCRUNTIME140.dll' }
foreach ($dll in $CrtDlls) {
  $srcDll = Join-Path $crtDir.FullName $dll
  if (-not (Test-Path $srcDll)) { throw "VC++ CRT DLL missing from redist folder: $dll" }
  Copy-Item $srcDll (Join-Path $dllDir $dll) -Force
}
Write-Host "VC++ CRT bundled beside engines from $($crtDir.FullName)"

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
