<#
.SYNOPSIS
  Assemble Astra's original final design package plus revision 01 into one standalone review package.

.DESCRIPTION
  Reads the untouched originals in docs/ux/mobile/final-design, verifies them against
  docs/ux/mobile/import-manifest.csv, verifies every revision file against change-manifest.csv,
  then writes a complete package outside the repository. The originals are never modified.
  The assembled package is verified against its combined Asset-Manifest.csv, and every relative
  reference in SVG and HTML files is checked. Windows PowerShell 5.1 or later; no other tools.

.EXAMPLE
  powershell -ExecutionPolicy Bypass -File E:\Tornaki\docs\ux\mobile\revisions\01\assemble.ps1
  powershell -ExecutionPolicy Bypass -File E:\Tornaki\docs\ux\mobile\revisions\01\assemble.ps1 -Destination D:\Review\Tornaki-01 -Force
#>
[CmdletBinding()]
param(
    [string]$Destination = 'E:\Tornaki-Design\Revisions\01',
    [switch]$Force
)
$ErrorActionPreference = 'Stop'
Set-StrictMode -Version 2

$revision = $PSScriptRoot
$mobile = Split-Path (Split-Path $revision -Parent) -Parent          # docs/ux/mobile
$repo = (Resolve-Path (Join-Path $mobile '..\..\..')).Path
$original = Join-Path $mobile 'final-design'
$importManifest = Join-Path $mobile 'import-manifest.csv'
$changeManifest = Join-Path $revision 'change-manifest.csv'

