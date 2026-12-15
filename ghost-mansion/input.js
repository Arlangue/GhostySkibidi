/* ============================================================
   INPUT — contrôles, boucle de jeu, HUD, overlays, init
   Déplacement via e.code (position physique) : marche en
   QWERTY (WASD) comme en AZERTY (ZQSD), + les flèches.
   ============================================================ */
"use strict";

let waitTimer = 0;
let lastControls = "";

// Réfs UI audio / carte (IDs propres à input.js, absents de config.js).
const audioUi = {
  muteBtn: document.getElementById("muteBtn"),
  lobbyMuteBtn: document.getElementById("lobbyMuteBtn"),
  lobbyVol: document.getElementById("lobbyVol"),
  lobbyVolVal: document.getElementById("lobbyVolVal"),
  volSlider: document.getElementById("volSlider"),
};
const mapUi = {
  field: document.getElementById("mapField"),
  select: document.getElementById("mapSelect"),
  waitMap: document.getElementById("waitMap"),
};

// Vrai si l'événement clavier provient d'un champ éditable ou d'un contrôle de formulaire
// (pseudo, code, slider de volume, select de carte…) : on ne doit alors ni journaliser la touche
// dans `pressed`, ni bloquer Espace (sinon impossible de taper un espace dans le pseudo).
function isEditableTarget(target) {
  return !!(target && typeof target.closest === "function" && target.closest("input, textarea, select, [contenteditable]"));
}

function bindInput() {
  window.addEventListener("keydown", (e) => {
    if (isEditableTarget(e.target)) return;
    pressed.add(e.code);
    const me = players[myId];
    if (e.code === "Space") { e.preventDefault(); if (me && me.role === "ghost") wantDash = true; }
    if (e.code === "ShiftLeft" || e.code === "ShiftRight") wantSidestep = true;
  });
  window.addEventListener("keyup", (e) => { pressed.delete(e.code); });
  window.addEventListener("blur", () => { pressed.clear(); mouse.down = false; mouse.rightDown = false; });

  canvas.addEventListener("mousemove", (e) => {
    const r = canvas.getBoundingClientRect();
    mouse.x = (e.clientX - r.left - offX) / scale;
    mouse.y = (e.clientY - r.top - offY) / scale;
  });
  canvas.addEventListener("mousedown", (e) => { if (e.button === 0) mouse.down = true; if (e.button === 2) mouse.rightDown = true; });
  window.addEventListener("mouseup", (e) => { if (e.button === 0) mouse.down = false; if (e.button === 2) mouse.rightDown = false; });
  canvas.addEventListener("contextmenu", (e) => e.preventDefault());
  canvas.addEventListener("touchstart", (e) => { mouse.down = true; handleTouch(e); e.preventDefault(); }, { passive: false });
  canvas.addEventListener("touchmove", (e) => { handleTouch(e); e.preventDefault(); }, { passive: false });
  canvas.addEventListener("touchend", () => { mouse.down = false; });
}
function handleTouch(e) {
  const t = e.touches[0]; if (!t) return;
  const r = canvas.getBoundingClientRect();
  mouse.x = (t.clientX - r.left - offX) / scale;
  mouse.y = (t.clientY - r.top - offY) / scale;
}

function moveDir() {
  let dx = 0, dy = 0;
  if (pressed.has("KeyW") || pressed.has("ArrowUp")) dy -= 1;
  if (pressed.has("KeyS") || pressed.has("ArrowDown")) dy += 1;
  if (pressed.has("KeyA") || pressed.has("ArrowLeft")) dx -= 1;
  if (pressed.has("KeyD") || pressed.has("ArrowRight")) dx += 1;
  return { dx, dy };
}

function updateSelf(dt) {
  const me = players[myId];
  if (!me || phase !== "playing") return;
  if (me.role === "ghost") updateGhost(me, dt);
  else updateTracker(me, dt);
}

