/* ============================================================
   RENDER — dessin canvas, interpolation, vue selon le rôle
   + FX de game feel (secousses, flashs, particules, traînées)
   ============================================================ */
"use strict";

let fxViewW = 0, fxViewH = 0, fxDpr = 1;

function resize() {
  const rect = canvas.parentElement.getBoundingClientRect();
  const w = Math.max(320, rect.width);
  const h = Math.max(240, rect.height);
  const dpr = window.devicePixelRatio || 1;
  canvas.width = Math.round(w * dpr);
  canvas.height = Math.round(h * dpr);
  canvas.style.width = w + "px";
  canvas.style.height = h + "px";
  ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
  scale = Math.min(w / WORLD_W, h / WORLD_H);
  offX = (w - WORLD_W * scale) / 2;
  offY = (h - WORLD_H * scale) / 2;
  fxViewW = w; fxViewH = h; fxDpr = dpr;
}
window.addEventListener("resize", () => { if (running) resize(); });

function hexA(hex, a) {
  const n = parseInt(hex.slice(1), 16);
  return `rgba(${(n >> 16) & 255},${(n >> 8) & 255},${n & 255},${a})`;
}

function drawMansion() {
  const tile = 48;
  for (let y = 0; y < WORLD_H; y += tile) {
    for (let x = 0; x < WORLD_W; x += tile) {
      const even = ((x / tile) + (y / tile)) % 2 === 0;
      ctx.fillStyle = even ? "#1b1030" : "#221440";
      ctx.fillRect(x, y, tile, tile);
    }
  }
  ctx.fillStyle = "rgba(120,40,60,0.25)";
  ctx.fillRect(WORLD_W / 2 - 180, WORLD_H / 2 - 110, 360, 220);
  ctx.strokeStyle = "rgba(200,120,140,0.25)";
  ctx.lineWidth = 3;
  ctx.strokeRect(WORLD_W / 2 - 180, WORLD_H / 2 - 110, 360, 220);
  ctx.fillStyle = "#2a1a4a";
  ctx.fillRect(0, 0, WORLD_W, WALL);
  ctx.fillRect(0, WORLD_H - WALL, WORLD_W, WALL);
  ctx.fillRect(0, 0, WALL, WORLD_H);
  ctx.fillRect(WORLD_W - WALL, 0, WALL, WORLD_H);
  ctx.strokeStyle = "rgba(120,90,200,0.4)";
  ctx.lineWidth = 2;
  ctx.strokeRect(WALL, WALL, WORLD_W - 2 * WALL, WORLD_H - 2 * WALL);
  const g = ctx.createRadialGradient(WORLD_W / 2, WORLD_H / 2, 120, WORLD_W / 2, WORLD_H / 2, 520);
  g.addColorStop(0, "rgba(0,0,0,0)");
  g.addColorStop(1, "rgba(0,0,0,0.55)");
  ctx.fillStyle = g;
  ctx.fillRect(0, 0, WORLD_W, WORLD_H);
}

function drawTracker(p) {
  const x = p.rx, y = p.ry;
  ctx.save();
  // cône de lampe
  if (p.shining && p.battery > 0 && !p.fainted) {
    const grad = ctx.createRadialGradient(x, y, 10, x, y, FLASH_RANGE);
    grad.addColorStop(0, "rgba(255,240,180,0.35)");
    grad.addColorStop(1, "rgba(255,240,180,0)");
    ctx.fillStyle = grad;
    ctx.beginPath();
    ctx.moveTo(x, y);
    ctx.arc(x, y, FLASH_RANGE, p.aim - CONE_HALF, p.aim + CONE_HALF);
    ctx.closePath();
    ctx.fill();
  }
  // ombre
  ctx.fillStyle = "rgba(0,0,0,0.35)";
  ctx.beginPath(); ctx.ellipse(x, y + 16, 15, 6, 0, 0, Math.PI * 2); ctx.fill();
  // corps (couleur du personnage)
  ctx.fillStyle = p.color;
  ctx.beginPath(); ctx.ellipse(x, y + 6, 13, 15, 0, 0, Math.PI * 2); ctx.fill();
  // tête
  ctx.fillStyle = "#ffd9b0";
  ctx.beginPath(); ctx.arc(x, y - 8, 11, 0, Math.PI * 2); ctx.fill();
  // casquette
  ctx.fillStyle = p.color;
  ctx.beginPath(); ctx.arc(x, y - 12, 11, Math.PI, 0); ctx.fill();
  ctx.fillRect(x - 11, y - 13, 22, 4);
  // yeux (croix si assommé)
  ctx.fillStyle = "#1a1030";
  if (p.fainted) {
    ctx.strokeStyle = "#1a1030"; ctx.lineWidth = 2;
    ctx.beginPath(); ctx.moveTo(x - 6, y - 10); ctx.lineTo(x - 2, y - 6); ctx.moveTo(x - 2, y - 10); ctx.lineTo(x - 6, y - 6); ctx.stroke();
    ctx.beginPath(); ctx.moveTo(x + 2, y - 10); ctx.lineTo(x + 6, y - 6); ctx.moveTo(x + 6, y - 10); ctx.lineTo(x + 2, y - 6); ctx.stroke();
  } else {
    ctx.beginPath(); ctx.arc(x - 4, y - 8, 2, 0, Math.PI * 2); ctx.fill();
    ctx.beginPath(); ctx.arc(x + 4, y - 8, 2, 0, Math.PI * 2); ctx.fill();
  }
  // nom
  ctx.fillStyle = p.isSelf ? "#46e07a" : "#cfc6ee";
  ctx.font = "600 12px Nunito, sans-serif";
  ctx.textAlign = "center";
  ctx.fillText(p.name + (p.isSelf ? " (toi)" : ""), x, y - 26);
  // assommé : étoiles + barre de réveil
  if (p.fainted) {
    ctx.fillStyle = "#ffd45e";
    for (let i = 0; i < 3; i++) {
      const a = ghostWob * 1.5 + i * (Math.PI * 2 / 3);
      ctx.beginPath(); ctx.arc(x + Math.cos(a) * 16, y - 20 + Math.sin(a) * 5, 3, 0, Math.PI * 2); ctx.fill();
    }
    if (p.reviveProgress > 0) {
      ctx.fillStyle = "rgba(0,0,0,0.4)";
      ctx.fillRect(x - 20, y + 22, 40, 5);
      ctx.fillStyle = "#46e07a";
      ctx.fillRect(x - 20, y + 22, 40 * clamp(p.reviveProgress / REVIVE_TIME, 0, 1), 5);
    }
  }
  ctx.restore();
}

function drawGhostEntity(x, y) {
  const size = 26;
  ctx.save();
  const glow = ctx.createRadialGradient(x, y, 4, x, y, size * 2.4);
  glow.addColorStop(0, "rgba(255,212,94,0.5)");
  glow.addColorStop(1, "rgba(255,212,94,0)");
  ctx.fillStyle = glow;
  ctx.beginPath(); ctx.arc(x, y, size * 2.4, 0, Math.PI * 2); ctx.fill();

  ctx.fillStyle = GHOST_COLOR;
  ctx.beginPath();
  ctx.arc(x, y - size * 0.2, size, Math.PI, 0);
  const bottom = y + size * 0.7;
  ctx.lineTo(x + size, bottom);
  for (let i = 0; i <= 4; i++) {
    const wx = x + size - (i * (2 * size) / 4);
    const wy = bottom + (i % 2 === 0 ? 8 : -2) + Math.sin(ghostWob + i) * 2;
    ctx.lineTo(wx, wy);
  }
  ctx.closePath();
  ctx.fill();

  ctx.fillStyle = "#1a1030";
  ctx.beginPath(); ctx.ellipse(x - size * 0.35, y - size * 0.25, size * 0.16, size * 0.24, 0, 0, Math.PI * 2); ctx.fill();
  ctx.beginPath(); ctx.ellipse(x + size * 0.35, y - size * 0.25, size * 0.16, size * 0.24, 0, 0, Math.PI * 2); ctx.fill();
  ctx.beginPath(); ctx.ellipse(x, y + size * 0.15, size * 0.14, size * 0.2, 0, 0, Math.PI * 2); ctx.fill();
  ctx.restore();
}

