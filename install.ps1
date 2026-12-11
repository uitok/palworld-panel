#Requires -Version 5.1
<#
.SYNOPSIS
Install, update, or uninstall PalPanel on Windows.
.PARAMETER ListenAddr
Override HOST:PORT for the launcher started by this command.
.EXAMPLE
irm https://raw.githubusercontent.com/uitok/palworld-panel/main/install.ps1 | iex
.EXAMPLE
& ([scriptblock]::Create((irm https://raw.githubusercontent.com/uitok/palworld-panel/main/install.ps1))) -Update
.EXAMPLE
.\install.ps1 -Uninstall -Purge
#>
[CmdletBinding()]
param(
    [string]$InstallDir = $env:PALPANEL_INSTALL_DIR,
    [string]$Version = $env:PALPANEL_VERSION,
    [string]$Proxy = $env:PALPANEL_PROXY,
    [string]$Mirror = $(if ($null -eq $env:PALPANEL_MIRROR) { 'https://ghfast.top/' } else { $env:PALPANEL_MIRROR }),
    [string]$ListenAddr = $env:PALPANEL_LISTEN_ADDR,
    [switch]$NoLaunch = ($env:PALPANEL_NO_LAUNCH -match '^(1|true|yes|on)$'),
    [switch]$Update,
    [switch]$Uninstall,
    [switch]$Purge
)

& {
    $ErrorActionPreference = 'Stop'
    $repo = 'uitok/palworld-panel'
    $tagPattern = '^v[0-9]+\.[0-9]+\.[0-9]+([.-][A-Za-z0-9.-]+)?$'
    $helpers = @('palpanel-server.exe', 'sav-cli.exe', 'palcalc-bridge.exe', 'palworld-uid-remap.exe')
    $programItems = @('PalPanel.exe', 'bin') + $helpers + @('web', 'backend', 'licenses', 'maintenance', 'LICENSE',
        'README.md', 'THIRD_PARTY_LICENSES.txt', 'checksums.txt')
    $installMarker = '.palpanel-installed'
    $action = if ($Update) { 'update' } elseif ($Uninstall) { 'uninstall' } elseif ($env:PALPANEL_ACTION) {
        $env:PALPANEL_ACTION.Trim().ToLowerInvariant()
    } else { 'install' }
    if (($Update -and $Uninstall) -or $action -notin @('install', 'update', 'uninstall')) {
        throw 'Choose install, update, or uninstall.'
    }
    if ($Purge -and $action -ne 'uninstall') { throw '-Purge requires uninstall.' }
    if ($env:OS -ne 'Windows_NT') { throw 'This installer requires Windows.' }

    function Test-WriteAccess([string]$Directory) {
        if (!(Test-Path -LiteralPath $Directory -PathType Container)) { return $false }
        try {
            $probe = Join-Path $Directory ('.palpanel-probe-' + [guid]::NewGuid())
            [IO.File]::Open($probe, [IO.FileMode]::CreateNew, [IO.FileAccess]::Write,
                [IO.FileShare]::None, 4096, [IO.FileOptions]::DeleteOnClose).Dispose()
            return $true
        } catch [System.IO.IOException], [System.UnauthorizedAccessException] {
            return $false
        }
    }

    function Assert-PlainItem($Item) {
        if ($Item.Attributes -band [IO.FileAttributes]::ReparsePoint) {
            throw "Refusing to modify a path through a reparse point: $($Item.FullName)"
        }
    }

    function Assert-PlainTree([string]$Path) {
        $item = Get-Item -LiteralPath $Path -Force -ErrorAction SilentlyContinue
        if (!$item) { return }
        Assert-PlainItem $item
        if ($item.PSIsContainer) {
            foreach ($child in Get-ChildItem -LiteralPath $Path -Force) { Assert-PlainTree $child.FullName }
        }
    }

    if (!$InstallDir) {
        $defaultD = 'D:\PalPanel'
        $defaultC = 'C:\PalPanel'
        if ($action -ne 'install' -and (Test-Path -LiteralPath $defaultD -PathType Container)) {
            $InstallDir = $defaultD
        } elseif ($action -ne 'install' -and (Test-Path -LiteralPath $defaultC -PathType Container)) {
            $InstallDir = $defaultC
        } elseif (Test-WriteAccess 'D:\') {
            $InstallDir = $defaultD
        } else {
            $InstallDir = $defaultC
        }
    }
    if ($InstallDir -notmatch '^[A-Za-z]:[\\/][^:]+$') {
        throw '-InstallDir must be an absolute path on a local drive.'
    }
    $root = [IO.Path]::GetFullPath($InstallDir).TrimEnd('\', '/')
    if ($root -eq [IO.Path]::GetPathRoot($root + '\').TrimEnd('\')) { throw 'A drive root cannot be used.' }
    for ($path = $root; $path; $path = [IO.Path]::GetDirectoryName($path)) {
        $item = Get-Item -LiteralPath $path -Force -ErrorAction SilentlyContinue
        if ($item) {
            Assert-PlainItem $item
            if (!$item.PSIsContainer) { throw "Installation path is not a directory: $path" }
        }
    }
    $launcher = Join-Path $root 'PalPanel.exe'

    function Stop-InstalledProcesses {
        $executables = @('PalPanel.exe') + $helpers
        $names = $executables | ForEach-Object { [IO.Path]::GetFileNameWithoutExtension($_) }
        $ownedPaths = @($launcher) + @(foreach ($name in $helpers) {
            Join-Path $root "bin\$name"
            Join-Path $root $name
        })
        # Stop the launcher first. Its job object closes its child processes.
        foreach ($process in Get-Process -Name $names -ErrorAction SilentlyContinue |
                Sort-Object @{ Expression = { $_.ProcessName -ine 'PalPanel' } }) {
            if (!$process.Path -or $process.Path -notin $ownedPaths) { continue }
            try {
                if (!$process.HasExited -and (!$process.CloseMainWindow() -or !$process.WaitForExit(5000))) {
                    Stop-Process -InputObject $process -Force
                }
                if (!$process.WaitForExit(15000)) { throw "Timed out stopping $($process.Path)." }
            } catch {
                if (!$process.HasExited) { throw }
            }
        }
    }

    function Set-DesktopShortcut([switch]$Remove) {
        $desktop = [Environment]::GetFolderPath([Environment+SpecialFolder]::DesktopDirectory)
        if (!$desktop -or !(Test-Path -LiteralPath $desktop -PathType Container)) { return }
        $path = Join-Path $desktop 'PalPanel.lnk'
        if ($Remove -and !(Test-Path -LiteralPath $path -PathType Leaf)) { return }
        Assert-PlainTree $path
        $shortcut = (New-Object -ComObject WScript.Shell).CreateShortcut($path)
        if ($Remove) {
            if ($shortcut.TargetPath -eq $launcher) { Remove-Item -LiteralPath $path -Force }
        } else {
            $shortcut.TargetPath = $launcher
            $shortcut.WorkingDirectory = $root
            $shortcut.Save()
        }
    }

    function Invoke-ReleaseRequest([string]$Url, [string]$OutFile, [switch]$Metadata, [switch]$ReleasePage) {
        $options = @{
            UseBasicParsing = $true
            TimeoutSec = $(if ($Metadata -or $ReleasePage) { 20 } else { 600 })
            MaximumRedirection = 5
            ErrorAction = 'Stop'
            UserAgent = 'PalPanel-Installer'
        }
        if ($Proxy) { $options.Proxy = $Proxy }
        if ($OutFile) { $options.OutFile = $OutFile }
        if ($Metadata) { $options.Headers = @{ Accept = 'application/vnd.github+json' } }
        try {
            if ($Metadata) { return Invoke-RestMethod -Uri $Url @options }
            return Invoke-WebRequest -Uri $Url @options
        } catch {
            if (!$Mirror -or $Proxy) { throw }
            Write-Host "Retrying via $Mirror"
            $fallback = $Mirror.TrimEnd('/') + '/' + $Url
            if ($Metadata) { return Invoke-RestMethod -Uri $fallback @options }
            return Invoke-WebRequest -Uri $fallback @options
        }
    }

    function Resolve-ReleaseTag {
        $latest = !$Version -or $Version -eq 'latest'
        if (!$latest -and $Version -cnotmatch $tagPattern) { throw "Invalid release tag: $Version" }
        $selector = if ($latest) { 'latest' } else { "tags/$Version" }
        try {
            $release = Invoke-ReleaseRequest "https://api.github.com/repos/$repo/releases/$selector" -Metadata
            $tag = $release.tag_name
            if ($tag -cnotmatch $tagPattern -or (!$latest -and $tag -cne $Version)) {
                throw 'Invalid release metadata.'
            }
        } catch {
            if (!$Mirror -or $Proxy) { throw }
            # Some mirrors handle the GitHub release page without proxying api.github.com.
            $page = if ($latest) { 'latest' } else { "tag/$Version" }
            $result = Invoke-ReleaseRequest "https://github.com/$repo/releases/$page" -ReleasePage
            $uri = if ($result.BaseResponse.ResponseUri) { $result.BaseResponse.ResponseUri } else {
                $result.BaseResponse.RequestMessage.RequestUri
            }
            $tag = ($uri.AbsolutePath -split '/')[-1]
        }
        if ($tag -cnotmatch $tagPattern -or (!$latest -and $tag -cne $Version)) {
            throw 'Could not resolve a PalPanel release tag.'
        }
        return $tag
    }

    function Set-ProgramFiles([string]$Package) {
        $backup = Join-Path $root ('.palpanel-backup-' + [guid]::NewGuid())
        [IO.Directory]::CreateDirectory($backup) | Out-Null
        $added = [Collections.Generic.List[string]]::new()
        $keepBackup = $false
        try {
            foreach ($name in $programItems) {
                $target = Join-Path $root $name
                if (Test-Path -LiteralPath $target) { Move-Item -LiteralPath $target -Destination $backup }
                $source = Join-Path $Package $name
                if (Test-Path -LiteralPath $source) {
                    $added.Add($target)
                    Copy-Item -LiteralPath $source -Destination $target -Recurse -Force
                }
            }
        } catch {
            $keepBackup = $true
            try {
                foreach ($target in $added) {
                    if (Test-Path -LiteralPath $target) { Remove-Item -LiteralPath $target -Recurse -Force }
                }
                foreach ($saved in Get-ChildItem -LiteralPath $backup -Force) {
                    Move-Item -LiteralPath $saved.FullName -Destination $root
                }
                $keepBackup = $false
            } finally {
                if ($keepBackup) { Write-Warning "Program file recovery is incomplete. Backup: $backup" }
            }
            throw
        } finally {
            if (!$keepBackup) { Remove-Item -LiteralPath $backup -Recurse -Force }
        }
    }

    $sha = [Security.Cryptography.SHA256]::Create()
    try { $lockKey = [BitConverter]::ToString($sha.ComputeHash([Text.Encoding]::Unicode.GetBytes($root.ToUpperInvariant()))) }
    finally { $sha.Dispose() }
    $lock = [Threading.Mutex]::new($false, "Local\PalPanelSetup-$lockKey")
    $locked = $false
    $stage = $null
    $tls = [Net.ServicePointManager]::SecurityProtocol
    try {
        try { $locked = $lock.WaitOne(0) } catch [Threading.AbandonedMutexException] { $locked = $true }
        if (!$locked) { throw "Another PalPanel installer is working in $root." }

        foreach ($name in $programItems + @($installMarker)) { Assert-PlainTree (Join-Path $root $name) }
        $installed = Test-Path -LiteralPath $launcher -PathType Leaf
        $identified = $installed -or (Test-Path -LiteralPath (Join-Path $root $installMarker) -PathType Leaf) -or
            (Test-Path -LiteralPath (Join-Path $root 'bin\palpanel-server.exe') -PathType Leaf) -or
            (Test-Path -LiteralPath (Join-Path $root 'palpanel-server.exe') -PathType Leaf)
        if ($action -eq 'uninstall') {
            if (!(Test-Path -LiteralPath $root)) {
                Set-DesktopShortcut -Remove
                Write-Host "No PalPanel files found in $root."
                return
            }
            if (!$identified) { throw "Cannot identify a PalPanel installation at $root." }
            if ($Purge -and (Test-Path -LiteralPath $root)) {
                Assert-PlainTree $root
            }
            Stop-InstalledProcesses
            Set-DesktopShortcut -Remove
            if ($Purge) {
                Remove-Item -LiteralPath $root -Recurse -Force
                Write-Host "Uninstalled PalPanel and removed $root."
            } else {
                if (!(Test-Path -LiteralPath (Join-Path $root $installMarker))) {
                    [IO.File]::WriteAllText((Join-Path $root $installMarker), 'uninstalled')
                }
                foreach ($name in $programItems) {
                    $path = Join-Path $root $name
                    if (Test-Path -LiteralPath $path) { Remove-Item -LiteralPath $path -Recurse -Force }
                }
                Write-Host "Uninstalled PalPanel. Configuration, data and server files were kept in $root."
            }
            return
        }
        if ($action -eq 'update' -and !$installed) { throw "No existing PalPanel installation found at $root." }
        if (!$identified) {
            foreach ($name in $programItems) {
                if (Test-Path -LiteralPath (Join-Path $root $name)) {
                    throw "Refusing to replace $name in an unidentified installation directory: $root"
                }
            }
        }
        if ($Proxy -and $Proxy -notmatch '^https?://[^/\s]+') { throw '-Proxy requires an HTTP or HTTPS proxy URL.' }
        if ($Mirror -and $Mirror -notmatch '^https://[^/@?#\s]+(/[^?#\s]*)?$') { throw '-Mirror requires an HTTPS URL prefix.' }
        if ($ListenAddr -and ($ListenAddr -notmatch '^(?:\[[0-9a-fA-F:]+\]|[^:\s/#=]+):([0-9]{1,5})$' -or
                [int]$Matches[1] -lt 1 -or [int]$Matches[1] -gt 65535)) { throw '-ListenAddr requires HOST:PORT.' }

        [Net.ServicePointManager]::SecurityProtocol = $tls -bor [Net.SecurityProtocolType]::Tls12
        $tag = Resolve-ReleaseTag
        $packageName = "palpanel_$($tag)_windows_amd64"
        $archiveName = "$packageName.zip"
        $stage = Join-Path ([IO.Path]::GetTempPath()) ('palpanel-setup-' + [guid]::NewGuid())
        [IO.Directory]::CreateDirectory($stage) | Out-Null
        $archive = Join-Path $stage $archiveName
        $sums = Join-Path $stage 'SHA256SUMS'
        $base = "https://github.com/$repo/releases/download/$tag"
        Write-Host "Downloading $archiveName"
        Invoke-ReleaseRequest "$base/$archiveName" -OutFile $archive | Out-Null
        Invoke-ReleaseRequest "$base/SHA256SUMS" -OutFile $sums | Out-Null
        $pattern = '^([0-9a-fA-F]{64})[ \t]+\*?' + [regex]::Escape($archiveName) + '$'
        $hashes = @(Get-Content -LiteralPath $sums | ForEach-Object {
            if ($_ -cmatch $pattern) { $Matches[1] }
        })
        if ($hashes.Count -ne 1 -or (Get-FileHash -LiteralPath $archive -Algorithm SHA256).Hash -ine $hashes[0]) {
            throw "SHA-256 verification failed for $archiveName."
        }
        Add-Type -AssemblyName System.IO.Compression.FileSystem
        $expanded = Join-Path $stage 'expanded'
        [IO.Compression.ZipFile]::ExtractToDirectory($archive, $expanded)
        $package = Join-Path $expanded $packageName
        $required = @('PalPanel.exe')
        if (Test-Path -LiteralPath (Join-Path $package 'bin')) {
            $required += @($helpers | ForEach-Object { "bin\$_" })
            $extraExecutables = @(Get-ChildItem -LiteralPath $package -File -Force -Filter '*.exe' |
                Where-Object { $_.Name -ne 'PalPanel.exe' })
            if ($extraExecutables.Count -gt 0) {
                throw "The verified archive contains unexpected root executables: $($extraExecutables.Name -join ', ')."
            }
        } else {
            $required += $helpers | Where-Object { $_ -ne 'palworld-uid-remap.exe' }
        }
        foreach ($name in $required) {
            if (!(Test-Path -LiteralPath (Join-Path $package $name) -PathType Leaf)) {
                throw "The verified archive is missing $name."
            }
        }

        Stop-InstalledProcesses
        [IO.Directory]::CreateDirectory($root) | Out-Null
        Set-ProgramFiles $package
        [IO.File]::WriteAllText((Join-Path $root $installMarker), $tag + [Environment]::NewLine)
        $example = Join-Path $package 'config\palpanel.env.example'
        $config = Join-Path $root 'config'
        if ($action -eq 'install' -and !(Test-Path -LiteralPath $config) -and (Test-Path -LiteralPath $example -PathType Leaf)) {
            [IO.Directory]::CreateDirectory($config) | Out-Null
            Copy-Item -LiteralPath $example -Destination $config
        }
        try { Set-DesktopShortcut } catch { Write-Warning "Could not create the desktop shortcut: $_" }
        Write-Host "PalPanel $tag is installed in $root."
        if (!$NoLaunch) {
            $oldListen = $env:PALPANEL_LISTEN_ADDR
            try {
                if ($ListenAddr) { $env:PALPANEL_LISTEN_ADDR = $ListenAddr }
                Start-Process -FilePath $launcher -WorkingDirectory $root -ArgumentList '--no-prompt' -WindowStyle Hidden
            } finally {
                $env:PALPANEL_LISTEN_ADDR = $oldListen
            }
        }
    } finally {
        try {
            if ($stage -and (Test-Path -LiteralPath $stage)) { Remove-Item -LiteralPath $stage -Recurse -Force }
        } finally {
            [Net.ServicePointManager]::SecurityProtocol = $tls
            if ($locked) { $lock.ReleaseMutex() }
            $lock.Dispose()
        }
    }
}