function updateGhost(gp, dt) {
  const hasMega = (gp.megaT || 0) > 0;
  if (hasMega) gp.megaT = Math.max(0, gp.megaT - dt); else gp.megaT = 0;
  const cdRate = dt * (hasMega ? 1.5 : 1);
  gp.dashCd = Math.max(0, gp.dashCd - cdRate);
  gp.vortexCd = Math.max(0, gp.vortexCd - cdRate);
  if (gp.dashT > 0) gp.dashT -= dt;

  const { dx, dy } = moveDir();
  const moving = dx || dy;
  const spdMult = hasMega ? MEGA_SPEED_MULT : 1;
  if (gp.dashT > 0) {
    const ds = MOVE_SPEED * DASH_MULT * spdMult;
    gp.x += Math.cos(gp.dashDir) * ds * dt;
    gp.y += Math.sin(gp.dashDir) * ds * dt;
  } else {
    const speed = MOVE_SPEED * (gp.charging ? 0.5 : 1) * spdMult;
    if (moving) { const len = Math.hypot(dx, dy); gp.x += dx / len * speed * dt; gp.y += dy / len * speed * dt; }
  }
  resolveObstacles(gp, PLAYER_RADIUS);
  gp.aim = Math.atan2(mouse.y - gp.y, mouse.x - gp.x);

  // Dash (Space) — le fantôme devient visible pendant le dash
  if (wantDash) {
    wantDash = false;
    if (gp.dashCd <= 0 && gp.dashT <= 0) {
      gp.dashT = DASH_TIME; gp.dashCd = DASH_CD;
      gp.dashDir = moving ? Math.atan2(dy, dx) : gp.aim;
      sfxDash();
    }
  }

  // Vortex : maintenir E / clic droit pour charger, tirer quand plein ou au relâchement
  const attackHeld = mouse.rightDown || pressed.has("KeyE");
  if (attackHeld && gp.vortexCd <= 0) {
    gp.charging = true;
    gp.charge += dt / VORTEX_CHARGE * (hasMega ? 2 : 1);
    if (gp.charge >= 1) {
      gp.charge = 0; gp.charging = false; gp.vortexCd = VORTEX_CD;
      requestVortex(gp);
    }
  } else if (gp.charging) {
    if (gp.charge >= VORTEX_MIN) { gp.vortexCd = VORTEX_CD; gp.charge = 0; gp.charging = false; requestVortex(gp); }
    else { gp.charge = 0; gp.charging = false; }
  } else {
    gp.charge = Math.max(0, gp.charge - dt * 2);
  }
}

function updateTracker(p, dt) {
  p.sidestepCd = Math.max(0, p.sidestepCd - dt);
  if (p.sidestepT > 0) p.sidestepT -= dt;
  if (p.fainted) { p.shining = false; return; }

  const mega = (p.megaT || 0) > 0;
  const spdMult = mega ? MEGA_SPEED_MULT : 1;
  const { dx, dy } = moveDir();
  const moving = dx || dy;
  if (p.sidestepT > 0) {
    const ss = MOVE_SPEED * SIDESTEP_MULT * spdMult;
    p.x += Math.cos(p.sidestepDir) * ss * dt;
    p.y += Math.sin(p.sidestepDir) * ss * dt;
  } else if (moving) {
    const len = Math.hypot(dx, dy);
    p.x += dx / len * MOVE_SPEED * spdMult * dt;
    p.y += dy / len * MOVE_SPEED * spdMult * dt;
  }
  resolveObstacles(p, PLAYER_RADIUS);
  p.aim = Math.atan2(mouse.y - p.y, mouse.x - p.x);
  p.shining = (mouse.down || pressed.has("Space")) && p.battery > 0;

  // Esquive (Maj)
  if (wantSidestep) {
    wantSidestep = false;
    if (p.sidestepCd <= 0 && p.sidestepT <= 0) {
      p.sidestepT = SIDESTEP_TIME; p.sidestepCd = SIDESTEP_CD;
      p.sidestepDir = moving ? Math.atan2(dy, dx) : p.aim;
    }
  }
}

function sendInput() {
  if (isHost || !conn) return;
  const p = players[myId];
  if (!p) return;
  if (p.role === "ghost") {
    conn.send({
      type: "input", role: "ghost", x: p.x, y: p.y, aim: p.aim,
      dashT: Math.max(0, p.dashT || 0), dashDir: p.dashDir || 0,
      charging: !!p.charging, charge: p.charge || 0, megaT: p.megaT || 0,
    });
  } else {
    conn.send({ type: "input", x: p.x, y: p.y, aim: p.aim, shine: (mouse.down || pressed.has("Space")) });
  }
}

