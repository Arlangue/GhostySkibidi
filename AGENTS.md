# AGENTS.md — Ghost Mansion

Guide for AI agents and developers working in this repository.

## Project overview

- **Ghost Mansion** is a browser hide-and-seek game inspired by *Luigi's Ghost Mansion* (Nintendo Land): 1 host **Fantôme Or** (invisible to trackers) vs 1–4 tracker guests with flashlights.
- **Stack:** static vanilla HTML/CSS/Canvas 2D + classic JavaScript. No framework, no modules, no bundler, no `package.json`, no `node_modules`, no build step.
- **Multiplayer:** PeerJS (WebRTC data channels, public signalling server loaded from unpkg in `index.html`). The room code is the host's PeerJS id (`GM` + 5 chars).
- **Authority:** the host runs the authoritative simulation (`sim.js`). Guests send input and render snapshots/events received from the host.
- **Assets:** all art is drawn procedurally on canvas; sounds are synthesized with WebAudio; fonts come from Google Fonts (`Creepster`, `Nunito`).

## Repo layout

```
.
├── .gitignore              # node_modules, logs, temp, env, IDE junk
├── ghost-mansion.zip       # legacy snapshot archive (do not edit)
├── ghost-mansion/          # the actual game (served as web root)
│   ├── index.html          # UI markup (lobby, HUD, overlays) + script load order
│   ├── style.css           # all layout/styling (lobby, HUD, overlays, meters)
│   ├── config.js           # constants, shared global state, DOM refs, helpers, audio
│   ├── net.js              # PeerJS host/guest connection, message handlers, room lifecycle
│   ├── sim.js              # host-authoritative simulation, events, snapshots, match start/end
│   ├── render.js           # canvas drawing, resize/DPR scaling, interpolation, effects
│   ├── input.js            # input bindings, local player movement, game loop, HUD, overlays, init()
│   ├── serve.js            # tiny static HTTP server for local testing (Node core only)
│   └── game.js             # unused stub (legacy; replaced by the files above, not loaded)
└── AGENTS.md
```

### Script architecture

- Scripts are **classic globals**, loaded in this order at the bottom of `index.html`:
  `config.js` → `net.js` → `sim.js` → `render.js` → `input.js`.
- There is no `DOMContentLoaded` wrapper: scripts run after the markup, and `input.js` calls `init()` at the end.
- **`config.js`**: tuning constants (`WORLD_W/H`, `WALL`, `MOVE_SPEED`, `MATCH_TIME`, `GHOST_HP`, `TRACKER_DPS`, battery/dash/vortex/sidestep values, `NETWORK_MS`, `MAX_TRACKERS`), `CHAR_ORDER`/`CHARACTERS`, mutable global state (`phase`, `players`, `conns`, `ghostId`, `ghostHealth`, `timeLeft`, `pressed`, `mouse`, etc.), cached DOM refs (`$`), math helpers (`clamp`, `dist`, `lerp`, `inCone`), `generateCode`, toasts, and WebAudio `beep`/`sfx*`.
- **`net.js`**: `createRoom`/`spawnHost`/`retryCreate` (host), `joinRoom` (guest), `hostAttachConn`, `broadcastToAll`, `handleGuestData`, `handleHostData`, `makeTracker`, `addSelfPlayer`, `enterGame`, `backToLobby`. Message types: `hello`, `welcome`, `full`, `world`, `input`, `vortex`, `faint`, `revive`, `gameover`, `leave`, `rematchRequest`.
- **`sim.js`**: `hostSimulate(dt)` (light damage, battery drain/recharge, revives, proximity, win conditions), `fireVortex`, `faintTracker`/`reviveTracker`, `endMatch`/`onGameOver`, `worldSnapshot`/`applyWorld`, `startMatch`.
- **`render.js`**: `resize()` (canvas DPR + world→screen `scale`/`offX`/`offY`), `drawMansion`, `drawTracker`, `drawGhostEntity`, vortex rings, proximity vignette, popups, `interpolate(dt)`, `render(dt)`. The ghost world is fixed `WORLD_W × WORLD_H` (960×600) letterboxed into the canvas.
- **`input.js`**: `bindInput` (keyboard by `e.code` so WASD works on QWERTY and AZERTY; mouse; touch), `updateGhost`/`updateTracker`, `sendInput`, `loop(now)` (`requestAnimationFrame`; host simulates + broadcasts `world` every `NETWORK_MS`, guests send `input`), `updateHUD`, player list, overlays, controls hint, `init()`.
- **`serve.js`**: Node static file server, no dependencies.

