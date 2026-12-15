/* ============================================================
   NET — multijoueur via PeerJS (WebRTC) + code de partie
   ============================================================ */
"use strict";

function makePeer(id) { return new Peer(id, { debug: 0 }); }

function resetLobbyButtons() {
  if (!running) { createBtn.disabled = false; joinBtn.disabled = false; }
}

function onPeerError(err) {
  console.error("PeerJS:", err);
  const type = err && err.type;
  if (type === "unavailable-id" && isHost) { retryCreate(); return; }
  if (type === "peer-unavailable") { setStatus("Partie introuvable. Vérifie le code.", "error"); resetLobbyButtons(); return; }
  if (type === "network" || type === "server-error" || type === "socket-error" || type === "socket-closed" || type === "disconnected") {
    setStatus("Serveur de connexion injoignable. Réessaie.", "error"); resetLobbyButtons(); return;
  }
  setStatus("Erreur réseau : " + (type || (err && err.message) || "?"), "error");
  resetLobbyButtons();
}

/* ----- Hôte (le Fantôme) ----- */
let createAttempts = 0;
function createRoom() {
  if (typeof Peer === "undefined") { setStatus("PeerJS n'a pas pu charger (vérifie ta connexion).", "error"); return; }
  myName = (nameInput.value.trim() || "Luigi").slice(0, 14);
  isHost = true; createAttempts = 0;
  setStatus("Création de la partie…");
  createBtn.disabled = true; joinBtn.disabled = true;
  spawnHost();
}
function retryCreate() {
  if (createAttempts++ > 5) { setStatus("Impossible de créer la partie. Réessaie.", "error"); resetLobbyButtons(); return; }
  if (peer) { try { peer.destroy(); } catch (e) {} peer = null; }
  spawnHost();
}
function spawnHost() {
  peer = makePeer(generateCode());
  peer.on("open", (id) => {
    myId = id; hostId = id; ghostId = id; ghostName = myName;
    addSelfPlayer("ghost", null);
    phase = "room";
    enterGame(id);
  });
  peer.on("connection", (c) => hostAttachConn(c));
  peer.on("error", onPeerError);
}

function hostAttachConn(c) {
  conns[c.peer] = c;
  c.on("data", (d) => handleGuestData(c, d));
  c.on("close", () => {
    delete conns[c.peer];
    if (players[c.peer]) { broadcastToAll({ type: "leave", id: c.peer }); delete players[c.peer]; }
  });
  c.on("error", () => {});
}

function broadcastToAll(msg) {
  for (const id in conns) { try { conns[id].send(msg); } catch (e) {} }
}

function handleGuestData(c, d) {
  if (!d || typeof d !== "object") return;
  if (d.type === "hello") {
    const trackers = Object.values(players).filter((p) => p.role === "tracker");
    if (trackers.length >= MAX_TRACKERS) { c.send({ type: "full" }); return; }
    const character = CHAR_ORDER[trackers.length];
    const n = (d.name || "Invité").toString().slice(0, 14);
    const x = rand(WALL + 60, WORLD_W - WALL - 60), y = rand(WALL + 60, WORLD_H - WALL - 60);
    players[c.peer] = makeTracker(c.peer, n, character, x, y);
    c.send({ type: "welcome", youId: c.peer, role: "tracker", character, phase, ghostName });
    c.send({ type: "world", ...worldSnapshot() });
    sfxJoin();
  } else if (d.type === "input") {
    const p = players[c.peer];
    if (p && p.role === "tracker") {
      if (!p.fainted) { p.x = d.x; p.y = d.y; p.aim = d.aim; }
      p.shining = !!d.shine;
    }
  } else if (d.type === "rematchRequest") {
    if (isHost && phase === "over") startMatch();
  }
}

/* ----- Invité (les Traqueurs) ----- */
function joinRoom() {
  if (typeof Peer === "undefined") { setStatus("PeerJS n'a pas pu charger (vérifie ta connexion).", "error"); return; }
  myName = (nameInput.value.trim() || "Invité").slice(0, 14);
  const code = codeInput.value.trim().toUpperCase();
  if (!code) { setStatus("Entre le code de la partie.", "error"); return; }
  isHost = false; hostId = code;
  createBtn.disabled = true; joinBtn.disabled = true;
  setStatus("Connexion à la partie…");
  peer = makePeer(null);
  peer.on("open", (id) => {
    myId = id;
    conn = peer.connect(hostId, { reliable: true });
    conn.on("open", () => conn.send({ type: "hello", name: myName }));
    conn.on("data", (d) => handleHostData(d));
    conn.on("close", () => { showToast("Connexion perdue avec l'hôte."); setTimeout(backToLobby, 1200); });
    conn.on("error", () => {});
  });
  peer.on("error", onPeerError);
}

function handleHostData(d) {
  if (!d || typeof d !== "object") return;
  if (d.type === "welcome") {
    myId = d.youId;
    addSelfPlayer(d.role, d.character);
    ghostName = d.ghostName || "";
    phase = d.phase || "room";
    enterGame(hostId);
  } else if (d.type === "full") {
    showToast("Partie complète (4 Traqueurs max).");
    backToLobby();
  } else if (d.type === "world") {
    applyWorld(d);
  } else if (d.type === "vortex") {
    onVortexEvent(d);
  } else if (d.type === "faint") {
    onFaintEvent(d);
  } else if (d.type === "revive") {
    onReviveEvent(d);
  } else if (d.type === "gameover") {
    onGameOver(d.winner, d.reason);
  } else if (d.type === "leave") {
    delete players[d.id];
  }
}

/* ----- Création / entrée / sortie ----- */
function makeTracker(id, name, character, x, y) {
  return {
    id, name, role: "tracker", character, color: CHARACTERS[character].color,
    x, y, rx: x, ry: y, aim: 0, shining: false,
    battery: BATTERY_MAX, fainted: false, reviveProgress: 0,
    sidestepT: 0, sidestepCd: 0, sidestepDir: 0,
    ghostDist: 9999, isSelf: false,
  };
}

function addSelfPlayer(role, character) {
  const color = role === "ghost" ? GHOST_COLOR : (CHARACTERS[character] ? CHARACTERS[character].color : "#46e07a");
  players[myId] = {
    id: myId, name: myName, role, character: character || null, color,
    x: WORLD_W / 2, y: WORLD_H / 2, rx: WORLD_W / 2, ry: WORLD_H / 2,
    aim: 0, shining: false,
    battery: BATTERY_MAX, fainted: false, reviveProgress: 0,
    sidestepT: 0, sidestepCd: 0, sidestepDir: 0, ghostDist: 9999,
    dashT: 0, dashCd: 0, dashDir: 0, charging: false, charge: 0, vortexCd: 0,
    isSelf: true,
  };
}

function enterGame(code) {
  lobby.classList.add("hidden");
  game.classList.remove("hidden");
  roomCodeVal.textContent = code;
  running = true;
  resize();
  audio();
  lastTime = performance.now();
  updateOverlays();
  requestAnimationFrame(loop);
}

function backToLobby() {
  running = false;
  game.classList.add("hidden");
  lobby.classList.remove("hidden");
  createBtn.disabled = false; joinBtn.disabled = false;
  setStatus("");
  if (peer) { try { peer.destroy(); } catch (e) {} peer = null; }
  conn = null;
  for (const k in conns) delete conns[k];
  for (const k in players) delete players[k];
  vortexRings.length = 0; popups.length = 0;
  phase = "menu"; ghostId = null;
}