/* ---------------- Boucle ---------------- */
function loop(now) {
  if (!running) return;
  const dt = Math.min(0.05, (now - lastTime) / 1000);
  lastTime = now;
  ghostWob += dt * 4;

  updateSelf(dt);
  if (isHost && phase === "playing") hostSimulate(dt);
  // Audio adaptatif : lit l'état du jeu (phase, rôle, proximité, HP, temps) et déclenche les SFX liés.
  if (typeof GMAudio !== "undefined" && GMAudio) GMAudio.syncGame();
  interpolate(dt);

  if (now - lastNet >= NETWORK_MS) {
    lastNet = now;
    if (isHost) broadcastToAll({ type: "world", ...worldSnapshot() });
    else sendInput();
  }

  render(dt);
  updateHUD();
  requestAnimationFrame(loop);
}

/* ---------------- HUD ---------------- */
function updateHUD() {
  const me = players[myId];
  if (!me) return;
  const isGhost = me.role === "ghost";
  const playing = phase === "playing";

  if (isGhost) { roleBadge.textContent = "👻 Fantôme Or"; roleBadge.className = "role-badge ghost"; }
  else {
    const c = CHARACTERS[me.character] || { label: "Traqueur" };
    roleBadge.textContent = "🔦 Traqueur — " + c.label;
    roleBadge.className = "role-badge tracker";
  }

  const s = Math.max(0, Math.ceil(timeLeft));
  timerVal.textContent = Math.floor(s / 60) + ":" + String(s % 60).padStart(2, "0");
  timerVal.classList.toggle("low", s <= 30 && playing);

  // Points de vie du Fantôme : visibles par TOUS pendant la partie (y compris par le Fantôme lui-même)
  ghostHpWrap.classList.toggle("hidden", !playing);
  ghostHpWrap.classList.toggle("own", isGhost);
  ghpLabel.textContent = isGhost ? "Ta vie — Fantôme Or" : "Fantôme Or";
  ghpFill.style.width = (clamp(ghostHealth / ghostMaxHealth, 0, 1) * 100) + "%";
  ghpVal.textContent = Math.max(0, Math.round(ghostHealth));
  trackersWrap.classList.toggle("hidden", !isGhost || !playing);
  if (isGhost) {
    const act = Object.values(players).filter((p) => p.role === "tracker" && !p.fainted).length;
    trackersVal.textContent = act;
  }

  batteryWrap.classList.toggle("hidden", isGhost || !playing);
  vortexWrap.classList.toggle("hidden", !isGhost || !playing);
  dashWrap.classList.toggle("hidden", !isGhost || !playing);
  proximityWrap.classList.toggle("hidden", isGhost || !playing);

  const megaOn = (me.megaT || 0) > 0;
  megaWrap.classList.toggle("hidden", !megaOn || !playing);
  if (megaOn) {
    megaFill.style.width = (clamp(me.megaT / MEGA_COOKING_BUFF, 0, 1) * 100) + "%";
    megaTime.textContent = Math.ceil(me.megaT) + " s";
  }

  if (!isGhost) {
    const goldOn = (me.goldT || 0) > 0;
    batteryFill.style.width = clamp(me.battery, 0, 100) + "%";
    batteryFill.classList.toggle("low", me.battery < 30 && !goldOn);
    batteryFill.classList.toggle("gold", goldOn);
    batteryLabel.textContent = goldOn ? "✨ Batterie dorée — " + Math.ceil(me.goldT) + " s" : "🔋 Batterie lampe";
    const prox = proxIntensity(me.ghostDist);
    proxFill.style.width = (prox * 100) + "%";
  } else {
    vortexFill.style.width = (clamp(me.charge, 0, 1) * 100) + "%";
    dashFill.style.width = ((1 - clamp(me.dashCd / DASH_CD, 0, 1)) * 100) + "%";
  }

  chargeWarn.classList.toggle("hidden", !(ghostCharging && playing && !isGhost));
  renderControlsHint(me);
  renderPlayerList();
  updateOverlays();
}

