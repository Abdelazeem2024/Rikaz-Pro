# .github/ci/msi-lib.ps1 — helpers shared by the Windows jobs. Dot-source it:  . .github/ci/msi-lib.ps1
#
# Two rules are baked into these helpers, because both cost a run to learn:
#   - the version is read from the MSI's own Property table and from the installed uninstall entry, never from
#     the file name Tauri gave the package;
#   - "installed" is counted as entries in the uninstall keys, so an upgrade that leaves two programs behind
#     is visible as a count of two rather than read as success.
$ErrorActionPreference = 'Stop'

function Get-MsiProperty {
    param(
        [Parameter(Mandatory)][string]$MsiPath,
        [Parameter(Mandatory)][string]$Name
    )
    if (-not (Test-Path $MsiPath)) { throw "لا يوجد ملف MSI: $MsiPath" }
    $installer = New-Object -ComObject WindowsInstaller.Installer
    $db = $installer.GetType().InvokeMember('OpenDatabase', 'InvokeMethod', $null, $installer, @($MsiPath, 0))
    $sql = "SELECT Value FROM Property WHERE Property='$Name'"
    $view = $db.GetType().InvokeMember('OpenView', 'InvokeMethod', $null, $db, @($sql))
    $view.GetType().InvokeMember('Execute', 'InvokeMethod', $null, $view, $null) | Out-Null
    $rec = $view.GetType().InvokeMember('Fetch', 'InvokeMethod', $null, $view, $null)
    if (-not $rec) { throw "الخاصية $Name غير موجودة في $MsiPath" }
    return $rec.GetType().InvokeMember('StringData', 'GetProperty', $null, $rec, @(1))
}

function Install-Msi {
    param(
        [Parameter(Mandatory)][string]$MsiPath,
        [string]$LogPath
    )
    if (-not $LogPath) { $LogPath = Join-Path $env:RUNNER_TEMP ("install-" + [guid]::NewGuid().ToString('n') + ".log") }
    $msiArgs = @('/i', ('"' + $MsiPath + '"'), '/qn', '/norestart', '/l*v', ('"' + $LogPath + '"'))
    $p = Start-Process -FilePath 'msiexec.exe' -ArgumentList $msiArgs -Wait -PassThru
    [pscustomobject]@{ ExitCode = $p.ExitCode; Log = $LogPath; Msi = $MsiPath }
}

function Uninstall-Msi {
    param(
        [Parameter(Mandatory)][string]$MsiPath,
        [string]$LogPath
    )
    if (-not $LogPath) { $LogPath = Join-Path $env:RUNNER_TEMP ("uninstall-" + [guid]::NewGuid().ToString('n') + ".log") }
    # Accepts a product code as the registry reports it (already in braces) or a path to an MSI. Adding braces
    # to a value that already has them would make msiexec look for a package that does not exist.
    $target = $MsiPath
    if ($target -notmatch '^\{[0-9A-Fa-f-]{36}\}$') {
        if (Test-Path $target) { $target = '"' + $target + '"' } else { $target = '{' + $target + '}' }
    }
    $msiArgs = @('/x', $target, '/qn', '/norestart', '/l*v', ('"' + $LogPath + '"'))
    $p = Start-Process -FilePath 'msiexec.exe' -ArgumentList $msiArgs -Wait -PassThru
    [pscustomobject]@{ ExitCode = $p.ExitCode; Log = $LogPath }
}

function Get-InstalledEntry {
    param([string]$DisplayName = 'Rikaz Pro')
    $roots = @(
        'HKLM:\SOFTWARE\Microsoft\Windows\CurrentVersion\Uninstall',
        'HKLM:\SOFTWARE\WOW6432Node\Microsoft\Windows\CurrentVersion\Uninstall',
        'HKCU:\SOFTWARE\Microsoft\Windows\CurrentVersion\Uninstall'
    )
    foreach ($root in $roots) {
        if (-not (Test-Path $root)) { continue }
        Get-ChildItem $root -ErrorAction SilentlyContinue | ForEach-Object {
            $props = Get-ItemProperty $_.PSPath -ErrorAction SilentlyContinue
            if ($props -and $props.DisplayName -eq $DisplayName) {
                [pscustomobject]@{
                    ProductCode     = $_.PSChildName
                    DisplayName     = $props.DisplayName
                    DisplayVersion  = $props.DisplayVersion
                    InstallLocation = $props.InstallLocation
                }
            }
        }
    }
}

# The installed executable: prefer the uninstall entry's own InstallLocation, fall back to a search under
# Program Files for a directory named after the product. Returns $null rather than guessing a path.
function Get-InstalledExe {
    param(
        [string]$DisplayName = 'Rikaz Pro',
        [string]$ExeName = 'Rikaz Pro.exe'
    )
    $entry = Get-InstalledEntry -DisplayName $DisplayName | Select-Object -First 1
    $candidates = @()
    if ($entry -and $entry.InstallLocation -and (Test-Path $entry.InstallLocation)) {
        $candidates += (Get-ChildItem $entry.InstallLocation -Filter *.exe -Recurse -ErrorAction SilentlyContinue)
    }
    if (-not $candidates) {
        $dirs = @($env:ProgramFiles, ${env:ProgramFiles(x86)}) | Where-Object { $_ -and (Test-Path $_) }
        foreach ($d in $dirs) {
            $sub = Join-Path $d $DisplayName
            if (Test-Path $sub) { $candidates += (Get-ChildItem $sub -Filter *.exe -Recurse -ErrorAction SilentlyContinue) }
        }
    }
    $named = $candidates | Where-Object { $_.Name -eq $ExeName } | Select-Object -First 1
    if ($named) { return $named.FullName }
    $any = $candidates | Sort-Object Length -Descending | Select-Object -First 1
    if ($any) { return $any.FullName }
    return $null
}

# The newest .msi under a bundle directory. Tauri's file name carries the product name and the version, but
# the caller confirms which version it actually got by reading the Property table.
function Get-NewestMsi {
    param([Parameter(Mandatory)][string]$BundleDir)
    if (-not (Test-Path $BundleDir)) { throw "لا يوجد مجلد حزم: $BundleDir" }
    $msi = Get-ChildItem $BundleDir -Filter *.msi -Recurse -ErrorAction SilentlyContinue |
        Sort-Object LastWriteTime -Descending | Select-Object -First 1
    if (-not $msi) { throw "لم يُنتَج أي ملف .msi في $BundleDir" }
    return $msi.FullName
}