/* ============================================================
   FX — game feel : secousses, flashs, particules, traînées
   Tout est procédural et respecte prefers-reduced-motion.
   API exposée aux autres modules :
     fxShake(force), fxBurst(x, y, color, count, speed, opts),
     fxRing(x, y, r0, maxR, life, color, width),
     fxFloatText(x, y, texte, color, size), fxPickup(x, y, kind)
   ============================================================ */
const FX_GOLD = "#ffd45e", FX_WHITE = "#fff6d8", FX_VIOLET = "#b06cff",
      FX_PINK = "#ff5d73", FX_GREEN = "#46e07a", FX_BLUE = "#5db2ff",
      FX_ORANGE = "#ff9d2e", FX_AMBER = "#ffb347";
const FX_STORE_KEY = "gm_fx_enabled_v1";
const FX_MAX_PARTS = 240;
const fxReducedQuery = (typeof window !== "undefined" && typeof window.matchMedia === "function")
  ? window.matchMedia("(prefers-reduced-motion: reduce)") : null;

const ghpTrailEl = $("ghpTrail"), contactCalloutEl = $("contactCallout"), fxBtnEl = $("fxBtn");

const fxState = {
  t: 0, enabled: true,
  trauma: 0, shakeX: 0, shakeY: 0,
  hitHeat: 0, hitPulse: 0, hitPulseCd: 0, prevHealCd: 0,
  vortexFlash: 0, faintFlash: 0, reviveFlash: 0, startFlash: 0,
  particles: [], rings: [], after: [], floaters: [], motes: [],
  prevHealth: null, prevPhase: null,
  prevFainted: {}, prevBattery: {}, prevMega: {}, prevPickupCd: {}, prevSidestepCd: {}, prevSidestepT: {},
  prevDashCd: null, prevVortexCd: null, prevGhostMega: 0, prevSelfRole: null,
  seenRings: typeof WeakSet === "function" ? new WeakSet() : null,
  ghostDashPrev: false, ghostPrevX: null, ghostPrevY: null, prevHasG: false,
  trailAcc: 0, wispAcc: 0, beamAcc: {}, sidestepAcc: {}, chargeAcc: 0, hitSparkAcc: 0,
  hpTrail: 1, hpTrailHold: 0, hpShakeT: 0, trailWidth: -1,
  contactOn: false,
  fogSprites: null,
};

function fxReduced() {
  return !fxState.enabled || !!(fxReducedQuery && fxReducedQuery.matches);
}

const fxGlowCache = {};
function fxGlowSprite(color) {
  let c = fxGlowCache[color];
  if (c) return c;
  c = document.createElement("canvas"); c.width = c.height = 64;
  const g = c.getContext("2d");
  const grad = g.createRadialGradient(32, 32, 0, 32, 32, 32);
  grad.addColorStop(0, hexA(color, 1));
  grad.addColorStop(0.28, hexA(color, 0.72));
  grad.addColorStop(0.62, hexA(color, 0.2));
  grad.addColorStop(1, hexA(color, 0));
  g.fillStyle = grad; g.fillRect(0, 0, 64, 64);
  fxGlowCache[color] = c;
  return c;
}
function fxFogSprite(color) {
  const c = document.createElement("canvas"); c.width = c.height = 256;
  const g = c.getContext("2d");
  const grad = g.createRadialGradient(128, 128, 10, 128, 128, 128);
  grad.addColorStop(0, hexA(color, 0.5));
  grad.addColorStop(0.5, hexA(color, 0.2));
  grad.addColorStop(1, hexA(color, 0));
  g.fillStyle = grad; g.fillRect(0, 0, 256, 256);
  return c;
}
function fxMakeMote() {
  return {
    x: Math.random() * WORLD_W, y: Math.random() * WORLD_H,
    ph: Math.random() * Math.PI * 2, sp: 0.4 + Math.random() * 0.9,
    r: 2.2 + Math.random() * 3.2, hue: Math.random() < 0.5 ? FX_GOLD : "#c9b8ff",
  };
}

/* ---------------- Émission d'effets ---------------- */
function fxAddParticle(p) {
  if (fxReduced()) return;
  if (fxState.particles.length >= FX_MAX_PARTS) fxState.particles.shift();
  fxState.particles.push(p);
}
function fxBurst(x, y, color, count, speed, opts) {
  if (fxReduced()) return;
  opts = opts || {};
  const dir = opts.dir, spread = opts.spread != null ? opts.spread : Math.PI;
  const lifeMin = opts.lifeMin != null ? opts.lifeMin : 0.28;
  const lifeMax = opts.lifeMax != null ? opts.lifeMax : 0.62;
  const sizeMin = opts.sizeMin != null ? opts.sizeMin : 2;
  const sizeMax = opts.sizeMax != null ? opts.sizeMax : 4.5;
  const sparkChance = opts.sparkChance != null ? opts.sparkChance : 0.55;
  const grav = opts.grav || 0;
  const drag = opts.drag != null ? opts.drag : 2.4;
  for (let i = 0; i < count; i++) {
    const a = dir != null ? dir + rand(-spread, spread) : rand(0, Math.PI * 2);
    const sp = rand(speed * 0.3, speed);
    const l = rand(lifeMin, lifeMax);
    fxAddParticle({
      x: x + rand(-4, 4), y: y + rand(-4, 4),
      vx: Math.cos(a) * sp, vy: Math.sin(a) * sp,
      life: l, maxLife: l, size: rand(sizeMin, sizeMax),
      color: color, drag: drag, grav: grav,
      kind: Math.random() < sparkChance ? "spark" : "dot",
    });
  }
}
function fxRing(x, y, r0, maxR, life, color, width) {
  if (fxReduced()) return;
  fxState.rings.push({ x: x, y: y, r0: r0, r: r0, maxR: maxR, life: life, maxLife: life, color: color, width: width || 4 });
}
function fxFloatText(x, y, text, color, size) {
  if (!fxState.enabled) return;
  fxState.floaters.push({ x: x, y: y, text: text, color: color || FX_GOLD, life: 0.95, maxLife: 0.95, size: size || 18 });
  if (fxState.floaters.length > 14) fxState.floaters.shift();
}
function fxShake(amount) {
  if (fxReduced()) return;
  fxState.trauma = clamp(fxState.trauma + amount, 0, 1);
}
function fxHpShake() {
  if (!ghostHpWrap) return;
  ghostHpWrap.classList.remove("hit-shake");
  void ghostHpWrap.offsetWidth; // relance l'animation CSS
  ghostHpWrap.classList.add("hit-shake");
  fxState.hpShakeT = 0.32;
}

