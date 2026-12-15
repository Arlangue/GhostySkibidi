/* ============================================================
   NET — multijoueur via PeerJS (WebRTC) + code de partie
   ============================================================ */
"use strict";

function makePeer(id) { return new Peer(id, { debug: 0 }); }

/* ----- Accès défensifs aux globals carte (config.js) ----- */
// Toute lecture de MAP_RANDOM_ID / ACTIVE_MAP passe par ces helpers : si config.js change de
// forme, on dégrade proprement au lieu de lever une ReferenceError au chargement du réseau.
function netRandomMapId() {
  return (typeof MAP_RANDOM_ID !== "undefined" && MAP_RANDOM_ID) ? String(MAP_RANDOM_ID) : null;
}
function netDefaultMapId() {
  return (typeof DEFAULT_MAP_ID !== "undefined" && DEFAULT_MAP_ID) ? String(DEFAULT_MAP_ID) : null;
}
function netActiveMapId() {
  try {
    if (typeof ACTIVE_MAP !== "undefined" && ACTIVE_MAP && ACTIVE_MAP.id) return String(ACTIVE_MAP.id);
  } catch (e) {}
  return null;
}
// Sélection brute de l'hôte : sentinelle « aléatoire » comprise (c'est elle que l'invité doit afficher).
function netSelectedMapId() {
  try {
    if (typeof getSelectedMapId === "function") {
      const s = getSelectedMapId();
      if (s) return String(s);
    }
  } catch (e) {}
  try {
    if (typeof selectedMapId !== "undefined" && selectedMapId) return String(selectedMapId);
  } catch (e) {}
  return netRandomMapId() || netDefaultMapId() || "";
}
/* Carte du salon : on conserve la carte DÉJÀ prévisualisée, sans jamais re-tirer une sélection
   « aléatoire » (le tirage n'a lieu qu'au lancement d'une manche, cf. startMatch dans sim.js).
   Avec une sélection concrète, on (ré)applique simplement cette carte. */
function keepLobbyMap() {
  const sel = netSelectedMapId();
  const rand = netRandomMapId();
  const refreshMapUI = () => { if (typeof syncMapUI === "function") { try { syncMapUI(); } catch (e) {} } };
  if (rand && sel === rand) {               // aléatoire : ACTIVE_MAP reste la carte du lobby, sans re-tirage
    refreshMapUI();
    return;
  }
  if (!sel) return;                         // aucune sélection exploitable : on ne touche à rien
  if (typeof setActiveMap === "function") {
    try {
      if (setActiveMap(sel) === false) {
        const def = netDefaultMapId();
        if (def) setActiveMap(def);
      }
    } catch (e) {}
  }
  refreshMapUI();
}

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

/* ----- Hôte (le Fantôme au départ — peut échanger son rôle ensuite) ----- */
let createAttempts = 0;
function createRoom() {
  if (typeof Peer === "undefined") { setStatus("PeerJS n'a pas pu charger (vérifie ta connexion).", "error"); return; }
  myName = (nameInput.value.trim() || "Joueur").slice(0, 14);
  isHost = true; createAttempts = 0;
  // La carte prévisualisée dans le lobby devient celle de la salle. On ne re-tire JAMAIS une
  // sélection « aléatoire » ici (le tirage a lieu au lancement d'une manche, cf. startMatch).
  keepLobbyMap();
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
    // Idem création : la carte du salon est conservée telle quelle (aucun re-tirage aléatoire).
    keepLobbyMap();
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
    if (players[c.peer]) handleGuestLeave(c.peer);
  });
  c.on("error", () => {});
}

function broadcastToAll(msg) {
  for (const id in conns) { try { conns[id].send(msg); } catch (e) {} }
}

/* Un invité quitte la partie (déconnexion). S'il était le Fantôme, l'hôte reprend le rôle. */
function handleGuestLeave(id) {
  const wasGhost = id === ghostId;
  delete players[id];
  broadcastToAll({ type: "leave", id });
  if (pendingSwapOffer && pendingSwapOffer.fromId === id) { pendingSwapOffer = null; updateSwapOfferUI(); }
  if (wasGhost && players[myId] && players[myId].role !== "ghost") {
    const hostP = players[myId];
    hostP.role = "ghost"; hostP.character = null; hostP.color = GHOST_COLOR;
    hostP.shining = false; hostP.fainted = false; hostP.goldT = 0;
    resetGhostState(hostP);
    const gs = getGhostSpawn();
    hostP.x = gs.x; hostP.y = gs.y; hostP.rx = gs.x; hostP.ry = gs.y;
    ghostId = myId; ghostName = hostP.name;
    revealedT = 0; lightFlashReveal = 0; flashBeaconT = 0; ghostCharging = false; ghostMega = false;
    for (const p of Object.values(players)) {
      if (p.role === "tracker") p.ghostDist = dist(p.x, p.y, hostP.x, hostP.y);
    }
    posEpoch++;
    broadcastToAll(rolesSnapshot());
    broadcastToAll({ type: "world", ...worldSnapshot() });
    showToast("Le fantôme a quitté la partie — tu prends le rôle du Fantôme Or !");
  }
}