/* ---------------- Échange de rôle (UI) ---------------- */
function getSwapCandidates(me) {
  if (!me) return [];
  if (me.role === "ghost") {
    return Object.values(players).filter((p) => p.role === "tracker")
      .map((p) => ({ id: p.id, name: p.name, role: "tracker", color: p.color }));
  }
  const ghostP = ghostId ? players[ghostId] : null;
  const pid = ghostP ? ghostP.id : ghostId;
  if (!pid) return [];
  return [{ id: pid, name: ghostP ? ghostP.name : (ghostName || "Fantôme Or"), role: "ghost", color: GHOST_COLOR }];
}

let swapListSig = "";
function renderSwapList(force = false) {
  const me = players[myId];
  if (!me) return;
  const cands = getSwapCandidates(me);
  swapMsg.textContent = me.role === "ghost"
    ? "Choisis le Traqueur avec qui échanger ton rôle (il devra accepter) :"
    : "Choisis le Fantôme avec qui échanger ton rôle (il devra accepter) :";
  const sig = me.role + "|" + cands.map((c) => c.id + ":" + c.name).join(",");
  if (!force && sig === swapListSig) return;
  swapListSig = sig;
  swapList.innerHTML = "";
  if (!cands.length) {
    const li = document.createElement("li");
    li.className = "swap-empty";
    li.textContent = me.role === "ghost" ? "Aucun Traqueur dans la partie pour l'instant." : "Aucun Fantôme disponible.";
    swapList.appendChild(li);
    return;
  }
  for (const c of cands) {
    const li = document.createElement("li");
    const btn = document.createElement("button");
    btn.type = "button";
    btn.className = "swap-pick";
    const dot = document.createElement("span"); dot.className = "p-dot"; dot.style.background = c.color || GHOST_COLOR;
    const nm = document.createElement("span"); nm.className = "p-name"; nm.textContent = c.name;
    const rl = document.createElement("span"); rl.className = "p-role"; rl.textContent = c.role === "ghost" ? "👻 Fantôme Or" : "🔦 Traqueur";
    btn.appendChild(dot); btn.appendChild(nm); btn.appendChild(rl);
    btn.addEventListener("click", () => requestSwapWith(c.id, c.name));
    li.appendChild(btn);
    swapList.appendChild(li);
  }
}

function openSwapPanel() {
  if (phase === "menu") return;
  swapListSig = "";
  swapPanelOpen = true;
  swapOverlay.classList.remove("hidden");
  renderSwapList(true);
}
function closeSwapUI() {
  swapPanelOpen = false;
  pendingSwapOffer = null;
  swapListSig = "";
  swapOverlay.classList.add("hidden");
  swapOfferOverlay.classList.add("hidden");
}
function updateSwapOfferUI() {
  if (!pendingSwapOffer) { swapOfferOverlay.classList.add("hidden"); return; }
  const me = players[myId];
  const fromName = pendingSwapOffer.fromName || "Un joueur";
  if (me && me.role === "ghost") {
    swapOfferMsg.textContent = fromName + " (Traqueur) souhaite échanger son rôle avec toi. Tu deviendras Traqueur et " + fromName + " deviendra le Fantôme Or.";
  } else {
    swapOfferMsg.textContent = fromName + " (Fantôme Or) souhaite échanger son rôle avec toi. Tu deviendras le Fantôme Or et " + fromName + " deviendra Traqueur.";
  }
  swapOfferOverlay.classList.remove("hidden");
}
function requestSwapWith(targetId, targetName) {
  const me = players[myId];
  if (!me) return;
  if (isHost) {
    const tgt = players[targetId];
    if (!tgt || tgt.id === myId || tgt.role === me.role) { showToast("Échange impossible avec ce joueur."); return; }
    if (conns[tgt.id]) {
      try { conns[tgt.id].send({ type: "swapOffer", fromId: myId, fromName: me.name }); } catch (e) {}
      showToast("Proposition d'échange envoyée à " + tgt.name + ".");
    }
  } else if (conn) {
    conn.send({ type: "swapRequest", targetId });
    showToast("Proposition d'échange envoyée à " + targetName + ".");
  }
  swapPanelOpen = false;
  swapOverlay.classList.add("hidden");
}
function respondSwap(accept) {
  const offer = pendingSwapOffer;
  pendingSwapOffer = null;
  swapOfferOverlay.classList.add("hidden");
  if (!offer) return;
  if (isHost) {
    if (!accept) {
      const req = players[offer.fromId];
      if (req && conns[req.id]) { try { conns[req.id].send({ type: "swapResult", accept: false, byName: myName }); } catch (e) {} }
      showToast("❌ Échange refusé.");
      return;
    }
    if (!performRoleSwap(offer.fromId, myId)) showToast("Échange impossible (le joueur n'est plus disponible).");
  } else if (conn) {
    conn.send({ type: "swapRespond", fromId: offer.fromId, accept: !!accept });
    showToast(accept ? "🔄 Échange accepté !" : "❌ Échange refusé.");
  }
}

