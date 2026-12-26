# tools/fetch-espeak-engine.ps1 — Rikaz 1.3.15: bundle only the Cairene
# espeak-ng phonemizer engine (GPL-3.0) beside the app, like llama-cli.
# The voice itself (tiny-voca model + frontend + dictionary source) is NOT
# in the installer: it downloads first time on the customer PC. This script
# fetches the pinned fork source tarball from Hugging Face, SHA-256
# verified, builds espeak-ng.exe (static), stages it for
# tauri.light.conf.json externalBin, and smokes the exact customer path:
# compile phonemes + intonations + arz dictionary, phonemize a sample.
$ErrorActionPreference = 'Stop'
$PSNativeCommandUseErrorActionPreference = $true

$Revision = '608ae27657690b44f18559a44f68b743e7c5604e'
$Url = "https://huggingface.co/oddadmix/tiny-voca-neural-egyptian-code-switching/resolve/$Revision/espeak-ng-arz.tar.gz"
$Sha256 = 'd6d1c6444acd0263b2aebcebf87fe516e3a8708fed012af8607ecb8044e9030f'

$root = Split-Path -Parent $PSScriptRoot
$binDir = Join-Path $root 'src-tauri\binaries'
$work = Join-Path ([IO.Path]::GetTempPath()) 'rikaz-espeak-arz'
$tar = Join-Path $work 'espeak-ng-arz.tar.gz'
$src = Join-Path $work 'src'
New-Item -ItemType Directory -Force -Path $work, $binDir | Out-Null

Write-Host 'fetching espeak-ng Cairene fork source (pinned)...'
$downloaded = $false
foreach ($attempt in 1..3) {
  try {
    Invoke-WebRequest -Uri $Url -OutFile $tar -UseBasicParsing -TimeoutSec 300
    $downloaded = $true; break
  } catch {
    Write-Host "espeak source download attempt $attempt failed: $($_.Exception.Message)"
    if ($attempt -lt 3) { Start-Sleep -Seconds (10 * $attempt) }
  }
}
if (-not $downloaded) { throw "espeak source download failed after 3 attempts: $Url" }
$hash = (Get-FileHash -LiteralPath $tar -Algorithm SHA256).Hash.ToLowerInvariant()
if ($hash -ne $Sha256) {
  throw "espeak source SHA-256 mismatch: got $hash, pinned $Sha256 - refusing to build an unverified engine"
}
if (Test-Path $src) { Remove-Item $src -Recurse -Force }
New-Item -ItemType Directory -Force -Path $src | Out-Null
tar -xzf $tar -C $src
if ($LASTEXITCODE -ne 0) { throw 'espeak source extract failed' }

# MSVC does not support the GCC extension __has_include_next / #include_next
# (error C7780/C1017 in compat/endian.h, compat/unistd.h, compat/getopt.h).
# This build is always MSVC, so disable every such branch in the extracted
# source generically -- scan all C sources/headers, not a fixed file list,
# so a future fork adding another compat shim cannot break the build again.
# The shims' fallback branches are the Windows ones (endian _WIN32 branch,
# getopt struct, empty unistd shim), which is exactly what MSVC needs.
$patchedFiles = 0
Get-ChildItem -Path $src -Recurse -File -Include '*.h', '*.c' | ForEach-Object {
  $text = [IO.File]::ReadAllText($_.FullName)
  if ($text -match '__has_include_next\s*\(') {
    # Replace the GCC-only test itself with 0 wherever it appears (plain,
    # compound, or negated condition). Do NOT name the token in a comment
    # here: 1.3.17 did, and its own "remains" guard then matched the
    # comment and failed the build on a correctly patched file.
    $fixed = [regex]::Replace($text, '__has_include_next\([^)]*\)', '0')
    if ($fixed -match '__has_include_next\s*\(') {
      throw "espeak MSVC patch incomplete, __has_include_next remains in $($_.FullName)"
    }
    [IO.File]::WriteAllText($_.FullName, $fixed, [Text.UTF8Encoding]::new($false))
    $patchedFiles++
  }
}
Write-Host "espeak MSVC compat patch applied to $patchedFiles file(s)"

cmake -S $src -B (Join-Path $src 'build') -A x64 -DCMAKE_BUILD_TYPE=Release `
  -DUSE_LIBPCAUDIO=OFF -DUSE_LIBSONIC=OFF -DUSE_MBROLA=OFF -DENABLE_TESTS=OFF
if ($LASTEXITCODE -ne 0) { throw 'espeak cmake configure failed' }
cmake --build (Join-Path $src 'build') --config Release -j 4
if ($LASTEXITCODE -ne 0) { throw 'espeak build failed' }

$exe = Get-ChildItem -Path (Join-Path $src 'build') -Filter 'espeak-ng.exe' -Recurse |
  Select-Object -First 1
if (-not $exe) { throw 'espeak-ng.exe missing from the fork build' }
Copy-Item $exe.FullName (Join-Path $binDir 'espeak-ng-x86_64-pc-windows-msvc.exe') -Force
$copying = Join-Path $src 'COPYING'
if (-not (Test-Path $copying)) { throw 'espeak COPYING (GPL-3.0) missing - refusing to bundle without licence' }
$licDir = Join-Path $binDir 'espeak'
New-Item -ItemType Directory -Force -Path $licDir | Out-Null
Copy-Item $copying (Join-Path $licDir 'COPYING-espeak-ng') -Force

# Smoke the exact customer path in a temp layout: compile phonemes,
# intonations and the arz dictionary from the downloaded source subset,
# then phonemize Egyptian text and require Cairene IPA out.
$smoke = Join-Path $work 'smoke'
if (Test-Path $smoke) { Remove-Item $smoke -Recurse -Force }
$dataDir = Join-Path $smoke 'espeak-ng-data'
New-Item -ItemType Directory -Force -Path (Join-Path $dataDir 'lang\sem') | Out-Null
Copy-Item (Join-Path $src 'phsource') (Join-Path $smoke 'phsource') -Recurse
Copy-Item (Join-Path $src 'dictsource') (Join-Path $smoke 'dictsource') -Recurse
Copy-Item (Join-Path $src 'espeak-ng-data\lang\sem\arz') (Join-Path $dataDir 'lang\sem\arz')
$env:ESPEAK_DATA_PATH = $smoke
& $exe.FullName --compile-phonemes | Out-Null
if ($LASTEXITCODE -ne 0) { throw 'espeak smoke: compile-phonemes failed' }
& $exe.FullName --compile-intonations | Out-Null
if ($LASTEXITCODE -ne 0) { throw 'espeak smoke: compile-intonations failed' }
Push-Location (Join-Path $smoke 'dictsource')
try {
  & $exe.FullName --compile=arz | Out-Null
  if ($LASTEXITCODE -ne 0) { throw 'espeak smoke: compile=arz failed' }
} finally { Pop-Location }
if (-not (Test-Path (Join-Path $dataDir 'arz_dict'))) { throw 'espeak smoke: arz_dict not compiled' }
$ipa = 'محمد عليه ألف جنيه' | & $exe.FullName -xq --ipa -v arz | Out-String
if ($LASTEXITCODE -ne 0 -or $ipa -notmatch 'mo') {
  throw "espeak smoke: Cairene phonemize failed: $ipa"
}
Write-Host "espeak engine staged and Cairene voice verified: $($ipa.Trim())"
