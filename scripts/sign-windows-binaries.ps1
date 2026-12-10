param(
  [Parameter(Mandatory=$true)][string]$PackageDir,
  [Parameter(Mandatory=$true)][string]$Archive
)

$ErrorActionPreference = 'Stop'

if ([string]::IsNullOrWhiteSpace($env:WINDOWS_CODESIGN_PFX_BASE64)) {
  Write-Host '[palpanel] Windows code-signing certificate not configured; keeping unsigned package'
  exit 0
}
if ([string]::IsNullOrEmpty($env:WINDOWS_CODESIGN_PASSWORD)) {
  throw '[palpanel] WINDOWS_CODESIGN_PASSWORD is required when a signing certificate is configured'
}
$timestampUrl = $env:WINDOWS_CODESIGN_TIMESTAMP_URL
if ([string]::IsNullOrWhiteSpace($timestampUrl)) {
  $timestampUrl = 'http://timestamp.digicert.com'
}

$sdkBin = Join-Path ${env:ProgramFiles(x86)} 'Windows Kits\10\bin'
$signTool = Get-ChildItem -Path (Join-Path $sdkBin '*\x64\signtool.exe') -File -ErrorAction SilentlyContinue |
  Where-Object { $_.Directory.Parent.Name -match '^\d+(\.\d+){3}$' } |
  Sort-Object { [version]$_.Directory.Parent.Name } -Descending |
  Select-Object -First 1 -ExpandProperty FullName
if (-not $signTool) {
  $signTool = Get-Command signtool.exe -CommandType Application -ErrorAction SilentlyContinue |
    Select-Object -First 1 -ExpandProperty Source
}
if (-not $signTool) {
  throw '[palpanel] signtool.exe not found. Install the Windows SDK signing tools.'
}

$package = Get-Item -LiteralPath $PackageDir
if (-not $package.PSIsContainer) {
  throw "[palpanel] PackageDir is not a directory: $PackageDir"
}
$PackageDir = $package.FullName
$files = @(Get-ChildItem -LiteralPath $PackageDir -Recurse -File |
  Where-Object { $_.Name -ne 'checksums.txt' } | Sort-Object FullName)
$binaries = @($files | Where-Object { $_.Extension -in '.exe', '.dll' })
if ($binaries.Count -eq 0) {
  throw "[palpanel] No Windows binaries found in $PackageDir"
}

$tempDir = Join-Path ([System.IO.Path]::GetTempPath()) ("palpanel-signing-" + [guid]::NewGuid().ToString('N'))
$pfxPath = Join-Path $tempDir 'codesign.pfx'
New-Item -ItemType Directory -Path $tempDir | Out-Null
try {
  $acl = Get-Acl -LiteralPath $tempDir
  $acl.SetAccessRuleProtection($true, $false)
  $user = [System.Security.Principal.WindowsIdentity]::GetCurrent().User
  $rule = [System.Security.AccessControl.FileSystemAccessRule]::new(
    $user, 'FullControl', 'ContainerInherit,ObjectInherit', 'None', 'Allow')
  $acl.SetAccessRule($rule)
  Set-Acl -LiteralPath $tempDir -AclObject $acl

  try {
    $pfxBytes = [Convert]::FromBase64String($env:WINDOWS_CODESIGN_PFX_BASE64)
  } catch [FormatException] {
    throw '[palpanel] WINDOWS_CODESIGN_PFX_BASE64 is not valid Base64'
  }
  try {
    [System.IO.File]::WriteAllBytes($pfxPath, $pfxBytes)
  } finally {
    [Array]::Clear($pfxBytes, 0, $pfxBytes.Length)
  }

  foreach ($binary in $binaries) {
    & $signTool sign /f $pfxPath /p $env:WINDOWS_CODESIGN_PASSWORD /fd SHA256 /td SHA256 /tr $timestampUrl $binary.FullName
    if ($LASTEXITCODE -ne 0) {
      throw "[palpanel] SignTool failed for $($binary.Name) (exit $LASTEXITCODE)"
    }
  }
} finally {
  if (Test-Path -LiteralPath $pfxPath) {
    Remove-Item -LiteralPath $pfxPath -Force
  }
  Remove-Item -LiteralPath $tempDir -Force
}

$checksumLines = $files | ForEach-Object {
  $relative = $_.FullName.Substring($PackageDir.Length).TrimStart('\') -replace '\\', '/'
  $hash = (Get-FileHash -LiteralPath $_.FullName -Algorithm SHA256).Hash.ToLowerInvariant()
  "$hash  ./$relative"
}
Set-Content -LiteralPath (Join-Path $PackageDir 'checksums.txt') -Value $checksumLines -Encoding ASCII
Compress-Archive -Path $PackageDir -DestinationPath $Archive -Force
Write-Host "[palpanel] Wrote signed Windows release package $Archive"