/* ---------------- Réactions aux événements de jeu ---------------- */
function fxOnVortexRelease(r) {
  fxShake(0.62);
  fxState.vortexFlash = Math.max(fxState.vortexFlash, 1);
  if (fxReduced()) return;
  fxRing(r.x, r.y, 18, r.maxR * 1.1, 0.5, FX_VIOLET, 10);
  fxRing(r.x, r.y, 10, r.maxR * 0.74, 0.36, FX_WHITE, 4);
  fxRing(r.x, r.y, 30, r.maxR * 0.5, 0.58, FX_PINK, 3);
  fxBurst(r.x, r.y, FX_VIOLET, 28, 360, { sparkChance: 0.62, sizeMin: 2.5, sizeMax: 5.5, lifeMin: 0.3, lifeMax: 0.7 });
  fxBurst(r.x, r.y, FX_WHITE, 12, 270, { sparkChance: 0.5, lifeMax: 0.5 });
  fxBurst(r.x, r.y, FX_PINK, 10, 200, { sparkChance: 0.4, lifeMax: 0.55 });
  fxAddParticle({ x: r.x, y: r.y, vx: 0, vy: 0, life: 0.22, maxLife: 0.22, size: r.maxR * 1.3, color: FX_VIOLET, drag: 0, grav: 0, kind: "dot" });
  fxFloatText(r.x, r.y - 46, "VORTEX !", FX_VIOLET, 22);
}
function fxOnTrackerFaint(p) {
  const local = p.id === myId;
  fxShake(local ? 0.7 : 0.45);
  fxState.faintFlash = Math.max(fxState.faintFlash, local ? 1 : 0.7);
  fxBurst(p.rx, p.ry, FX_VIOLET, 22, 260, { sparkChance: 0.6, sizeMax: 5 });
  fxBurst(p.rx, p.ry, FX_PINK, 12, 190, { sparkChance: 0.5 });
  fxBurst(p.rx, p.ry, FX_WHITE, 8, 150, { sparkChance: 0.2 });
  fxRing(p.rx, p.ry, 14, 96, 0.45, FX_PINK, 6);
  fxRing(p.rx, p.ry, 8, 62, 0.32, FX_WHITE, 3);
}
function fxOnTrackerRevive(p) {
  const local = p.id === myId;
  fxShake(local ? 0.25 : 0.12);
  fxState.reviveFlash = Math.max(fxState.reviveFlash, local ? 0.9 : 0.55);
  fxBurst(p.rx, p.ry, FX_GREEN, 20, 190, { sparkChance: 0.35, grav: -140, lifeMax: 0.8 });
  fxBurst(p.rx, p.ry, FX_GOLD, 10, 130, { sparkChance: 0.25, grav: -110, lifeMax: 0.8 });
  fxRing(p.rx, p.ry, 14, 86, 0.5, FX_GREEN, 5);
}
function fxOnPickup(x, y, kind) {
  fxShake(0.14);
  if (kind === "megacook") {
    fxBurst(x, y, FX_ORANGE, 20, 230, { sparkChance: 0.45, sizeMax: 5 });
    fxBurst(x, y, FX_GOLD, 14, 160, { sparkChance: 0.3 });
    fxRing(x, y, 16, 104, 0.5, FX_AMBER, 6);
    fxFloatText(x, y - 42, "🍗 Mega Cooking !", FX_AMBER, 20);
  } else {
    fxBurst(x, y, FX_GOLD, 18, 210, { sparkChance: 0.55 });
    fxBurst(x, y, FX_WHITE, 8, 140, { sparkChance: 0.25 });
    fxRing(x, y, 14, 90, 0.45, FX_GOLD, 5);
    fxFloatText(x, y - 40, "✨ Batterie dorée !", FX_GOLD, 19);
  }
}
/* Conservé pour les autres modules (pickups, rôles…) */
function fxPickup(x, y, kind) { fxOnPickup(x, y, kind || "battery"); }

