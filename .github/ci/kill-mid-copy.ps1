# .github/ci/kill-mid-copy.ps1 — R-025 driver: kill the app inside move_db_to_local's copy.
#
#   .github/ci/kill-mid-copy.ps1 -Exe <installed exe> -RoamingDb <path> -LocalDb <path> -Out <json path>
#
# The measurement is only valid if the kill landed *inside* the copy: the process has to be alive and the
# .migrating-* temp file (1.1.90: the copy lands in rosetta.db.migrating-<ts> and is renamed into place
# only when complete) has to exist, be non-empty and be shorter than the source. Watching the destination
# itself would never see a partial file any more. Anything else - the app never started, the copy
# finished first, the app died on its own - is reported as inconclusive, because a run that did not
# reach the window proves nothing about the window.
param(
    [Parameter(Mandatory)][string]$Exe,
    [Parameter(Mandatory)][string]$RoamingDb,
    [Parameter(Mandatory)][string]$LocalDb,
    [Parameter(Mandatory)][string]$Out
)
$ErrorActionPreference = 'Stop'

function Sha256([string]$p) { if (Test-Path $p) { (Get-FileHash -Algorithm SHA256 -Path $p).Hash.ToLower() } else { $null } }

if (-not (Test-Path $RoamingDb)) { throw "لا توجد قاعدة قديمة في Roaming: $RoamingDb" }
$srcBytes = (Get-Item $RoamingDb).Length

# The migration only runs when the local database does not exist. Clear it and its WAL siblings, so the run
# starts from the state the shop's machine is in: an old copy in Roaming and nothing in Local.
foreach ($p in @($LocalDb, "$LocalDb-wal", "$LocalDb-shm")) {
    Remove-Item $p -Force -ErrorAction SilentlyContinue
}
Get-ChildItem (Split-Path $LocalDb) -Filter 'rosetta.db.migrating-*' -ErrorAction SilentlyContinue |
    Remove-Item -Force -ErrorAction SilentlyContinue
New-Item -ItemType Directory -Force -Path (Split-Path $LocalDb) | Out-Null

$started = Get-Date
$proc = Start-Process -FilePath $Exe -PassThru
$observedBytes = 0
$killed = $false
$exitedFirst = $false

while (((Get-Date) - $started).TotalSeconds -lt 180) {
    Start-Sleep -Milliseconds 10
    if ($proc.HasExited) { $exitedFirst = $true; break }
    $temp = Get-ChildItem (Split-Path $LocalDb) -Filter 'rosetta.db.migrating-*' -ErrorAction SilentlyContinue |
        Select-Object -First 1
    if ($temp) {
        $n = $temp.Length
        if ($n -gt 0 -and $n -lt $srcBytes) {
            $observedBytes = $n
            & taskkill.exe /F /PID $proc.Id | Out-Null
            $killed = $true
            break
        }
    }
}

if (-not $killed -and -not $proc.HasExited) { & taskkill.exe /F /PID $proc.Id | Out-Null }
Start-Sleep -Milliseconds 300

$dstExists = Test-Path $LocalDb
$dstBytes = if ($dstExists) { (Get-Item $LocalDb).Length } else { 0 }
$srcSha = Sha256 $RoamingDb
$dstSha = if ($dstExists) { Sha256 $LocalDb } else { $null }

# R-025's assertion, stated as a fact about the disk rather than about the code: after a kill inside the copy
# the destination is either absent or complete. A destination that exists and does not match the source is the
# defect: the next launch sees a file, so the migration never retries, and startup opens a truncated database.
$verdict = if (-not $dstExists) { 'GREEN-absent' }
           elseif ($dstSha -eq $srcSha) { 'GREEN-complete' }
           else { 'RED-partial' }

$result = [pscustomobject]@{
    verdict        = $verdict
    inconclusive   = (-not $killed)
    killed_inside_copy = $killed
    app_exited_first   = $exitedFirst
    source_bytes   = $srcBytes
    destination_bytes_at_kill = $observedBytes
    migrating_temp_at_kill = $observedBytes
    destination_exists = $dstExists
    destination_bytes = $dstBytes
    source_sha256  = $srcSha
    destination_sha256 = $dstSha
    ms_to_kill     = [int]((Get-Date) - $started).TotalMilliseconds
}
$result | ConvertTo-Json -Depth 4 | Tee-Object -FilePath $Out