/* ---------------- Listes & overlays ---------------- */
function getAllEntries() {
  const entries = Object.values(players);
  if (!entries.some((p) => p.role === "ghost") && ghostName) {
    entries.push({ id: "__ghost", name: ghostName, role: "ghost", color: GHOST_COLOR, isSelf: false, character: null, fainted: false });
  }
  return entries;
}
function sortEntries(a, b) {
  const ar = a.role === "ghost" ? 0 : 1, br = b.role === "ghost" ? 0 : 1;
  if (ar !== br) return ar - br;
  return (a.name || "").localeCompare(b.name || "");
}

function renderPlayerList() {
  const now = performance.now();
  if (now - listTimer < 200) return;
  listTimer = now;
  const entries = getAllEntries().sort(sortEntries);
  playerList.innerHTML = "";
  for (const p of entries) {
    const li = document.createElement("li");
    if (p.isSelf) li.classList.add("me");
    if (p.role === "tracker" && p.fainted) li.classList.add("fainted");
    const dot = document.createElement("span"); dot.className = "p-dot"; dot.style.background = p.color || GHOST_COLOR;
    const name = document.createElement("span"); name.className = "p-name";
    name.textContent = p.name + (p.isSelf ? " (toi)" : "") + ((p.megaT || 0) > 0 ? " 🍗" : "") + ((p.goldT || 0) > 0 ? " ✨" : "");
    const tag = document.createElement("span");
    if (p.role === "ghost") { tag.className = "p-tag ghost"; tag.textContent = "👻 Fantôme"; }
    else if (p.fainted) { tag.className = "p-tag fainted"; tag.textContent = "assommé"; }
    else {
      tag.className = "p-tag";
      const hp = p.hp == null ? TRACKER_MAX_HP : p.hp;
      tag.textContent = ((CHARACTERS[p.character] || {}).label || "Traqueur") + " " + "♥".repeat(Math.max(0, hp));
    }
    li.appendChild(dot); li.appendChild(name); li.appendChild(tag);
    playerList.appendChild(li);
  }
}

function renderWaitList() {
  const now = performance.now();
  if (now - waitTimer < 200) return;
  waitTimer = now;
  const entries = getAllEntries().sort(sortEntries);
  waitPlayers.innerHTML = "";
  for (const p of entries) {
    const li = document.createElement("li");
    const dot = document.createElement("span");
    dot.style.cssText = "width:10px;height:10px;border-radius:50%;flex-shrink:0;background:" + (p.color || GHOST_COLOR);
    const name = document.createElement("span"); name.style.flex = "1"; name.textContent = p.name + (p.isSelf ? " (toi)" : "");
    const role = document.createElement("span"); role.className = "wp-role";
    role.textContent = p.role === "ghost" ? "👻 Fantôme Or" : ((CHARACTERS[p.character] || {}).label || "Traqueur");
    li.appendChild(dot); li.appendChild(name); li.appendChild(role);
    waitPlayers.appendChild(li);
  }
}