/* ---------------- Mise à jour par frame ---------------- */
function fxUpdate(dt) {
  dt = Math.min(Math.max(dt || 0, 0), 0.05);
  fxState.t += dt;

  // décroissances
  fxState.trauma = Math.max(0, fxState.trauma - dt * 1.6);
  fxState.hitPulse = Math.max(0, fxState.hitPulse - dt * 3.2);
  fxState.hitPulseCd = Math.max(0, fxState.hitPulseCd - dt);
  fxState.prevHealCd = Math.max(0, fxState.prevHealCd - dt);
  fxState.vortexFlash = Math.max(0, fxState.vortexFlash - dt * 2.2);
  fxState.faintFlash = Math.max(0, fxState.faintFlash - dt * 2.2);
  fxState.reviveFlash = Math.max(0, fxState.reviveFlash - dt * 2.0);
  fxState.startFlash = Math.max(0, fxState.startFlash - dt * 1.8);
  for (const k in fxState.prevPickupCd) fxState.prevPickupCd[k] = Math.max(0, fxState.prevPickupCd[k] - dt);

  // secousse (trauma² + grondement continu quand le fantôme est éclairé)
  if (fxReduced()) {
    fxState.trauma = 0; fxState.shakeX = 0; fxState.shakeY = 0;
  } else {
    const amp = fxState.trauma * fxState.trauma * 10 + fxState.hitHeat * 1.4;
    const t = fxState.t * 46;
    fxState.shakeX = (Math.sin(t * 1.31 + 0.7) + 0.45 * Math.sin(t * 2.73 + 1.9)) * amp;
    fxState.shakeY = (Math.cos(t * 1.67 + 0.2) + 0.45 * Math.sin(t * 3.11 + 0.4)) * amp;
  }

  const me = players[myId];
  const gp = players[ghostId];
  const playing = phase === "playing";
  let justEntered = false;

  // changement de phase : on remet les bases à zéro (pas de faux événements)
  if (fxState.prevPhase !== phase) {
    justEntered = true;
    fxState.prevPhase = phase;
    if (playing) {
      fxState.startFlash = 1;
      fxState.trauma = 0; fxState.hitHeat = 0; fxState.hitPulse = 0; fxState.hitPulseCd = 0;
      fxState.prevHealth = ghostHealth;
      fxState.prevFainted = {}; fxState.prevBattery = {}; fxState.prevMega = {};
      fxState.prevPickupCd = {}; fxState.prevSidestepCd = {}; fxState.prevSidestepT = {};
      fxState.prevDashCd = gp ? gp.dashCd : null;
      fxState.prevVortexCd = gp ? gp.vortexCd : null;
      fxState.prevGhostMega = gp ? (gp.megaT || 0) : 0;
      for (const id in players) {
        const p = players[id];
        if (p.role === "tracker") {
          fxState.prevFainted[id] = !!p.fainted;
          fxState.prevBattery[id] = p.battery;
          fxState.prevMega[id] = p.megaT || 0;
          fxState.prevSidestepCd[id] = p.sidestepCd || 0;
          fxState.prevSidestepT[id] = p.sidestepT || 0;
        }
      }
      fxState.hpTrail = clamp(ghostHealth / (ghostMaxHealth || GHOST_HP), 0, 1);
      fxState.hpTrailHold = 0;
      fxState.ghostDashPrev = false; fxState.prevHasG = false;
      fxState.ghostPrevX = null; fxState.ghostPrevY = null;
      fxState.particles.length = 0; fxState.rings.length = 0;
      fxState.after.length = 0; fxState.floaters.length = 0;
      fxState.chargeAcc = 0; fxState.trailAcc = 0; fxState.wispAcc = 0;
    }
  }

  // échange de rôle (feedback)
  const selfRole = me ? me.role : null;
  if (playing) {
    if (fxState.prevSelfRole && selfRole && fxState.prevSelfRole !== selfRole && !justEntered) {
      fxState.vortexFlash = Math.max(fxState.vortexFlash, 0.8);
      fxFloatText(WORLD_W / 2, WORLD_H / 2 - 60, "🎭 Rôles échangés !", FX_VIOLET, 22);
    }
    fxState.prevSelfRole = selfRole;
  } else {
    fxState.prevSelfRole = null;
  }

  if (playing && !justEntered) {
    const ghostIsMine = !!(me && me.role === "ghost");
    let gx = null, gy = null;
    if (ghostIsMine && gp) { gx = gp.rx; gy = gp.ry; }
    else if (ghostVisible) { gx = ghostRX; gy = ghostRY; }

    // --- fantôme éclairé / dégâts / soins ---
    const hpPrev = fxState.prevHealth == null ? ghostHealth : fxState.prevHealth;
    const dmg = hpPrev - ghostHealth;
    if (dmg > 0.0001) {
      const fresh = fxState.hitHeat < 0.12;
      fxState.hitHeat = Math.min(1, fxState.hitHeat + dt * 5 + Math.min(1, dmg) * 0.06);
      fxState.hpTrailHold = 0.38;
      if (fresh) {
        fxState.hitPulse = 1; fxState.hitPulseCd = 0.55;
        fxHpShake(); fxShake(0.3);
        if (gx != null) {
          fxBurst(gx, gy, ghostIsMine ? FX_PINK : FX_GOLD, 12, 190, { sparkChance: 0.7 });
          fxBurst(gx, gy, FX_WHITE, 6, 130, { sparkChance: 0.25, sizeMax: 3.5 });
          fxRing(gx, gy, 12, 74, 0.34, ghostIsMine ? FX_PINK : FX_GOLD, 4);
          fxFloatText(gx, gy - 40, ghostIsMine ? "TOUCHÉ !" : "CONTACT !", ghostIsMine ? FX_PINK : FX_GOLD, ghostIsMine ? 20 : 18);
        }
      } else if (fxState.hitPulseCd <= 0) {
        fxState.hitPulseCd = 0.55; fxState.hitPulse = 0.55;
        fxHpShake(); fxShake(0.12);
        if (gx != null) fxBurst(gx, gy, ghostIsMine ? FX_PINK : FX_GOLD, 4, 130, { sparkChance: 0.7, sizeMax: 3.5 });
      }
    } else {
      fxState.hitHeat = Math.max(0, fxState.hitHeat - dt * 2.6);
      if (dmg < -0.5 && fxState.prevHealCd <= 0) {
        fxState.prevHealCd = 0.7;
        const hx = gx != null ? gx : WORLD_W / 2, hy = gy != null ? gy : WORLD_H / 2;
        fxBurst(hx, hy, FX_GREEN, 16, 170, { sparkChance: 0.35, grav: -90, lifeMax: 0.8 });
        fxBurst(hx, hy, FX_GOLD, 10, 120, { sparkChance: 0.3, grav: -60, lifeMax: 0.8 });
        fxRing(hx, hy, 16, 90, 0.45, FX_GREEN, 5);
        fxFloatText(hx, hy - 40, "💛 Soin !", FX_GREEN, 19);
      }
    }
    fxState.prevHealth = ghostHealth;

    // étincelles continues tant que le fantôme est éclairé
    if (fxState.hitHeat > 0.25 && gx != null && !fxReduced()) {
      fxState.hitSparkAcc += dt;
      if (fxState.hitSparkAcc >= 0.085) {
        fxState.hitSparkAcc = 0;
        fxBurst(gx + rand(-10, 10), gy + rand(-10, 10), ghostIsMine ? FX_PINK : FX_GOLD, 2, 120, { sparkChance: 0.6, sizeMax: 3.4, lifeMax: 0.4 });
      }
    } else fxState.hitSparkAcc = 0;

    // --- traqueurs : K.O., réveil, pickups ---
    for (const id in players) {
      const p = players[id];
      if (p.role !== "tracker") continue;
      const wasFainted = !!fxState.prevFainted[id];
      if (p.fainted && !wasFainted) fxOnTrackerFaint(p);
      else if (!p.fainted && wasFainted) fxOnTrackerRevive(p);
      fxState.prevFainted[id] = !!p.fainted;

      const pb = fxState.prevBattery[id];
      if (!p.fainted && pb != null && p.battery - pb > 9 && (fxState.prevPickupCd[id] || 0) <= 0) {
        fxState.prevPickupCd[id] = 0.6;
        fxOnPickup(p.rx, p.ry, "battery");
      }
      fxState.prevBattery[id] = p.battery;

      const pm = fxState.prevMega[id] || 0;
      if (!p.fainted && (p.megaT || 0) - pm > 1 && (fxState.prevPickupCd[id] || 0) <= 0) {
        fxState.prevPickupCd[id] = 0.6;
        fxOnPickup(p.rx, p.ry, "megacook");
      }
      fxState.prevMega[id] = p.megaT || 0;

      const ps = fxState.prevSidestepCd[id];
      if (ps != null && p.sidestepCd > 0.25 && ps - p.sidestepCd > 0.4) fxOnPickup(p.rx, p.ry, "megacook");
      fxState.prevSidestepCd[id] = p.sidestepCd || 0;
    }

    // --- fantôme : Mega Cooking / recharges de talents ---
    if (gp) {
      const gm = fxState.prevGhostMega || 0;
      if ((gp.megaT || 0) - gm > 1 && fxState.prevHealCd <= 0) {
        fxState.prevHealCd = 0.7;
        fxOnPickup(gp.rx, gp.ry, "megacook");
      }
      fxState.prevGhostMega = gp.megaT || 0;
      if (fxState.prevDashCd != null && gp.dashCd > 0.3 && fxState.prevDashCd - gp.dashCd > 0.5) fxOnPickup(gp.rx, gp.ry, "megacook");
      if (fxState.prevVortexCd != null && gp.vortexCd > 0.3 && fxState.prevVortexCd - gp.vortexCd > 0.5) fxOnPickup(gp.rx, gp.ry, "megacook");
      fxState.prevDashCd = gp.dashCd;
      fxState.prevVortexCd = gp.vortexCd;
    }

    // --- nouvelles ondes vortex (tir) ---
    for (let i = 0; i < vortexRings.length; i++) {
      const r = vortexRings[i];
      if (fxState.seenRings) {
        if (!fxState.seenRings.has(r)) { fxState.seenRings.add(r); fxOnVortexRelease(r); }
      } else if (!r._fxSeen) { r._fxSeen = true; fxOnVortexRelease(r); }
    }
  }

  // --- dash / traînées / wisps ---
  const ghostIsMine2 = !!(me && me.role === "ghost");
  const dashActive = playing && (ghostIsMine2 ? !!(gp && gp.dashT > 0) : !!ghostDashing);
  let gX = 0, gY = 0, hasG = false;
  if (playing) {
    if (ghostIsMine2 && gp) { gX = gp.rx; gY = gp.ry; hasG = true; }
    else if (ghostVisible) { gX = ghostRX; gY = ghostRY; hasG = true; }
  }
  let dashAng = 0;
  if (hasG) {
    if (fxState.ghostPrevX != null) {
      const dx = gX - fxState.ghostPrevX, dy = gY - fxState.ghostPrevY;
      if (Math.abs(dx) + Math.abs(dy) > 0.4) dashAng = Math.atan2(dy, dx);
    }
    fxState.ghostPrevX = gX; fxState.ghostPrevY = gY;
  } else { fxState.ghostPrevX = null; fxState.ghostPrevY = null; }

  if (hasG && !fxState.prevHasG && !dashActive) {
    // le fantôme vient d'être révélé
    fxBurst(gX, gY, FX_GOLD, 8, 120, { sparkChance: 0.4 });
    fxRing(gX, gY, 8, 46, 0.32, FX_GOLD, 3);
  }
  fxState.prevHasG = hasG;

  if (dashActive && !fxState.ghostDashPrev && hasG) {
    const ang = ghostIsMine2 && gp && gp.dashDir != null ? gp.dashDir : dashAng;
    fxShake(0.16);
    fxBurst(gX, gY, FX_GOLD, 14, 240, { dir: ang + Math.PI, spread: 0.85, sparkChance: 0.75 });
    fxBurst(gX, gY, FX_VIOLET, 8, 170, { sparkChance: 0.4 });
    fxRing(gX, gY, 10, 60, 0.32, FX_GOLD, 4);
    if (ghostIsMine2) fxFloatText(gX, gY - 38, "DASH !", FX_GOLD, 17);
  }
  fxState.ghostDashPrev = dashActive;

  if (dashActive && hasG && !fxReduced()) {
    fxState.trailAcc += dt;
    if (fxState.trailAcc >= 0.032) {
      fxState.trailAcc = 0;
      fxState.after.push({ kind: "ghost", x: gX, y: gY, life: 0.28, maxLife: 0.28, color: FX_GOLD, alpha: 0.42, size: 26 });
      if (fxState.after.length > 40) fxState.after.shift();
      const ba = dashAng + Math.PI + rand(-0.3, 0.3);
      fxAddParticle({
        x: gX + rand(-8, 8), y: gY + rand(-8, 8),
        vx: Math.cos(ba) * rand(90, 190), vy: Math.sin(ba) * rand(90, 190),
        life: rand(0.16, 0.3), maxLife: 0.3, size: rand(2, 4),
        color: Math.random() < 0.5 ? FX_GOLD : FX_VIOLET, drag: 2.2, grav: 0, kind: "spark",
      });
    }
  } else if (!dashActive) fxState.trailAcc = 0;

  if (hasG && playing && !fxReduced()) {
    fxState.wispAcc += dt;
    const interval = dashActive ? 0.03 : 0.075;
    while (fxState.wispAcc >= interval) {
      fxState.wispAcc -= interval;
      fxAddParticle({
        x: gX + rand(-9, 9), y: gY + rand(-6, 12),
        vx: rand(-14, 14), vy: rand(-34, -14) + (dashActive ? -30 : 0),
        life: rand(0.4, 0.75), maxLife: 0.75, size: rand(6, 11),
        color: Math.random() < 0.75 ? FX_GOLD : FX_WHITE, drag: 1.2, grav: -12, kind: "wisp",
      });
    }
  } else fxState.wispAcc = 0;

  // --- esquive des traqueurs : traînée ---
  for (const id in players) {
    const p = players[id];
    if (p.role !== "tracker") continue;
    if (playing && p.sidestepT > 0) {
      if (!(fxState.prevSidestepT[id] > 0)) {
        fxShake(0.07);
        fxBurst(p.rx, p.ry, FX_BLUE, 8, 170, { sparkChance: 0.55, sizeMax: 3.5 });
      }
      if (!fxReduced()) {
        fxState.sidestepAcc[id] = (fxState.sidestepAcc[id] || 0) + dt;
        if (fxState.sidestepAcc[id] >= 0.028) {
          fxState.sidestepAcc[id] = 0;
          fxState.after.push({ kind: "tracker", x: p.rx, y: p.ry, life: 0.24, maxLife: 0.24, color: p.color, alpha: 0.38, size: 13 });
          if (fxState.after.length > 40) fxState.after.shift();
        }
      }
    } else fxState.sidestepAcc[id] = 0;
    fxState.prevSidestepT[id] = p.sidestepT || 0;
  }

  // --- vortex : particules aspirées vers le fantôme ---
  if (playing && ghostIsMine2 && gp && gp.charging && !fxReduced()) {
    fxState.chargeAcc += dt;
    while (fxState.chargeAcc >= 0.028) {
      fxState.chargeAcc -= 0.028;
      const a = rand(0, Math.PI * 2), d = rand(90, 150);
      const speed = rand(130, 210);
      const l = d / speed + 0.03;
      fxAddParticle({
        x: gp.rx + Math.cos(a) * d, y: gp.ry + Math.sin(a) * d,
        vx: -Math.cos(a) * speed, vy: -Math.sin(a) * speed,
        life: l, maxLife: l, size: rand(4, 8),
        color: Math.random() < 0.7 ? FX_VIOLET : FX_WHITE, drag: 0.2, grav: 0, kind: "dot",
      });
    }
  } else fxState.chargeAcc = 0;

  // --- poussières lumineuses dans les faisceaux ---
  if (playing && !fxReduced()) {
    for (const id in players) {
      const p = players[id];
      if (p.role !== "tracker" || !p.shining || p.fainted || p.battery <= 0) { fxState.beamAcc[id] = 0; continue; }
      fxState.beamAcc[id] = (fxState.beamAcc[id] || 0) + dt;
      if (fxState.beamAcc[id] >= 0.07) {
        fxState.beamAcc[id] = 0;
        const a = p.aim + rand(-CONE_HALF * 0.85, CONE_HALF * 0.85);
        const d = rand(34, FLASH_RANGE * 0.92);
        fxAddParticle({
          x: p.rx + Math.cos(a) * d, y: p.ry + Math.sin(a) * d,
          vx: rand(-10, 10), vy: rand(-26, -6),
          life: rand(0.35, 0.7), maxLife: 0.7, size: rand(4, 8),
          color: Math.random() < 0.5 ? FX_GOLD : FX_WHITE, drag: 0.8, grav: 0, kind: "wisp",
        });
      }
    }
  }

  // --- avancement des particules / anneaux / afterimages / textes ---
  const parts = fxState.particles;
  for (let i = parts.length - 1; i >= 0; i--) {
    const p = parts[i];
    p.life -= dt;
    if (p.life <= 0) { parts.splice(i, 1); continue; }
    const dr = Math.exp(-(p.drag || 0) * dt);
    p.vx *= dr; p.vy *= dr;
    if (p.grav) p.vy += p.grav * dt;
    p.x += p.vx * dt; p.y += p.vy * dt;
  }
  const rings = fxState.rings;
  for (let i = rings.length - 1; i >= 0; i--) {
    const r = rings[i];
    r.life -= dt;
    if (r.life <= 0) { rings.splice(i, 1); continue; }
    const k = 1 - clamp(r.life / r.maxLife, 0, 1);
    r.r = r.r0 + (r.maxR - r.r0) * (1 - Math.pow(1 - k, 3));
  }
  const aft = fxState.after;
  for (let i = aft.length - 1; i >= 0; i--) { aft[i].life -= dt; if (aft[i].life <= 0) aft.splice(i, 1); }
  const fl = fxState.floaters;
  for (let i = fl.length - 1; i >= 0; i--) { fl[i].life -= dt; if (fl[i].life <= 0) fl.splice(i, 1); }

  fxUpdateHud(dt);
}

