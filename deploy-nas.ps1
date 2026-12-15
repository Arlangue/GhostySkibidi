#requires -Version 5.1
<#
.SYNOPSIS
  Publishes the Ghost Mansion static site to the SMB web root \\NasNas\web\ghost-mansion.

.DESCRIPTION
  Safe, repeatable, non-destructive deployment.

  * By default the COMMITTED snapshot of ghost-mansion\ at -Ref (default: HEAD) is
    exported with `git archive` into a temporary directory and synced from there.
    Uncommitted / in-progress working-tree edits are therefore NEVER published,
    even while other workers are editing the source tree.
  * Use -FromWorkingTree to deploy the working tree directly instead. This is
    refused unless `git status --porcelain -- ghost-mansion` is completely clean.
  * Files are compared by SHA-256: only new or changed files are copied, so the
    script is idempotent and prints exactly what was copied. Files already in the
    target that are not part of the source are listed as warnings and left
    untouched (never deleted).
  * Excluded from the sync: serve.js (local dev server only), *.zip, dotfiles,
    temp/backup/OS junk files, .git, node_modules, tmp, temp, .cache, editor dirs.

.PARAMETER Target
  Destination directory. Default: \\NasNas\web\ghost-mansion

.PARAMETER Ref
  Git commit/ref to deploy when not using -FromWorkingTree. Default: HEAD

.PARAMETER FromWorkingTree
  Deploy the working tree instead of a committed snapshot. Refused if source has
  uncommitted changes.

.PARAMETER DryRun
  Show what would be copied without writing anything to the target.

.EXAMPLE
  powershell -NoProfile -ExecutionPolicy Bypass -File C:\Users\Viiv\Documents\Projets\jeuw\deploy-nas.ps1

.EXAMPLE
  powershell -NoProfile -ExecutionPolicy Bypass -File C:\Users\Viiv\Documents\Projets\jeuw\deploy-nas.ps1 -DryRun

.NOTES
  Exit codes:
    0 = success (files copied or already up to date)
    1 = unexpected error
    2 = target share/directory unreachable
    3 = target not writable (permissions / credentials)
    4 = git / snapshot export error
    5 = copy/sync error
    6 = refused (dirty working tree with -FromWorkingTree, or bad source)
#>
[CmdletBinding()]
param(
    [string]$Target = '\\NasNas\web\ghost-mansion',
    [string]$Ref = 'HEAD',
    [switch]$FromWorkingTree,
    [switch]$DryRun
)

Set-StrictMode -Version Latest
$ErrorActionPreference = 'Stop'

$ExitOk          = 0
$ExitError       = 1
$ExitUnreachable = 2
$ExitNotWritable = 3
$ExitGit         = 4
$ExitSync        = 5
$ExitRefused     = 6

$RepoRoot    = $PSScriptRoot
$SourceRel   = 'ghost-mansion'
$WorkingSrc  = Join-Path $RepoRoot $SourceRel

$ExcludedDirs = @('.git', 'node_modules', 'tmp', 'temp', '.cache', '.vscode', '.idea', '.vs', 'dist', 'build', 'coverage')
$ExcludedFiles = @(
    'serve.js', '*.zip', '*.tmp', '*.temp', '*.bak', '*.orig', '*.swp', '*.swo', '*~', '*.log',
    '.env', '.env.*', '.gitignore', '.DS_Store', '._*', 'Thumbs.db', 'ehthumbs.db', 'desktop.ini',
    '*.lnk', '.deploy-tmp-*', '.deploy-nas-probe-*'
)

function Write-Line {
    param([string]$Message = '', [string]$Color = 'Gray')
    Write-Host $Message -ForegroundColor $Color
}

function Test-IsExcluded {
    param([string]$RelativePath, [string]$Name)
    $segments = @($RelativePath -split '[\\/]')
    # directory segments (all but the last)
    for ($i = 0; $i -lt ($segments.Count - 1); $i++) {
        foreach ($d in $ExcludedDirs) {
            if ($segments[$i] -ieq $d) { return $true }
        }
        if ($segments[$i].StartsWith('.')) { return $true }
    }
    # dotfiles (hidden on unix) and dot-directories at file level
    if ($Name.StartsWith('.')) { return $true }
    foreach ($p in $ExcludedFiles) {
        if ($Name -like $p) { return $true }
    }
    return $false
}

function Get-Sha256 {
    param([string]$Path)
    return (Get-FileHash -LiteralPath $Path -Algorithm SHA256 -ErrorAction Stop).Hash
}

