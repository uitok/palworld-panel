<#
.SYNOPSIS
  T13: Sync latest Palworld Pals, Items, Passives, Active Skills, Skins, and Technologies from upstream cloud / local sources and running server APIs, validate integrity, and optionally build palpanel-catalog-v<Version>.zip.

.DESCRIPTION
  1. Pulls upstream JSON tables from a GitHub raw tree (default: oMaN-Rod/palworld-save-pal main) or local vendored directory (-SavePalDataDir).
  2. Optionally queries a live running PalPanel instance (-PanelBaseUrl + -ApiToken) for runtime /getskinids and /gettechids so newly added game patch IDs are captured immediately.
  3. Merges new entries into either a staging overlay directory (-TargetDir, default: .\local-artifacts\catalog-src) or directly into backend\internal\pallocalize (-UpdateBuiltin).
  4. Validates case-insensitive duplicate keys, missing/untranslated Chinese names, and missing local icon files (.png/.webp).
  5. When -Package is specified, invokes scripts\package-catalog.ps1 to emit palpanel-catalog-v<Version>.zip + SHA-256 digest ready for GitHub Release upload.

.EXAMPLE
  .\scripts\sync-catalog-from-cloud.ps1 -Version 1.1.0 -GameVersion 1.1 -Package

.EXAMPLE
  .\scripts\sync-catalog-from-cloud.ps1 -PanelBaseUrl "http://127.0.0.1:8080" -ApiToken $env:PALPANEL_TOKEN -UpdateBuiltin -Package -Version 1.1.0
#>
[CmdletBinding()]
param(
  [string]$UpstreamRawBaseUrl = "https://raw.githubusercontent.com/oMaN-Rod/palworld-save-pal/main/palworld_save_pal/data/json",
  [string]$SavePalDataDir = "",
  [switch]$OfflineOnly,
  [string]$PanelBaseUrl = "",
  [string]$ApiToken = "",
  [string]$TargetDir = ".\local-artifacts\catalog-src",
  [switch]$UpdateBuiltin,
  [switch]$Package,
  [string]$Version = "1.1.0",
  [string]$GameVersion = "1.1",
  [string]$OutDir = ".\dist"
)

$ErrorActionPreference = "Stop"
$repoRoot = Split-Path -Parent $PSScriptRoot
$builtinDir = Join-Path $repoRoot "backend\internal\pallocalize"
$publicAssetsDir = Join-Path $repoRoot "frontend\public\assets"
$defaultVendoredDir = Join-Path $repoRoot "third_party\palworld-save-pal\data\json"

if ([string]::IsNullOrWhiteSpace($SavePalDataDir)) {
  $SavePalDataDir = $defaultVendoredDir
}

function Read-JsonAsHashtable {
  param([Parameter(Mandatory = $true)][string]$Path)
  if (-not (Test-Path $Path)) { return $null }
  return Get-Content -Path $Path -Raw -Encoding UTF8 | ConvertFrom-Json
}