/* ---------------- HUD : traînée de vie, alerte, CONTACT, fin de partie ---------------- */
function fxUpdateHud(dt) {
  const me = players[myId];
  const playing = phase === "playing";
  const maxHp = ghostMaxHealth > 0 ? ghostMaxHealth : GHOST_HP;
  const ratio = clamp(ghostHealth / maxHp, 0, 1);
  if (fxState.hpTrail < ratio) { fxState.hpTrail = ratio; fxState.hpTrailHold = 0; }
  if (fxState.hpTrailHold > 0) fxState.hpTrailHold = Math.max(0, fxState.hpTrailHold - dt);
  else if (fxState.hpTrail > ratio) {
    fxState.hpTrail = Math.max(ratio, fxState.hpTrail - dt * (0.35 + (fxState.hpTrail - ratio) * 1.6));
  }
  if (ghpTrailEl) {
    const tw = Math.round(fxState.hpTrail * 1000) / 10;
    if (tw !== fxState.trailWidth) { fxState.trailWidth = tw; ghpTrailEl.style.width = tw + "%"; }
  }
  if (fxState.hpShakeT > 0) {
    fxState.hpShakeT -= dt;
    if (fxState.hpShakeT <= 0 && ghostHpWrap) ghostHpWrap.classList.remove("hit-shake");
  }
  if (ghostHpWrap) ghostHpWrap.classList.toggle("low-hp", !!(playing && me && me.role !== "ghost" && ratio > 0 && ratio <= 0.3));
  if (batteryWrap) batteryWrap.classList.toggle("low", !!(playing && me && me.role === "tracker" && me.battery < 30));

  const showContact = !!(playing && me && me.role === "tracker" && fxState.hitHeat > 0.2);
  if (showContact !== fxState.contactOn) {
    fxState.contactOn = showContact;
    if (contactCalloutEl) contactCalloutEl.classList.toggle("on", showContact);
  }
  if (typeof overOverlay !== "undefined" && overOverlay) {
    const over = phase === "over";
    const iWin = !!(over && me && winnerKind && me.role === winnerKind);
    overOverlay.classList.toggle("win", iWin);
    overOverlay.classList.toggle("lose", !!(over && me && !iWin));
  }
}

/* ---------------- Dessin des effets (espace monde) ---------------- */
function fxGhostPath(x, y, size) {
  ctx.beginPath();
  ctx.arc(x, y - size * 0.2, size, Math.PI, 0);
  const bottom = y + size * 0.7;
  ctx.lineTo(x + size, bottom);
  for (let i = 0; i <= 4; i++) {
    const wx = x + size - (i * (2 * size) / 4);
    const wy = bottom + (i % 2 === 0 ? size * 0.3 : -size * 0.08);
    ctx.lineTo(wx, wy);
  }
  ctx.closePath();
}

