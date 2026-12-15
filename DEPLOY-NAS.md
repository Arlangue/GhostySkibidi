# Publishing Ghost Mansion to the NAS

Target: `\\NasNas\web\ghost-mansion` (dedicated static web root, not a git repo).

## When to deploy

Only **after a wave has been validated and committed** on `main`. The script
publishes the committed snapshot of `ghost-mansion/` at `HEAD` (via
`git archive`), never uncommitted working-tree edits, so it is safe to run
while other workers are still editing.

## Exact command

From any directory:

```powershell
powershell -NoProfile -ExecutionPolicy Bypass -File C:\Users\Viiv\Documents\Projets\jeuw\deploy-nas.ps1
```

or via the wrapper (also works from cmd.exe):

```bat
C:\Users\Viiv\Documents\Projets\jeuw\deploy-nas.cmd
```

Useful options:

| Option | Effect |
| --- | --- |
| `-DryRun` | Show what would be copied; writes nothing. |
| `-Ref <commit>` | Deploy a specific commit instead of `HEAD`. |
| `-FromWorkingTree` | Deploy the working tree instead of a snapshot; refused unless `ghost-mansion/` is clean. |
| `-Target <path>` | Override destination (default `\\NasNas\web\ghost-mansion`). |

## What it does

- Fails loudly (exit 2) if the share is unreachable, or exit 3 if not writable.
- Syncs `index.html`, `style.css`, all JS files and any assets/subfolders.
- Excludes `serve.js` (local dev server), `*.zip`, dotfiles, temp/backup/OS junk,
  `.git`, `node_modules`, etc.
- Compares SHA-256 of every file: copies only new/changed files, atomically
  (temp file + rename), and reports each one. Idempotent: a second run copies
  nothing.
- Non-destructive: files in the target that are not in the source are reported
  as warnings and left untouched (no `/MIR`, no deletes).

## Exit codes

`0` ok, `1` unexpected, `2` target unreachable, `3` target not writable,
`4` git/snapshot error, `5` copy error, `6` refused (dirty tree / bad source).