function handleGuestData(c, d) {
  if (!d || typeof d !== "object") return;
  const p = players[c.peer];
  if (d.type === "hello") {
    const trackers = Object.values(players).filter((x) => x.role === "tracker");
    if (trackers.length >= MAX_TRACKERS) { c.send({ type: "full" }); return; }
    const used = new Set(trackers.map((x) => x.character));
    const character = CHAR_ORDER.find((ch) => !used.has(ch)) || CHAR_ORDER[0];
    const n = (d.name || "Invité").toString().slice(0, 14);
    const sp = findRandomFreeSpot(140) || getTrackerSpawn(trackers.length, trackers.length + 1);
    players[c.peer] = makeTracker(c.peer, n, character, sp.x, sp.y);
    // `mapId` = carte concrète ; `selected` = choix brut de l'hôte (sentinelle « aléatoire » comprise)
    // pour que l'invité affiche le même libellé que l'hôte. Les deux champs sont omis si config.js
    // n'expose pas de carte (aucune valeur nulle envoyée, l'invité garde sa carte).
    const welcome = { type: "welcome", youId: c.peer, role: "tracker", character, phase, ghostName, ghostId };
    const welcomeMapId = netActiveMapId();
    if (welcomeMapId) { welcome.selected = netSelectedMapId(); welcome.mapId = welcomeMapId; }
    c.send(welcome);
    c.send({ type: "world", ...worldSnapshot() });
    sfxJoin();
  } else if (d.type === "input") {
    if (!p || phase !== "playing") return;
    const nx = Number(d.x), ny = Number(d.y);
    if (p.role === "tracker") {
      if (!p.fainted && Number.isFinite(nx) && Number.isFinite(ny)) {
        const pos = { x: nx, y: ny };
        resolveObstacles(pos, PLAYER_RADIUS);
        p.x = pos.x; p.y = pos.y;
        if (Number.isFinite(Number(d.aim))) p.aim = Number(d.aim);
      }
      p.shining = !!d.shine;
    } else if (p.role === "ghost") {
      // Un invité devenu Fantôme envoie sa position, son dash et sa charge de vortex
      // (il traverse les murs intérieurs, comme le Fantôme hébergé par l'hôte).
      if (Number.isFinite(nx) && Number.isFinite(ny)) {
        const pos = { x: nx, y: ny };
        resolveObstacles(pos, PLAYER_RADIUS, true);
        p.x = pos.x; p.y = pos.y;
        if (Number.isFinite(Number(d.aim))) p.aim = Number(d.aim);
      }
      p.dashT = Math.max(0, Number(d.dashT) || 0);
      p.dashDir = Number(d.dashDir) || 0;
      p.charging = !!d.charging;
      p.charge = clamp(Number(d.charge) || 0, 0, 1);
      p.megaT = Math.max(0, Number(d.megaT) || 0);
      p.slowT = Math.max(0, Number(d.slowT) || 0);
    }
  } else if (d.type === "vortexFire") {
    if (p && p.role === "ghost" && phase === "playing") fireVortex(p);
  } else if (d.type === "swapRequest") {
    const tgt = players[d.targetId];
    if (p && tgt && p !== tgt && p.role !== tgt.role) {
      if (tgt.id === myId) {
        pendingSwapOffer = { fromId: p.id, fromName: p.name };
        updateSwapOfferUI();
        beep(660, 0.12, "sine", 0.08, 880);
      } else if (conns[tgt.id]) {
        try { conns[tgt.id].send({ type: "swapOffer", fromId: p.id, fromName: p.name }); } catch (e) {}
      }
    }
  } else if (d.type === "swapRespond") {
    const req = players[d.fromId], responder = p;
    if (req && responder && req !== responder && req.role !== responder.role) {
      if (d.accept) {
        performRoleSwap(req.id, responder.id);
      } else if (req.id === myId) {
        showToast("❌ " + responder.name + " a refusé l'échange de rôle.");
      } else if (conns[req.id]) {
        try { conns[req.id].send({ type: "swapResult", accept: false, byName: responder.name }); } catch (e) {}
      }
    }
  } else if (d.type === "rematchRequest") {
    if (isHost && phase === "over") startMatch();
  }
}