function fxDrawAmbient() {
  const t = fxState.t;
  if (!fxState.fogSprites) fxState.fogSprites = [fxFogSprite("#6a4bd8"), fxFogSprite("#2f8f9e")];
  if (fxReduced()) return;
  const f1 = fxState.fogSprites[0], f2 = fxState.fogSprites[1];
  ctx.save();
  ctx.globalCompositeOperation = "lighter";
  ctx.globalAlpha = 0.11;
  const x1 = WORLD_W * 0.27 + Math.sin(t * 0.09) * 130, y1 = WORLD_H * 0.32 + Math.cos(t * 0.07) * 70;
  ctx.drawImage(f1, x1 - 300, y1 - 300, 600, 600);
  const x2 = WORLD_W * 0.74 + Math.cos(t * 0.06 + 1.3) * 120, y2 = WORLD_H * 0.7 + Math.sin(t * 0.08 + 0.4) * 60;
  ctx.drawImage(f2, x2 - 280, y2 - 280, 560, 560);
  ctx.globalAlpha = 0.07;
  const x3 = WORLD_W * 0.5 + Math.sin(t * 0.05 + 2.2) * 220, y3 = WORLD_H * 0.5 + Math.cos(t * 0.045 + 1.1) * 120;
  ctx.drawImage(f1, x3 - 340, y3 - 340, 680, 680);
  // poussières qui flottent
  for (let i = 0; i < fxState.motes.length; i++) {
    const m = fxState.motes[i];
    const mx = ((m.x + Math.sin(t * 0.35 + m.ph) * 46 + t * m.sp * 9) % WORLD_W + WORLD_W) % WORLD_W;
    const my = ((m.y + Math.cos(t * 0.27 + m.ph) * 30 - t * m.sp * 5) % WORLD_H + WORLD_H) % WORLD_H;
    ctx.globalAlpha = Math.max(0, 0.16 + 0.14 * Math.sin(t * 0.9 + m.ph * 2));
    const s = m.r * 3.2;
    ctx.drawImage(fxGlowSprite(m.hue), mx - s / 2, my - s / 2, s, s);
  }
  ctx.restore();
}

/* Halo des batteries dorées et du Mega Cooking (si présents dans la partie) */
function fxDrawPickupGlow() {
  if (fxReduced()) return;
  const t = fxState.t;
  ctx.save();
  ctx.globalCompositeOperation = "lighter";
  if (typeof goldenBatteries !== "undefined" && goldenBatteries) {
    for (let i = 0; i < goldenBatteries.length; i++) {
      const b = goldenBatteries[i];
      const pul = 0.5 + 0.5 * Math.sin(t * 4.2 + i * 1.7 + b.x * 0.01);
      const s = 58 + pul * 18;
      ctx.globalAlpha = 0.55 + 0.3 * pul;
      ctx.drawImage(fxGlowSprite(FX_GOLD), b.x - s / 2, b.y - s / 2, s, s);
    }
  }
  if (typeof megaItem !== "undefined" && megaItem) {
    const pul = 0.5 + 0.5 * Math.sin(t * 3.4 + 1.1);
    const s = 74 + pul * 22;
    ctx.globalAlpha = 0.5 + 0.3 * pul;
    ctx.drawImage(fxGlowSprite(FX_ORANGE), megaItem.x - s / 2, megaItem.y - s / 2, s, s);
  }
  ctx.restore();
}

function fxDrawBeams() {
  if (fxReduced()) return;
  const t = fxState.t;
  for (const id in players) {
    const p = players[id];
    if (p.role !== "tracker" || !p.shining || p.fainted || p.battery <= 0) continue;
    const x = p.rx, y = p.ry;
    let f = 0.86 + 0.08 * Math.sin(t * 29 + x * 0.11) + 0.06 * Math.sin(t * 47 + y * 0.09);
    if (p.battery < 25) f *= 0.72 + 0.28 * (0.5 + 0.5 * Math.sin(t * 8.5 + y * 0.05));
    const range = FLASH_RANGE * (0.94 + 0.06 * f);
    ctx.save();
    ctx.globalCompositeOperation = "lighter";
    const grad = ctx.createRadialGradient(x, y, 8, x, y, range);
    grad.addColorStop(0, `rgba(255,240,180,${0.22 * f})`);
    grad.addColorStop(0.5, `rgba(255,226,150,${0.09 * f})`);
    grad.addColorStop(1, "rgba(255,226,150,0)");
    ctx.fillStyle = grad;
    ctx.beginPath();
    ctx.moveTo(x, y);
    ctx.arc(x, y, range, p.aim - CONE_HALF, p.aim + CONE_HALF);
    ctx.closePath();
    ctx.fill();
    const hs = 46 + 6 * f;
    const hx = x + Math.cos(p.aim) * 12, hy = y + Math.sin(p.aim) * 12;
    ctx.globalAlpha = 0.7;
    ctx.drawImage(fxGlowSprite(FX_WHITE), hx - hs / 2, hy - hs / 2, hs, hs);
    ctx.restore();
  }
}

function fxDrawAfterimages() {
  if (!fxState.after.length) return;
  ctx.save();
  ctx.globalCompositeOperation = "lighter";
  for (let i = 0; i < fxState.after.length; i++) {
    const a = fxState.after[i];
    const k = clamp(a.life / a.maxLife, 0, 1);
    if (a.kind === "ghost") {
      ctx.globalAlpha = a.alpha * k;
      ctx.fillStyle = a.color;
      fxGhostPath(a.x, a.y, a.size);
      ctx.fill();
    } else {
      ctx.globalAlpha = a.alpha * k * 0.9;
      ctx.fillStyle = a.color;
      ctx.beginPath(); ctx.ellipse(a.x, a.y + 4, a.size, a.size + 3, 0, 0, Math.PI * 2); ctx.fill();
      ctx.beginPath(); ctx.arc(a.x, a.y - 8, a.size * 0.82, 0, Math.PI * 2); ctx.fill();
    }
  }
  ctx.restore();
}

function fxDrawRings() {
  const rings = fxState.rings;
  if (!rings.length) return;
  ctx.save();
  ctx.globalCompositeOperation = "lighter";
  for (let i = 0; i < rings.length; i++) {
    const r = rings[i];
    const k = clamp(r.life / r.maxLife, 0, 1);
    const a = Math.pow(k, 0.8);
    ctx.globalAlpha = a * 0.85;
    ctx.strokeStyle = r.color;
    ctx.lineWidth = Math.max(1, r.width * k);
    ctx.beginPath(); ctx.arc(r.x, r.y, r.r, 0, Math.PI * 2); ctx.stroke();
    ctx.globalAlpha = a * 0.55;
    ctx.strokeStyle = "#ffffff";
    ctx.lineWidth = Math.max(1, r.width * 0.35 * k);
    ctx.beginPath(); ctx.arc(r.x, r.y, r.r * 0.94, 0, Math.PI * 2); ctx.stroke();
  }
  ctx.restore();
}

function fxDrawParticles() {
  const parts = fxState.particles;
  if (!parts.length) return;
  ctx.save();
  ctx.lineCap = "round";
  for (let i = 0; i < parts.length; i++) {
    const p = parts[i];
    const k = clamp(p.life / p.maxLife, 0, 1);
    if (p.kind === "spark") {
      ctx.globalCompositeOperation = "lighter";
      ctx.globalAlpha = Math.min(1, k * 1.4) * 0.95;
      ctx.strokeStyle = p.color;
      ctx.lineWidth = Math.max(0.6, p.size * (0.4 + 0.6 * k));
      ctx.beginPath();
      ctx.moveTo(p.x, p.y);
      ctx.lineTo(p.x - p.vx * 0.035, p.y - p.vy * 0.035);
      ctx.stroke();
    } else if (p.kind === "dot") {
      ctx.globalCompositeOperation = "lighter";
      ctx.globalAlpha = Math.min(1, k * 1.2) * 0.85;
      const s = p.size * 2.4;
      ctx.drawImage(fxGlowSprite(p.color), p.x - s / 2, p.y - s / 2, s, s);
    } else if (p.kind === "wisp") {
      ctx.globalCompositeOperation = "lighter";
      ctx.globalAlpha = Math.pow(k, 0.7) * 0.62;
      const s = p.size * 2.6;
      ctx.drawImage(fxGlowSprite(p.color), p.x - s / 2, p.y - s / 2, s, s);
    }
  }
  ctx.restore();
}

