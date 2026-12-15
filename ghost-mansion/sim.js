/* ============================================================
   SIM — simulation autoritaire (hôte), événements, état réseau
   ============================================================ */
"use strict";

/* ----- Boucle de simulation (hôte, pendant la partie) ----- */
function hostSimulate(dt) {
  if (phase !== "playing") return;
  timeLeft -= dt;
  revealedT = Math.max(0, revealedT - dt);

  const gp = players[ghostId];
  if (!gp) return;
  const trackers = Object.values(players).filter((p) => p.role === "tracker");

  // La lumière des Traqueurs blesse et révèle le fantôme
  let lit = false;
  for (const t of trackers) {
    if (t.fainted || !t.shining || t.battery <= 0) continue;
    if (inCone(t.x, t.y, t.aim, gp.x, gp.y, FLASH_RANGE)) {
      ghostHealth -= TRACKER_DPS * dt;
      lit = true;
    }
  }
  if (lit) revealedT = REVEAL_TIME;

  // Batterie des lampes
  for (const t of trackers) {
    const eff = t.shining && !t.fainted && t.battery > 0;
    if (eff) t.battery = Math.max(0, t.battery - BATTERY_DRAIN * dt);
    else t.battery = Math.min(BATTERY_MAX, t.battery + BATTERY_RECHARGE * dt);
  }

  // Réveil des Traqueurs assommés par la lumière d'un coéquipier
  for (const f of trackers) {
    if (!f.fainted) { f.reviveProgress = 0; continue; }
    let beingRevived = false;
    for (const t of trackers) {
      if (t === f || t.fainted || !t.shining || t.battery <= 0) continue;
      if (dist(t.x, t.y, f.x, f.y) <= REVIVE_RANGE) { beingRevived = true; break; }
    }
    if (beingRevived) {
      f.reviveProgress += dt;
      if (f.reviveProgress >= REVIVE_TIME) reviveTracker(f);
    } else {
      f.reviveProgress = Math.max(0, f.reviveProgress - dt * 0.5);
    }
  }

  // Proximité du fantôme pour chaque Traqueur (le "rumble")
  for (const t of trackers) t.ghostDist = dist(t.x, t.y, gp.x, gp.y);

  // Conditions de fin
  if (ghostHealth <= 0) { endMatch("trackers", "Le Fantôme Or a été vaincu par la lumière !"); return; }
  if (trackers.length > 0 && trackers.every((t) => t.fainted)) { endMatch("ghost", "Tous les Traqueurs sont assommés !"); return; }
  if (timeLeft <= 0) { endMatch("ghost", "Temps écoulé — le Fantôme tient bon !"); return; }
}

/* ----- Attaque vortex du fantôme ----- */
function fireVortex(gp) {
  for (const id in players) {
    const p = players[id];
    if (p.role !== "tracker" || p.fainted) continue;
    if (dist(gp.x, gp.y, p.x, p.y) <= VORTEX_RADIUS) faintTracker(p);
  }
  vortexRings.push({ x: gp.x, y: gp.y, r: 10, maxR: VORTEX_RADIUS, life: 1 });
  broadcastToAll({ type: "vortex", x: gp.x, y: gp.y, radius: VORTEX_RADIUS });
  sfxVortex();
}
function onVortexEvent(ev) {
  vortexRings.push({ x: ev.x, y: ev.y, r: 10, maxR: ev.radius, life: 1 });
  sfxVortex();
}

/* ----- Assommer / réveiller ----- */
function faintTracker(p) {
  p.fainted = true; p.reviveProgress = 0; p.shining = false;
  broadcastToAll({ type: "faint", id: p.id, name: p.name, x: p.x, y: p.y });
  popups.push({ x: p.x, y: p.y, text: "Assommé !", life: 1, color: "#ff5d73" });
  sfxFaint();
}
function onFaintEvent(ev) {
  popups.push({ x: ev.x, y: ev.y, text: "Assommé !", life: 1, color: "#ff5d73" });
  sfxFaint();
}
function reviveTracker(f) {
  f.fainted = false; f.reviveProgress = 0;
  broadcastToAll({ type: "revive", id: f.id, name: f.name, x: f.x, y: f.y });
  popups.push({ x: f.x, y: f.y, text: "Réveillé !", life: 1, color: "#46e07a" });
  sfxRevive();
}
function onReviveEvent(ev) {
  popups.push({ x: ev.x, y: ev.y, text: "Réveillé !", life: 1, color: "#46e07a" });
  sfxRevive();
}

