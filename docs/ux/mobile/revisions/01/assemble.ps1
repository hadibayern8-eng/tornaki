<#
.SYNOPSIS
  Assemble Astra's original final design package plus revision 01 into one standalone review package.

.DESCRIPTION
  Reads the untouched originals in docs/ux/mobile/final-design and verifies them against
  docs/ux/mobile/import-manifest.csv, verifies every revision file against change-manifest.csv,
  then builds the complete package in a fresh staging folder beside the destination, validates it
  completely (combined Asset-Manifest.csv checksums, no missing or extra files, every relative SVG and
  HTML reference inside the package) and only then moves it into place.

  Safety rules:
  - The destination is canonicalized and checked before anything is written. Refused: drive roots,
    network paths, the repository, anything inside it, any ancestor of it, protected system and
    profile folders, and any path whose existing components include a junction or symbolic link.
  - An existing destination is replaced only with -Force, and only if it is an unmodified output of
    this script: it carries the ownership marker .tornaki-assembly.json whose recorded checksum matches
    its Asset-Manifest.csv; the manifest paths are safe and unique; every listed file is present with
    its recorded size and SHA-256; and there is no other file, no other folder (empty ones included)
    and no reparse point (checked before any folder is entered). Anything else is refused and left
    untouched, so manual edits inside a previous assembly are never discarded.
  - Destination safety and ownership are checked again immediately before the swap. A destination that
    did not exist when the run started is never replaced, even if one appears during assembly.
  - A failed build, validation or swap removes only the staging folder this run created; the previous
    assembly stays as it was. After a swap, the previous assembly is deleted only if it still verifies;
    otherwise it is kept beside the destination as <destination>.previous-<token>.
  The ownership marker is an assembly record, not a package file: it is not listed in
  Asset-Manifest.csv and does not change the package inventory.
  Windows PowerShell 5.1 or later; no other tools.

.EXAMPLE
  powershell -ExecutionPolicy Bypass -File E:\Tornaki\docs\ux\mobile\revisions\01\assemble.ps1
  powershell -ExecutionPolicy Bypass -File E:\Tornaki\docs\ux\mobile\revisions\01\assemble.ps1 -Force
  powershell -ExecutionPolicy Bypass -File E:\Tornaki\docs\ux\mobile\revisions\01\assemble.ps1 -Destination D:\Review\Tornaki-01
#>
[CmdletBinding()]
param(
    [string]$Destination = 'E:\Tornaki-Design\Revisions\01',
    [switch]$Force
)
$ErrorActionPreference = 'Stop'
Set-StrictMode -Version 2

