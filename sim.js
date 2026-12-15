/* ============================================================
   SIM — simulation autoritaire (hôte), événements, état réseau
   ============================================================ */
"use strict";

/* ----- Boucle de simulation (hôte, pendant la partie) ----- */
function hostSimulate(dt) {
  if (phase !== "playing") return;
  // Compte à rebours de début de manche : tout est gelé (temps, lampes, objets, dégâts).
  if (startCountdown > 0) {
    startCountdown = Math.max(0, startCountdown - dt);
    return;
  }
  timeLeft -= dt;
  // Portails hantés et lampadaires : déplacement aléatoire toutes les 30 s.
  portalRelocateCd -= dt;
  if (portalRelocateCd <= 0) relocatePortals(true);
  lampRelocateCd -= dt;
  if (lampRelocateCd <= 0) relocateLamps(true);
  revealedT = Math.max(0, revealedT - dt);
  lightFlashReveal = Math.max(0, lightFlashReveal - dt);

  // Éclairs de lumière : révèlent brièvement le fantôme, sans aucun dégât
  lightFlashCd -= dt;
  if (lightFlashCd <= 0) {
    lightFlashCd = rand(LIGHT_FLASH_MIN, LIGHT_FLASH_MAX);
    lightFlashReveal = LIGHT_FLASH_REVEAL;
    broadcastToAll({ type: "lightning" });
    onLightFlashEvent();
  }

  const gp = players[ghostId];
  if (!gp) return;
  const trackers = Object.values(players).filter((p) => p.role === "tracker");

  // Durées des buffs/malus des Traqueurs (le megaT/slowT du fantôme est géré par son propre updateGhost)
  for (const t of trackers) {
    t.goldT = Math.max(0, (t.goldT || 0) - dt);
    t.megaT = Math.max(0, (t.megaT || 0) - dt);
    t.slowT = Math.max(0, (t.slowT || 0) - dt);
  }

  // La lumière des Traqueurs blesse et révèle le fantôme
  let lit = false;
  for (const t of trackers) {
    if (t.fainted || !t.shining || t.battery <= 0) continue;
    if (inCone(t.x, t.y, t.aim, gp.x, gp.y, flashRangeForBattery(t.battery)) && hasLineOfSight(t.x, t.y, gp.x, gp.y)) {
      ghostHealth -= TRACKER_DPS * dt;
      lit = true;
    }
  }
  if (lit) revealedT = REVEAL_TIME;

  // Lampadaires : basculement aléatoire allumé/éteint (~50 % du temps chacun).
  const mapLamps = activeLamps;
  if (lampLit.length !== mapLamps.length) {
    lampLit = mapLamps.map(() => Math.random() < 0.5);
    lampTimers = mapLamps.map(() => rand(LAMP_TOGGLE_MIN, LAMP_TOGGLE_MAX));
  }
  for (let i = 0; i < mapLamps.length; i++) {
    lampTimers[i] = (lampTimers[i] == null ? rand(LAMP_TOGGLE_MIN, LAMP_TOGGLE_MAX) : lampTimers[i]) - dt;
    if (lampTimers[i] <= 0) {
      lampLit[i] = !lampLit[i];
      lampTimers[i] = rand(LAMP_TOGGLE_MIN, LAMP_TOGGLE_MAX);
    }
    if (!lampLit[i]) continue;
    const lp = mapLamps[i];
    if (dist(gp.x, gp.y, lp.x, lp.y) <= LAMP_RADIUS && hasLineOfSight(lp.x, lp.y, gp.x, gp.y)) {
      revealedT = Math.max(revealedT, LAMP_REVEAL_TIME);
    }
  }

  // Batterie des lampes : la batterie dorée reste pleine ; Mega Cooking empêche le drain
  for (const t of trackers) {
    if ((t.goldT || 0) > 0) { t.battery = BATTERY_MAX; continue; }
    const eff = t.shining && !t.fainted && t.battery > 0;
    if (eff && !((t.megaT || 0) > 0)) t.battery = Math.max(0, t.battery - BATTERY_DRAIN * dt);
    else if (!eff) t.battery = Math.min(BATTERY_MAX, t.battery + BATTERY_RECHARGE * dt);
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

  // Objets au sol
  updateGoldenBatteries(dt, trackers);
  updateMegaCooking(dt);
  updateGhostHeals(dt, gp);

  // Conditions de fin
  if (ghostHealth <= 0) { endMatch("trackers", "Le Fantôme Or a été vaincu par la lumière !"); return; }
  if (trackers.length > 0 && trackers.every((t) => t.fainted)) { endMatch("ghost", "Tous les Traqueurs sont assommés !"); return; }
  if (timeLeft <= 0) { endMatch("ghost", "Temps écoulé — le Fantôme tient bon !"); return; }
}

/* ----- Batteries dorées (rechargent la lampe et la surchargent sans drain) ----- */
function updateGoldenBatteries(dt, trackers) {
  goldenSpawnCd -= dt;
  if (goldenSpawnCd <= 0) {
    if (goldenBatteries.length < GOLDEN_BATTERY_MAX) spawnGoldenBattery(true);
    goldenSpawnCd = rand(GOLDEN_BATTERY_SPAWN_MIN, GOLDEN_BATTERY_SPAWN_MAX);
  }
  for (let i = goldenBatteries.length - 1; i >= 0; i--) {
    const b = goldenBatteries[i];
    let picker = null;
    for (const t of trackers) {
      if (t.fainted) continue;
      if (dist(t.x, t.y, b.x, b.y) <= GOLDEN_PICKUP_RADIUS) { picker = t; break; }
    }
    if (!picker) continue;
    goldenBatteries.splice(i, 1);
    if (b.fake) {
      picker.slowT = SLOW_DURATION;
      const ev = { type: "golden", kind: "pickup", fake: true, id: picker.id, name: picker.name, x: b.x, y: b.y };
      broadcastToAll(ev);
      onGoldenPickupEvent(ev);
      continue;
    }
    picker.battery = BATTERY_MAX;
    picker.goldT = GOLDEN_BATTERY_BUFF;
    const ev = { type: "golden", kind: "pickup", id: picker.id, name: picker.name, x: b.x, y: b.y };
    broadcastToAll(ev);
    onGoldenPickupEvent(ev);
  }
}
function spawnGoldenBattery(announce = true) {
  const spot = findRandomFreeSpot(160, (x, y) => {
    for (const b of goldenBatteries) if (dist(x, y, b.x, b.y) < 90) return false;
    if (megaItem && dist(x, y, megaItem.x, megaItem.y) < 90) return false;
    return true;
  });
  if (!spot) return null;
  const item = { id: goldenNextId++, x: spot.x, y: spot.y, fake: Math.random() < FAKE_PICKUP_CHANCE };
  goldenBatteries.push(item);
  if (announce) {
    const ev = { type: "golden", kind: "spawn", x: item.x, y: item.y };
    broadcastToAll(ev);
    onGoldenSpawnEvent(ev);
  }
  return item;
}
function onGoldenSpawnEvent(ev) {
  popups.push({ x: ev.x, y: ev.y, text: "✨ Batterie dorée !", life: 1.4, color: "#ffd45e" });
  sfxGoldenSpawn();
}
function onFakePickupEvent(ev) {
  popups.push({ x: ev.x, y: ev.y, text: "😵 Faux ! Ralenti " + SLOW_DURATION + " s", life: 1.5, color: "#ff5d73" });
  sfxFake();
  if (ev.id === myId) {
    showToast("😵 Faux objet ! Tu es ralenti " + SLOW_DURATION + " s (-" + Math.round((1 - SLOW_SPEED_MULT) * 100) + " % vitesse)");
  }
}
function onGoldenPickupEvent(ev) {
  if (ev.fake) { onFakePickupEvent(ev); return; }
  const p = players[ev.id];
  if (p) { p.goldT = GOLDEN_BATTERY_BUFF; p.battery = BATTERY_MAX; }
  popups.push({ x: ev.x, y: ev.y, text: "✨ Batterie dorée !", life: 1.3, color: "#ffd45e" });
  sfxGolden();
  if (ev.id === myId) showToast("✨ Batterie dorée : lampe à 100 % sans consommation pendant " + GOLDEN_BATTERY_BUFF + " s !");
}

/* ----- Petits soins verts (réservés au Fantôme Or) ----- */
function updateGhostHeals(dt, gp) {
  ghostHealSpawnCd -= dt;
  if (ghostHealSpawnCd <= 0) {
    if (ghostHeals.length < GHOST_HEAL_MAX) spawnGhostHeal(true);
    ghostHealSpawnCd = rand(GHOST_HEAL_SPAWN_MIN, GHOST_HEAL_SPAWN_MAX);
  }
  if (!gp || gp.role !== "ghost") return;
  for (let i = ghostHeals.length - 1; i >= 0; i--) {
    const h = ghostHeals[i];
    if (dist(gp.x, gp.y, h.x, h.y) > GHOST_HEAL_PICKUP_RADIUS) continue;
    // Un faux soin est piégé même à pleine vie ; un vrai soin n'est pas gaspillé au maximum.
    if (!h.fake && ghostHealth >= ghostMaxHealth) continue;
    ghostHeals.splice(i, 1);
    if (h.fake) {
      gp.slowT = SLOW_DURATION;
      const ev = { type: "heal", kind: "pickup", fake: true, id: gp.id, name: gp.name, x: h.x, y: h.y };
      broadcastToAll(ev);
      onGhostHealPickupEvent(ev);
      continue;
    }
    const before = ghostHealth;
    ghostHealth = Math.min(ghostMaxHealth, ghostHealth + GHOST_HEAL_AMOUNT);
    const healed = Math.max(0, ghostHealth - before);
    const ev = {
      type: "heal", kind: "pickup", id: gp.id, name: gp.name, x: h.x, y: h.y,
      amount: GHOST_HEAL_AMOUNT, healed: Math.round(healed), health: Math.round(ghostHealth),
    };
    broadcastToAll(ev);
    onGhostHealPickupEvent(ev);
  }
}
function spawnGhostHeal(announce = true) {
  const spot = findRandomFreeSpot(180, (x, y) => {
    for (const h of ghostHeals) if (dist(x, y, h.x, h.y) < 90) return false;
    for (const b of goldenBatteries) if (dist(x, y, b.x, b.y) < 80) return false;
    if (megaItem && dist(x, y, megaItem.x, megaItem.y) < 80) return false;
    return true;
  });
  if (!spot) return null;
  const item = { id: ghostHealNextId++, x: spot.x, y: spot.y, fake: Math.random() < FAKE_PICKUP_CHANCE };
  ghostHeals.push(item);
  return item;
}
function onGhostHealPickupEvent(ev) {
  if (ev.fake) { onFakePickupEvent(ev); return; }
  const gain = ev.healed != null ? ev.healed : (ev.amount != null ? ev.amount : GHOST_HEAL_AMOUNT);
  popups.push({ x: ev.x, y: ev.y, text: "💚 +" + gain, life: 1.3, color: "#46e07a" });
  sfxHeal();
}

/* ----- Easter egg « Mega Cooking » (buff vitesse + talents) ----- */
function spawnMegaItem(announce = true) {
  const c = getGhostSpawn();
  const spot = findRandomFreeSpot(180, (x, y) => {
    if (dist(x, y, c.x, c.y) < 230) return false;
    for (const b of goldenBatteries) if (dist(x, y, b.x, b.y) < 80) return false;
    return true;
  });
  if (!spot) return null;
  megaItem = { x: spot.x, y: spot.y, fake: Math.random() < FAKE_PICKUP_CHANCE };
  if (announce) {
    const ev = { type: "mega", kind: "spawn", x: spot.x, y: spot.y };
    broadcastToAll(ev);
    onMegaSpawnEvent(ev);
  }
  return megaItem;
}
function updateMegaCooking(dt) {
  if (!megaItem) {
    if (megaRespawnCd > 0) {
      megaRespawnCd -= dt;
      if (megaRespawnCd <= 0) { if (!spawnMegaItem(true)) megaRespawnCd = 2; }
    }
    return;
  }
  let picker = null;
  for (const id in players) {
    const p = players[id];
    if (p.role !== "ghost" && p.role !== "tracker") continue;
    if (p.role === "tracker" && p.fainted) continue;
    if (dist(p.x, p.y, megaItem.x, megaItem.y) <= MEGA_PICKUP_RADIUS) { picker = p; break; }
  }
  if (!picker) return;
  const px = megaItem.x, py = megaItem.y, fake = !!megaItem.fake;
  megaItem = null;
  megaRespawnCd = rand(MEGA_RESPAWN_MIN, MEGA_RESPAWN_MAX);
  if (fake) {
    picker.slowT = SLOW_DURATION;
    const ev = { type: "mega", kind: "pickup", fake: true, id: picker.id, name: picker.name, x: px, y: py };
    broadcastToAll(ev);
    onMegaPickupEvent(ev);
    return;
  }
  picker.megaT = MEGA_COOKING_BUFF;
  const ev = { type: "mega", kind: "pickup", id: picker.id, name: picker.name, x: px, y: py };
  broadcastToAll(ev);
  onMegaPickupEvent(ev);
}
function onMegaSpawnEvent(ev) {
  // Aucune annonce (popup / son / toast) quand le Mega Cooking apparaît sur la carte :
  // seul le ramassage (onMegaPickupEvent) déclenche un retour visuel et sonore.
}
function onMegaPickupEvent(ev) {
  if (ev.fake) { onFakePickupEvent(ev); return; }
  const p = players[ev.id];
  if (p) p.megaT = MEGA_COOKING_BUFF;
  popups.push({ x: ev.x, y: ev.y, text: "🍗 MEGA COOKING !", life: 1.7, color: "#ffb347" });
  sfxMega();
  showToast("🍗 " + ev.name + " dévore le Mega Cooking : vitesse +" + Math.round((MEGA_SPEED_MULT - 1) * 100) + " %, capacités accélérées et vortex surchargé (" + MEGA_COOKING_BUFF + " s) !");
}

/* ----- Éclair de lumière (révélation sans dégâts) ----- */
function onLightFlashEvent() {
  flashScreenT = 1;
  flashBeaconT = LIGHT_FLASH_REVEAL;
  sfxFlash();
  const me = players[myId];
  showToast(me && me.role === "ghost" ? "⚡ Éclair de lumière ! Ta position est révélée !" : "⚡ Éclair de lumière ! Le fantôme est révélé !");
}

/* ----- Attaque vortex du fantôme (3 coups pour assommer un Traqueur) ----- */
function requestVortex(gp) {
  if (isHost) { fireVortex(gp); return; }
  if (conn) conn.send({ type: "vortexFire" });
}
function fireVortex(gp) {
  gp.charge = 0; gp.charging = false; gp.vortexCd = VORTEX_CD;
  for (const id in players) {
    const p = players[id];
    if (p.role !== "tracker" || p.fainted) continue;
    if (dist(gp.x, gp.y, p.x, p.y) <= VORTEX_RADIUS) hitTracker(p);
  }
  vortexRings.push({ x: gp.x, y: gp.y, r: 10, maxR: VORTEX_RADIUS, life: 1 });
  broadcastToAll({ type: "vortex", x: gp.x, y: gp.y, radius: VORTEX_RADIUS });
  sfxVortex();
}
function onVortexEvent(ev) {
  vortexRings.push({ x: ev.x, y: ev.y, r: 10, maxR: ev.radius, life: 1 });
  sfxVortex();
}
function hitTracker(p) {
  p.hp = Math.max(0, (p.hp == null ? TRACKER_MAX_HP : p.hp) - 1);
  const ev = { type: "hit", id: p.id, name: p.name, x: p.x, y: p.y, hp: p.hp };
  broadcastToAll(ev);
  onHitEvent(ev);
  if (p.hp <= 0) faintTracker(p);
}
function onHitEvent(ev) {
  const p = players[ev.id];
  if (p) p.hp = ev.hp;
  if (ev.hp > 0) {
    popups.push({ x: ev.x, y: ev.y, text: "💥 Touché ! " + ev.hp + "/" + TRACKER_MAX_HP, life: 1.1, color: "#ffb347" });
    sfxHit();
  }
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
  // Un Traqueur réveillé ne repart qu'avec 1 vie sur 3.
  f.fainted = false; f.reviveProgress = 0; f.hp = 1;
  broadcastToAll({ type: "revive", id: f.id, name: f.name, x: f.x, y: f.y, hp: 1 });
  popups.push({ x: f.x, y: f.y, text: "Réveillé !", life: 1, color: "#46e07a" });
  sfxRevive();
}
function onReviveEvent(ev) {
  const p = players[ev.id];
  if (p) { p.fainted = false; p.hp = 1; p.reviveProgress = 0; }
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

/* ----- Échange de rôle (hôte autoritaire) ----- */
function rolesSnapshot() {
  return {
    type: "roles",
    ghostId, ghostName,
    players: Object.values(players).map((p) => ({
      id: p.id, name: p.name, role: p.role, character: p.character || null,
      color: p.color, x: p.x, y: p.y,
    })),
  };
}
function performRoleSwap(aId, bId) {
  if (!isHost) return false;
  const a = players[aId], b = players[bId];
  if (!a || !b || a === b || a.role === b.role) return false;
  const oldGhost = a.role === "ghost" ? a : b;
  const oldTracker = a.role === "ghost" ? b : a;

  // Personnage libéré par le Traqueur qui devient Fantôme
  const oldChar = oldTracker.character ||
    CHAR_ORDER.find((c) => !Object.values(players).some((p) => p.id !== oldTracker.id && p.role === "tracker" && p.character === c)) ||
    CHAR_ORDER[0];

  // L'ancien Traqueur devient Fantôme (au centre du manoir)
  oldTracker.role = "ghost"; oldTracker.character = null; oldTracker.color = GHOST_COLOR;
  oldTracker.shining = false; oldTracker.fainted = false; oldTracker.reviveProgress = 0; oldTracker.goldT = 0; oldTracker.slowT = 0;
  resetGhostState(oldTracker);
  const gs = getGhostSpawn();
  oldTracker.x = gs.x; oldTracker.y = gs.y; oldTracker.rx = gs.x; oldTracker.ry = gs.y;

  // L'ancien Fantôme devient Traqueur (sur l'anneau de départ)
  oldGhost.role = "tracker"; oldGhost.character = oldChar;
  oldGhost.color = (CHARACTERS[oldChar] || {}).color || "#46e07a";
  oldGhost.fainted = false; oldGhost.reviveProgress = 0; oldGhost.battery = BATTERY_MAX; oldGhost.shining = false;
  oldGhost.sidestepT = 0; oldGhost.sidestepCd = 0; oldGhost.sidestepDir = 0;
  oldGhost.hp = TRACKER_MAX_HP; oldGhost.goldT = 0; oldGhost.megaT = 0; oldGhost.slowT = 0;
  oldGhost.dashT = 0; oldGhost.dashCd = 0;
  const trackerList = Object.values(players).filter((p) => p.role === "tracker");
  const ti = Math.max(0, trackerList.indexOf(oldGhost));
  const ts = getTrackerSpawn(ti, trackerList.length);
  oldGhost.x = ts.x; oldGhost.y = ts.y; oldGhost.rx = ts.x; oldGhost.ry = ts.y;

  ghostId = oldTracker.id; ghostName = oldTracker.name;
  revealedT = 0; lightFlashReveal = 0; flashBeaconT = 0; ghostCharging = false; ghostMega = false;
  for (const t of trackerList) t.ghostDist = dist(t.x, t.y, oldTracker.x, oldTracker.y);
  posEpoch++;

  closeSwapUI();
  broadcastToAll(rolesSnapshot());
  broadcastToAll({ type: "world", ...worldSnapshot() });
  showToast("🔄 Rôles échangés : " + oldTracker.name + " est le Fantôme Or, " + oldGhost.name + " devient Traqueur !");
  return true;
}
function applyRoles(d) {
  if (!d || !Array.isArray(d.players)) return;
  ghostId = d.ghostId;
  ghostName = d.ghostName || "";
  for (const info of d.players) {
    const p = players[info.id];
    if (!p) continue;
    const changed = p.role !== info.role;
    p.role = info.role;
    p.character = info.character || null;
    p.color = info.color || (info.role === "ghost" ? GHOST_COLOR : p.color);
    if (changed || d.silent) {
      if (typeof info.x === "number" && typeof info.y === "number") {
        p.x = info.x; p.y = info.y; p.rx = info.x; p.ry = info.y;
      }
      if (info.role === "ghost") {
        resetGhostState(p);
        p.shining = false; p.fainted = false; p.reviveProgress = 0; p.ghostDist = 0; p.goldT = 0; p.megaT = 0; p.slowT = 0;
        p.battery = BATTERY_MAX; p.hp = TRACKER_MAX_HP;
      } else {
        p.fainted = false; p.reviveProgress = 0; p.battery = BATTERY_MAX; p.shining = false;
        p.sidestepT = 0; p.sidestepCd = 0; p.sidestepDir = 0; p.ghostDist = 9999;
        p.hp = TRACKER_MAX_HP; p.goldT = 0; p.megaT = 0; p.slowT = 0; p.dashT = 0; p.dashCd = 0;
        p.charging = false; p.charge = 0; p.vortexCd = 0;
      }
    }
  }
  if (myId === ghostId) revealedT = 0;
  closeSwapUI();
  if (!d.silent) showToast("🔄 Rôles échangés : " + ghostName + " est le Fantôme Or !");
}

/* ----- Portails hantés : placement aléatoire + déplacement périodique ----- */
function pickRandomPortals() {
  const lamps = activeLamps;
  const out = [];
  for (let tries = 0; tries < 240 && out.length < 2; tries++) {
    const spot = findRandomFreeSpot(140, (x, y) => {
      for (const o of out) if (dist(x, y, o.x, o.y) < 360) return false;
      for (const l of lamps) if (dist(x, y, l.x, l.y) < 100) return false;
      return true;
    });
    if (spot) out.push(spot);
  }
  return out.length === 2 ? out : null;
}
function relocatePortals(announce = true) {
  const picked = pickRandomPortals();
  portalRelocateCd = PORTAL_RELOCATE_INTERVAL;
  if (!picked) return;
  activePortals = picked;
  if (announce) {
    broadcastToAll({ type: "portals", portals: activePortals.map((p) => ({ x: p.x, y: p.y })) });
    onPortalsRelocatedEvent(activePortals, true);
  }
}
function onPortalsRelocatedEvent(list, announce = true) {
  if (announce) {
    showToast("🌀 Les portails hantés se déplacent !");
    beep(520, 0.12, "sine", 0.08, 940);
  }
  if (!Array.isArray(list)) return;
  for (const p of list) {
    if (typeof fxRing === "function") fxRing(p.x, p.y, 10, 70, 0.55, "#b06cff", 4);
  }
}

/* ----- Lampadaires : placement aléatoire + déplacement périodique ----- */
function pickRandomLamps() {
  const count = (ACTIVE_MAP && Array.isArray(ACTIVE_MAP.lamps)) ? ACTIVE_MAP.lamps.length : 0;
  const out = [];
  for (let tries = 0; tries < 240 && out.length < count; tries++) {
    const spot = findRandomFreeSpot(140, (x, y) => {
      for (const o of out) if (dist(x, y, o.x, o.y) < 320) return false;
      for (const p of activePortals) if (dist(x, y, p.x, p.y) < 100) return false;
      return true;
    });
    if (spot) out.push(spot);
  }
  return out.length === count ? out : null;
}
function relocateLamps(announce = true) {
  const picked = pickRandomLamps();
  lampRelocateCd = LAMP_RELOCATE_INTERVAL;
  if (!picked) return;
  activeLamps = picked;
  if (announce) {
    broadcastToAll({ type: "lamps", lamps: activeLamps.map((p) => ({ x: p.x, y: p.y })) });
    onLampsRelocatedEvent(activeLamps, true);
  }
}
function onLampsRelocatedEvent(list, announce = true) {
  if (announce) {
    showToast("🏮 Les lampadaires se déplacent !");
    beep(440, 0.12, "sine", 0.08, 700);
  }
  if (!Array.isArray(list)) return;
  for (const p of list) {
    if (typeof fxRing === "function") fxRing(p.x, p.y, 10, 60, 0.5, "#ffd45e", 4);
  }
}

/* ----- Snapshot / apply (réseau) ----- */
function worldSnapshot() {
  const gp = players[ghostId];
  const visible = revealedT > 0 || lightFlashReveal > 0 || (gp && gp.dashT > 0);
  const ghost = {
    health: Math.max(0, Math.round(ghostHealth)),
    maxHealth: ghostMaxHealth,
    visible,
    x: visible && gp ? gp.x : null,
    y: visible && gp ? gp.y : null,
    dashing: gp ? gp.dashT > 0 : false,
    charging: gp ? !!gp.charging : false,
    mega: gp ? (gp.megaT || 0) > 0 : false,
    slow: gp ? (gp.slowT || 0) > 0 : false,
  };
  const trackers = Object.values(players).filter((p) => p.role === "tracker").map((t) => ({
    id: t.id, name: t.name, character: t.character, color: t.color,
    x: t.x, y: t.y, aim: t.aim,
    shining: t.shining && !t.fainted && t.battery > 0,
    battery: t.battery, fainted: t.fainted, reviveProgress: t.reviveProgress, ghostDist: t.ghostDist,
    hp: t.hp == null ? TRACKER_MAX_HP : t.hp, goldT: t.goldT || 0, megaT: t.megaT || 0, slowT: t.slowT || 0,
  }));
  return {
    // mapId : toujours une carte CONCRÈTE (la sélection « aléatoire » est résolue au lancement).
    phase, mapId: ACTIVE_MAP.id, timeLeft, countdown: startCountdown, lampLit: lampLit.map((v) => !!v), ghost, trackers, ghostName, ghostId, epoch: posEpoch,
    portals: activePortals.map((p) => ({ x: p.x, y: p.y })),
    lamps: activeLamps.map((p) => ({ x: p.x, y: p.y })),
    golden: goldenBatteries.map((b) => ({ id: b.id, x: b.x, y: b.y })),
    heals: ghostHeals.map((h) => ({ id: h.id, x: h.x, y: h.y })),
    mega: megaItem ? { x: megaItem.x, y: megaItem.y } : null,
  };
}

function applyWorld(d) {
  // Carte de l'hôte prioritaire : basculer avant d'appliquer positions et spawns.
  // On ne réapplique que si elle change (évite resize/UI à chaque snapshot) et on conserve
  // la sélection locale (sentinelle « aléatoire » comprise) : le mapId reçu est concret.
  if (d.mapId && (!ACTIVE_MAP || ACTIVE_MAP.id !== d.mapId)) {
    applyMapFromHost({ selected: selectedMapId, mapId: d.mapId });
  }
  phase = d.phase; timeLeft = d.timeLeft;
  startCountdown = Number(d.countdown) > 0 ? Number(d.countdown) : 0;
  if (Array.isArray(d.lampLit)) lampLit = d.lampLit.map((v) => !!v);
  if (Array.isArray(d.portals)) activePortals = d.portals.map((p) => ({ x: p.x, y: p.y }));
  if (Array.isArray(d.lamps)) activeLamps = d.lamps.map((p) => ({ x: p.x, y: p.y }));
  ghostHealth = d.ghost.health; ghostMaxHealth = d.ghost.maxHealth;
  const prevVisible = ghostVisible;
  ghostVisible = d.ghost.visible;
  if (d.ghost.x != null) { ghostX = d.ghost.x; ghostY = d.ghost.y; }
  if (ghostVisible && !prevVisible) { ghostRX = ghostX; ghostRY = ghostY; }
  ghostDashing = d.ghost.dashing; ghostCharging = d.ghost.charging; ghostMega = !!d.ghost.mega;
  if (d.ghostName) ghostName = d.ghostName;
  if (d.ghostId) ghostId = d.ghostId;

  const epochChanged = d.epoch !== undefined && d.epoch !== worldEpoch;
  if (d.epoch !== undefined) worldEpoch = d.epoch;

  const next = {};
  for (const ts of d.trackers) {
    const ex = players[ts.id];
    if (ex) {
      ex.name = ts.name; ex.character = ts.character; ex.color = ts.color;
      ex.battery = ts.battery; ex.fainted = ts.fainted;
      ex.reviveProgress = ts.reviveProgress; ex.ghostDist = ts.ghostDist;
      ex.hp = ts.hp == null ? TRACKER_MAX_HP : ts.hp;
      ex.goldT = ts.goldT || 0; ex.megaT = ts.megaT || 0; ex.slowT = ts.slowT || 0;
      if (ts.id !== myId) {
        if (dist(ex.x, ex.y, ts.x, ts.y) > 240) { ex.rx = ts.x; ex.ry = ts.y; }
        ex.x = ts.x; ex.y = ts.y; ex.aim = ts.aim; ex.shining = ts.shining;
      }
      else if (epochChanged) { ex.x = ts.x; ex.y = ts.y; ex.rx = ts.x; ex.ry = ts.y; ex.aim = ts.aim; ex.shining = ts.shining; }
      next[ts.id] = ex;
    } else {
      next[ts.id] = { ...ts, role: "tracker", rx: ts.x, ry: ts.y, isSelf: ts.id === myId,
        sidestepT: 0, sidestepCd: 0, sidestepDir: 0, hp: ts.hp == null ? TRACKER_MAX_HP : ts.hp,
        goldT: ts.goldT || 0, megaT: ts.megaT || 0, slowT: ts.slowT || 0 };
    }
  }
  if (players[myId] && !next[myId]) next[myId] = players[myId];
  for (const k in players) if (!next[k]) delete players[k];
  for (const k in next) players[k] = next[k];

  if (epochChanged) {
    const self = players[myId];
    if (self && self.role === "ghost") {
      const sp = getGhostSpawn();
      self.x = sp.x; self.y = sp.y; self.rx = sp.x; self.ry = sp.y;
      self.charge = 0; self.charging = false;
    }
  }

  goldenBatteries.length = 0;
  for (const g of d.golden || []) goldenBatteries.push({ id: g.id, x: g.x, y: g.y });
  ghostHeals.length = 0;
  for (const h of d.heals || []) ghostHeals.push({ id: h.id, x: h.x, y: h.y });
  megaItem = d.mega ? { x: d.mega.x, y: d.mega.y } : null;

  updateOverlays();
}

/* ----- Lancer / relancer la partie ----- */
function startMatch() {
  // La carte est appliquée avant de placer les joueurs et les objets.
  // Règle : avec la sélection « aléatoire » (MAP_RANDOM_ID), la PREMIÈRE manche joue la carte
  // déjà prévisualisée dans le salon (aucun re-tirage) ; une REVANCHE (phase « over » avant
  // mutation) re-tire une autre carte concrète. Une sélection concrète garde toujours sa carte.
  const sel = getSelectedMapId();
  const randomSel = sel === MAP_RANDOM_ID;
  const isRematch = phase === "over";
  if (randomSel && isRematch) {
    setActiveMap(sel);
  } else if (ACTIVE_MAP) {
    setActiveMap(ACTIVE_MAP.id);
  } else {
    setActiveMap(sel);
  }
  // setActiveMap(ACTIVE_MAP.id) écraserait la sentinelle « aléatoire » : on la conserve pour
  // que la revanche suivante puisse re-tirer et que le libellé du salon reste juste.
  if (randomSel) selectedMapId = MAP_RANDOM_ID;
  if (typeof resize === "function") resize();

  // Rôles aléatoires à chaque manche (première partie comme revanche) :
  // un joueur tiré au sort devient Fantôme Or, tous les autres sont Traqueurs.
  // On exclut l'ancien Fantôme tant qu'il y a d'autres joueurs, pour garantir
  // une vraie rotation du rôle à chaque revanche.
  const allPlayers = Object.values(players).filter((p) => p.role === "ghost" || p.role === "tracker");
  const candidates = allPlayers.length > 1 ? allPlayers.filter((p) => p.id !== ghostId) : allPlayers;
  const pool = candidates.length ? candidates : allPlayers;
  const ghostPick = pool.length ? pool[Math.floor(Math.random() * pool.length)] : null;
  const trackers = [];
  let ti = 0;
  for (const p of allPlayers) {
    if (p === ghostPick) {
      p.role = "ghost"; p.character = null; p.color = GHOST_COLOR;
      resetGhostState(p);
      p.shining = false; p.fainted = false; p.reviveProgress = 0; p.goldT = 0; p.megaT = 0; p.slowT = 0;
      p.battery = BATTERY_MAX; p.hp = TRACKER_MAX_HP;
    } else {
      const ch = CHAR_ORDER[ti % CHAR_ORDER.length];
      p.role = "tracker"; p.character = ch;
      p.color = (CHARACTERS[ch] || {}).color || "#46e07a";
      p.fainted = false; p.reviveProgress = 0; p.battery = BATTERY_MAX; p.shining = false;
      p.sidestepT = 0; p.sidestepCd = 0; p.sidestepDir = 0; p.ghostDist = 9999;
      p.hp = TRACKER_MAX_HP; p.goldT = 0; p.megaT = 0; p.slowT = 0;
      p.dashT = 0; p.dashCd = 0; p.charging = false; p.charge = 0; p.vortexCd = 0;
      trackers.push(p);
      ti++;
    }
  }
  if (ghostPick) { ghostId = ghostPick.id; ghostName = ghostPick.name; }
  else { ghostId = null; ghostName = ""; }

  // La vie max du Fantôme dépend du nombre de Traqueurs (1→81, 2→131, 3→181, 4→231).
  ghostMaxHealth = computeGhostMaxHealth(trackers.length);
  ghostHealth = ghostMaxHealth;
  timeLeft = MATCH_TIME; revealedT = 0;
  startCountdown = START_COUNTDOWN;
  lightFlashReveal = 0; lightFlashCd = rand(LIGHT_FLASH_MIN, LIGHT_FLASH_MAX);
  flashScreenT = 0; flashBeaconT = 0;
  ghostVisible = false; ghostCharging = false; ghostMega = false;
  winnerKind = null; overReason = "";

  goldenBatteries.length = 0; goldenNextId = 1;
  goldenSpawnCd = rand(GOLDEN_BATTERY_SPAWN_MIN, GOLDEN_BATTERY_SPAWN_MAX);
  ghostHeals.length = 0; ghostHealNextId = 1;
  ghostHealSpawnCd = rand(GHOST_HEAL_SPAWN_MIN, GHOST_HEAL_SPAWN_MAX);
  megaItem = null; megaRespawnCd = 0;
  const mapLamps = activeLamps;
  lampLit = mapLamps.map(() => Math.random() < 0.5);
  lampTimers = mapLamps.map(() => rand(LAMP_TOGGLE_MIN, LAMP_TOGGLE_MAX));
  for (const p of Object.values(players)) { p.vx = 0; p.vy = 0; p.portalCd = 0; }
  posEpoch++;

  // Placement APRÈS l'attribution des rôles.
  const gp = ghostPick;
  if (gp) {
    const sp = getGhostSpawn();
    gp.x = sp.x; gp.y = sp.y; gp.rx = gp.x; gp.ry = gp.y;
  }
  trackers.forEach((t, i) => {
    const sp = getTrackerSpawn(i, trackers.length);
    t.x = sp.x; t.y = sp.y; t.rx = t.x; t.ry = t.y;
  });
  // Portails et lampadaires : position aléatoire à chaque début de partie, puis toutes les 30 s.
  relocatePortals(false);
  relocateLamps(false);
  spawnGoldenBattery(false);
  spawnGoldenBattery(false);
  spawnGhostHeal(false);
  spawnGhostHeal(false);
  if (!spawnMegaItem(false)) megaRespawnCd = 2;
  vortexRings.length = 0; popups.length = 0;
  phase = "playing";
  // Rôles silencieux (sans toast « Rôles échangés ») puis snapshot du monde.
  broadcastToAll({ ...rolesSnapshot(), silent: true });
  broadcastToAll({ type: "world", ...worldSnapshot() });
  updateOverlays();
}