function Fetch-UpstreamJson {
  param([Parameter(Mandatory = $true)][string]$RelativePath)
  if (-not $OfflineOnly -and -not [string]::IsNullOrWhiteSpace($UpstreamRawBaseUrl)) {
    $uri = ($UpstreamRawBaseUrl.TrimEnd("/")) + "/" + ($RelativePath.TrimStart("/"))
    try {
      Write-Host "[Cloud] Fetching $uri ..." -ForegroundColor Cyan
      return Invoke-RestMethod -Uri $uri -Method Get -TimeoutSec 20 -Headers @{ "User-Agent" = "PalPanel-CatalogSync/1.1" }
    } catch {
      Write-Warning "[Cloud] Fallback to local vendored copy for $RelativePath ($($_.Exception.Message))"
    }
  }
  $localPath = Join-Path $SavePalDataDir ($RelativePath -replace "/", "\")
  if (Test-Path $localPath) {
    return Read-JsonAsHashtable -Path $localPath
  }
  return $null
}

function Write-PrettyJson {
  param(
    [Parameter(Mandatory = $true)][string]$Path,
    [Parameter(Mandatory = $true)]$Data
  )
  $parent = Split-Path -Parent $Path
  if (-not (Test-Path $parent)) {
    New-Item -ItemType Directory -Force -Path $parent | Out-Null
  }
  $json = $Data | ConvertTo-Json -Depth 10
  [System.IO.File]::WriteAllText($Path, $json + "`n", [System.Text.UTF8Encoding]::new($false))
}

function Is-ValidLocalizedText {
  param([string]$Value)
  if ([string]::IsNullOrWhiteSpace($Value)) { return $false }
  $trimmed = $Value.Trim()
  return $trimmed -notin @("en text", "zh_Hans_Text", "-", "None")
}

Write-Host "=== PalPanel Cloud & Runtime Catalog Sync (T13) ===" -ForegroundColor Green

# 1. Load current built-in baselines
$catalogObj = Read-JsonAsHashtable (Join-Path $builtinDir "catalog.zh-CN.json")
$stdPals = @(Read-JsonAsHashtable (Join-Path $builtinDir "pals.palcalc-v26.zh-CN.json"))
$advPals = @(Read-JsonAsHashtable (Join-Path $builtinDir "pals.advanced.zh-CN.json"))
$skillsList = @(Read-JsonAsHashtable (Join-Path $builtinDir "skills.zh-CN.json"))
$skinsList = @(Read-JsonAsHashtable (Join-Path $builtinDir "skins.zh-CN.json"))
$techsList = @(Read-JsonAsHashtable (Join-Path $builtinDir "technologies.zh-CN.json"))

# Build lookup dictionaries
$palNameMap = @{}
foreach ($p in ($stdPals + $advPals)) {
  if ($p.id) { $palNameMap[$p.id.ToLowerInvariant()] = $p.name }
}

$itemsMap = [ordered]@{}
foreach ($prop in $catalogObj.items.PSObject.Properties) { $itemsMap[$prop.Name] = [string]$prop.Value }
$itemIconsMap = [ordered]@{}
foreach ($prop in $catalogObj.item_icons.PSObject.Properties) { $itemIconsMap[$prop.Name] = [string]$prop.Value }
$passivesMap = [ordered]@{}
foreach ($prop in $catalogObj.passives.PSObject.Properties) { $passivesMap[$prop.Name] = [string]$prop.Value }
$breedPalsMap = [ordered]@{}
foreach ($prop in $catalogObj.pals.PSObject.Properties) { $breedPalsMap[$prop.Name] = [string]$prop.Value }

# 2. Pull upstream tables (cloud with local fallback)
$upItems = Fetch-UpstreamJson "items.json"
$upItemsZh = Fetch-UpstreamJson "l10n/zh-Hans/items.json"
$upSkills = Fetch-UpstreamJson "active_skills.json"
$upSkillsZh = Fetch-UpstreamJson "l10n/zh-Hans/active_skills.json"
$upSkillsEn = Fetch-UpstreamJson "l10n/en/active_skills.json"
$upPals = Fetch-UpstreamJson "pals.json"
$upPalsZh = Fetch-UpstreamJson "l10n/zh-Hans/pals.json"
$upPalsEn = Fetch-UpstreamJson "l10n/en/pals.json"

$addedItems = 0
if ($upItems -and $upItemsZh) {
  foreach ($prop in $upItems.PSObject.Properties) {
    $iid = $prop.Name
    if (-not $itemsMap.Contains($iid)) {
      $zhEntry = $upItemsZh.PSObject.Properties[$iid]
      $zhName = if ($zhEntry) { [string]$zhEntry.Value.localized_name } else { "" }
      if (Is-ValidLocalizedText $zhName) {
        $itemsMap[$iid] = $zhName.Trim()
        $iconVal = [string]$prop.Value.icon
        if (-not [string]::IsNullOrWhiteSpace($iconVal)) {
          $itemIconsMap[$iid] = $iconVal.Trim().ToLowerInvariant()
        }
        $addedItems++
      }
    }
  }
}

$skillIndex = @{}
$mergedSkills = [System.Collections.Generic.List[object]]::new()
foreach ($sk in $skillsList) {
  $skillIndex[$sk.id.ToLowerInvariant()] = $mergedSkills.Count
  $mergedSkills.Add($sk)
}
$addedSkills = 0
if ($upSkills -and $upSkillsZh) {
  foreach ($prop in $upSkills.PSObject.Properties) {
    $rawId = $prop.Name
    $sid = ($rawId -replace "^EPalWazaID::", "").Trim()
    if ([string]::IsNullOrWhiteSpace($sid) -or $sid -in @("None", "MAX", "Human_Punch")) { continue }
    $zhEntry = $upSkillsZh.PSObject.Properties[$rawId]
    $enEntry = if ($upSkillsEn) { $upSkillsEn.PSObject.Properties[$rawId] } else { $null }
    $zhName = if ($zhEntry) { [string]$zhEntry.Value.localized_name } else { "" }
    $enName = if ($enEntry) { [string]$enEntry.Value.localized_name } else { "" }
    if (-not (Is-ValidLocalizedText $zhName)) { continue }
    $elem = [string]$prop.Value.element
    if ($elem -eq "Leaf") { $elem = "Grass" }
    if ([string]::IsNullOrWhiteSpace($elem)) { $elem = "Normal" }
    $key = $sid.ToLowerInvariant()
    if (-not $skillIndex.ContainsKey($key)) {
      $newSk = [ordered]@{
        id        = $sid
        name      = $zhName.Trim()
        element   = $elem
        power     = [int]($prop.Value.power)
        cool_time = [int][Math]::Round([double]($prop.Value.cool_time))
      }
      if (Is-ValidLocalizedText $enName) { $newSk["en_name"] = $enName.Trim() }
      $skillIndex[$key] = $mergedSkills.Count
      $mergedSkills.Add([pscustomobject]$newSk)
      $addedSkills++
    }
  }
}

$advIndex = @{}
$mergedAdvPals = [System.Collections.Generic.List[object]]::new()
$stdKeys = @{}
foreach ($p in $stdPals) { $stdKeys[$p.id.ToLowerInvariant()] = $true }
foreach ($p in $advPals) {
  $advIndex[$p.id.ToLowerInvariant()] = $mergedAdvPals.Count
  $mergedAdvPals.Add($p)
}
$addedAdvPals = 0
if ($upPals -and $upPalsZh) {
  foreach ($prop in $upPals.PSObject.Properties) {
    $pidKey = $prop.Name
    $low = $pidKey.ToLowerInvariant()
    if ($stdKeys.ContainsKey($low) -or $advIndex.ContainsKey($low)) { continue }
    $zhEntry = $upPalsZh.PSObject.Properties[$pidKey]
    $zhName = if ($zhEntry) { [string]$zhEntry.Value.localized_name } else { "" }
    if (-not (Is-ValidLocalizedText $zhName)) { continue }
    $enEntry = if ($upPalsEn) { $upPalsEn.PSObject.Properties[$pidKey] } else { $null }
    $enName = if ($enEntry) { [string]$enEntry.Value.localized_name } else { "" }
    if ($prop.Value.is_pal -and $pidKey -notmatch "^(SUMMON_|POLICE_|Quest_)") {
      $newPal = [ordered]@{
        id   = $pidKey
        name = $zhName.Trim()
        kind = "advanced"
      }
      if (Is-ValidLocalizedText $enName) { $newPal["en_name"] = $enName.Trim() }
      $advIndex[$low] = $mergedAdvPals.Count
      $mergedAdvPals.Add([pscustomobject]$newPal)
      $palNameMap[$low] = $zhName.Trim()
      $addedAdvPals++
    }
  }
}

# 3. Optional live PalPanel / RCON runtime discovery (/getskinids & /gettechids)
$skinIndex = @{}
$mergedSkins = [System.Collections.Generic.List[object]]::new()
foreach ($s in $skinsList) {
  $skinIndex[$s.id.ToLowerInvariant()] = $mergedSkins.Count
  $mergedSkins.Add($s)
}
$techIndex = @{}
$mergedTechs = [System.Collections.Generic.List[object]]::new()
foreach ($t in $techsList) {
  $techIndex[$t.id.ToLowerInvariant()] = $mergedTechs.Count
  $mergedTechs.Add($t)
}

$addedLiveSkins = 0
$addedLiveTechs = 0
if (-not [string]::IsNullOrWhiteSpace($PanelBaseUrl)) {
  $headers = @{ "Accept" = "application/json" }
  if (-not [string]::IsNullOrWhiteSpace($ApiToken)) {
    $headers["Authorization"] = "Bearer $ApiToken"
  }
  $base = $PanelBaseUrl.TrimEnd("/")
  try {
    $skinResp = Invoke-RestMethod -Uri "$base/api/security/paldefender/gm/catalog/skins" -Headers $headers -TimeoutSec 15
    $entries = @()
    if ($skinResp.data -and $skinResp.data.catalog -and $skinResp.data.catalog.entries) {
      $entries = @($skinResp.data.catalog.entries)
    }
    foreach ($rawSkin in $entries) {
      $sid = ([string]$rawSkin).Trim()
      $low = $sid.ToLowerInvariant()
      if ([string]::IsNullOrWhiteSpace($sid) -or $skinIndex.ContainsKey($low)) { continue }
      $palId = ""
      if ($sid -match "^(.+)_Skin\d+$") { $palId = $Matches[1] }
      $palZh = if ($palId -and $palNameMap.ContainsKey($palId.ToLowerInvariant())) { $palNameMap[$palId.ToLowerInvariant()] } else { "" }
      $label = if ($palZh) { "$palZh 装扮 ($sid)" } else { $sid }
      $skinObj = [ordered]@{
        id       = $sid
        name     = $label
        pal_id   = $palId
        pal_name = $palZh
        version  = $GameVersion
      }
      $skinIndex[$low] = $mergedSkins.Count
      $mergedSkins.Add([pscustomobject]$skinObj)
      $addedLiveSkins++
    }
  } catch {
    Write-Warning "[Runtime] Failed to query live /catalog/skins from ${base}: $($_.Exception.Message)"
  }

  try {
    $techResp = Invoke-RestMethod -Uri "$base/api/security/paldefender/gm/catalog/technology" -Headers $headers -TimeoutSec 15
    $tEntries = @()
    if ($techResp.data -and $techResp.data.catalog -and $techResp.data.catalog.entries) {
      $tEntries = @($techResp.data.catalog.entries)
    }
    foreach ($rawTech in $tEntries) {
      $tid = ([string]$rawTech).Trim()
      $low = $tid.ToLowerInvariant()
      if ([string]::IsNullOrWhiteSpace($tid) -or $techIndex.ContainsKey($low)) { continue }
      $techObj = [ordered]@{
        id       = $tid
        name     = $tid
        level    = 1
        category = "RuntimeDiscovered"
        boss     = $false
      }
      $techIndex[$low] = $mergedTechs.Count
      $mergedTechs.Add([pscustomobject]$techObj)
      $addedLiveTechs++
    }
  } catch {
    Write-Warning "[Runtime] Failed to query live /catalog/technology from ${base}: $($_.Exception.Message)"
  }
}

# 4. Integrity Audit: duplicate keys, missing Chinese names, missing icons
$duplicateWarnings = [System.Collections.Generic.List[string]]::new()
$missingZhNames = [System.Collections.Generic.List[string]]::new()
$missingIcons = [System.Collections.Generic.List[string]]::new()

function Check-CollectionDuplicatesAndNames {
  param([string]$Label, [object[]]$Entries)
  $seen = @{}
  foreach ($e in $Entries) {
    $idStr = ([string]$e.id).Trim()
    $nameStr = ([string]$e.name).Trim()
    $low = $idStr.ToLowerInvariant()
    if ($seen.ContainsKey($low)) {
      $duplicateWarnings.Add("${Label}: duplicate key '$idStr' (conflicts with '$($seen[$low])')")
    } else {
      $seen[$low] = $idStr
    }
    if (-not (Is-ValidLocalizedText $nameStr) -or $nameStr -eq $idStr) {
      $missingZhNames.Add("${Label}: '$idStr' has untranslated name '$nameStr'")
    }
  }
}

Check-CollectionDuplicatesAndNames -Label "StandardPals" -Entries $stdPals
Check-CollectionDuplicatesAndNames -Label "AdvancedPals" -Entries $mergedAdvPals.ToArray()
Check-CollectionDuplicatesAndNames -Label "Skills" -Entries $mergedSkills.ToArray()
Check-CollectionDuplicatesAndNames -Label "Skins" -Entries $mergedSkins.ToArray()
Check-CollectionDuplicatesAndNames -Label "Technologies" -Entries $mergedTechs.ToArray()

foreach ($p in $stdPals) {
  $iconFile = Join-Path $publicAssetsDir ("pals\" + $p.id.ToLowerInvariant() + ".png")
  if (-not (Test-Path $iconFile)) {
    $missingIcons.Add("Pal icon missing: assets/pals/$($p.id.ToLowerInvariant()).png")
  }
}
foreach ($key in $itemIconsMap.Keys) {
  $iconName = $itemIconsMap[$key]
  if (-not [string]::IsNullOrWhiteSpace($iconName)) {
    $iconFile = Join-Path $publicAssetsDir ("items\" + $iconName + ".webp")
    if (-not (Test-Path $iconFile)) {
      $missingIcons.Add("Item icon missing: assets/items/$iconName.webp (ItemID=$key)")
    }
  }
}

Write-Host ("Sync Delta -> +$addedItems items, +$addedSkills skills, +$addedAdvPals advanced pals, +$addedLiveSkins live skins, +$addedLiveTechs live techs") -ForegroundColor Green
Write-Host ("Audit Summary -> Duplicates: $($duplicateWarnings.Count) | Untranslated Names: $($missingZhNames.Count) | Missing Local Icons: $($missingIcons.Count)") -ForegroundColor Yellow

if ($duplicateWarnings.Count -gt 0) {
  $duplicateWarnings | Select-Object -First 15 | ForEach-Object { Write-Warning $_ }
  throw "Catalog validation failed due to duplicate keys."
}

# 5. Write merged output to TargetDir (and optionally UpdateBuiltin)
$writeDirs = @((Join-Path $repoRoot $TargetDir))
if ($UpdateBuiltin) {
  $writeDirs += $builtinDir
}

$updatedCatalog = [ordered]@{
  source          = $catalogObj.source
  passives_source = $catalogObj.passives_source
  pals            = $breedPalsMap
  items           = $itemsMap
  passives        = $passivesMap
  item_icons      = $itemIconsMap
}

foreach ($dest in $writeDirs) {
  New-Item -ItemType Directory -Force -Path $dest | Out-Null
  Write-PrettyJson -Path (Join-Path $dest "catalog.zh-CN.json") -Data $updatedCatalog
  Write-PrettyJson -Path (Join-Path $dest "pals.advanced.zh-CN.json") -Data ($mergedAdvPals | Sort-Object { $_.id.ToLowerInvariant() })
  Write-PrettyJson -Path (Join-Path $dest "skills.zh-CN.json") -Data ($mergedSkills | Sort-Object { $_.id.ToLowerInvariant() })
  Write-PrettyJson -Path (Join-Path $dest "skins.zh-CN.json") -Data $mergedSkins.ToArray()
  Write-PrettyJson -Path (Join-Path $dest "technologies.zh-CN.json") -Data $mergedTechs.ToArray()
  foreach ($extraMeta in @("pals.meta.zh-CN.json", "passives.meta.zh-CN.json", "item-collaborations.zh-CN.json")) {
    $srcMeta = Join-Path $builtinDir $extraMeta
    $dstMeta = Join-Path $dest $extraMeta
    if ((Test-Path $srcMeta) -and ($srcMeta -ne $dstMeta)) {
      Copy-Item -Path $srcMeta -Destination $dstMeta -Force
    }
  }

  $auditReport = [ordered]@{
    generated_at       = (Get-Date).ToUniversalTime().ToString("yyyy-MM-ddTHH:mm:ssZ")
    version            = $Version
    game_version       = $GameVersion
    counts             = [ordered]@{
      standard_pals = $stdPals.Count
      advanced_pals = $mergedAdvPals.Count
      items         = $itemsMap.Count
      passives      = $passivesMap.Count
      skills        = $mergedSkills.Count
      skins         = $mergedSkins.Count
      technologies  = $mergedTechs.Count
    }
    untranslated_count = $missingZhNames.Count
    untranslated_items = @($missingZhNames | Select-Object -First 50)
    missing_icon_count = $missingIcons.Count
    missing_icons      = @($missingIcons | Select-Object -First 50)
  }
  if ($dest -ne $builtinDir) {
    Write-PrettyJson -Path (Join-Path $dest "sync-audit-report.json") -Data $auditReport
  }
  Write-Host "Wrote synced catalog files to: $dest" -ForegroundColor Cyan
}

# 6. Optional one-click packaging via scripts/package-catalog.ps1
if ($Package) {
  $pkgScript = Join-Path $PSScriptRoot "package-catalog.ps1"
  $resolvedSource = Join-Path $repoRoot $TargetDir
  $resolvedOut = Join-Path $repoRoot $OutDir
  Write-Host "Packaging release bundle via $pkgScript ..." -ForegroundColor Green
  & $pkgScript -SourceDir $resolvedSource -Version $Version -GameVersion $GameVersion -OutDir $resolvedOut
}