/* ---------------- Flashs plein écran (espace CSS) ---------------- */
function fxScreenVignette(w, h, color, alpha, inner, outer) {
  alpha = clamp(alpha, 0, 0.62);
  if (alpha <= 0.004) return;
  const cx = w / 2, cy = h / 2;
  const R = Math.hypot(w, h) * 0.55;
  const g = ctx.createRadialGradient(cx, cy, R * (inner || 0.32), cx, cy, R * (outer || 0.82));
  g.addColorStop(0, hexA(color, 0));
  g.addColorStop(1, hexA(color, alpha));
  ctx.fillStyle = g;
  ctx.fillRect(0, 0, w, h);
}

function fxDrawScreen() {
  const w = fxViewW || canvas.clientWidth || 0, h = fxViewH || canvas.clientHeight || 0;
  if (!w || !h) return;
  const me = players[myId];
  const isGhostMe = !!(me && me.role === "ghost");
  const playing = phase === "playing";
  const t = fxState.t;
  ctx.save();
  const dpr = fxDpr || window.devicePixelRatio || 1;
  ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
  if (!fxReduced()) {
    if (playing) {
      const heat = fxState.hitHeat, pulse = fxState.hitPulse;
      if (heat > 0.02 || pulse > 0.02) {
        if (isGhostMe) {
          // le fantôme est blessé : vignette rouge qui bat lentement + impulsion
          fxScreenVignette(w, h, "#ff4d5e", heat * (0.24 + 0.06 * Math.sin(t * 9)) + pulse * 0.18, 0.3, 0.8);
        } else {
          // traqueurs : éclat doré bref au contact
          fxScreenVignette(w, h, "#ffe08a", heat * (0.14 + 0.04 * Math.sin(t * 9)) + pulse * 0.2, 0.34, 0.84);
          ctx.globalAlpha = clamp(pulse, 0, 1) * 0.45;
          ctx.strokeStyle = "#fff3c4";
          ctx.lineWidth = 3;
          ctx.strokeRect(1.5, 1.5, w - 3, h - 3);
          ctx.globalAlpha = 1;
        }
      }
      // tension pendant la charge de vortex (côté traqueurs)
      if (!isGhostMe && ghostCharging) {
        fxScreenVignette(w, h, "#9b5cff", 0.09 + 0.05 * (0.5 + 0.5 * Math.sin(t * 8)), 0.4, 0.85);
      }
      // fantôme à HP bas : battement de cœur lent
      if (isGhostMe) {
        const ratio = clamp(ghostHealth / (ghostMaxHealth || GHOST_HP), 0, 1);
        if (ratio > 0 && ratio <= 0.3) {
          fxScreenVignette(w, h, "#ff3b55", 0.1 + 0.055 * (0.5 + 0.5 * Math.sin(t * 4.2)), 0.42, 0.9);
        }
      }
    }
    if (fxState.vortexFlash > 0.01) {
      fxScreenVignette(w, h, "#b06cff", fxState.vortexFlash * 0.34, 0.26, 0.82);
      const wash = fxState.vortexFlash * fxState.vortexFlash * 0.08;
      if (wash > 0.004) { ctx.fillStyle = `rgba(240,225,255,${wash})`; ctx.fillRect(0, 0, w, h); }
    }
    if (fxState.faintFlash > 0.01) fxScreenVignette(w, h, "#ff4d7a", fxState.faintFlash * 0.36, 0.28, 0.84);
    if (fxState.reviveFlash > 0.01) fxScreenVignette(w, h, "#46e07a", fxState.reviveFlash * 0.3, 0.3, 0.86);
    if (fxState.startFlash > 0.01) {
      // début de manche : lueur violette + fondu doux (aucun délai de jeu)
      fxScreenVignette(w, h, "#7a4bff", fxState.startFlash * 0.35, 0.25, 0.86);
      ctx.fillStyle = `rgba(8,4,18,${fxState.startFlash * 0.32})`;
      ctx.fillRect(0, 0, w, h);
    }
  }
  ctx.restore();
}

/* ---------------- Anneau de charge & ondes vortex ---------------- */
function drawChargeRing(gp) {
  const x = gp.rx, y = gp.ry;
  const c = clamp(gp.charge, 0, 1);
  const t = fxState.t;
  ctx.save();
  // zone d'effet prévisualisée (lisible et équitable)
  const reach = 46 + (VORTEX_RADIUS - 46) * c;
  ctx.strokeStyle = FX_VIOLET;
  ctx.globalAlpha = 0.22 + 0.2 * c;
  ctx.lineWidth = 2;
  ctx.setLineDash([9, 9]);
  ctx.lineDashOffset = -t * (30 + 140 * c);
  ctx.beginPath(); ctx.arc(x, y, reach, 0, Math.PI * 2); ctx.stroke();
  ctx.setLineDash([]);
  // halo au sol
  const hs = reach * 1.7;
  ctx.globalCompositeOperation = "lighter";
  ctx.globalAlpha = 0.22 + 0.2 * c + 0.1 * Math.sin(t * 14) * c;
  ctx.drawImage(fxGlowSprite(FX_VIOLET), x - hs / 2, y - hs / 2, hs, hs);
  ctx.globalCompositeOperation = "source-over";
  // anneau de charge (grossit et tremble à l'approche du plein)
  const jitter = c > 0.5 ? Math.sin(t * 58) * 2.4 * (c - 0.5) * 2 : 0;
  const rad = 38 + c * 18 + jitter;
  const start = -Math.PI / 2;
  const end = start + c * Math.PI * 2;
  ctx.globalAlpha = 1;
  ctx.lineCap = "round";
  ctx.strokeStyle = "rgba(18,8,36,0.6)";
  ctx.lineWidth = 7;
  ctx.beginPath(); ctx.arc(x, y, rad, 0, Math.PI * 2); ctx.stroke();
  ctx.strokeStyle = c >= 0.999 ? "#ffffff" : FX_VIOLET;
  ctx.lineWidth = 5;
  ctx.beginPath(); ctx.arc(x, y, rad, start, end); ctx.stroke();
  ctx.strokeStyle = "#f1e4ff";
  ctx.lineWidth = 2;
  ctx.beginPath(); ctx.arc(x, y, rad, start, end); ctx.stroke();
  // perles orbitales
  for (let i = 0; i < 3; i++) {
    const a = t * (2.5 + 5 * c) + i * (Math.PI * 2 / 3);
    const pr = rad + 7 + Math.sin(t * 10 + i) * 2;
    ctx.globalAlpha = 0.55 + 0.45 * c;
    ctx.fillStyle = i === 0 ? "#ffffff" : "#d9bcff";
    ctx.beginPath(); ctx.arc(x + Math.cos(a) * pr, y + Math.sin(a) * pr, 2.6 + c * 1.4, 0, Math.PI * 2); ctx.fill();
  }
  // éclat quand c'est prêt
  if (c > 0.82) {
    ctx.globalAlpha = ((c - 0.82) / 0.18) * (0.6 + 0.4 * Math.sin(t * 24));
    ctx.strokeStyle = "#ffffff";
    ctx.lineWidth = 2;
    ctx.beginPath(); ctx.arc(x, y, rad + 5, 0, Math.PI * 2); ctx.stroke();
  }
  ctx.restore();
}

