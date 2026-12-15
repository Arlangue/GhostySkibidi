/* ============================================================
   INPUT — contrôles, boucle de jeu, HUD, overlays, init
   Déplacement via e.code (position physique) : marche en
   QWERTY (WASD) comme en AZERTY (ZQSD), + les flèches.
   ============================================================ */
"use strict";

let waitTimer = 0;
let lastControls = "";

function bindInput() {
  window.addEventListener("keydown", (e) => {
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
  gp.dashCd = Math.max(0, gp.dashCd - dt);
  gp.vortexCd = Math.max(0, gp.vortexCd - dt);
  if (gp.dashT > 0) gp.dashT -= dt;

  const { dx, dy } = moveDir();
  const moving = dx || dy;
  if (gp.dashT > 0) {
    gp.x += Math.cos(gp.dashDir) * MOVE_SPEED * DASH_MULT * dt;
    gp.y += Math.sin(gp.dashDir) * MOVE_SPEED * DASH_MULT * dt;
  } else {
    const speed = MOVE_SPEED * (gp.charging ? 0.5 : 1);
    if (moving) { const len = Math.hypot(dx, dy); gp.x += dx / len * speed * dt; gp.y += dy / len * speed * dt; }
  }
  gp.x = clamp(gp.x, WALL + 14, WORLD_W - WALL - 14);
  gp.y = clamp(gp.y, WALL + 14, WORLD_H - WALL - 14);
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
    gp.charge += dt / VORTEX_CHARGE;
    if (gp.charge >= 1) { fireVortex(gp); gp.charge = 0; gp.charging = false; gp.vortexCd = VORTEX_CD; }
  } else if (gp.charging) {
    if (gp.charge >= VORTEX_MIN) { fireVortex(gp); gp.vortexCd = VORTEX_CD; }
    gp.charge = 0; gp.charging = false;
  } else {
    gp.charge = Math.max(0, gp.charge - dt * 2);
  }
}

function updateTracker(p, dt) {
  p.sidestepCd = Math.max(0, p.sidestepCd - dt);
  if (p.sidestepT > 0) p.sidestepT -= dt;
  if (p.fainted) { p.shining = false; return; }

  const { dx, dy } = moveDir();
  const moving = dx || dy;
  if (p.sidestepT > 0) {
    p.x += Math.cos(p.sidestepDir) * MOVE_SPEED * SIDESTEP_MULT * dt;
    p.y += Math.sin(p.sidestepDir) * MOVE_SPEED * SIDESTEP_MULT * dt;
  } else if (moving) {
    const len = Math.hypot(dx, dy);
    p.x += dx / len * MOVE_SPEED * dt; p.y += dy / len * MOVE_SPEED * dt;
  }
  p.x = clamp(p.x, WALL + 14, WORLD_W - WALL - 14);
  p.y = clamp(p.y, WALL + 14, WORLD_H - WALL - 14);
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
  conn.send({ type: "input", x: p.x, y: p.y, aim: p.aim, shine: (mouse.down || pressed.has("Space")) });
}

/* ---------------- Boucle ---------------- */
function loop(now) {
  if (!running) return;
  const dt = Math.min(0.05, (now - lastTime) / 1000);
  lastTime = now;
  ghostWob += dt * 4;

  updateSelf(dt);
  if (isHost && phase === "playing") hostSimulate(dt);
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

  ghostHpWrap.classList.toggle("hidden", isGhost || !playing);
  trackersWrap.classList.toggle("hidden", !isGhost || !playing);
  if (!isGhost) {
    ghpFill.style.width = (clamp(ghostHealth / ghostMaxHealth, 0, 1) * 100) + "%";
    ghpVal.textContent = Math.max(0, Math.round(ghostHealth));
  } else {
    const act = Object.values(players).filter((p) => p.role === "tracker" && !p.fainted).length;
    trackersVal.textContent = act;
  }

  batteryWrap.classList.toggle("hidden", isGhost || !playing);
  vortexWrap.classList.toggle("hidden", !isGhost || !playing);
  dashWrap.classList.toggle("hidden", !isGhost || !playing);
  proximityWrap.classList.toggle("hidden", isGhost || !playing);
  if (!isGhost) {
    batteryFill.style.width = clamp(me.battery, 0, 100) + "%";
    batteryFill.classList.toggle("low", me.battery < 30);
    const prox = 1 - clamp((me.ghostDist || PROX_MAX) / PROX_MAX, 0, 1);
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

/* ---------------- Listes & overlays ---------------- */
function getAllEntries() {
  const entries = Object.values(players);
  if (!isHost && ghostName) {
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
    const name = document.createElement("span"); name.className = "p-name"; name.textContent = p.name + (p.isSelf ? " (toi)" : "");
    const tag = document.createElement("span");
    if (p.role === "ghost") { tag.className = "p-tag ghost"; tag.textContent = "👻 Fantôme"; }
    else if (p.fainted) { tag.className = "p-tag fainted"; tag.textContent = "assommé"; }
    else { tag.className = "p-tag"; tag.textContent = (CHARACTERS[p.character] || {}).label || "Traqueur"; }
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
  if (inRoom) {
    if (isHost) {
      const trackers = Object.values(players).filter((p) => p.role === "tracker");
      startBtn.classList.remove("hidden");
      startBtn.disabled = trackers.length < 1;
      waitTitle.textContent = "Salon";
      waitMsg.textContent = trackers.length < 1
        ? "Partage le code : 1 Fantôme + jusqu'à 4 Traqueurs."
        : "Prêt ! Lance la partie.";
    } else {
      startBtn.classList.add("hidden");
      waitTitle.textContent = "Salon";
      waitMsg.textContent = "En attente que l'hôte lance la partie…";
    }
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
      "<div><kbd>E</kbd> ou clic droit : charger la vortex — tire quand plein ou au relâchement</div>";
  } else {
    html =
      "<div><kbd>ZQSD</kbd>/<kbd>WASD</kbd> ou flèches : bouger</div>" +
      "<div>Souris : viser la lampe</div>" +
      "<div>clic gauche / <kbd>Espace</kbd> : éclairer (blesse le fantôme)</div>" +
      "<div><kbd>Maj</kbd> : esquive</div>" +
      "<div>Éclairer un coéquipier assommé : le réveiller</div>";
  }
  if (html !== lastControls) { lastControls = html; controlsBody.innerHTML = html; }
}

/* ---------------- Init ---------------- */
function init() {
  bindInput();
  createBtn.addEventListener("click", createRoom);
  joinBtn.addEventListener("click", joinRoom);
  codeInput.addEventListener("keydown", (e) => { if (e.key === "Enter") joinRoom(); });
  nameInput.addEventListener("keydown", (e) => { if (e.key === "Enter") createBtn.click(); });
  muteBtn.addEventListener("click", () => { muted = !muted; muteBtn.textContent = muted ? "🔇" : "🔊"; });
  leaveBtn.addEventListener("click", backToLobby);
  startBtn.addEventListener("click", () => { if (isHost) startMatch(); });
  rematchBtn.addEventListener("click", () => { if (isHost) startMatch(); else if (conn) conn.send({ type: "rematchRequest" }); });
  menuBtn.addEventListener("click", backToLobby);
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