/* ----- Fin de partie ----- */
function endMatch(winner, reason) {
  if (phase !== "playing") return;
  broadcastToAll({ type: "gameover", winner, reason });
  onGameOver(winner, reason);
}
function onGameOver(winner, reason) {
  if (phase === "over") return;
  phase = "over"; winnerKind = winner; overReason = reason;
  const me = players[myId];
  if (me && me.role === winner) sfxWin(); else sfxLose();
  updateOverlays();
}

/* ----- Snapshot / apply (réseau) ----- */
function worldSnapshot() {
  const gp = players[ghostId];
  const visible = revealedT > 0 || (gp && gp.dashT > 0);
  const ghost = {
    health: Math.max(0, Math.round(ghostHealth)),
    maxHealth: ghostMaxHealth,
    visible,
    x: visible && gp ? gp.x : null,
    y: visible && gp ? gp.y : null,
    dashing: gp ? gp.dashT > 0 : false,
    charging: gp ? gp.charging : false,
  };
  const trackers = Object.values(players).filter((p) => p.role === "tracker").map((t) => ({
    id: t.id, name: t.name, character: t.character, color: t.color,
    x: t.x, y: t.y, aim: t.aim,
    shining: t.shining && !t.fainted && t.battery > 0,
    battery: t.battery, fainted: t.fainted, reviveProgress: t.reviveProgress, ghostDist: t.ghostDist,
  }));
  return { phase, timeLeft, ghost, trackers, ghostName };
}

function applyWorld(d) {
  phase = d.phase; timeLeft = d.timeLeft;
  ghostHealth = d.ghost.health; ghostMaxHealth = d.ghost.maxHealth;
  ghostVisible = d.ghost.visible;
  ghostX = d.ghost.x || 0; ghostY = d.ghost.y || 0;
  ghostDashing = d.ghost.dashing; ghostCharging = d.ghost.charging;
  if (d.ghostName) ghostName = d.ghostName;

  const next = {};
  for (const ts of d.trackers) {
    const ex = players[ts.id];
    if (ex) {
      ex.name = ts.name; ex.character = ts.character; ex.color = ts.color;
      ex.battery = ts.battery; ex.fainted = ts.fainted;
      ex.reviveProgress = ts.reviveProgress; ex.ghostDist = ts.ghostDist;
      if (ts.id !== myId) { ex.x = ts.x; ex.y = ts.y; ex.aim = ts.aim; ex.shining = ts.shining; }
      next[ts.id] = ex;
    } else {
      next[ts.id] = { ...ts, role: "tracker", rx: ts.x, ry: ts.y, isSelf: ts.id === myId,
        sidestepT: 0, sidestepCd: 0, sidestepDir: 0 };
    }
  }
  if (players[myId] && !next[myId]) next[myId] = players[myId];
  for (const k in players) if (!next[k]) delete players[k];
  for (const k in next) players[k] = next[k];
  updateOverlays();
}

/* ----- Lancer / relancer la partie ----- */
function startMatch() {
  ghostHealth = ghostMaxHealth = GHOST_HP;
  timeLeft = MATCH_TIME; revealedT = 0;
  ghostVisible = false; ghostCharging = false;
  winnerKind = null; overReason = "";

  const gp = players[ghostId];
  if (gp) {
    gp.dashT = 0; gp.dashCd = 0; gp.charging = false; gp.charge = 0; gp.vortexCd = 0;
    gp.x = WORLD_W / 2; gp.y = WORLD_H / 2; gp.rx = gp.x; gp.ry = gp.y;
  }
  const trackers = Object.values(players).filter((p) => p.role === "tracker");
  trackers.forEach((t, i) => {
    const ang = (i / Math.max(1, trackers.length)) * Math.PI * 2;
    t.x = clamp(WORLD_W / 2 + Math.cos(ang) * 230, WALL + 30, WORLD_W - WALL - 30);
    t.y = clamp(WORLD_H / 2 + Math.sin(ang) * 160, WALL + 30, WORLD_H - WALL - 30);
    t.rx = t.x; t.ry = t.y;
    t.fainted = false; t.reviveProgress = 0; t.battery = BATTERY_MAX;
    t.shining = false; t.sidestepT = 0; t.sidestepCd = 0; t.ghostDist = 9999;
  });
  vortexRings.length = 0; popups.length = 0;
  phase = "playing";
  broadcastToAll({ type: "world", ...worldSnapshot() });
  updateOverlays();
}