> Some features are actively in progress and files may change: role swap, larger map with obstacles/decor, multiple data-driven maps, golden batteries, light flashes, ghost HP tuning, Mega Cooking pickup, songs/audio, deploy script. Re-read files before editing and treat the description above as the stable baseline, not an exhaustive spec.

## Running locally

```powershell
cd ghost-mansion
node serve.js            # http://localhost:8123
node serve.js 9000       # optional custom port
```

- Open the URL in a browser; use one tab/window to create a room (host = ghost), others to join with the code. Online play needs internet access (unpkg PeerJS + public PeerJS broker).
- **Syntax check** every JS file touched:
  ```powershell
  node --check ghost-mansion/config.js   # repeat per file
  ```
- **Manual/automated browser verification:** there is no test suite yet. If available, drive a Chromium browser (Brave) headlessly via CDP, or test manually with two browser windows. Playwright/Puppeteer are not installed by default; do not add dependencies unless asked.
- Stop any server/browser process you start; do not leave background processes running.

## Conventions & gotchas

- **UI text and comments are in French.** Keep new user-facing strings and comments consistent with that.
- **Classic scripts only**: no `import`/`export`, no build step. New top-level names are globals shared across files — avoid name collisions and rely on load order.
- **Keep gameplay balance values in `config.js`** (speeds, cooldowns, HP, battery, timers) rather than hardcoding them in sim/render/input.
- **Host-authoritative networking**: the host owns the truth. Guests apply snapshots/events; don't move authoritative logic into guest code. New player actions should go through network messages handled by the host.
- **Canvas coordinates**: world space is `WORLD_W × WORLD_H`; mouse positions are converted with `offX/offY/scale`. Rendering uses interpolated `rx/ry`; simulation uses `x/y`.
- **Re-read files before every edit** when other workers may be editing the same repo; do not overwrite concurrent changes.
- **Scope discipline**: do not edit unrelated files; do not modify `ghost-mansion.zip`; keep `game.js` stub untouched unless explicitly removing it.
- **Formatting**: `core.autocrlf=true` on this machine; let git normalize line endings.

## Git workflow

- Repo root is a git repository; default branch is `main`.
- Commit messages: short imperative/descriptive summaries, e.g.
  - `feat: add data-driven map definitions`
  - `fix: clear stale close timer when guest leaves`
  - `chore: add deploy script for NasNas`
- **Parallel isolation:** for concurrent work use worktrees from the repo root:
  ```powershell
  git worktree add ..\jeuw-wt-<task> -b <branch>
  ```
  Work in the worktree, commit, then merge/clean up (`git worktree remove`).
- **Deployment:** target is `\\NasNas\web\ghost-mansion` via a deploy script at repo root (`deploy-nas.ps1` if present; check root before deploying). Only push validated snapshots (syntax-checked, manually/headlessly tested) — never deploy mid-edit or unverified work.

## Known issues / audit notes

- Guest `input` messages are not validated host-side (positions, aim, speed, teleports trusted) — guest input is effectively client-authoritative for tracker position.
- Guest self-position is overwritten by the host snapshot / spawn override for trackers; watch for conflicts between local prediction and host position.
- Stale close timer and peer leak: connection `close` handlers call `setTimeout(backToLobby, …)` / may not destroy the old `Peer`, risking double transitions or lingering peers.
- `serve.js` URI/path handling is naive (`decodeURIComponent` on raw URL, `startsWith(root)` prefix check, no traversal/400 hardening).
- Hidden ghost lerps toward the origin (`ghostX/ghostY` become `0,0` when invisible) — ghost `ghostRX/ghostRY` interpolation can slide toward `(0,0)` and leak/reveal position.
- Single hardcoded map: `drawMansion()` and the boundary clamps in `input.js`/`sim.js` assume one fixed 960×600 room; being refactored to data-driven multi-map + obstacles/decor.
- These are known and may already be addressed by in-progress work — verify current code before "fixing" again.

## Multi-agent guidance

- **Coordinator:** decompose the task into disjoint file ownership, assign one owner per file, integrate and verify at the end.
- **Workers:** touch only your assigned files; re-read the file immediately before editing (others may have changed it); preserve unrelated edits.
- **Report:** list files touched, what changed, verification performed (`node --check`, browser/manual checks), and any follow-ups or known issues left.