function updateOverlays() {
  const inRoom = phase === "room";
  waitOverlay.classList.toggle("hidden", !inRoom);
  overOverlay.classList.toggle("hidden", phase !== "over");
  const canSwap = phase === "room" || phase === "playing" || phase === "over";
  swapBtn.classList.toggle("hidden", !canSwap);
  if (swapPanelOpen) {
    if (!canSwap) closeSwapUI();
    else swapOverlay.classList.remove("hidden");
  }
  if (inRoom) {
    if (isHost) {
      const trackers = Object.values(players).filter((p) => p.role === "tracker");
      startBtn.classList.remove("hidden");
      startBtn.disabled = trackers.length < 1;
      waitTitle.textContent = "Salon";
      waitMsg.textContent = trackers.length < 1
        ? "Partage le code : 1 Fantôme + jusqu'à 4 Traqueurs."
        : "Prêt ! Lance la partie. (Astuce : « 🔄 Changer de rôle » permet d'échanger Fantôme ↔ Traqueur.)";
    } else {
      startBtn.classList.add("hidden");
      waitTitle.textContent = "Salon";
      waitMsg.textContent = "En attente que l'hôte lance la partie… (bouton « 🔄 Changer de rôle » disponible)";
    }
    syncMapUI();
    renderWaitList();
  }
  if (phase === "over") renderGameOver();
}

function renderGameOver() {
  const me = players[myId];
  const iWin = me && me.role === winnerKind;
  overTitle.textContent = winnerKind === "ghost" ? "👻 Le Fantôme Or gagne !" : "🔦 Les Traqueurs gagnent !";
  overMsg.textContent = overReason + (iWin ? "  —  Victoire !" : "  —  Défaite…");
}

function renderControlsHint(me) {
  let html;
  if (me.role === "ghost") {
    html =
      "<div><kbd>ZQSD</kbd>/<kbd>WASD</kbd> ou flèches : bouger</div>" +
      "<div><kbd>Espace</kbd> : dash (brièvement visible)</div>" +
      "<div><kbd>E</kbd> ou clic droit : charger la vortex — tire quand plein ou au relâchement</div>" +
      "<div>🔄 « Changer de rôle » : échanger avec un Traqueur</div>" +
      "<div>Ramasse le 🍗 Mega Cooking (vitesse + talents boostés)</div>";
  } else {
    html =
      "<div><kbd>ZQSD</kbd>/<kbd>WASD</kbd> ou flèches : bouger</div>" +
      "<div>Souris : viser la lampe</div>" +
      "<div>clic gauche / <kbd>Espace</kbd> : éclairer (blesse le fantôme)</div>" +
      "<div><kbd>Maj</kbd> : esquive</div>" +
      "<div>Éclairer un coéquipier assommé : le réveiller</div>" +
      "<div>🔄 « Changer de rôle » : échanger avec le Fantôme</div>" +
      "<div>Ramasse les ✨ batteries dorées et le 🍗 Mega Cooking !</div>";
  }
  if (html !== lastControls) { lastControls = html; controlsBody.innerHTML = html; }
}

/* ---------------- Audio : volume + sourdine (lobby & HUD) ---------------- */
function hasAudioApi() {
  return typeof GMAudio !== "undefined" && !!GMAudio;
}
function audioState() {
  let isMutedNow = !!muted;
  let vol = 1;
  if (hasAudioApi()) {
    try { if (typeof GMAudio.isMuted === "function") isMutedNow = !!GMAudio.isMuted(); } catch (e) {}
    try {
      if (typeof GMAudio.getVolume === "function") {
        const v = Number(GMAudio.getVolume());
        if (isFinite(v)) vol = clamp(v, 0, 1);
      }
    } catch (e) {}
  }
  const pct = Math.round(vol * 100);
  return { muted: isMutedNow, vol: pct / 100, pct: pct };
}

// Reflète l'état audio (GMAudio) dans les deux boutons mute, les deux sliders et les libellés.
function syncAudioUI() {
  const st = audioState();
  muted = st.muted; // miroir du global historique (beep() dans config.js)
  const icon = st.muted ? "🔇" : "🔊";
  const label = st.muted ? "Réactiver le son" : "Couper le son";
  [audioUi.muteBtn, audioUi.lobbyMuteBtn].forEach((btn) => {
    if (!btn) return;
    btn.textContent = icon;
    btn.setAttribute("aria-pressed", st.muted ? "true" : "false");
    btn.setAttribute("aria-label", label);
    btn.title = label;
    btn.classList.toggle("muted", st.muted);
  });
  [audioUi.lobbyVol, audioUi.volSlider].forEach((sl) => {
    if (!sl) return;
    if (Number(sl.value) !== st.pct) sl.value = String(st.pct);
    sl.style.setProperty("--vol-pct", st.pct + "%");
    sl.setAttribute("aria-valuetext", st.pct + " %");
    sl.classList.toggle("is-muted", st.muted || st.pct === 0);
  });
  if (audioUi.lobbyVolVal) audioUi.lobbyVolVal.textContent = st.pct + " %";
}

