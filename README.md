# Ghost Mansion — GhostySkibidi

A browser hide-and-seek party game inspired by *Luigi's Ghost Mansion* (Nintendo Land): **one invisible Golden Ghost** hunts **1–4 flashlight-wielding Trackers** through a haunted mansion. Built with vanilla HTML, Canvas 2D and classic JavaScript — no framework, no build step, no dependencies.

**Play online:** https://arlangue.github.io/GhostySkibidi/

## Features

- **1 vs 1–4 online multiplayer** over WebRTC (PeerJS), host-authoritative simulation, shareable 5-character room code.
- **The Golden Ghost** moves unseen on the Trackers' screens, can **dash** (briefly visible) and charge a **vortex** attack. Trackers now take **3 vortex hits** to be knocked out.
- **Trackers** sweep the mansion with a flashlight that reveals and damages the ghost, at the cost of battery. Downed Trackers can be revived by a teammate's light.
- **Role swap** — any player can offer to trade Ghost ↔ Tracker with another player (both must agree); if the guest Ghost leaves, the host takes over the role.
- **Bigger, furnished mansion** — 1600×1000 world with collidable obstacles (shelves, tables, pillars, crates, sofas, fireplaces, statues) and richer procedural decor.
- **Golden batteries** — timed pickups that refill the flashlight to 100 % and prevent drain for 8 seconds.
- **Light flashes** — periodic lightning briefly reveals the ghost's position to Trackers without dealing damage.
- **Mega Cooking** — a hidden feast easter egg granting +30 % speed and faster abilities for 12 seconds.
- **Adaptive procedural soundtrack & SFX** — fully synthesized with WebAudio (`audio.js`): tension layers driven by proximity, HP, time left and finale, plus original sound effects. Mute button and audio unlock on first interaction.
- **Visual juice pass** — particles, screen shake, hit flashes, pickup bursts, ghost trails, fog, lightning and reduced-motion support (toggleable in-game with the `FX` button).
- **Data-driven maps (in progress)** — the map definition system (`MAP_DEFS`, spawns, obstacles, decor, `setActiveMap`) and extra map designs are on the way; the current build ships with the single "Manoir Hanté" map.
- **Remote-control friendly tips** — game UI and in-game text are in French.

## How to play

1. Open the game (locally: http://localhost:8123 — see below).
2. One player clicks **Créer une partie**: they host the room and start as the **Fantôme Or**.
3. Other players enter the **room code** shown in the HUD and click **Rejoindre** — they join as Trackers.
4. The host clicks **Lancer la partie**. Up to 4 Trackers can join.
5. **Trackers win** by draining the ghost's health before the 5-minute timer ends. **The Ghost wins** by knocking out every Tracker or surviving until time runs out.

To test alone on one machine, open two browser windows/tabs (normal + private window works best) and join your own room code. Online play requires internet access for the public PeerJS signalling server (`unpkg.com` + PeerJS cloud broker).

### Controls

Movement uses physical key codes, so **WASD on QWERTY and ZQSD on AZERTY both work** (arrow keys work too).

| Action | Fantôme Or (Ghost) | Traqueur (Tracker) |
| --- | --- | --- |
| Move | `WASD` / `ZQSD` / arrows | `WASD` / `ZQSD` / arrows |
| Aim | Mouse | Mouse |
| Primary | `Space` — dash (briefly visible) | Left click / `Space` — shine flashlight (also revives downed teammates) |
| Secondary | `E` or right click (hold) — charge vortex, fires when full or on release | `Shift` — sidestep dodge |
| Role | **Changer de rôle** button — offer a role swap | **Changer de rôle** button — offer a role swap |
| Extras | Collect **Mega Cooking** | Collect **golden batteries** and **Mega Cooking** |

## Run locally

No install, no build, no `package.json`. You only need [Node.js](https://nodejs.org/) for the tiny static file server:

```powershell
cd ghost-mansion
node serve.js            # http://localhost:8123
node serve.js 9000       # optional custom port
```

Any static file server works too (the site is the contents of `ghost-mansion/`). A syntax check of every script is quick:

```powershell
node --check ghost-mansion/audio.js
node --check ghost-mansion/config.js
node --check ghost-mansion/net.js
node --check ghost-mansion/sim.js
node --check ghost-mansion/render.js
node --check ghost-mansion/input.js
```

## Project structure

```
.
├── README.md
├── AGENTS.md                 # guide for AI agents / contributors
├── DEPLOY-NAS.md             # NAS deployment notes
├── deploy-nas.ps1 / .cmd     # publish committed snapshot to the NAS
├── .github/workflows/pages.yml  # GitHub Pages deployment
├── ghost-mansion/            # the game (served as web root)
│   ├── index.html            # UI markup (lobby, HUD, overlays) + script order
│   ├── style.css             # all layout and styling
│   ├── audio.js              # procedural WebAudio soundtrack + SFX (window.GMAudio)
│   ├── config.js             # constants, map/obstacle data, state, DOM refs, helpers
│   ├── net.js                # PeerJS host/guest connection, messages, room lifecycle
│   ├── sim.js                # host-authoritative simulation, events, snapshots, role swap
│   ├── render.js             # Canvas rendering, DPR scaling, interpolation, FX/juice
│   ├── input.js              # input bindings, local movement, game loop, HUD, overlays
│   ├── serve.js              # zero-dependency static HTTP server for local testing
│   └── game.js               # legacy stub (unused, not loaded)
└── ghost-mansion.zip         # legacy snapshot archive (unused)
```

### Architecture in one minute

- **Classic scripts, shared globals**, loaded in order in `index.html`:
  `audio.js` → `config.js` → `net.js` → `sim.js` → `render.js` → `input.js`.
- **Host-authoritative networking:** the host runs `hostSimulate(dt)` and broadcasts `world` snapshots every `NETWORK_MS` (33 ms) plus events (`vortex`, `hit`, `faint`, `revive`, `golden`, `mega`, `lightning`, `roles`, `gameover`…). Guests send `input` messages and render interpolated snapshots.
- **World & maps:** the world is a fixed `WORLD_W × WORLD_H` area (currently 1600×1000) letterboxed into the canvas. `MAP_DEFS` and `setActiveMap(id)` in `config.js` define the active map's size, walls, obstacles, spawn points and decor.
- **Audio & FX:** `audio.js` exposes `window.GMAudio` (adaptive music state + SFX); `render.js` owns the visual effects layer.

## Tech stack

- HTML5, CSS3, Canvas 2D — no framework, no bundler, no modules
- Vanilla JavaScript (classic scripts, ES2020 features)
- [PeerJS 1.5.4](https://peerjs.com/) (loaded from unpkg) for WebRTC data channels and signalling
- WebAudio API for all music and sound effects (zero audio assets)
- Procedural canvas art (zero image assets); Google Fonts `Creepster` and `Nunito`
- Node.js core-only static server for local development

## Deployment

- **GitHub Pages (automatic):** every push to `main` (or manual `workflow_dispatch`) runs `.github/workflows/pages.yml`, which uploads `ghost-mansion/` as the Pages artifact and deploys it. Live at https://arlangue.github.io/GhostySkibidi/.
- **NAS (manual):** after validating and committing on `main`, run
  `powershell -NoProfile -ExecutionPolicy Bypass -File deploy-nas.ps1`
  to sync the committed snapshot of `ghost-mansion/` to `\\NasNas\web\ghost-mansion`. See [DEPLOY-NAS.md](DEPLOY-NAS.md).