function Test-InsideRepo([string]$Path) {
    $p = $Path.TrimEnd('\') + '\'
    return $p.StartsWith($repo.TrimEnd('\') + '\', [StringComparison]::OrdinalIgnoreCase)
}

function Get-Sha256([string]$Path) { (Get-FileHash -Algorithm SHA256 -LiteralPath $Path).Hash.ToLowerInvariant() }

function Assert-SafeRelative([string]$Path, [string]$What) {
    if ([string]::IsNullOrWhiteSpace($Path)) { throw "$What is empty" }
    if ($Path -match '^[\\/]' -or $Path -match '^[A-Za-z]:' -or $Path -match '(^|[\\/])\.\.([\\/]|$)' -or $Path -match '[<>:"|?*]') {
        throw "Unsafe path in ${What}: $Path"
    }
}

Write-Host "Repository: $repo"
Write-Host "1/5 Verifying the original package against import-manifest.csv ..."
$imports = Import-Csv -LiteralPath $importManifest -Encoding UTF8
if ($imports.Count -ne 3143) { throw "import-manifest.csv lists $($imports.Count) files, expected 3143" }
$prefix = 'docs/ux/mobile/final-design/'
foreach ($row in $imports) {
    $rel = $row.repository_path
    if (-not $rel.StartsWith($prefix)) { throw "Unexpected original path $rel" }
    Assert-SafeRelative $rel.Substring($prefix.Length) 'import-manifest.csv'
    $file = Join-Path $repo ($rel -replace '/', '\')
    if (-not (Test-Path -LiteralPath $file -PathType Leaf)) { throw "Original file missing: $rel" }
    if ((Get-Sha256 $file) -ne $row.sha256) { throw "Original file changed (unexpected source version): $rel" }
}
Write-Host "    3143 original files verified."

Write-Host "2/5 Verifying revision files against change-manifest.csv ..."
$changes = Import-Csv -LiteralPath $changeManifest -Encoding UTF8
$byOriginal = @{}
foreach ($row in $imports) { $byOriginal[$row.repository_path.Substring($prefix.Length)] = $row.sha256 }
foreach ($c in $changes) {
    Assert-SafeRelative $c.package_path 'package_path'
    Assert-SafeRelative $c.revision_path 'revision_path'
    if (-not $c.revision_path.StartsWith('files/')) { throw "Revision path outside files/: $($c.revision_path)" }
    if ($c.revision_path.Substring(6) -ne $c.package_path) { throw "Revision path does not mirror package path: $($c.revision_path)" }
    $rf = Join-Path $revision ($c.revision_path -replace '/', '\')
    if (-not (Test-Path -LiteralPath $rf -PathType Leaf)) { throw "Revision file missing: $($c.revision_path)" }
    if ((Get-Sha256 $rf) -ne $c.revised_sha256) { throw "Revision file checksum mismatch: $($c.revision_path)" }
    switch ($c.operation) {
        'replace' {
            if (-not $byOriginal.ContainsKey($c.package_path)) { throw "Replace targets an unknown original: $($c.package_path)" }
            if ($byOriginal[$c.package_path] -ne $c.original_sha256) { throw "Replace expects another original version: $($c.package_path)" }
        }
        'add' {
            if ($byOriginal.ContainsKey($c.package_path)) { throw "Add would overwrite an original: $($c.package_path)" }
        }
        default { throw "Unknown operation $($c.operation)" }
    }
}
Write-Host "    $($changes.Count) revision entries verified."

Write-Host "3/5 Writing $Destination ..."
if (Test-Path -LiteralPath $Destination) {
    if (-not $Force) { throw "$Destination exists. Use -Force to replace it." }
    $full = (Resolve-Path -LiteralPath $Destination).Path
    if (Test-InsideRepo $full) { throw 'Refusing to write inside the repository.' }
    Remove-Item -LiteralPath $full -Recurse -Force
}
$destFull = [IO.Path]::GetFullPath($Destination)
if (Test-InsideRepo $destFull) { throw 'Refusing to write inside the repository.' }
New-Item -ItemType Directory -Path $destFull -Force | Out-Null
Copy-Item -Path (Join-Path $original '*') -Destination $destFull -Recurse -Force
foreach ($c in $changes) {
    $target = Join-Path $destFull ($c.package_path -replace '/', '\')
    New-Item -ItemType Directory -Path (Split-Path $target -Parent) -Force | Out-Null
    Copy-Item -LiteralPath (Join-Path $revision ($c.revision_path -replace '/', '\')) -Destination $target -Force
}

Write-Host "4/5 Verifying the assembled package against its combined Asset-Manifest.csv ..."
$assetRows = Import-Csv -LiteralPath (Join-Path $destFull 'Asset-Manifest.csv') -Encoding UTF8
$listed = @{}
foreach ($a in $assetRows) {
    Assert-SafeRelative $a.path 'Asset-Manifest.csv'
    $f = Join-Path $destFull ($a.path -replace '/', '\')
    if (-not (Test-Path -LiteralPath $f -PathType Leaf)) { throw "Listed file missing: $($a.path)" }
    if ((Get-Sha256 $f) -ne $a.sha256) { throw "Checksum mismatch in assembled package: $($a.path)" }
    if ((Get-Item -LiteralPath $f).Length -ne [int64]$a.bytes) { throw "Size mismatch in assembled package: $($a.path)" }
    $listed[$a.path] = $true
}
$all = Get-ChildItem -LiteralPath $destFull -Recurse -File | ForEach-Object { $_.FullName.Substring($destFull.Length + 1) -replace '\\', '/' }
$extra = @($all | Where-Object { $_ -ne 'Asset-Manifest.csv' -and -not $listed.ContainsKey($_) })
if ($extra.Count -gt 0) { throw "Files not in the combined manifest: $($extra -join ', ')" }
Write-Host "    $($assetRows.Count) files match the combined manifest (plus the manifest itself)."

Write-Host "5/5 Checking relative references in SVG and HTML files ..."
$broken = New-Object System.Collections.Generic.List[string]
$checked = 0
Get-ChildItem -LiteralPath $destFull -Recurse -File -Include *.svg, *.html | ForEach-Object {
    $text = [IO.File]::ReadAllText($_.FullName)
    $dir = $_.DirectoryName
    foreach ($m in [regex]::Matches($text, '(?:xlink:href|href|src)="([^"#][^"]*)"')) {
        $ref = $m.Groups[1].Value
        if ($ref -match '^[a-zA-Z][a-zA-Z0-9+.-]*:') { continue }        # data:, http:, mailto: are not files
        $checked++
        $target = [IO.Path]::GetFullPath((Join-Path $dir ([Uri]::UnescapeDataString($ref) -replace '/', '\')))
        if (-not $target.StartsWith($destFull, [StringComparison]::OrdinalIgnoreCase)) { $broken.Add("$($_.Name): escapes package: $ref"); continue }
        if (-not (Test-Path -LiteralPath $target -PathType Leaf)) { $broken.Add("$($_.Name): $ref") }
    }
}
if ($broken.Count -gt 0) { throw "Broken references:`n$($broken -join "`n")" }
Write-Host "    $checked relative references resolve."

Write-Host ''
Write-Host "Assembled: $destFull"
Write-Host "Open the prototype:  Start-Process `"$destFull\07-Prototypes\Open.html`""
Write-Host "Open components:     Start-Process `"$destFull\01-Design-System\components\Index.html`""