function Get-RelativePath {
    param([string]$Root, [string]$FullName)
    $rootNorm = $Root.TrimEnd('\', '/')
    return $FullName.Substring($rootNorm.Length).TrimStart('\', '/')
}

function Invoke-Git {
    param([string[]]$Arguments)
    $out = & git -C $RepoRoot @Arguments 2>&1
    $code = $LASTEXITCODE
    return [pscustomobject]@{ Output = @($out); Code = $code }
}

$snapshotRoot = $null
$tempRoot = $null
$exitCode = $ExitOk

try {
    # ---------------------------------------------------------------- 1. target reachability
    Write-Line "Deploy source : $SourceRel"
    Write-Line "Deploy target : $Target"
    Write-Line ''

    $reachable = $false
    $reachErr = $null
    try {
        $reachable = Test-Path -LiteralPath $Target -PathType Container -ErrorAction Stop
    } catch {
        $reachErr = $_.Exception.Message
    }
    if (-not $reachable) {
        $ErrorActionPreference = 'Continue'
        Write-Host 'ERROR: Target directory is not reachable:' -ForegroundColor Red
        Write-Host "       $Target"
        if ($reachErr) { Write-Host "       $reachErr" -ForegroundColor Red }
        Write-Host ''
        Write-Host 'Checks:' -ForegroundColor Yellow
        Write-Host '  - Is the NAS reachable?   ping NasNas'
        Write-Host '  - Is SMB shared?          net view \\NasNas'
        Write-Host '  - Are credentials valid?  net use \\NasNas\web   (or Windows Credential Manager)'
        Write-Host '  - If session is stale:    net use \\NasNas\web /delete   then retry'
        exit $ExitUnreachable
    }

    $isUnc = $Target.StartsWith('\\')
    if ($isUnc -and -not $DryRun) {
        $probe = Join-Path $Target ('.deploy-nas-probe-' + [guid]::NewGuid().ToString('N') + '.tmp')
        try {
            [IO.File]::WriteAllText($probe, 'probe')
            [IO.File]::Delete($probe)
        } catch {
            Write-Host 'ERROR: Target is reachable but NOT writable (or probe cleanup failed):' -ForegroundColor Red
            Write-Host "       $Target"
            Write-Host "       $($_.Exception.GetType().FullName): $($_.Exception.Message)" -ForegroundColor Red
            Write-Host '       Check write permissions / credentials for the share.' -ForegroundColor Yellow
            try { if (Test-Path -LiteralPath $probe) { [IO.File]::Delete($probe) } } catch { }
            exit $ExitNotWritable
        }
    }

    # ---------------------------------------------------------------- 2. resolve source snapshot
    if ($FromWorkingTree) {
        $gitCheck = Invoke-Git @('rev-parse', '--is-inside-work-tree')
        if ($gitCheck.Code -ne 0) {
            Write-Host 'ERROR: -FromWorkingTree requires the repo to be a git working tree (git not found or not a repo).' -ForegroundColor Red
            exit $ExitGit
        }
        $status = Invoke-Git @('status', '--porcelain', '--', $SourceRel)
        if ($status.Code -ne 0) {
            Write-Host 'ERROR: git status failed.' -ForegroundColor Red
            $status.Output | ForEach-Object { Write-Host "       $_" -ForegroundColor Red }
            exit $ExitGit
        }
        $dirty = @($status.Output | Where-Object { $_ -ne $null -and $_.ToString().Trim() -ne '' })
        if ($dirty.Count -gt 0) {
            Write-Host 'REFUSED: ghost-mansion has uncommitted changes; refusing to deploy the working tree.' -ForegroundColor Red
            $dirty | ForEach-Object { Write-Host "       $_" -ForegroundColor Red }
            Write-Host 'Commit the validated changes first, or run without -FromWorkingTree to deploy the committed snapshot.' -ForegroundColor Yellow
            exit $ExitRefused
        }
        $snapshotRoot = $WorkingSrc
        $head = Invoke-Git @('rev-parse', '--short', 'HEAD')
        $label = "working tree (clean, at $($head.Output | Select-Object -First 1))"
    } else {
        $gitCheck = Invoke-Git @('rev-parse', '--is-inside-work-tree')
        if ($gitCheck.Code -ne 0) {
            Write-Host 'ERROR: git repository not found; cannot export a committed snapshot.' -ForegroundColor Red
            Write-Host '       Run from the repo checkout, or pass -FromWorkingTree (only if the tree is clean).' -ForegroundColor Yellow
            exit $ExitGit
        }
        $rev = Invoke-Git @('rev-parse', '--verify', '--quiet', "$Ref^{commit}")
        if ($rev.Code -ne 0) {
            Write-Host "ERROR: git ref '$Ref' does not resolve to a commit." -ForegroundColor Red
            exit $ExitGit
        }
        $commit = ($rev.Output | Select-Object -First 1).ToString().Trim()
        $short = $commit.Substring(0, [Math]::Min(12, $commit.Length))

        # Warn (but do not fail) when other workers have in-progress edits: they are simply not deployed.
        $status = Invoke-Git @('status', '--porcelain')
        $dirtyAll = @($status.Output | Where-Object { $_ -ne $null -and $_.ToString().Trim() -ne '' })
        if ($dirtyAll.Count -gt 0) {
            Write-Host 'NOTE: working tree has uncommitted/in-progress changes; deploying committed snapshot only (working tree is NOT copied):' -ForegroundColor Yellow
            $dirtyAll | Select-Object -First 15 | ForEach-Object { Write-Host "       $_" -ForegroundColor Yellow }
            if ($dirtyAll.Count -gt 15) { Write-Host "       ... ($($dirtyAll.Count - 15) more)" -ForegroundColor Yellow }
        }

        $baseTmp = 'C:\TEMP\opencode'
        if (-not (Test-Path -LiteralPath $baseTmp -PathType Container)) { $baseTmp = [IO.Path]::GetTempPath() }
        $tempRoot = Join-Path $baseTmp ('deploy-nas-' + [guid]::NewGuid().ToString('N'))
        New-Item -ItemType Directory -Path $tempRoot -Force | Out-Null
        $zipPath = Join-Path $tempRoot 'snapshot.zip'

        # core.autocrlf=false: export canonical blob bytes (LF) regardless of the local
        # autocrlf setting, so output is deterministic and matches the existing web root.
        $archive = Invoke-Git @('-c', 'core.autocrlf=false', 'archive', '--format=zip', '-o', $zipPath, $commit, $SourceRel)
        if ($archive.Code -ne 0 -or -not (Test-Path -LiteralPath $zipPath)) {
            Write-Host "ERROR: git archive failed for $short." -ForegroundColor Red
            $archive.Output | ForEach-Object { Write-Host "       $_" -ForegroundColor Red }
            exit $ExitGit
        }
        $extractDir = Join-Path $tempRoot 'x'
        try {
            Expand-Archive -LiteralPath $zipPath -DestinationPath $extractDir -Force -ErrorAction Stop
        } catch {
            Write-Host "ERROR: could not extract snapshot archive: $($_.Exception.Message)" -ForegroundColor Red
            exit $ExitGit
        }
        $snapshotRoot = Join-Path $extractDir $SourceRel
        # Cache-busting : estampiller index.html avec le hash court du commit déployé
        # (comme le workflow GitHub Pages) pour que les navigateurs rechargent les JS/CSS.
        $indexPath = Join-Path $snapshotRoot 'index.html'
        if (Test-Path -LiteralPath $indexPath -PathType Leaf) {
            $stamp = $short.Substring(0, [Math]::Min(7, $short.Length))
            $html = [IO.File]::ReadAllText($indexPath)
            $html = [regex]::Replace($html, '\?v=[0-9A-Za-z._-]+', ('?v=' + $stamp))
            [IO.File]::WriteAllText($indexPath, $html)
        }
        $label = "committed snapshot $Ref ($short)"
    }

    if (-not (Test-Path -LiteralPath $snapshotRoot -PathType Container)) {
        Write-Host "ERROR: source directory '$SourceRel' not found in the chosen snapshot." -ForegroundColor Red
        exit $ExitRefused
    }
    Write-Line "Snapshot      : $label"
    Write-Line ('Mode          : ' + $(if ($DryRun) { 'DRY RUN (no writes)' } else { 'sync (non-destructive, hash-compared)' }))
    Write-Line ''

    # ---------------------------------------------------------------- 3. enumerate source files to sync
    $srcFiles = @(Get-ChildItem -LiteralPath $snapshotRoot -Recurse -File -Force -ErrorAction Stop)
    $toSync = [ordered]@{}
    foreach ($f in $srcFiles) {
        $rel = Get-RelativePath -Root $snapshotRoot -FullName $f.FullName
        if (Test-IsExcluded -RelativePath $rel -Name $f.Name) { continue }
        $relKey = $rel -replace '\\', '/'
        $toSync[$relKey] = $f.FullName
    }
    if ($toSync.Count -eq 0) {
        Write-Host 'ERROR: no files to deploy after exclusions (refusing to publish an empty site).' -ForegroundColor Red
        exit $ExitRefused
    }

    # ---------------------------------------------------------------- 4. hash-compare and copy
    $plan = New-Object System.Collections.ArrayList
    foreach ($relKey in $toSync.Keys) {
        $srcFull = $toSync[$relKey]
        $destFull = Join-Path $Target ($relKey -replace '/', '\')
        $action = 'skip'
        if (-not (Test-Path -LiteralPath $destFull -PathType Leaf)) {
            $action = 'new'
        } else {
            $srcHash = Get-Sha256 -Path $srcFull
            $dstHash = Get-Sha256 -Path $destFull
            if ($srcHash -ne $dstHash) { $action = 'update' }
        }
        [void]$plan.Add([pscustomobject]@{ Rel = $relKey; Src = $srcFull; Dest = $destFull; Action = $action })
    }

    $copied = New-Object System.Collections.ArrayList
    $unchanged = 0
    foreach ($item in $plan) {
        if ($item.Action -eq 'skip') { $unchanged++; continue }
        $tag = if ($item.Action -eq 'new') { 'NEW   ' } else { 'UPDATE' }
        if ($DryRun) {
            Write-Line ("  [dry-run] would copy {0} -> {1}" -f $tag, $item.Rel) 'Cyan'
            [void]$copied.Add($item)
            continue
        }
        try {
            $destDir = Split-Path -Parent $item.Dest
            if (-not (Test-Path -LiteralPath $destDir -PathType Container)) {
                New-Item -ItemType Directory -Path $destDir -Force -ErrorAction Stop | Out-Null
            }
            $tmp = Join-Path $destDir ('.deploy-tmp-' + [guid]::NewGuid().ToString('N') + '.part')
            try {
                Copy-Item -LiteralPath $item.Src -Destination $tmp -Force -ErrorAction Stop
                Move-Item -LiteralPath $tmp -Destination $item.Dest -Force -ErrorAction Stop
            } finally {
                if (Test-Path -LiteralPath $tmp) { Remove-Item -LiteralPath $tmp -Force -ErrorAction SilentlyContinue }
            }
            Write-Line ("  copied  {0}  {1}" -f $tag, $item.Rel) 'Green'
            [void]$copied.Add($item)
        } catch {
            Write-Host ("ERROR: failed to copy '{0}': {1}" -f $item.Rel, $_.Exception.Message) -ForegroundColor Red
            $exitCode = $ExitSync
        }
    }
    if ($exitCode -ne $ExitOk) { exit $exitCode }

    # ---------------------------------------------------------------- 5. report extras left untouched
    $extras = New-Object System.Collections.ArrayList
    $destFiles = @(Get-ChildItem -LiteralPath $Target -Recurse -File -Force -ErrorAction SilentlyContinue)
    foreach ($df in $destFiles) {
        $rel = Get-RelativePath -Root $Target -FullName $df.FullName
        $relKey = $rel -replace '\\', '/'
        if ($df.Name -like '.deploy-tmp-*' -or $df.Name -like '.deploy-nas-probe-*') { continue }
        if (-not $toSync.Contains($relKey)) { [void]$extras.Add($relKey) }
    }

    # ---------------------------------------------------------------- 6. summary
    Write-Line ''
    if ($DryRun) {
        Write-Line ("DRY RUN complete: {0} file(s) would be copied, {1} already up to date." -f $copied.Count, $unchanged) 'Cyan'
    } else {
        Write-Line ("Deploy complete: {0} file(s) copied, {1} already up to date, {2} total in sync." -f $copied.Count, $unchanged, $toSync.Count) 'Green'
    }
    if ($extras.Count -gt 0) {
        Write-Line ("WARNING: {0} extra file(s) exist in target but not in source (left untouched, NOT deleted):" -f $extras.Count) 'Yellow'
        $extras | Sort-Object | ForEach-Object { Write-Line "  extra: $_" 'Yellow' }
    }
    Write-Line "Snapshot deployed: $label" 'Gray'
    exit $ExitOk
} catch {
    Write-Host "ERROR: unexpected failure: $($_.Exception.Message)" -ForegroundColor Red
    exit $ExitError
} finally {
    if ($tempRoot -and (Test-Path -LiteralPath $tempRoot)) {
        try { Remove-Item -LiteralPath $tempRoot -Recurse -Force -ErrorAction SilentlyContinue } catch { }
    }
}