/* ----- Invité (Traqueur au départ, peut devenir Fantôme par échange) ----- */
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
    // La carte de l'hôte fait foi : l'appliquer avant de créer le joueur local (spawns/obstacles).
    // `selected` véhicule le choix brut (sentinelle « aléatoire ») ; un ancien hôte qui n'envoie
    // que `mapId` reste accepté (carte concrète).
    if (typeof applyMapFromHost === "function" && (d.selected != null || d.mapId != null)) {
      const sel = (d.selected != null) ? d.selected : d.mapId;
      try { applyMapFromHost({ selected: sel, mapId: d.mapId }); } catch (e) {}
    }
    myId = d.youId;
    addSelfPlayer(d.role, d.character);
    ghostName = d.ghostName || "";
    if (d.ghostId) ghostId = d.ghostId;
    phase = d.phase || "room";
    enterGame(hostId);
  } else if (d.type === "map") {
    // accepte { selected, mapId } (nouveau, sentinelle comprise) et { mapId } seul (ancien protocole)
    if (typeof applyMapFromHost === "function" && (d.selected != null || d.mapId != null)) {
      try { applyMapFromHost(d); } catch (e) {}
    }
  } else if (d.type === "full") {
    showToast("Partie complète (4 Traqueurs max).");
    backToLobby();
  } else if (d.type === "world") {
    applyWorld(d);
  } else if (d.type === "roles") {
    applyRoles(d);
  } else if (d.type === "portals") {
    if (Array.isArray(d.portals)) activePortals = d.portals.map((p) => ({ x: p.x, y: p.y }));
    onPortalsRelocatedEvent(activePortals, true);
  } else if (d.type === "lamps") {
    if (Array.isArray(d.lamps)) activeLamps = d.lamps.map((p) => ({ x: p.x, y: p.y }));
    onLampsRelocatedEvent(activeLamps, true);
  } else if (d.type === "vortex") {
    onVortexEvent(d);
  } else if (d.type === "faint") {
    onFaintEvent(d);
  } else if (d.type === "revive") {
    onReviveEvent(d);
  } else if (d.type === "hit") {
    onHitEvent(d);
  } else if (d.type === "lightning") {
    onLightFlashEvent();
  } else if (d.type === "golden") {
    if (d.kind === "pickup") onGoldenPickupEvent(d); else onGoldenSpawnEvent(d);
  } else if (d.type === "mega") {
    if (d.kind === "pickup") onMegaPickupEvent(d); else onMegaSpawnEvent(d);
  } else if (d.type === "heal") {
    if (d.kind === "pickup") onGhostHealPickupEvent(d);
  } else if (d.type === "swapOffer") {
    pendingSwapOffer = { fromId: d.fromId, fromName: d.fromName };
    updateSwapOfferUI();
    beep(660, 0.12, "sine", 0.08, 880);
  } else if (d.type === "swapResult") {
    showToast(d.accept ? "🔄 Échange accepté !" : "❌ " + (d.byName || "L'autre joueur") + " a refusé l'échange de rôle.");
  } else if (d.type === "gameover") {
    onGameOver(d.winner, d.reason);
  } else if (d.type === "leave") {
    delete players[d.id];
    if (pendingSwapOffer && pendingSwapOffer.fromId === d.id) { pendingSwapOffer = null; updateSwapOfferUI(); }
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
    hp: TRACKER_MAX_HP, goldT: 0, megaT: 0, slowT: 0,
  };
}

function addSelfPlayer(role, character) {
  const color = role === "ghost" ? GHOST_COLOR : (CHARACTERS[character] ? CHARACTERS[character].color : "#46e07a");
  const sp = role === "ghost" ? getGhostSpawn() : findFreeSpot(WORLD_W / 2, WORLD_H / 2, 22);
  players[myId] = {
    id: myId, name: myName, role, character: character || null, color,
    x: sp.x, y: sp.y, rx: sp.x, ry: sp.y,
    aim: 0, shining: false,
    battery: BATTERY_MAX, fainted: false, reviveProgress: 0,
    sidestepT: 0, sidestepCd: 0, sidestepDir: 0, ghostDist: 9999,
    dashT: 0, dashCd: 0, dashDir: 0, charging: false, charge: 0, vortexCd: 0,
    hp: TRACKER_MAX_HP, goldT: 0, megaT: 0, slowT: 0,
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
  goldenBatteries.length = 0; goldenNextId = 1; goldenSpawnCd = 0;
  ghostHeals.length = 0; ghostHealNextId = 1; ghostHealSpawnCd = 0;
  megaItem = null; megaRespawnCd = 0;
  lightFlashCd = 0; lightFlashReveal = 0; flashScreenT = 0; flashBeaconT = 0;
  ghostVisible = false; ghostCharging = false; ghostMega = false;
  posEpoch = 0; worldEpoch = -1;
  closeSwapUI();
  ghostName = "";
  phase = "menu"; ghostId = null;
  // Hygiène de carte : l'hôte garde sa sélection ; l'invité revient à la sélection par défaut,
  // qui est désormais « aléatoire » (repli sur la carte par défaut si la sentinelle n'existe pas).
  if (isHost) {
    keepLobbyMap();
  } else {
    const def = netRandomMapId() || netDefaultMapId();
    if (def && typeof setActiveMap === "function") {
      try { setActiveMap(def); } catch (e) {}
    }
  }
  // Resynchronise le sélecteur de carte du lobby avec la carte active/choisie.
  if (typeof syncMapUI === "function") { try { syncMapUI(); } catch (e) {} }
}
