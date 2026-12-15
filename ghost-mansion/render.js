/* ============================================================
   RENDER — dessin canvas, interpolation, vue selon le rôle
   ============================================================ */
"use strict";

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

function drawChargeRing(gp) {
  ctx.save();
  ctx.strokeStyle = "rgba(176,108,255,0.9)";
  ctx.lineWidth = 4;
  ctx.beginPath();
  ctx.arc(gp.rx, gp.ry, 42, -Math.PI / 2, -Math.PI / 2 + gp.charge * Math.PI * 2);
  ctx.stroke();
  ctx.restore();
}

function drawVortexRings(dt) {
  for (let i = vortexRings.length - 1; i >= 0; i--) {
    const r = vortexRings[i];
    r.r += (r.maxR - r.r) * Math.min(1, dt * 6);
    r.life -= dt * 1.2;
    if (r.life <= 0) { vortexRings.splice(i, 1); continue; }
    ctx.save();
    ctx.globalAlpha = clamp(r.life, 0, 1);
    ctx.strokeStyle = "#b06cff"; ctx.lineWidth = 5;
    ctx.beginPath(); ctx.arc(r.x, r.y, r.r, 0, Math.PI * 2); ctx.stroke();
    ctx.strokeStyle = "rgba(176,108,255,0.4)"; ctx.lineWidth = 2;
    ctx.beginPath(); ctx.arc(r.x, r.y, r.r * 0.7, 0, Math.PI * 2); ctx.stroke();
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
  ctx.fillRect(0, 0, WORLD_W, WORLD_H);
}

function drawEffects(dt) {
  for (let i = popups.length - 1; i >= 0; i--) {
    const p = popups[i];
    p.life -= dt * 0.8;
    if (p.life <= 0) { popups.splice(i, 1); continue; }
    ctx.save();
    ctx.globalAlpha = clamp(p.life, 0, 1);
    ctx.fillStyle = p.color;
    ctx.font = "800 17px Nunito, sans-serif";
    ctx.textAlign = "center";
    ctx.fillText(p.text, p.x, p.y - (1 - p.life) * 40);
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
  ctx.clearRect(0, 0, canvas.width, canvas.height);
  ctx.save();
  ctx.translate(offX, offY);
  ctx.scale(scale, scale);
  drawMansion();
  const me = players[myId];
  const isGhostView = me && me.role === "ghost";
  for (const id in players) { const p = players[id]; if (p.role === "tracker") drawTracker(p); }
  if (isGhostView) {
    const gp = players[ghostId];
    if (gp) { drawGhostEntity(gp.rx, gp.ry); if (gp.charging) drawChargeRing(gp); }
  } else if (ghostVisible && phase === "playing") {
    drawGhostEntity(ghostRX, ghostRY);
  }
  drawVortexRings(dt);
  if (!isGhostView && phase === "playing") drawProximity();
  drawEffects(dt);
  ctx.restore();
}