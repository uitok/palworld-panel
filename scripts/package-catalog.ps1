<#
.SYNOPSIS
  Package an incremental PalPanel catalog & icon overlay bundle for GitHub Releases.
.EXAMPLE
  .\scripts\package-catalog.ps1 -SourceDir .\local-artifacts\catalog-src -Version 1.1.0 -GameVersion 1.1
#>
param(
  [Parameter(Mandatory = $true)][string]$SourceDir,
  [Parameter(Mandatory = $true)][string]$Version,
  [string]$GameVersion = "1.1",
  [string]$OutDir = ".\dist"
)

$ErrorActionPreference = "Stop"
if (-not (Test-Path $SourceDir)) {
  throw "SourceDir not found: $SourceDir"
}

New-Item -ItemType Directory -Force -Path $OutDir | Out-Null
$stage = Join-Path ([System.IO.Path]::GetTempPath()) ("palpanel-catalog-stage-" + [Guid]::NewGuid().ToString("N"))
New-Item -ItemType Directory -Force -Path $stage | Out-Null

try {
  $allowedJson = @(
    "catalog.zh-CN.json",
    "pals.zh-CN.json",
    "pals.advanced.zh-CN.json",
    "pals.meta.zh-CN.json",
    "passives.meta.zh-CN.json",
    "technologies.zh-CN.json",
    "skills.zh-CN.json",
    "skins.zh-CN.json",
    "item-collaborations.zh-CN.json"
  )
  $copiedFiles = 0
  foreach ($file in $allowedJson) {
    $src = Join-Path $SourceDir $file
    if (Test-Path $src) {
      Copy-Item $src (Join-Path $stage $file) -Force
      $copiedFiles++
    }
  }
  $assetCounts = [ordered]@{}
  foreach ($cat in @("pals", "items", "skins")) {
    $srcDir = Join-Path $SourceDir "assets\$cat"
    $catCount = 0
    if (Test-Path $srcDir) {
      $dstDir = Join-Path $stage "assets\$cat"
      New-Item -ItemType Directory -Force -Path $dstDir | Out-Null
      Get-ChildItem -Path $srcDir -File | Where-Object { $_.Extension -in @(".png", ".webp", ".jpg", ".jpeg") } | ForEach-Object {
        Copy-Item $_.FullName (Join-Path $dstDir $_.Name) -Force
        $catCount++
        $copiedFiles++
      }
    }
    $assetCounts[$cat] = $catCount
  }
  if ($copiedFiles -eq 0) {
    throw "No supported catalog JSON or asset files found in $SourceDir"
  }
  $manifest = [ordered]@{
    version      = $Version
    game_version = $GameVersion
    published_at = (Get-Date).ToUniversalTime().ToString("yyyy-MM-ddTHH:mm:ssZ")
    asset_counts = $assetCounts
  }
  $manifest | ConvertTo-Json -Depth 5 | Set-Content -Path (Join-Path $stage "manifest.json") -Encoding UTF8

  $zipName = "palpanel-catalog-v$Version.zip"
  $zipPath = Join-Path (Resolve-Path $OutDir) $zipName
  if (Test-Path $zipPath) { Remove-Item $zipPath -Force }
  Compress-Archive -Path (Join-Path $stage "*") -DestinationPath $zipPath -Force

  $hash = (Get-FileHash -Path $zipPath -Algorithm SHA256).Hash.ToLowerInvariant()
  Write-Output "Created: $zipPath"
  Write-Output "SHA256 : $hash"
  Write-Output "Release tag suggestion: catalog-v$Version"
} finally {
  Remove-Item -Recurse -Force -ErrorAction SilentlyContinue $stage
}