function toggleAudioMuted() {
  const api = hasAudioApi();
  const wantMuted = api
    ? !(typeof GMAudio.isMuted === "function" ? GMAudio.isMuted() : muted)
    : !muted;
  if (api && typeof GMAudio.setMuted === "function") { try { GMAudio.setMuted(wantMuted); } catch (e) {} }
  muted = wantMuted;
  syncAudioUI();
  if (api && !wantMuted) {
    try { if (typeof GMAudio.unlock === "function") GMAudio.unlock(); } catch (e) {}
    try { if (typeof GMAudio.playSfx === "function") GMAudio.playSfx("uiClick"); } catch (e) {}
  }
}

function onVolumeInput(sl) {
  if (!sl) return;
  const pct = clamp(Number(sl.value) || 0, 0, 100);
  const v = pct / 100;
  if (hasAudioApi()) {
    // Bouger le slider est un geste utilisateur : on déverrouille l'audio (musique du lobby comprise).
    try { if (typeof GMAudio.unlock === "function") GMAudio.unlock(); } catch (e) {}
    try { if (typeof GMAudio.setVolume === "function") GMAudio.setVolume(v); } catch (e) {}
    let wasMuted = false;
    try { wasMuted = typeof GMAudio.isMuted === "function" && !!GMAudio.isMuted(); } catch (e) {}
    if (wasMuted && v > 0) {
      // Monter le volume alors qu'on est en sourdine : réactivation automatique.
      try { if (typeof GMAudio.setMuted === "function") GMAudio.setMuted(false); } catch (e) {}
      muted = false;
    }
  }
  syncAudioUI();
}

/* ---------------- Carte : sélecteur lobby + nom dans l'overlay d'attente ---------------- */
function mapDefs() {
  return (typeof MAP_DEFS !== "undefined" && MAP_DEFS) ? MAP_DEFS : null;
}
function currentMapId() {
  try {
    if (typeof getSelectedMapId === "function") {
      const id = getSelectedMapId();
      if (id) return String(id);
    }
  } catch (e) {}
  try {
    if (typeof ACTIVE_MAP !== "undefined" && ACTIVE_MAP && ACTIVE_MAP.id) return String(ACTIVE_MAP.id);
  } catch (e) {}
  const defs = mapDefs();
  if (defs) {
    const k = Object.keys(defs)[0];
    if (k) return String((defs[k] && defs[k].id) || k);
  }
  return "";
}
function currentMapName() {
  try {
    if (typeof ACTIVE_MAP !== "undefined" && ACTIVE_MAP && ACTIVE_MAP.name) return ACTIVE_MAP.name;
  } catch (e) {}
  const defs = mapDefs();
  if (defs) {
    const id = (mapUi.select && mapUi.select.value) || currentMapId();
    const m = defs[id];
    if (m && m.name) return m.name;
  }
  return "";
}
function populateMapSelect() {
  const sel = mapUi.select;
  if (!sel) return;
  const defs = mapDefs();
  const ids = defs ? Object.keys(defs) : [];
  if (!ids.length) { if (mapUi.field) mapUi.field.classList.add("hidden"); return; }
  sel.innerHTML = "";
  ids.forEach((key) => {
    const m = defs[key] || {};
    const opt = document.createElement("option");
    opt.value = (m.id != null ? m.id : key);
    opt.textContent = m.name || opt.value;
    sel.appendChild(opt);
  });
  const cur = currentMapId();
  let found = false;
  for (let i = 0; i < sel.options.length; i++) if (sel.options[i].value === cur) { found = true; break; }
  sel.value = found ? cur : sel.options[0].value;
  if (mapUi.field) mapUi.field.classList.remove("hidden");
}
let lastWaitMapName = null;
function syncMapUI() {
  const name = currentMapName() || "—";
  if (mapUi.waitMap && name !== lastWaitMapName) {
    lastWaitMapName = name;
    mapUi.waitMap.textContent = "Carte : " + name;
  }
  const sel = mapUi.select;
  if (sel && sel.options.length) {
    const id = currentMapId();
    if (id && sel.value !== id) {
      for (let i = 0; i < sel.options.length; i++) {
        if (sel.options[i].value === id) { sel.value = id; break; }
      }
    }
  }
}
function onMapSelectChange() {
  const sel = mapUi.select;
  if (!sel) return;
  const id = sel.value;
  if (!id) return;
  let ok = true;
  if (typeof hostSelectMap === "function") {
    try { if (hostSelectMap(id) === false) ok = false; } catch (e) { ok = false; }
  } else if (typeof setActiveMap === "function") {
    try { if (setActiveMap(id) === false) ok = false; } catch (e) { ok = false; }
  }
  if (!ok) showToast("Impossible de sélectionner cette carte.");
  syncMapUI();
}