$ToolId = 'tornaki-mobile-design-assembly/revision-01'
$MarkerName = '.tornaki-assembly.json'
$revision = $PSScriptRoot
$mobile = Split-Path (Split-Path $revision -Parent) -Parent          # docs/ux/mobile
$repo = [IO.Path]::GetFullPath((Join-Path $mobile '..\..\..')).TrimEnd('\')
$original = Join-Path $mobile 'final-design'
$importManifest = Join-Path $mobile 'import-manifest.csv'
$changeManifest = Join-Path $revision 'change-manifest.csv'

# ---------------------------------------------------------------- path helpers
function Get-Canonical([string]$Path) {
    $full = [IO.Path]::GetFullPath($Path)
    $root = [IO.Path]::GetPathRoot($full)
    if ($full.Length -gt $root.Length) { $full = $full.TrimEnd('\') }
    return $full
}
function Test-SamePath([string]$A, [string]$B) { return [string]::Equals($A.TrimEnd('\'), $B.TrimEnd('\'), [StringComparison]::OrdinalIgnoreCase) }
function Test-Within([string]$Child, [string]$Parent) {
    # True when Child is strictly inside Parent, comparing whole directory names.
    $c = $Child.TrimEnd('\') + '\'; $p = $Parent.TrimEnd('\') + '\'
    return ($c.Length -gt $p.Length) -and $c.StartsWith($p, [StringComparison]::OrdinalIgnoreCase)
}
function Assert-NoReparsePoint([string]$Path) {
    $p = $Path
    while ($p) {
        if (Test-Path -LiteralPath $p) {
            $item = Get-Item -LiteralPath $p -Force
            if ($item.Attributes -band [IO.FileAttributes]::ReparsePoint) { throw "Refused: '$p' is a junction or symbolic link. Use a plain folder." }
        }
        $parent = [IO.Path]::GetDirectoryName($p)
        if (-not $parent -or $parent -eq $p) { break }
        $p = $parent
    }
}
function Get-ProtectedFolders {
    $list = @($env:SystemRoot, $env:ProgramFiles, ${env:ProgramFiles(x86)}, $env:ProgramData, $env:USERPROFILE, $env:LOCALAPPDATA,
        $env:APPDATA, $env:TEMP, $env:TMP, [Environment]::GetFolderPath('Desktop'), [Environment]::GetFolderPath('MyDocuments'))
    if ($env:USERPROFILE) { $list += (Split-Path $env:USERPROFILE -Parent) }
    return @($list | Where-Object { $_ } | ForEach-Object { Get-Canonical $_ })
}
function Assert-SafeDestination([string]$Path) {
    if ([string]::IsNullOrWhiteSpace($Path)) { throw 'Refused: empty destination.' }
    if ($Path.StartsWith('\\')) { throw 'Refused: network and device paths are not supported.' }
    $full = Get-Canonical $Path
    if (Test-SamePath $full ([IO.Path]::GetPathRoot($full))) { throw "Refused: '$full' is a drive root." }
    if ((Test-SamePath $full $repo) -or (Test-Within $full $repo)) { throw "Refused: '$full' is inside the repository." }
    if (Test-Within $repo $full) { throw "Refused: '$full' contains the repository." }
    foreach ($p in Get-ProtectedFolders) {
        if ((Test-SamePath $full $p) -or (Test-Within $p $full)) { throw "Refused: '$full' is or contains a protected folder ($p)." }
    }
    foreach ($p in @($env:SystemRoot, $env:ProgramFiles, ${env:ProgramFiles(x86)}, $env:ProgramData) | Where-Object { $_ }) {
        if (Test-Within $full (Get-Canonical $p)) { throw "Refused: '$full' is inside a system folder." }
    }
    Assert-NoReparsePoint $full
    if (Test-Path -LiteralPath $full -PathType Leaf) { throw "Refused: '$full' is a file." }
    return $full
}
$reserved = '^(CON|PRN|AUX|NUL|COM[1-9]|LPT[1-9])(\..*)?$'
function Assert-PackagePath([string]$Path, [string]$What) {
    if ([string]::IsNullOrWhiteSpace($Path)) { throw "Invalid path in ${What}: empty" }
    if ($Path -match '[\\:]' -or $Path.StartsWith('/') -or $Path -match '[<>"|?*\x00-\x1F]') { throw "Invalid path in ${What}: $Path" }
    foreach ($segment in $Path.Split('/')) {
        if ($segment -eq '' -or $segment -eq '.' -or $segment -eq '..' -or $segment.EndsWith('.') -or $segment.EndsWith(' ') -or $segment -match $reserved) {
            throw "Invalid path in ${What}: $Path"
        }
    }
}
function Get-Sha256([string]$Path) { (Get-FileHash -Algorithm SHA256 -LiteralPath $Path).Hash.ToLowerInvariant() }
function Get-Tree([string]$Root) {
    # Lists every file and folder below $Root as package paths. Each entry is checked for a reparse
    # point before it is recorded or entered, so a junction or link is never traversed: it throws.
    $files = @{}; $dirs = @{}                                           # case-insensitive keys
    $stack = New-Object System.Collections.Generic.Stack[string]
    $stack.Push($Root)
    while ($stack.Count -gt 0) {
        $d = $stack.Pop()
        foreach ($e in (New-Object IO.DirectoryInfo $d).EnumerateFileSystemInfos()) {
            if ($e.Attributes -band [IO.FileAttributes]::ReparsePoint) { throw "junction or link at $($e.FullName)" }
            $rel = $e.FullName.Substring($Root.Length + 1) -replace '\\', '/'
            if ($e.Attributes -band [IO.FileAttributes]::Directory) { $dirs[$rel] = $true; $stack.Push($e.FullName) }
            else { $files[$rel] = $e.Length }
        }
    }
    return @{ Files = $files; Dirs = $dirs }
}
function Remove-OwnedTree([string]$Path) {
    # Removes a folder this run created or verified, after confirming it holds no junction or link.
    $item = Get-Item -LiteralPath $Path -Force
    if ($item.Attributes -band [IO.FileAttributes]::ReparsePoint) { throw "Refused to remove '$Path': it is a junction or link." }
    $null = Get-Tree $Path
    Remove-Item -LiteralPath $Path -Recurse -Force
}
function Get-OwnershipProblem([string]$Dir) {
    # Returns $null only when $Dir is an unmodified output of this script; otherwise the reason.
    # Verified: no reparse point anywhere (checked before traversal), the marker, the manifest checksum
    # recorded in the marker, safe and unique manifest paths, every listed file present with its recorded
    # size and SHA-256, and no file or folder that the manifest does not account for.
    try {
        $item = Get-Item -LiteralPath $Dir -Force
        if (-not $item.PSIsContainer) { return 'it is not a folder' }
        if ($item.Attributes -band [IO.FileAttributes]::ReparsePoint) { return 'it is a junction or link' }
        try { $tree = Get-Tree $Dir } catch { return "it contains a $($_.Exception.Message)" }
        if (-not $tree.Files.ContainsKey($MarkerName)) { return 'it has no assembly marker' }
        try { $m = Get-Content -LiteralPath (Join-Path $Dir $MarkerName) -Raw -Encoding UTF8 | ConvertFrom-Json } catch { return 'its assembly marker is unreadable' }
        $names = @($m.PSObject.Properties | ForEach-Object { $_.Name })
        if ($names -notcontains 'tool' -or $m.tool -ne $ToolId) { return 'its assembly marker belongs to another tool' }
        if ($names -notcontains 'manifestSha256' -or $names -notcontains 'files') { return 'its assembly marker is incomplete' }
        if (-not $tree.Files.ContainsKey('Asset-Manifest.csv')) { return 'it has no Asset-Manifest.csv' }
        $manifest = Join-Path $Dir 'Asset-Manifest.csv'
        if ((Get-Sha256 $manifest) -ne $m.manifestSha256) { return 'its Asset-Manifest.csv no longer matches the marker' }
        $rows = @(Import-Csv -LiteralPath $manifest -Encoding UTF8)
        if ([int64]$m.files -ne $rows.Count + 1) { return 'its marker and Asset-Manifest.csv disagree on the file count' }
        $listed = @{}; $expectedDirs = @{}
        foreach ($a in $rows) {
            try { Assert-PackagePath $a.path 'Asset-Manifest.csv' } catch { return "its Asset-Manifest.csv has an unsafe path ($($a.path))" }
            if ($a.path -eq $MarkerName -or $a.path -eq 'Asset-Manifest.csv') { return "its Asset-Manifest.csv lists a reserved name ($($a.path))" }
            if ($listed.ContainsKey($a.path)) { return "its Asset-Manifest.csv has a duplicate or colliding path ($($a.path))" }
            if ($a.sha256 -notmatch '^[0-9a-fA-F]{64}$' -or $a.bytes -notmatch '^\d+$') { return "its Asset-Manifest.csv has an invalid record ($($a.path))" }
            $listed[$a.path] = $a
            $segments = $a.path.Split('/')
            for ($i = 1; $i -lt $segments.Count; $i++) { $expectedDirs[($segments[0..($i - 1)] -join '/')] = $true }
        }
        foreach ($p in $listed.Keys) { if ($expectedDirs.ContainsKey($p)) { return "its Asset-Manifest.csv lists a path as both file and folder ($p)" } }
        foreach ($d in $tree.Dirs.Keys) { if (-not $expectedDirs.ContainsKey($d)) { return "it contains a folder this script did not create ($d)" } }
        foreach ($f in $tree.Files.Keys) {
            if ($f -ne $MarkerName -and $f -ne 'Asset-Manifest.csv' -and -not $listed.ContainsKey($f)) { return "it contains a file this script did not write ($f)" }
        }
        foreach ($p in $listed.Keys) {
            $a = $listed[$p]
            if (-not $tree.Files.ContainsKey($p)) { return "a listed file is missing ($p)" }
            if ([int64]$tree.Files[$p] -ne [int64]$a.bytes) { return "a file was modified: size differs ($p)" }
            if ((Get-Sha256 (Join-Path $Dir ($p -replace '/', '\'))) -ne $a.sha256.ToLowerInvariant()) { return "a file was modified: checksum differs ($p)" }
        }
        return $null
    } catch {
        return "it could not be verified ($($_.Exception.Message))"
    }
}

# ---------------------------------------------------------------- 1. destination (before any write)
Write-Host "Repository: $repo"
$dest = Assert-SafeDestination $Destination
$replaceAuthorized = $false                       # set only for a destination that existed, with -Force, and verified
if (Test-Path -LiteralPath $dest) {
    if (-not $Force) { throw "Refused: '$dest' exists. Use -Force to replace a verified previous assembly." }
    $problem = Get-OwnershipProblem $dest
    if ($problem) {
        throw ("Refused: '$dest' exists but is not a verified assembly ($problem). It was left untouched.`n" +
            "If it is an earlier assembly made before ownership markers existed, move it aside yourself and run again, for example:`n" +
            "  Rename-Item -LiteralPath '$dest' -NewName '$(Split-Path $dest -Leaf).legacy-$(Get-Date -Format yyyyMMdd)'`n" +
            "or choose a new folder with -Destination.")
    }
    $replaceAuthorized = $true
    Write-Host "1/6 Destination: verified previous assembly at $dest will be replaced after the new one validates."
} else {
    Write-Host "1/6 Destination: $dest (new)."
}

# ---------------------------------------------------------------- 2. originals
Write-Host '2/6 Verifying the original package against import-manifest.csv ...'
$imports = @(Import-Csv -LiteralPath $importManifest -Encoding UTF8)
if ($imports.Count -ne 3143) { throw "import-manifest.csv lists $($imports.Count) files, expected 3143" }
$prefix = 'docs/ux/mobile/final-design/'
$byOriginal = @{}                                                       # case-insensitive keys
foreach ($row in $imports) {
    if (-not $row.repository_path.StartsWith($prefix)) { throw "Unexpected original path $($row.repository_path)" }
    $rel = $row.repository_path.Substring($prefix.Length)
    Assert-PackagePath $rel 'import-manifest.csv'
    if ($byOriginal.ContainsKey($rel)) { throw "Duplicate original path: $rel" }
    $file = Join-Path $repo ($row.repository_path -replace '/', '\')
    if (-not (Test-Path -LiteralPath $file -PathType Leaf)) { throw "Original file missing: $rel" }
    if ((Get-Sha256 $file) -ne $row.sha256) { throw "Original file changed (unexpected source version): $rel" }
    $byOriginal[$rel] = $row.sha256
}
Write-Host '    3143 original files verified.'

# ---------------------------------------------------------------- 3. revision files
Write-Host '3/6 Verifying revision files against change-manifest.csv ...'
$changes = @(Import-Csv -LiteralPath $changeManifest -Encoding UTF8)
$seen = @{}
foreach ($c in $changes) {
    Assert-PackagePath $c.package_path 'change-manifest.csv package_path'
    Assert-PackagePath $c.revision_path 'change-manifest.csv revision_path'
    if ($seen.ContainsKey($c.package_path)) { throw "Duplicate or colliding package path in change-manifest.csv: $($c.package_path)" }
    $seen[$c.package_path] = $true
    if ($c.revision_path -cne ('files/' + $c.package_path)) { throw "Revision path does not mirror its package path: $($c.revision_path)" }
    $rf = Join-Path $revision ($c.revision_path -replace '/', '\')
    if (-not (Test-Path -LiteralPath $rf -PathType Leaf)) { throw "Revision file missing: $($c.revision_path)" }
    if ((Get-Sha256 $rf) -ne $c.revised_sha256) { throw "Revision file checksum mismatch: $($c.revision_path)" }
    switch ($c.operation) {
        'replace' {
            if (-not $byOriginal.ContainsKey($c.package_path)) { throw "Replace targets an unknown original: $($c.package_path)" }
            if ($byOriginal[$c.package_path] -ne $c.original_sha256) { throw "Replace expects another original version: $($c.package_path)" }
        }
        'add' { if ($byOriginal.ContainsKey($c.package_path)) { throw "Add would overwrite an original: $($c.package_path)" } }
        default { throw "Unknown operation $($c.operation)" }
    }
}
Write-Host "    $($changes.Count) revision entries verified."

# ---------------------------------------------------------------- 4. build in a fresh staging folder
$token = [guid]::NewGuid().ToString('N').Substring(0, 8)
$stage = Assert-SafeDestination ("$dest.assembling-$token")
if (Test-Path -LiteralPath $stage) { throw "Staging folder already exists: $stage" }
$parent = Split-Path $stage -Parent
if (-not (Test-Path -LiteralPath $parent)) { New-Item -ItemType Directory -Path $parent -Force | Out-Null; Assert-NoReparsePoint $parent }
New-Item -ItemType Directory -Path $stage | Out-Null
$stageCreated = $true
try {
    Write-Host "4/6 Building in $stage ..."
    Copy-Item -Path (Join-Path $original '*') -Destination $stage -Recurse -Force
    foreach ($c in $changes) {
        $target = Join-Path $stage ($c.package_path -replace '/', '\')
        if (-not (Test-Within ([IO.Path]::GetFullPath($target)) $stage)) { throw "Path escapes the package: $($c.package_path)" }
        New-Item -ItemType Directory -Path (Split-Path $target -Parent) -Force | Out-Null
        Copy-Item -LiteralPath (Join-Path $revision ($c.revision_path -replace '/', '\')) -Destination $target -Force
    }

    Write-Host '5/6 Validating the new package ...'
    $assetRows = @(Import-Csv -LiteralPath (Join-Path $stage 'Asset-Manifest.csv') -Encoding UTF8)
    $listed = @{}
    foreach ($a in $assetRows) {
        Assert-PackagePath $a.path 'Asset-Manifest.csv'
        if ($listed.ContainsKey($a.path)) { throw "Duplicate or colliding path in Asset-Manifest.csv: $($a.path)" }
        $listed[$a.path] = $true
        $f = Join-Path $stage ($a.path -replace '/', '\')
        if (-not (Test-Path -LiteralPath $f -PathType Leaf)) { throw "Listed file missing: $($a.path)" }
        if ((Get-Sha256 $f) -ne $a.sha256) { throw "Checksum mismatch in assembled package: $($a.path)" }
        if ((Get-Item -LiteralPath $f).Length -ne [int64]$a.bytes) { throw "Size mismatch in assembled package: $($a.path)" }
    }
    $extra = @(Get-ChildItem -LiteralPath $stage -Recurse -File -Force | ForEach-Object { $_.FullName.Substring($stage.Length + 1) -replace '\\', '/' } |
        Where-Object { $_ -ne 'Asset-Manifest.csv' -and -not $listed.ContainsKey($_) })
    if ($extra.Count -gt 0) { throw "Files not in the combined manifest: $($extra -join ', ')" }
    Write-Host "    $($assetRows.Count) files match the combined manifest (plus the manifest itself)."
    $broken = New-Object System.Collections.Generic.List[string]; $checked = 0
    Get-ChildItem -LiteralPath $stage -Recurse -File -Include *.svg, *.html | ForEach-Object {
        $text = [IO.File]::ReadAllText($_.FullName); $dir = $_.DirectoryName
        foreach ($m in [regex]::Matches($text, '(?:xlink:href|href|src)="([^"#][^"]*)"')) {
            $ref = $m.Groups[1].Value
            if ($ref -match '^[a-zA-Z][a-zA-Z0-9+.-]*:') { continue }        # data:, http:, mailto: are not package files
            $checked++
            $target = [IO.Path]::GetFullPath((Join-Path $dir ([Uri]::UnescapeDataString($ref) -replace '/', '\')))
            if (-not (Test-Within $target $stage)) { $broken.Add("$($_.Name): escapes the package: $ref"); continue }
            if (-not (Test-Path -LiteralPath $target -PathType Leaf)) { $broken.Add("$($_.Name): $ref") }
        }
    }
    if ($broken.Count -gt 0) { throw "Broken or escaping references:`n$($broken -join "`n")" }
    Write-Host "    $checked relative references resolve inside the package."
    $marker = [ordered]@{ tool = $ToolId; revision = '01'; created = (Get-Date).ToUniversalTime().ToString('o');
        manifestSha256 = (Get-Sha256 (Join-Path $stage 'Asset-Manifest.csv')); files = $assetRows.Count + 1 }
    [IO.File]::WriteAllText((Join-Path $stage $MarkerName), ($marker | ConvertTo-Json), (New-Object Text.UTF8Encoding $false))
} catch {
    if ($stageCreated -and (Test-Path -LiteralPath $stage)) { Remove-OwnedTree $stage }
    Write-Host 'Assembly failed; nothing was replaced.'
    throw
}

# ---------------------------------------------------------------- 6. swap into place
Write-Host '6/6 Moving the validated package into place ...'
try {
    # Re-check destination safety and ownership immediately before replacing anything.
    $recheck = Assert-SafeDestination $Destination
    if (-not (Test-SamePath $recheck $dest)) { throw "Refused: the destination now resolves to '$recheck' instead of '$dest'." }
    Assert-NoReparsePoint $stage
    if (Test-Path -LiteralPath $dest) {
        if (-not $replaceAuthorized) {
            throw "Refused: '$dest' was created by something else during assembly. It was left untouched; run again with -Force to replace it if it is a verified assembly."
        }
        $problem = Get-OwnershipProblem $dest
        if ($problem) { throw "Refused: '$dest' changed during assembly ($problem). It was left untouched." }
        $previous = "$dest.previous-$token"
        Rename-Item -LiteralPath $dest -NewName (Split-Path $previous -Leaf)
        try { Rename-Item -LiteralPath $stage -NewName (Split-Path $dest -Leaf) }
        catch {
            try { Rename-Item -LiteralPath $previous -NewName (Split-Path $dest -Leaf) }
            catch { throw "Replacement failed and the previous assembly could not be moved back; it is intact at '$previous'." }
            throw
        }
        $problem = Get-OwnershipProblem $previous                      # delete only what is still verified
        if (-not $problem) { Remove-OwnedTree $previous }
        else { Write-Host "Previous assembly kept at $previous ($problem)." }
    } else {
        Rename-Item -LiteralPath $stage -NewName (Split-Path $dest -Leaf)
    }
} catch {
    if (Test-Path -LiteralPath $stage) { Remove-OwnedTree $stage }
    Write-Host 'Replacement refused or failed; the previous assembly was not deleted.'
    throw
}
Write-Host ''
Write-Host "Assembled: $dest"
Write-Host "Open the prototype:  Start-Process `"$dest\07-Prototypes\Open.html`""
Write-Host "Open components:     Start-Process `"$dest\01-Design-System\components\Index.html`""