function drawVortexRings(dt) {
  for (let i = vortexRings.length - 1; i >= 0; i--) {
    const r = vortexRings[i];
    r.r += (r.maxR - r.r) * Math.min(1, dt * 6);
    r.life -= dt * 1.2;
    if (r.life <= 0) { vortexRings.splice(i, 1); continue; }
    const a = clamp(r.life, 0, 1);
    const t = fxState.t;
    ctx.save();
    ctx.globalCompositeOperation = "lighter";
    ctx.globalAlpha = a * 0.35;
    ctx.strokeStyle = FX_VIOLET;
    ctx.lineWidth = 16;
    ctx.beginPath(); ctx.arc(r.x, r.y, r.r, 0, Math.PI * 2); ctx.stroke();
    ctx.globalAlpha = a;
    ctx.strokeStyle = FX_VIOLET;
    ctx.lineWidth = 5;
    ctx.beginPath(); ctx.arc(r.x, r.y, r.r, 0, Math.PI * 2); ctx.stroke();
    ctx.strokeStyle = "#f3e8ff";
    ctx.lineWidth = 1.8;
    ctx.beginPath(); ctx.arc(r.x, r.y, r.r, 0, Math.PI * 2); ctx.stroke();
    ctx.globalAlpha = a * 0.55;
    ctx.strokeStyle = "#d7b8ff";
    ctx.lineWidth = 2.5;
    ctx.setLineDash([14, 22]);
    ctx.lineDashOffset = t * 90;
    ctx.beginPath(); ctx.arc(r.x, r.y, r.r * 0.72, 0, Math.PI * 2); ctx.stroke();
    ctx.setLineDash([]);
    ctx.restore();
  }
}

function drawProximity() {
  const me = players[myId];
  if (!me || me.role !== "tracker") return;
  const prox = 1 - clamp((me.ghostDist || PROX_MAX) / PROX_MAX, 0, 1);
  if (prox <= 0.02) return;
  const pulse = 0.85 + 0.15 * Math.sin(ghostWob * 3);
  const g = ctx.createRadialGradient(WORLD_W / 2, WORLD_H / 2, 140, WORLD_W / 2, WORLD_H / 2, 520);
  g.addColorStop(0, "rgba(255,0,60,0)");
  g.addColorStop(1, `rgba(255,0,60,${0.4 * prox * pulse})`);
  ctx.fillStyle = g;
  ctx.fillRect(WORLD_W / 2 - 700, WORLD_H / 2 - 520, 1400, 1040);
}

function drawEffects(dt) {
  for (let i = popups.length - 1; i >= 0; i--) {
    const p = popups[i];
    p.life -= dt * 0.8;
    if (p.life <= 0) { popups.splice(i, 1); continue; }
    const age = clamp(1 - p.life, 0, 1);
    const reduced = fxReduced();
    const pop = reduced ? 1 : (age < 0.18 ? 0.6 + (age / 0.18) * 0.55 : 1.15 - Math.min(1, (age - 0.18) / 0.2) * 0.15);
    ctx.save();
    ctx.globalAlpha = clamp(p.life * 1.4, 0, 1);
    ctx.translate(p.x, p.y - (reduced ? 0 : age * 44));
    ctx.scale(pop, pop);
    ctx.font = "900 19px Nunito, sans-serif";
    ctx.textAlign = "center";
    ctx.lineJoin = "round";
    ctx.lineWidth = 4;
    ctx.strokeStyle = "rgba(10,6,22,0.88)";
    ctx.strokeText(p.text, 0, 0);
    ctx.fillStyle = p.color;
    ctx.fillText(p.text, 0, 0);
    ctx.restore();
  }
  // textes flottants FX
  for (let i = 0; i < fxState.floaters.length; i++) {
    const f = fxState.floaters[i];
    const age = clamp(1 - f.life / f.maxLife, 0, 1);
    const reduced = fxReduced();
    const pop = reduced ? 1 : (age < 0.16 ? 0.55 + (age / 0.16) * 0.7 : 1.25 - Math.min(1, (age - 0.16) / 0.18) * 0.25);
    ctx.save();
    ctx.globalAlpha = clamp((1 - age) * 1.6 + 0.15, 0, 1) * (age > 0.75 ? (1 - age) / 0.25 : 1);
    ctx.translate(f.x, f.y - (reduced ? 0 : age * 38));
    ctx.scale(pop, pop);
    ctx.font = "900 " + f.size + "px Nunito, sans-serif";
    ctx.textAlign = "center";
    ctx.lineJoin = "round";
    ctx.lineWidth = 5;
    ctx.strokeStyle = "rgba(10,6,22,0.9)";
    ctx.strokeText(f.text, 0, 0);
    ctx.fillStyle = f.color;
    ctx.fillText(f.text, 0, 0);
    ctx.restore();
  }
}

function interpolate(dt) {
  for (const id in players) {
    const p = players[id];
    if (p.role === "ghost" || p.isSelf) { p.rx = p.x; p.ry = p.y; }
    else { p.rx = lerp(p.rx, p.x, dt, 12); p.ry = lerp(p.ry, p.y, dt, 12); }
  }
  if (!isHost) { ghostRX = lerp(ghostRX, ghostX, dt, 12); ghostRY = lerp(ghostRY, ghostY, dt, 12); }
}

function render(dt) {
  fxUpdate(dt);
  ctx.clearRect(0, 0, canvas.width, canvas.height);
  ctx.save();
  ctx.translate(offX + fxState.shakeX, offY + fxState.shakeY);
  ctx.scale(scale, scale);
  drawMansion();
  const me = players[myId];
  const isGhostView = me && me.role === "ghost";
  fxDrawAmbient();
  fxDrawPickupGlow();
  for (const id in players) { const p = players[id]; if (p.role === "tracker") drawTracker(p); }
  fxDrawBeams();
  fxDrawAfterimages();
  if (isGhostView) {
    const gp = players[ghostId];
    if (gp) { if (gp.charging) drawChargeRing(gp); drawGhostEntity(gp.rx, gp.ry); }
  } else if (ghostVisible && phase === "playing") {
    drawGhostEntity(ghostRX, ghostRY);
  }
  drawVortexRings(dt);
  fxDrawRings();
  fxDrawParticles();
  if (!isGhostView && phase === "playing") drawProximity();
  drawEffects(dt);
  ctx.restore();
  fxDrawScreen();
}

/* ---------------- Initialisation FX ---------------- */
function fxSyncBtn() {
  if (!fxBtnEl) return;
  const on = fxState.enabled;
  fxBtnEl.classList.toggle("active", on);
  fxBtnEl.setAttribute("aria-pressed", on ? "true" : "false");
  const reduced = !!(fxReducedQuery && fxReducedQuery.matches);
  fxBtnEl.title = on
    ? (reduced ? "Effets visuels : activés (mouvement réduit détecté)" : "Effets visuels : activés — cliquer pour réduire")
    : "Effets visuels : réduits — cliquer pour activer";
  fxBtnEl.setAttribute("aria-label", fxBtnEl.title);
}
function fxInit() {
  try { if (localStorage.getItem(FX_STORE_KEY) === "0") fxState.enabled = false; } catch (e) {}
  if (fxBtnEl) {
    fxSyncBtn();
    fxBtnEl.addEventListener("click", () => {
      fxState.enabled = !fxState.enabled;
      try { localStorage.setItem(FX_STORE_KEY, fxState.enabled ? "1" : "0"); } catch (e) {}
      fxSyncBtn();
      if (!fxState.enabled) {
        fxState.particles.length = 0; fxState.rings.length = 0; fxState.after.length = 0;
        fxState.trauma = 0; fxState.hitPulse = 0; fxState.vortexFlash = 0;
        fxState.faintFlash = 0; fxState.reviveFlash = 0; fxState.startFlash = 0;
      }
    });
  }
  for (let i = 0; i < 34; i++) fxState.motes.push(fxMakeMote());
  fxState.hpTrail = clamp(ghostHealth / (ghostMaxHealth || GHOST_HP), 0, 1);
}
fxInit();