/* ---------------- Init ---------------- */
function init() {
  bindInput();
  createBtn.addEventListener("click", createRoom);
  joinBtn.addEventListener("click", joinRoom);
  codeInput.addEventListener("keydown", (e) => { if (e.key === "Enter") joinRoom(); });
  nameInput.addEventListener("keydown", (e) => { if (e.key === "Enter") createBtn.click(); });
  // Audio : boutons mute (lobby + HUD) et sliders de volume synchronisés.
  [audioUi.muteBtn, audioUi.lobbyMuteBtn].forEach((btn) => {
    if (btn) btn.addEventListener("click", toggleAudioMuted);
  });
  [audioUi.lobbyVol, audioUi.volSlider].forEach((sl) => {
    if (sl) sl.addEventListener("input", () => onVolumeInput(sl));
  });
  if (typeof GMAudio !== "undefined" && GMAudio) {
    try { if (typeof GMAudio.syncGame === "function") GMAudio.syncGame(); } catch (e) {}
  }
  syncAudioUI();
  // Carte : peuplement du sélecteur depuis MAP_DEFS + changement d'hôte.
  populateMapSelect();
  if (mapUi.select) mapUi.select.addEventListener("change", onMapSelectChange);
  syncMapUI();
  leaveBtn.addEventListener("click", backToLobby);
  startBtn.addEventListener("click", () => { if (isHost) startMatch(); });
  rematchBtn.addEventListener("click", () => { if (isHost) startMatch(); else if (conn) conn.send({ type: "rematchRequest" }); });
  menuBtn.addEventListener("click", backToLobby);
  swapBtn.addEventListener("click", openSwapPanel);
  // Retours sonores d'interface (délégués à GMAudio ; silencieux tant que l'audio n'est pas déverrouillé).
  if (typeof GMAudio !== "undefined" && GMAudio) {
    [createBtn, joinBtn, leaveBtn, rematchBtn, menuBtn, swapBtn, swapCloseBtn, swapAcceptBtn, swapDeclineBtn]
      .forEach((el) => { if (el) el.addEventListener("click", () => GMAudio.playSfx("uiClick")); });
    startBtn.addEventListener("click", () => GMAudio.playSfx("ready"));
  }
  swapCloseBtn.addEventListener("click", () => { swapPanelOpen = false; swapOverlay.classList.add("hidden"); });
  swapAcceptBtn.addEventListener("click", () => respondSwap(true));
  swapDeclineBtn.addEventListener("click", () => respondSwap(false));
  roomCodeVal.parentElement.style.cursor = "pointer";
  roomCodeVal.parentElement.title = "Cliquer pour copier le code";
  roomCodeVal.parentElement.addEventListener("click", () => {
    const code = roomCodeVal.textContent;
    if (code && code !== "—" && navigator.clipboard) navigator.clipboard.writeText(code).then(() => showToast("Code copié !"));
  });
  nameInput.value = "Luigi";
  if (typeof Peer === "undefined") setStatus("PeerJS n'a pas pu charger (vérifie ta connexion internet).", "error");
}

init();
