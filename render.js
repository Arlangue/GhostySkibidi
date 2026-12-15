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

/* ---------------- Manoir : sol, tapis, poutres, murs, obstacles, torches ----------------
   Tout est lu dynamiquement dans WORLD_W/H, WALL, OBSTACLES et ACTIVE_MAP.decor
   (aucune coordonnée codée en dur pour une carte précise). */
function rrectPath(x, y, w, h, r) {
  r = Math.max(0, Math.min(r, w / 2, h / 2));
  ctx.beginPath();
  ctx.moveTo(x + r, y);
  ctx.lineTo(x + w - r, y);
  ctx.quadraticCurveTo(x + w, y, x + w, y + r);
  ctx.lineTo(x + w, y + h - r);
  ctx.quadraticCurveTo(x + w, y + h, x + w - r, y + h);
  ctx.lineTo(x + r, y + h);
  ctx.quadraticCurveTo(x, y + h, x, y + h - r);
  ctx.lineTo(x, y + r);
  ctx.quadraticCurveTo(x, y, x + r, y);
  ctx.closePath();
}

function getActiveMapDef() {
  if (typeof ACTIVE_MAP !== "undefined" && ACTIVE_MAP) return ACTIVE_MAP;
  if (typeof MAP_DEFS !== "undefined" && MAP_DEFS) {
    for (const id in MAP_DEFS) {
      const m = MAP_DEFS[id];
      if (m && m.w === WORLD_W && m.h === WORLD_H) return m;
    }
  }
  return null;
}

/* Thème visuel de la carte active (couleurs de fond, sol, murs, brouillard, vignette).
   Repli sur la palette historique du manoir si la carte ne définit pas de thème. */
function getMapTheme() {
  const map = getActiveMapDef();
  const th = (map && map.theme && typeof map.theme === "object") ? map.theme : {};
  return {
    bgTop: th.bgTop || "#120a24",
    bgBottom: th.bgBottom || "#2b1748",
    bgGlow: th.bgGlow || "rgba(120,70,210,0.22)",
    floorA: th.floorA || "#1b1030",
    floorB: th.floorB || "#221440",
    wall: th.wall || "#2a1a4a",
    wallEdge: th.wallEdge || "rgba(120,90,200,0.4)",
    wallTrim: th.wallTrim || "rgba(170,140,240,0.16)",
    wallInner: th.wallInner || "rgba(80,50,150,0.45)",
    wallOutline: th.wallOutline || "rgba(60,35,120,0.9)",
    fog: (Array.isArray(th.fog) && th.fog.length >= 2 && th.fog[0] && th.fog[1])
      ? [th.fog[0], th.fog[1]] : ["#6a4bd8", "#2f8f9e"],
    vignette: th.vignette || "rgba(0,0,0,0.55)",
    bgImage: th.bgImage || "",
  };
}

/* Multiplie l'alpha d'une couleur CSS (rgba/rgb/hex) ; renvoie la couleur telle quelle si non reconnue. */
function themeColorAlpha(color, mul) {
  const s = String(color || "");
  const m = s.match(/rgba?\(([^)]+)\)/);
  if (m) {
    const p = m[1].split(",").map((v) => parseFloat(v));
    if (p.length >= 3 && p.every((v) => Number.isFinite(v))) {
      const a = p.length >= 4 ? p[3] : 1;
      return `rgba(${p[0]},${p[1]},${p[2]},${clamp(a * mul, 0, 1)})`;
    }
    return s;
  }
  if (s[0] === "#" && (s.length === 7 || s.length === 4)) return hexA(s.length === 4 ? "#" + s[1] + s[1] + s[2] + s[2] + s[3] + s[3] : s, clamp(mul, 0, 1));
  return s;
}

/* Chargeur d'illustrations de fond de carte (SVG dans assets/backgrounds/, chargé à la demande). */
const mapBackgroundImages = {};
function loadMapBackgroundImage(src) {
  if (!src) return null;
  let entry = mapBackgroundImages[src];
  if (!entry) {
    entry = { img: new Image(), ready: false, failed: false };
    entry.img.onload = () => { entry.ready = true; };
    entry.img.onerror = () => { entry.failed = true; };
    entry.img.src = src;
    mapBackgroundImages[src] = entry;
  }
  return entry;
}

/* Fond de carte : dégradé vertical + illustration SVG du thème (si chargée) + halos doux.
   Repli sur le seul dégradé + halos si l'illustration n'est pas encore prête ou a échoué. */
function drawMapBackground(theme) {
  ctx.save();
  const g = ctx.createLinearGradient(0, 0, 0, WORLD_H);
  g.addColorStop(0, theme.bgTop);
  g.addColorStop(1, theme.bgBottom);
  ctx.fillStyle = g;
  ctx.fillRect(0, 0, WORLD_W, WORLD_H);
  // illustration vectorielle propre à la carte (sous le damier translucide)
  const mapDef = getActiveMapDef();
  const bgSrc = theme.bgImage || (mapDef && mapDef.theme && mapDef.theme.bgImage) || "";
  const bgEntry = bgSrc ? loadMapBackgroundImage(bgSrc) : null;
  const hasArt = !!(bgEntry && bgEntry.ready && !bgEntry.failed);
  if (hasArt) {
    try {
      ctx.drawImage(bgEntry.img, 0, 0, WORLD_W, WORLD_H);
    } catch (e) { /* repli sur le dégradé */ }
  }
  // deux grands halos elliptiques (~30% et ~70%) pour donner du relief au fond
  // (alpha réduit par-dessus l'illustration pour ne pas l'écraser)
  const glows = [
    { fx: 0.3, fy: 0.32, rx: Math.max(120, WORLD_W * 0.42), ry: Math.max(100, WORLD_H * 0.52) },
    { fx: 0.72, fy: 0.7, rx: Math.max(110, WORLD_W * 0.38), ry: Math.max(90, WORLD_H * 0.46) },
  ];
  const glowA = hasArt ? 0.5 : 1;
  for (let i = 0; i < glows.length; i++) {
    const gl = glows[i];
    ctx.save();
    ctx.translate(WORLD_W * gl.fx, WORLD_H * gl.fy);
    ctx.scale(1, gl.ry / gl.rx);
    const rg = ctx.createRadialGradient(0, 0, 0, 0, 0, gl.rx);
    rg.addColorStop(0, glowA < 1 ? themeColorAlpha(theme.bgGlow, glowA) : theme.bgGlow);
    rg.addColorStop(0.55, themeColorAlpha(theme.bgGlow, 0.5 * glowA));
    rg.addColorStop(1, themeColorAlpha(theme.bgGlow, 0));
    ctx.fillStyle = rg;
    ctx.beginPath(); ctx.arc(0, 0, gl.rx, 0, Math.PI * 2); ctx.fill();
    ctx.restore();
  }
  ctx.restore();
}

function drawFloorChecker(theme) {
  theme = theme || getMapTheme();
  const tile = 48;
  const cols = Math.ceil(WORLD_W / tile), rows = Math.ceil(WORLD_H / tile);
  const colors = [theme.floorA, theme.floorB];
  ctx.save();
  // légère transparence : le dégradé/halos du fond restent visibles à travers le damier
  ctx.globalAlpha = 0.82;
  for (let pass = 0; pass < 2; pass++) {
    ctx.fillStyle = colors[pass];
    ctx.beginPath();
    for (let r = 0; r < rows; r++) {
      for (let c = (pass + r) % 2; c < cols; c += 2) {
        const x = c * tile, y = r * tile;
        ctx.rect(x, y, Math.min(tile, WORLD_W - x), Math.min(tile, WORLD_H - y));
      }
    }
    ctx.fill();
  }
  ctx.restore();
}

function drawRug(r) {
  if (!r) return;
  const x = Number(r.x), y = Number(r.y), w = Number(r.w), h = Number(r.h);
  if (!Number.isFinite(x) || !Number.isFinite(y) || !Number.isFinite(w) || !Number.isFinite(h) || w <= 0 || h <= 0) return;
  ctx.save();
  ctx.fillStyle = r.fill || "rgba(120,40,60,0.25)";
  ctx.fillRect(x, y, w, h);
  ctx.strokeStyle = r.stroke || "rgba(200,120,140,0.25)";
  ctx.lineWidth = 3;
  ctx.strokeRect(x + 1.5, y + 1.5, w - 3, h - 3);
  // liseré intérieur décoratif (tapis)
  const inset = Math.min(12, w * 0.1, h * 0.1);
  if (inset > 4) {
    ctx.lineWidth = 1.5;
    ctx.globalAlpha = 0.65;
    ctx.strokeRect(x + inset, y + inset, w - inset * 2, h - inset * 2);
  }
  ctx.restore();
}

function drawBeamDecor(b) {
  if (!b || typeof b !== "object") return;
  ctx.save();
  // Variante explicite : poutre rectangulaire { x, y, w, h }
  if (typeof b.x === "number" && typeof b.y === "number" && typeof b.w === "number" && typeof b.h === "number" &&
      Number.isFinite(b.x) && Number.isFinite(b.y) && Number.isFinite(b.w) && Number.isFinite(b.h) && b.w > 0 && b.h > 0) {
    ctx.fillStyle = "rgba(70,46,60,0.30)";
    ctx.fillRect(b.x, b.y, b.w, b.h);
    ctx.strokeStyle = "rgba(190,150,150,0.14)";
    ctx.lineWidth = 1;
    ctx.strokeRect(b.x + 0.5, b.y + 0.5, b.w - 1, b.h - 1);
    ctx.restore();
    return;
  }
  // Format de carte : { x1, x2, x3, x4 } → poutres verticales (colonnes de charpente)
  const verticals = [];
  if (Array.isArray(b.xs)) for (const v of b.xs) if (typeof v === "number" && Number.isFinite(v)) verticals.push(v);
  for (const key of ["x1", "x2", "x3", "x4"]) if (typeof b[key] === "number" && Number.isFinite(b[key])) verticals.push(b[key]);
  if (!verticals.length && typeof b.x === "number" && Number.isFinite(b.x)) verticals.push(b.x);
  const y0 = WALL, y1 = WORLD_H - WALL;
  if (verticals.length) {
    const bw = Math.max(8, Math.min(18, WORLD_W * 0.011));
    for (let i = 0; i < verticals.length; i++) {
      const bx = verticals[i];
      if (!(bx > WALL && bx < WORLD_W - WALL) || y1 <= y0) continue;
      const x0 = clamp(bx - bw / 2, WALL, Math.max(WALL, WORLD_W - WALL - bw));
      const g = ctx.createLinearGradient(x0, 0, x0 + bw, 0);
      g.addColorStop(0, "rgba(18,10,28,0.20)");
      g.addColorStop(0.5, "rgba(70,46,60,0.34)");
      g.addColorStop(1, "rgba(18,10,28,0.20)");
      ctx.fillStyle = g;
      ctx.fillRect(x0, y0, bw, y1 - y0);
      ctx.strokeStyle = "rgba(190,150,150,0.12)";
      ctx.lineWidth = 1;
      ctx.beginPath();
      ctx.moveTo(x0 + 0.5, y0); ctx.lineTo(x0 + 0.5, y1);
      ctx.moveTo(x0 + bw - 0.5, y0); ctx.lineTo(x0 + bw - 0.5, y1);
      ctx.stroke();
    }
  } else if (typeof b.y === "number" && Number.isFinite(b.y) && b.y > WALL && b.y < WORLD_H - WALL && WORLD_W > 2 * WALL) {
    // Variante : poutre horizontale { y }
    const bh = Math.max(8, Math.min(18, WORLD_H * 0.016));
    const by0 = clamp(b.y - bh / 2, WALL, Math.max(WALL, WORLD_H - WALL - bh));
    const g = ctx.createLinearGradient(0, by0, 0, by0 + bh);
    g.addColorStop(0, "rgba(18,10,28,0.20)");
    g.addColorStop(0.5, "rgba(70,46,60,0.34)");
    g.addColorStop(1, "rgba(18,10,28,0.20)");
    ctx.fillStyle = g;
    ctx.fillRect(WALL, by0, WORLD_W - 2 * WALL, bh);
  }
  ctx.restore();
}

function drawWalls(theme) {
  theme = theme || getMapTheme();
  ctx.fillStyle = theme.wall;
  ctx.fillRect(0, 0, WORLD_W, WALL);
  ctx.fillRect(0, WORLD_H - WALL, WORLD_W, WALL);
  ctx.fillRect(0, 0, WALL, WORLD_H);
  ctx.fillRect(WORLD_W - WALL, 0, WALL, WORLD_H);
  ctx.strokeStyle = theme.wallEdge;
  ctx.lineWidth = 2;
  ctx.strokeRect(WALL, WALL, Math.max(0, WORLD_W - 2 * WALL), Math.max(0, WORLD_H - 2 * WALL));
  // moulures discrètes pour donner du relief aux murs
  ctx.strokeStyle = theme.wallTrim;
  ctx.lineWidth = 1.5;
  const inset = Math.max(4, WALL * 0.3);
  if (WALL - inset > 1) ctx.strokeRect(WALL - inset, WALL - inset, WORLD_W - 2 * (WALL - inset), WORLD_H - 2 * (WALL - inset));
  ctx.strokeStyle = theme.wallInner;
  ctx.strokeRect(1, 1, Math.max(0, WORLD_W - 2), Math.max(0, WORLD_H - 2));
  ctx.strokeStyle = theme.wallOutline;
  ctx.lineWidth = 2;
  ctx.strokeRect(0, 0, WORLD_W, WORLD_H);
}

/* --- Obstacles : le visuel reprend exactement la boîte de collision { x, y, w, h, type } --- */
function drawShelfArt(x, y, w, h) {
  ctx.fillStyle = "#3a2338";
  rrectPath(x, y, w, h, 4); ctx.fill();
  ctx.strokeStyle = "rgba(170,120,130,0.55)"; ctx.lineWidth = 2; ctx.stroke();
  const books = ["#7a3b4e", "#3f5f8a", "#6a4b9a", "#9a6a3a", "#4a7a5a", "#8a4a3a"];
  if (h > w) {
    const rows = Math.max(1, Math.floor(h / 34));
    const rh = h / rows;
    for (let i = 0; i < rows; i++) {
      const ry = y + i * rh;
      ctx.fillStyle = "#241322"; ctx.fillRect(x + 5, ry + 4, Math.max(0, w - 10), Math.max(0, rh - 8));
      const n = 3, bw = (w - 12) / n;
      for (let k = 0; k < n; k++) {
        if (bw <= 1) break;
        const bh = Math.min(rh - 14, 10 + ((i * 7 + k * 5) % 9));
        if (bh <= 0) continue;
        ctx.fillStyle = books[(i * 3 + k) % books.length];
        ctx.fillRect(x + 6 + k * bw, ry + rh - 6 - bh, Math.max(1, bw - 3), bh);
      }
      ctx.fillStyle = "#5a3540"; ctx.fillRect(x + 3, ry + rh - 4, Math.max(0, w - 6), 3);
    }
  } else {
    const colsN = Math.max(1, Math.floor(w / 40));
    const cw = w / colsN;
    for (let i = 0; i < colsN; i++) {
      const cx = x + i * cw;
      ctx.fillStyle = "#241322"; ctx.fillRect(cx + 4, y + 5, Math.max(0, cw - 8), Math.max(0, h - 10));
      const n = 4, step = (cw - 10) / n;
      for (let k = 0; k < n; k++) {
        if (step <= 1.5) break;
        const bh = Math.min(h - 14, 13 + ((i * 5 + k * 7) % 16));
        if (bh <= 0) continue;
        ctx.fillStyle = books[(i * 4 + k) % books.length];
        ctx.fillRect(cx + 5 + k * step, y + h - 6 - bh, Math.max(1, step - 2), bh);
      }
      ctx.fillStyle = "#5a3540"; ctx.fillRect(cx + cw - 4, y + 3, 3, Math.max(0, h - 6));
    }
  }
  ctx.fillStyle = "rgba(255,220,200,0.08)";
  ctx.fillRect(x + 2, y + 2, Math.max(0, w - 4), Math.min(4, h * 0.2));
}

function drawTableArt(x, y, w, h) {
  ctx.fillStyle = "#4a2c34";
  rrectPath(x, y, w, h, 8); ctx.fill();
  ctx.strokeStyle = "rgba(195,135,125,0.5)"; ctx.lineWidth = 2; ctx.stroke();
  ctx.fillStyle = "#6b403a";
  rrectPath(x + 5, y + 5, Math.max(0, w - 10), Math.max(0, h - 10), 6); ctx.fill();
  ctx.strokeStyle = "rgba(30,14,26,0.35)"; ctx.lineWidth = 1.5;
  const lines = Math.max(2, Math.floor(h / 22));
  for (let i = 1; i < lines; i++) {
    const ly = y + 8 + (h - 16) * (i / lines);
    ctx.beginPath(); ctx.moveTo(x + 10, ly); ctx.lineTo(x + w - 10, ly); ctx.stroke();
  }
  ctx.fillStyle = "rgba(255,225,190,0.10)";
  rrectPath(x + 9, y + 8, Math.max(0, w - 18), Math.max(3, h * 0.16), 3); ctx.fill();
  // bougeoir central
  const cx = x + w / 2, cy = y + h / 2, cr = Math.min(w, h) * 0.11;
  ctx.fillStyle = "#d9b56b"; ctx.beginPath(); ctx.arc(cx, cy, cr, 0, Math.PI * 2); ctx.fill();
  ctx.fillStyle = "#fff0c0"; ctx.beginPath(); ctx.arc(cx, cy, cr * 0.5, 0, Math.PI * 2); ctx.fill();
}

function drawCrateArt(x, y, w, h) {
  ctx.fillStyle = "#5a3a24";
  rrectPath(x, y, w, h, 3); ctx.fill();
  ctx.strokeStyle = "#2a1820"; ctx.lineWidth = 3; ctx.stroke();
  ctx.strokeStyle = "rgba(30,16,20,0.55)"; ctx.lineWidth = 2;
  ctx.beginPath();
  ctx.moveTo(x + 4, y + 4); ctx.lineTo(x + w - 4, y + h - 4);
  ctx.moveTo(x + w - 4, y + 4); ctx.lineTo(x + 4, y + h - 4);
  ctx.stroke();
  ctx.strokeStyle = "rgba(205,155,105,0.35)"; ctx.lineWidth = 2;
  ctx.strokeRect(x + 4, y + 4, Math.max(0, w - 8), Math.max(0, h - 8));
  ctx.fillStyle = "#c9a46a";
  const pts = [[x + 8, y + 8], [x + w - 8, y + 8], [x + 8, y + h - 8], [x + w - 8, y + h - 8]];
  for (const pt of pts) { ctx.beginPath(); ctx.arc(pt[0], pt[1], 2, 0, Math.PI * 2); ctx.fill(); }
}

function drawPillarArt(x, y, w, h) {
  const cx = x + w / 2, cy = y + h / 2, r = Math.min(w, h) / 2;
  ctx.fillStyle = "#3a3550";
  rrectPath(x, y, w, h, 7); ctx.fill();
  ctx.strokeStyle = "rgba(170,160,220,0.45)"; ctx.lineWidth = 2; ctx.stroke();
  ctx.fillStyle = "#4f4a70"; ctx.beginPath(); ctx.arc(cx, cy, r * 0.74, 0, Math.PI * 2); ctx.fill();
  ctx.strokeStyle = "rgba(200,190,255,0.4)"; ctx.lineWidth = 2;
  ctx.beginPath(); ctx.arc(cx, cy, r * 0.54, 0, Math.PI * 2); ctx.stroke();
  ctx.fillStyle = "rgba(230,220,255,0.16)";
  ctx.beginPath(); ctx.ellipse(cx - r * 0.2, cy - r * 0.24, r * 0.28, r * 0.18, -0.6, 0, Math.PI * 2); ctx.fill();
  ctx.fillStyle = "#c9a45a"; ctx.beginPath(); ctx.arc(cx, cy, r * 0.2, 0, Math.PI * 2); ctx.fill();
}

function drawStatueArt(x, y, w, h) {
  const cx = x + w / 2, cy = y + h / 2, r = Math.min(w, h) / 2;
  ctx.fillStyle = "#3d3856";
  rrectPath(x + 2, y + 2, Math.max(0, w - 4), Math.max(0, h - 4), 5); ctx.fill();
  ctx.strokeStyle = "rgba(190,180,230,0.45)"; ctx.lineWidth = 1.5; ctx.stroke();
  ctx.fillStyle = "#8a849e";
  ctx.beginPath(); ctx.ellipse(cx, cy + r * 0.28, r * 0.48, r * 0.3, 0, 0, Math.PI * 2); ctx.fill();
  ctx.beginPath(); ctx.arc(cx, cy - r * 0.2, r * 0.3, 0, Math.PI * 2); ctx.fill();
  ctx.fillStyle = "rgba(255,236,190,0.35)";
  ctx.beginPath(); ctx.arc(cx - r * 0.08, cy - r * 0.28, r * 0.12, 0, Math.PI * 2); ctx.fill();
  ctx.fillStyle = "#c9a45a"; ctx.beginPath(); ctx.arc(cx, cy - r * 0.2, r * 0.1, 0, Math.PI * 2); ctx.fill();
}

function drawSofaArt(x, y, w, h) {
  ctx.fillStyle = "#5a2548";
  rrectPath(x, y, w, h, 12); ctx.fill();
  ctx.strokeStyle = "rgba(225,155,205,0.4)"; ctx.lineWidth = 2; ctx.stroke();
  // dossier
  ctx.fillStyle = "#743060";
  rrectPath(x + 4, y + 4, Math.max(0, w - 8), Math.max(8, h * 0.3), 8); ctx.fill();
  // accoudoirs
  const aw = Math.max(6, Math.min(w * 0.11, w * 0.3));
  ctx.fillStyle = "#692a56";
  rrectPath(x + 4, y + 4, aw, Math.max(0, h - 8), 7); ctx.fill();
  rrectPath(x + w - 4 - aw, y + 4, aw, Math.max(0, h - 8), 7); ctx.fill();
  // coussins
  const n = w > 150 ? 3 : 2;
  const innerX = x + aw + 8, innerW = Math.max(0, w - 2 * aw - 16);
  if (innerW <= 6) return;
  const cw = innerW / n;
  for (let i = 0; i < n; i++) {
    ctx.fillStyle = i % 2 ? "#824070" : "#7a3a68";
    rrectPath(innerX + i * cw + 2, y + h * 0.34, Math.max(0, cw - 4), Math.max(0, h * 0.6 - 4), 6); ctx.fill();
    ctx.strokeStyle = "rgba(30,10,30,0.35)"; ctx.lineWidth = 1.5; ctx.stroke();
  }
}

function drawFireplaceArt(x, y, w, h, idx) {
  ctx.fillStyle = "#4a4058";
  rrectPath(x, y, w, h, 6); ctx.fill();
  ctx.strokeStyle = "rgba(200,190,230,0.4)"; ctx.lineWidth = 2; ctx.stroke();
  // manteau
  ctx.fillStyle = "#3a3048";
  rrectPath(x + 4, y + 4, Math.max(0, w - 8), Math.max(6, h * 0.18), 4); ctx.fill();
  // âtre
  const fw = w * 0.56, fh = h * 0.6;
  const fx0 = x + (w - fw) / 2, fy0 = y + h - fh - 5;
  ctx.fillStyle = "#140a18";
  rrectPath(fx0, fy0, fw, fh, 5); ctx.fill();
  ctx.strokeStyle = "#6a5a7a"; ctx.lineWidth = 2; ctx.stroke();
  // lueur des flammes
  const t = fxState.t, reduced = !!fxReduced();
  const f = reduced ? 1 : 0.8 + 0.2 * Math.sin(t * 12 + idx * 1.7);
  const fcx = x + w / 2, fcy = fy0 + fh * 0.6;
  const glow = ctx.createRadialGradient(fcx, fcy, 2, fcx, fcy, fw * 0.75);
  glow.addColorStop(0, `rgba(255,150,60,${0.55 * f})`);
  glow.addColorStop(1, "rgba(255,90,40,0)");
  ctx.fillStyle = glow;
  ctx.beginPath(); ctx.arc(fcx, fcy, fw * 0.75, 0, Math.PI * 2); ctx.fill();
  // bûches
  ctx.strokeStyle = "#3a241c"; ctx.lineWidth = Math.max(3, fh * 0.12); ctx.lineCap = "round";
  ctx.beginPath(); ctx.moveTo(fx0 + fw * 0.22, fy0 + fh * 0.82); ctx.lineTo(fx0 + fw * 0.78, fy0 + fh * 0.72); ctx.stroke();
  // flammes
  for (let i = 0; i < 3; i++) {
    const px = fx0 + fw * (0.3 + i * 0.2), py = fy0 + fh * 0.76;
    const fl = fh * (0.42 + (reduced ? 0 : 0.12 * Math.sin(t * 9 + i * 2 + idx))) * (0.85 + f * 0.2);
    ctx.fillStyle = i === 1 ? "#ffe08a" : "#ff9d2e";
    ctx.beginPath();
    ctx.moveTo(px - fw * 0.07, py);
    ctx.quadraticCurveTo(px - fw * 0.09, py - fl * 0.55, px, py - fl);
    ctx.quadraticCurveTo(px + fw * 0.09, py - fl * 0.55, px + fw * 0.07, py);
    ctx.closePath(); ctx.fill();
  }
}

function drawGenericObstacleArt(x, y, w, h) {
  ctx.fillStyle = "#3b2a44";
  rrectPath(x, y, w, h, Math.min(8, w * 0.15, h * 0.15)); ctx.fill();
  ctx.strokeStyle = "rgba(190,160,230,0.45)"; ctx.lineWidth = 2; ctx.stroke();
  ctx.fillStyle = "rgba(255,230,200,0.08)";
  ctx.fillRect(x + 4, y + 4, Math.max(0, w - 8), Math.min(8, h * 0.22));
  const inset = Math.min(7, w * 0.18, h * 0.18);
  if (w - inset * 2 > 4 && h - inset * 2 > 4) {
    ctx.strokeStyle = "rgba(20,10,30,0.35)"; ctx.lineWidth = 1.5;
    ctx.strokeRect(x + inset, y + inset, w - inset * 2, h - inset * 2);
  }
}

/* Mur intérieur en pierre épaisse (type "wall") : volume, arête éclairée, base sombre et appareil de blocs.
   Utilise la palette du thème actif (wall, wallEdge, wallTrim, wallInner, wallOutline). */
function drawWallSegmentArt(x, y, w, h) {
  const theme = getMapTheme();
  const horiz = w >= h;
  const L = horiz ? w : h;           // longueur du segment
  const T = horiz ? h : w;           // épaisseur
  const r = Math.min(3, T * 0.28);
  ctx.save();
  // base : couleur de mur du thème
  rrectPath(x, y, w, h, r);
  ctx.fillStyle = theme.wall;
  ctx.fill();
  // volume : lumière en haut / à gauche, base assombrie (wallInner)
  const grad = horiz
    ? ctx.createLinearGradient(0, y, 0, y + h)
    : ctx.createLinearGradient(x, 0, x + w, 0);
  grad.addColorStop(0, theme.wallTrim);
  grad.addColorStop(0.3, themeColorAlpha(theme.wallTrim, 0.35));
  grad.addColorStop(0.52, themeColorAlpha(theme.wallTrim, 0));
  grad.addColorStop(0.58, themeColorAlpha(theme.wallInner, 0.3));
  grad.addColorStop(1, themeColorAlpha(theme.wallInner, 1));
  ctx.fillStyle = grad;
  ctx.fill();
  // appareil de blocs (mortier + joints décalés d'une rangée à l'autre)
  ctx.save();
  rrectPath(x, y, w, h, r);
  ctx.clip();
  const rows = T >= 32 ? 3 : (T >= 15 ? 2 : 1);
  const rowT = T / rows;
  const blockLen = 38;
  const mortar = themeColorAlpha(theme.wallOutline, 0.55);
  const jointGlint = themeColorAlpha(theme.wallTrim, 0.8);
  for (let ri = 0; ri < rows; ri++) {
    const t0 = ri * rowT;
    if (ri > 0) {
      // joint horizontal (ou vertical pour un mur vertical)
      ctx.lineWidth = 1;
      ctx.strokeStyle = mortar;
      ctx.beginPath();
      if (horiz) { ctx.moveTo(x, y + t0 + 0.5); ctx.lineTo(x + w, y + t0 + 0.5); }
      else { ctx.moveTo(x + t0 + 0.5, y); ctx.lineTo(x + t0 + 0.5, y + h); }
      ctx.stroke();
      ctx.strokeStyle = jointGlint;
      ctx.beginPath();
      if (horiz) { ctx.moveTo(x, y + t0 + 1.5); ctx.lineTo(x + w, y + t0 + 1.5); }
      else { ctx.moveTo(x + t0 + 1.5, y); ctx.lineTo(x + t0 + 1.5, y + h); }
      ctx.stroke();
    }
    const offset = (ri % 2) * blockLen * 0.5 + 7;
    for (let l = offset; l < L - 2; l += blockLen) {
      ctx.strokeStyle = mortar;
      ctx.lineWidth = 1;
      ctx.beginPath();
      if (horiz) { ctx.moveTo(x + l + 0.5, y + t0); ctx.lineTo(x + l + 0.5, y + t0 + rowT); }
      else { ctx.moveTo(x + t0, y + l + 0.5); ctx.lineTo(x + t0 + rowT, y + l + 0.5); }
      ctx.stroke();
    }
  }
  // quelques blocs légèrement plus clairs (pierre taillée), déterministes
  const seed = Math.abs(Math.round(x * 0.37 + y * 0.53 + w * 0.11 + h * 0.19));
  ctx.fillStyle = theme.wallTrim;
  for (let ri = 0; ri < rows; ri++) {
    const nb = Math.max(1, Math.floor(L / blockLen));
    for (let bi = 0; bi < nb; bi++) {
      if ((seed + ri * 5 + bi * 3) % 4 !== 0) continue;
      const t0 = ri * rowT;
      const l = ((bi + (ri % 2) * 0.5) * blockLen + 7) % Math.max(1, L - blockLen * 0.6);
      if (horiz) ctx.fillRect(x + l + 2, y + t0 + 2, Math.max(0, blockLen - 4), Math.max(0, rowT - 4));
      else ctx.fillRect(x + t0 + 2, y + l + 2, Math.max(0, rowT - 4), Math.max(0, blockLen - 4));
    }
  }
  // liseré sombre à l'intérieur du bord (profondeur)
  ctx.strokeStyle = theme.wallInner;
  ctx.lineWidth = 2;
  rrectPath(x + 1, y + 1, w - 2, h - 2, Math.max(0, r - 1));
  ctx.stroke();
  ctx.restore();
  // arête éclairée (haut pour un mur horizontal, gauche pour un mur vertical)
  ctx.strokeStyle = themeColorAlpha(theme.wallTrim, 1.6);
  ctx.lineWidth = 1.5;
  ctx.lineCap = "round";
  ctx.beginPath();
  if (horiz) { ctx.moveTo(x + r + 0.5, y + 1.5); ctx.lineTo(x + w - r - 0.5, y + 1.5); }
  else { ctx.moveTo(x + 1.5, y + r + 0.5); ctx.lineTo(x + 1.5, y + h - r - 0.5); }
  ctx.stroke();
  // base sombre
  ctx.strokeStyle = themeColorAlpha(theme.wallOutline, 0.85);
  ctx.beginPath();
  if (horiz) { ctx.moveTo(x + r + 0.5, y + h - 1.5); ctx.lineTo(x + w - r - 0.5, y + h - 1.5); }
  else { ctx.moveTo(x + w - 1.5, y + r + 0.5); ctx.lineTo(x + w - 1.5, y + h - r - 0.5); }
  ctx.stroke();
  ctx.lineCap = "butt";
  // contour : arête du thème + trait sombre extérieur
  ctx.strokeStyle = theme.wallOutline;
  ctx.lineWidth = 1;
  rrectPath(x + 0.5, y + 0.5, w - 1, h - 1, r);
  ctx.stroke();
  ctx.strokeStyle = theme.wallEdge;
  ctx.lineWidth = 1.5;
  rrectPath(x + 1.25, y + 1.25, Math.max(0, w - 2.5), Math.max(0, h - 2.5), Math.max(0, r - 0.5));
  ctx.stroke();
  ctx.restore();
}

function drawObstacle(o, idx) {
  if (!o) return;
  const x = Number(o.x), y = Number(o.y), w = Number(o.w), h = Number(o.h);
  if (!Number.isFinite(x) || !Number.isFinite(y) || !Number.isFinite(w) || !Number.isFinite(h) || w <= 0 || h <= 0) return;
  const type = o.type != null ? String(o.type) : "";
  // murs intérieurs : dessinés sans ombre portée décalée (ils font partie de l'architecture)
  if (type === "wall") {
    drawWallSegmentArt(x, y, w, h);
    return;
  }
  ctx.save();
  // ombre portée
  ctx.fillStyle = "rgba(0,0,0,0.28)";
  rrectPath(x + 4, y + 5, w, h, Math.min(8, w * 0.18, h * 0.18));
  ctx.fill();
  switch (type) {
    case "shelf": drawShelfArt(x, y, w, h); break;
    case "table": drawTableArt(x, y, w, h); break;
    case "crate": drawCrateArt(x, y, w, h); break;
    case "pillar": drawPillarArt(x, y, w, h); break;
    case "statue": drawStatueArt(x, y, w, h); break;
    case "sofa": drawSofaArt(x, y, w, h); break;
    case "fireplace": drawFireplaceArt(x, y, w, h, idx); break;
    default: drawGenericObstacleArt(x, y, w, h, type); break;
  }
  ctx.restore();
}

function drawTorch(tc) {
  if (!tc) return;
  const x = Number(tc.x), y = Number(tc.y);
  if (!Number.isFinite(x) || !Number.isFinite(y)) return;
  const t = fxState.t, reduced = !!fxReduced();
  const f = reduced ? 0.95 : 0.84 + 0.11 * Math.sin(t * 11 + x * 0.37 + y * 0.21) + 0.05 * Math.sin(t * 23 + x * 0.11);
  ctx.save();
  // halo sur le mur / le sol
  const R = 120 * (0.92 + 0.1 * f);
  const g = ctx.createRadialGradient(x, y, 2, x, y, R);
  g.addColorStop(0, `rgba(255,190,90,${0.34 * f})`);
  g.addColorStop(0.45, `rgba(255,140,60,${0.13 * f})`);
  g.addColorStop(1, "rgba(255,140,60,0)");
  ctx.fillStyle = g;
  ctx.beginPath(); ctx.arc(x, y, R, 0, Math.PI * 2); ctx.fill();
  // applique / brasero
  ctx.fillStyle = "#33231c"; ctx.beginPath(); ctx.arc(x, y, 7, 0, Math.PI * 2); ctx.fill();
  ctx.fillStyle = "#5a4030"; ctx.beginPath(); ctx.arc(x, y, 4, 0, Math.PI * 2); ctx.fill();
  // flamme
  const sway = reduced ? 0 : Math.sin(t * 9 + x * 0.5) * 1.6;
  const fh = 14 + 5 * f;
  ctx.fillStyle = "#ff9d2e";
  ctx.beginPath();
  ctx.moveTo(x - 5, y + 1);
  ctx.quadraticCurveTo(x - 6, y - fh * 0.5, x + sway, y - fh);
  ctx.quadraticCurveTo(x + 6, y - fh * 0.5, x + 5, y + 1);
  ctx.closePath(); ctx.fill();
  ctx.fillStyle = "#ffe08a";
  ctx.beginPath(); ctx.ellipse(x + sway * 0.4, y - fh * 0.32, 2.5, fh * 0.34, 0, 0, Math.PI * 2); ctx.fill();
  ctx.restore();
}

/* Portails hantés : deux anneaux lumineux qui tournent en sens inverse. */
function drawPortals() {
  const map = getActiveMapDef();
  const portals = (typeof activePortals !== "undefined" && Array.isArray(activePortals) && activePortals.length)
    ? activePortals
    : ((map && Array.isArray(map.portals)) ? map.portals : []);
  if (!portals.length) return;
  const t = ghostWob * 0.7;
  ctx.save();
  for (let i = 0; i < portals.length; i++) {
    const p = portals[i];
    const x = p.x, y = p.y;
    const pulse = 0.88 + 0.12 * Math.sin(t * 2.4 + i * 1.7);
    const g = ctx.createRadialGradient(x, y, 2, x, y, (PORTAL_RADIUS + 12) * pulse);
    g.addColorStop(0, "rgba(215,185,255,0.50)");
    g.addColorStop(0.55, "rgba(140,90,240,0.26)");
    g.addColorStop(1, "rgba(120,70,220,0)");
    ctx.fillStyle = g;
    ctx.beginPath(); ctx.arc(x, y, (PORTAL_RADIUS + 12) * pulse, 0, Math.PI * 2); ctx.fill();
    ctx.lineCap = "round";
    ctx.lineWidth = 3;
    ctx.strokeStyle = "rgba(205,175,255,0.85)";
    ctx.beginPath(); ctx.arc(x, y, PORTAL_RADIUS * 0.82, t, t + Math.PI * 1.35); ctx.stroke();
    ctx.strokeStyle = "rgba(120,220,255,0.7)";
    ctx.beginPath(); ctx.arc(x, y, PORTAL_RADIUS * 0.52, -t * 1.4, -t * 1.4 + Math.PI * 1.15); ctx.stroke();
    ctx.fillStyle = "rgba(245,235,255,0.95)";
    ctx.beginPath(); ctx.arc(x, y, 4, 0, Math.PI * 2); ctx.fill();
  }
  ctx.restore();
}

/* Lampadaires : halo chaud quand allumés, simple lanterne éteinte sinon. */
function drawLamps() {
  const map = getActiveMapDef();
  const lamps = (typeof activeLamps !== "undefined" && Array.isArray(activeLamps) && activeLamps.length)
    ? activeLamps
    : ((map && Array.isArray(map.lamps)) ? map.lamps : []);
  if (!lamps.length) return;
  const t = ghostWob * 0.7;
  ctx.save();
  for (let i = 0; i < lamps.length; i++) {
    const lp = lamps[i];
    const x = lp.x, y = lp.y;
    const on = !!lampLit[i];
    if (on) {
      const flick = 0.88 + 0.12 * Math.sin(t * 3.1 + i * 2.3) * Math.sin(t * 1.7 + i);
      const r = LAMP_RADIUS * flick;
      const g = ctx.createRadialGradient(x, y, 8, x, y, r);
      g.addColorStop(0, "rgba(255,225,140,0.30)");
      g.addColorStop(0.45, "rgba(255,190,90,0.14)");
      g.addColorStop(1, "rgba(255,180,70,0)");
      ctx.fillStyle = g;
      ctx.beginPath(); ctx.arc(x, y, r, 0, Math.PI * 2); ctx.fill();
      ctx.fillStyle = "rgba(255,220,140,0.10)";
      ctx.beginPath(); ctx.ellipse(x, y + 42, 70 * flick, 30 * flick, 0, 0, Math.PI * 2); ctx.fill();
    }
    ctx.fillStyle = "rgba(0,0,0,0.35)";
    ctx.beginPath(); ctx.ellipse(x, y + 16, 11, 5, 0, 0, Math.PI * 2); ctx.fill();
    ctx.fillStyle = "#33261e";
    ctx.beginPath(); ctx.ellipse(x, y + 13, 8, 4, 0, 0, Math.PI * 2); ctx.fill();
    ctx.fillStyle = "#4a3830";
    ctx.fillRect(x - 2.5, y - 4, 5, 17);
    ctx.fillStyle = on ? "#ffe6a0" : "#3a3440";
    ctx.beginPath(); ctx.rect(x - 7, y - 18, 14, 16); ctx.fill();
    ctx.strokeStyle = on ? "#fff3c4" : "#5a5364";
    ctx.lineWidth = 1.5;
    ctx.strokeRect(x - 7, y - 18, 14, 16);
    ctx.fillStyle = on ? "#ffd45e" : "#4a4355";
    ctx.beginPath();
    ctx.moveTo(x - 10, y - 18);
    ctx.lineTo(x, y - 27);
    ctx.lineTo(x + 10, y - 18);
    ctx.closePath(); ctx.fill();
    if (on) {
      ctx.fillStyle = "rgba(255,255,220,0.85)";
      ctx.beginPath(); ctx.arc(x, y - 10, 3.2, 0, Math.PI * 2); ctx.fill();
    }
  }
  ctx.restore();
}

function drawMansion() {
  const map = getActiveMapDef();
  const theme = getMapTheme();
  const decor = (map && map.decor && typeof map.decor === "object") ? map.decor : {};
  // 0. fond de carte (dégradé + halos du thème)
  drawMapBackground(theme);
  // 1. sol en damier (teinté par le thème, légèrement translucide)
  drawFloorChecker(theme);
  // 2. tapis (decor.rugs, sinon tapis central de repli dimensionné sur le monde)
  const rugs = Array.isArray(decor.rugs) ? decor.rugs : [];
  if (rugs.length) {
    for (let i = 0; i < rugs.length; i++) drawRug(rugs[i]);
  } else {
    const fw = Math.max(40, Math.min(360, WORLD_W - 2 * WALL));
    const fh = Math.max(40, Math.min(220, WORLD_H - 2 * WALL));
    drawRug({
      x: WORLD_W / 2 - fw / 2, y: WORLD_H / 2 - fh / 2, w: fw, h: fh,
      fill: "rgba(120,40,60,0.25)", stroke: "rgba(200,120,140,0.25)",
    });
  }
  // 3. poutres décoratives
  const beams = Array.isArray(decor.beams) ? decor.beams : [];
  for (let i = 0; i < beams.length; i++) drawBeamDecor(beams[i]);
  // 4. murs
  drawWalls(theme);
  // 5. obstacles (les visuels correspondent aux colliders OBSTACLES)
  const obs = (typeof OBSTACLES !== "undefined" && Array.isArray(OBSTACLES))
    ? OBSTACLES : (map && Array.isArray(map.obstacles) ? map.obstacles : []);
  for (let i = 0; i < obs.length; i++) drawObstacle(obs[i], i);
  // 6. torches murales
  const torches = Array.isArray(decor.torches) ? decor.torches : [];
  for (let i = 0; i < torches.length; i++) drawTorch(torches[i]);
  // 6b. portails hantés et lampadaires
  drawPortals();
  drawLamps();
  // 7. vignette adaptée à la taille du monde
  const cx = WORLD_W / 2, cy = WORLD_H / 2;
  const inner = Math.min(WORLD_W, WORLD_H) * 0.12;
  const outer = Math.hypot(WORLD_W, WORLD_H) * 0.56;
  const vg = ctx.createRadialGradient(cx, cy, inner, cx, cy, outer);
  vg.addColorStop(0, themeColorAlpha(theme.vignette, 0));
  vg.addColorStop(1, theme.vignette);
  ctx.fillStyle = vg;
  ctx.fillRect(0, 0, WORLD_W, WORLD_H);
}

/* Polygone de lumière : échantillonne des rayons dans le cône et s'arrête au premier obstacle
   (raycastObstacles) et aux murs intérieurs, pour que la lumière ne traverse rien. */
function buildLightPolygon(x, y, aim, range, halfAngle) {
  const steps = clamp(Math.round(range / 5), 40, 56);
  const pts = [];
  const lo = aim - halfAngle, hi = aim + halfAngle;
  const minX = WALL + 2, maxX = Math.max(minX, WORLD_W - WALL - 2);
  const minY = WALL + 2, maxY = Math.max(minY, WORLD_H - WALL - 2);
  const hasRay = typeof raycastObstacles === "function";
  for (let i = 0; i <= steps; i++) {
    const a = lo + (hi - lo) * (i / steps);
    let d = range;
    if (hasRay) {
      try { d = Math.min(d, raycastObstacles(x, y, a, range)); } catch (e) {}
    }
    pts.push({
      x: clamp(x + Math.cos(a) * d, minX, maxX),
      y: clamp(y + Math.sin(a) * d, minY, maxY),
    });
  }
  return pts;
}

/* Trace et remplit le cône de lumière découpé par les obstacles. */
function drawLightCone(x, y, aim, range, grad) {
  const pts = buildLightPolygon(x, y, aim, range, CONE_HALF);
  ctx.fillStyle = grad;
  ctx.beginPath();
  ctx.moveTo(x, y);
  for (let i = 0; i < pts.length; i++) ctx.lineTo(pts[i].x, pts[i].y);
  ctx.closePath();
  ctx.fill();
}

function drawTracker(p) {
  const x = p.rx, y = p.ry;
  ctx.save();
  // cône de lampe
  if (p.shining && p.battery > 0 && !p.fainted) {
    const range = flashRangeForBattery(p.battery);
    const grad = ctx.createRadialGradient(x, y, 10, x, y, range);
    grad.addColorStop(0, "rgba(255,240,180,0.35)");
    grad.addColorStop(1, "rgba(255,240,180,0)");
    drawLightCone(x, y, p.aim, range, grad);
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
  // cœurs restants au-dessus du joueur (▼ = vie perdue)
  const maxHp = TRACKER_MAX_HP || 3;
  const hpNow = clamp(p.hp == null ? maxHp : p.hp, 0, maxHp);
  ctx.font = "700 13px Nunito, sans-serif";
  ctx.textBaseline = "middle";
  const heartsStep = 11;
  const heartsStart = x - ((maxHp - 1) * heartsStep) / 2;
  for (let i = 0; i < maxHp; i++) {
    ctx.fillStyle = i < hpNow ? "#ff5d73" : "rgba(10,6,20,0.55)";
    ctx.fillText("♥", heartsStart + i * heartsStep, y - 42);
  }
  ctx.textBaseline = "alphabetic";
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
  vortexFlash: 0, faintFlash: 0, reviveFlash: 0, startFlash: 0, prevFlashScreenT: 0,
  particles: [], rings: [], after: [], floaters: [], motes: [],
  prevHealth: null, prevPhase: null,
  prevFainted: {}, prevBattery: {}, prevMega: {}, prevPickupCd: {}, prevSidestepCd: {}, prevSidestepT: {},
  prevDashCd: null, prevVortexCd: null, prevGhostMega: 0, prevSelfRole: null,
  seenRings: typeof WeakSet === "function" ? new WeakSet() : null,
  ghostDashPrev: false, ghostPrevX: null, ghostPrevY: null, prevHasG: false,
  trailAcc: 0, wispAcc: 0, beamAcc: {}, sidestepAcc: {}, chargeAcc: 0, hitSparkAcc: 0,
  hpTrail: 1, hpTrailHold: 0, hpShakeT: 0, trailWidth: -1,
  contactOn: false,
  fogSprites: null, fogSpritesKey: null,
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
    // Le texte « 🍗 MEGA COOKING ! » est poussé par sim.js (onMegaPickupEvent) : pas de doublon ici.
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

  // éclair de lumière : nouvel éclair détecté → éclat local autour du fantôme
  if (flashScreenT > 0.75 && fxState.prevFlashScreenT <= 0.5) {
    const fpos = getGhostRenderPos();
    if (fpos) {
      fxBurst(fpos.x, fpos.y, FX_GOLD, 22, 260, { sparkChance: 0.6, sizeMax: 5.5, lifeMax: 0.7 });
      fxBurst(fpos.x, fpos.y, FX_WHITE, 12, 180, { sparkChance: 0.3 });
      fxRing(fpos.x, fpos.y, 16, 140, 0.55, FX_GOLD, 6);
      fxRing(fpos.x, fpos.y, 8, 90, 0.4, FX_WHITE, 3);
    }
    fxShake(0.22);
  }
  fxState.prevFlashScreenT = flashScreenT;
  // décroissance de l'éclair de lumière (révélation sans dégâts)
  const flashFadeDur = (typeof LIGHT_FLASH_FADE === "number" && LIGHT_FLASH_FADE > 0) ? LIGHT_FLASH_FADE : 0.55;
  if (flashScreenT > 0) flashScreenT = Math.max(0, flashScreenT - dt / flashFadeDur);
  if (flashBeaconT > 0) flashBeaconT = Math.max(0, flashBeaconT - dt);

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
      fxState.prevFlashScreenT = 0;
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
      if (ps != null && p.sidestepCd > 0.25 && ps - p.sidestepCd > 0.4) {
        // esquive déclenchée : simple impulsion bleue, aucun texte « Mega Cooking »
        fxRing(p.rx, p.ry, 12, 52, 0.28, FX_BLUE, 3);
        fxBurst(p.rx, p.ry, FX_BLUE, 6, 140, { sparkChance: 0.5, sizeMax: 3 });
      }
      fxState.prevSidestepCd[id] = p.sidestepCd || 0;
    }

    // --- fantôme : recharges de talents (les baisses de cooldown ne sont pas des pickups) ---
    if (gp) {
      const gm = fxState.prevGhostMega || 0;
      if ((gp.megaT || 0) - gm > 1 && fxState.prevHealCd <= 0) {
        fxState.prevHealCd = 0.7;
        fxOnPickup(gp.rx, gp.ry, "megacook");
      }
      fxState.prevGhostMega = gp.megaT || 0;
      // dash et vortex ont déjà leurs propres FX (traînée / ondes) : pas de faux « Mega Cooking » ici.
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
        const d = rand(34, flashRangeForBattery(p.battery) * 0.92);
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
  if (batteryWrap) batteryWrap.classList.toggle("low", !!(playing && me && me.role === "tracker" && me.battery < BATTERY_MAX * 0.3));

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
  const theme = getMapTheme();
  const fogKey = theme.fog[0] + "|" + theme.fog[1];
  if (!fxState.fogSprites || fxState.fogSpritesKey !== fogKey) {
    fxState.fogSprites = [fxFogSprite(theme.fog[0]), fxFogSprite(theme.fog[1])];
    fxState.fogSpritesKey = fogKey;
  }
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

/* Halo + icônes des batteries dorées et du Mega Cooking (si présents dans la partie) */
function drawSparkle(x, y, r, color) {
  ctx.fillStyle = color;
  ctx.beginPath();
  ctx.moveTo(x, y - r);
  ctx.quadraticCurveTo(x, y, x + r, y);
  ctx.quadraticCurveTo(x, y, x, y + r);
  ctx.quadraticCurveTo(x, y, x - r, y);
  ctx.quadraticCurveTo(x, y, x, y - r);
  ctx.closePath();
  ctx.fill();
}

/* Chargeur d'illustrations des objets à ramasser (chemins relatifs à index.html) */
function loadPickupImage(src) {
  const entry = { img: new Image(), ready: false, failed: false };
  entry.img.onload = () => { entry.ready = true; };
  entry.img.onerror = () => { entry.failed = true; };
  entry.img.src = src;
  return entry;
}
const pickupImages = {
  golden: loadPickupImage("assets/pickups/golden-battery.svg"),
  mega: loadPickupImage("assets/pickups/mega-cooking.svg")
};

/* Icône de batterie dorée : toujours dessinée, même en mode effets réduits */
function drawGoldenBatteryIcon(x, y, pul) {
  ctx.save();
  ctx.translate(x, y);
  // marqueur au sol
  ctx.strokeStyle = "rgba(255,212,94,0.55)";
  ctx.lineWidth = 2;
  ctx.beginPath(); ctx.ellipse(0, 10, 19, 7.5, 0, 0, Math.PI * 2); ctx.stroke();
  const pic = pickupImages.golden;
  if (pic && pic.ready && !pic.failed) {
    // illustration vectorielle
    ctx.drawImage(pic.img, -28, -28, 56, 56);
  } else {
    // repli procédural (chargement en cours ou asset indisponible)
    ctx.save();
    ctx.rotate(-0.28);
    const bw = 22, bh = 12;
    ctx.fillStyle = "#ffd45e";
    rrectPath(-bw / 2, -bh / 2, bw, bh, 3); ctx.fill();
    ctx.strokeStyle = "#5a3a08"; ctx.lineWidth = 1.5; ctx.stroke();
    ctx.fillStyle = "#fff0b0";
    ctx.fillRect(bw / 2, -bh * 0.28, 4, bh * 0.56);
    ctx.strokeStyle = "#5a3a08"; ctx.lineWidth = 1.5;
    ctx.strokeRect(bw / 2, -bh * 0.28, 4, bh * 0.56);
    // éclair
    ctx.fillStyle = "#3a2408";
    ctx.beginPath();
    ctx.moveTo(1, -6); ctx.lineTo(-4, 2); ctx.lineTo(0, 2); ctx.lineTo(-1, 7); ctx.lineTo(4, -1); ctx.lineTo(0, -1);
    ctx.closePath(); ctx.fill();
    ctx.restore();
  }
  // reflets / étincelles (toujours procéduraux, par-dessus l'image)
  drawSparkle(-11, -11, 3 + pul * 1.5, "#fff6d8");
  drawSparkle(11, -14, 2.5 + pul * 1.2, "#fff6d8");
  ctx.restore();
}

/* Icône de Mega Cooking (pilon de poulet sur assiette) : toujours dessinée, même en mode effets réduits */
function drawMegaCookingIcon(x, y, pul) {
  ctx.save();
  ctx.translate(x, y);
  // ombre / marqueur au sol
  ctx.fillStyle = "rgba(20,10,30,0.5)";
  ctx.beginPath(); ctx.ellipse(0, 12, 19, 7, 0, 0, Math.PI * 2); ctx.fill();
  ctx.strokeStyle = "rgba(255,179,71,0.6)";
  ctx.lineWidth = 2;
  ctx.beginPath(); ctx.ellipse(0, 12, 21, 8.5, 0, 0, Math.PI * 2); ctx.stroke();
  const pic = pickupImages.mega;
  if (pic && pic.ready && !pic.failed) {
    // illustration vectorielle
    ctx.drawImage(pic.img, -29, -31, 58, 58);
  } else {
    // repli procédural (chargement en cours ou asset indisponible)
    // assiette
    ctx.fillStyle = "#f6ead2";
    ctx.beginPath(); ctx.arc(0, 0, 17, 0, Math.PI * 2); ctx.fill();
    ctx.strokeStyle = "#ffb347"; ctx.lineWidth = 3;
    ctx.beginPath(); ctx.arc(0, 0, 17, 0, Math.PI * 2); ctx.stroke();
    ctx.strokeStyle = "rgba(90,50,20,0.35)"; ctx.lineWidth = 1;
    ctx.beginPath(); ctx.arc(0, 0, 13, 0, Math.PI * 2); ctx.stroke();
    // pilon de poulet
    ctx.save();
    ctx.rotate(-0.55);
    ctx.strokeStyle = "#fff6e0"; ctx.lineWidth = 4; ctx.lineCap = "round";
    ctx.beginPath(); ctx.moveTo(2, 0); ctx.lineTo(11, 0); ctx.stroke();
    ctx.fillStyle = "#fff6e0";
    ctx.beginPath(); ctx.arc(11.5, -2.4, 2.6, 0, Math.PI * 2); ctx.fill();
    ctx.beginPath(); ctx.arc(11.5, 2.4, 2.6, 0, Math.PI * 2); ctx.fill();
    ctx.fillStyle = "#d97a2b";
    ctx.beginPath(); ctx.ellipse(-4, 0, 9, 7, 0, 0, Math.PI * 2); ctx.fill();
    ctx.strokeStyle = "#7a3a10"; ctx.lineWidth = 1.5; ctx.stroke();
    ctx.fillStyle = "#ffb347";
    ctx.beginPath(); ctx.ellipse(-5.5, -2, 4.5, 2.6, -0.3, 0, Math.PI * 2); ctx.fill();
    ctx.restore();
  }
  drawSparkle(11, -12, 3 + pul * 1.2, "#ffd45e");
  ctx.restore();
}

/* Icône de soin du Fantôme (orbe d'énergie vitale verte/cyan avec un « + ») :
   procédurale et toujours lisible, même en mode effets réduits. */
function drawGhostHealIcon(x, y, pul) {
  ctx.save();
  ctx.translate(x, y);
  const p = (typeof pul === "number" && Number.isFinite(pul)) ? clamp(pul, 0, 1) : 0.5;
  // marqueur au sol
  ctx.fillStyle = "rgba(8,30,22,0.45)";
  ctx.beginPath(); ctx.ellipse(0, 11, 18, 7, 0, 0, Math.PI * 2); ctx.fill();
  ctx.strokeStyle = "rgba(70,224,122,0.6)";
  ctx.lineWidth = 2;
  ctx.beginPath(); ctx.ellipse(0, 11, 19 + p * 2, 7.5 + p * 0.8, 0, 0, Math.PI * 2); ctx.stroke();
  // halo doux
  const halo = ctx.createRadialGradient(0, -2, 2, 0, -2, 26 + p * 6);
  halo.addColorStop(0, `rgba(90,230,190,${0.34 + 0.18 * p})`);
  halo.addColorStop(0.5, "rgba(70,224,122,0.14)");
  halo.addColorStop(1, "rgba(70,224,122,0)");
  ctx.fillStyle = halo;
  ctx.beginPath(); ctx.arc(0, -2, 26 + p * 6, 0, Math.PI * 2); ctx.fill();
  // orbe d'énergie (vert → cyan)
  const orbR = 11 + p * 1.6;
  const orb = ctx.createRadialGradient(-3, -5, 1, 0, -2, orbR);
  orb.addColorStop(0, "#eafff2");
  orb.addColorStop(0.45, "#6ff0b0");
  orb.addColorStop(1, "#1f9e8f");
  ctx.fillStyle = orb;
  ctx.beginPath(); ctx.arc(0, -2, orbR, 0, Math.PI * 2); ctx.fill();
  ctx.strokeStyle = "rgba(12,60,48,0.75)";
  ctx.lineWidth = 1.6;
  ctx.stroke();
  // reflet
  ctx.fillStyle = "rgba(255,255,255,0.65)";
  ctx.beginPath(); ctx.ellipse(-3.5, -6, 3.4, 2.1, -0.5, 0, Math.PI * 2); ctx.fill();
  // croix « + » lisible
  const arm = 5.4 + p * 0.8, th = 2.8;
  ctx.fillStyle = "#ffffff";
  ctx.strokeStyle = "rgba(10,60,48,0.65)";
  ctx.lineWidth = 1.2;
  ctx.beginPath();
  ctx.rect(-th / 2, -2 - arm, th, arm * 2);
  ctx.rect(-arm, -2 - th / 2, arm * 2, th);
  ctx.fill();
  ctx.stroke();
  // petites étincelles orbitales
  for (let i = 0; i < 2; i++) {
    const a = (p * 3.2) + i * Math.PI;
    const sx = Math.cos(a) * 15, sy = -2 + Math.sin(a) * 9;
    drawSparkle(sx, sy, 2 + p * 1.1, i === 0 ? "#b8ffe0" : "#8ef0e0");
  }
  ctx.restore();
}

function fxDrawPickupGlow() {
  const t = fxState.t;
  const reduced = !!fxReduced();
  const hasGolden = typeof goldenBatteries !== "undefined" && goldenBatteries && goldenBatteries.length > 0;
  const hasMega = typeof megaItem !== "undefined" && !!megaItem;
  const hasHeals = typeof ghostHeals !== "undefined" && ghostHeals && ghostHeals.length > 0;
  if (!hasGolden && !hasMega && !hasHeals) return;
  ctx.save();
  if (!reduced) {
    // halos lumineux animés (désactivés en mode réduit)
    ctx.save();
    ctx.globalCompositeOperation = "lighter";
    if (hasGolden) {
      for (let i = 0; i < goldenBatteries.length; i++) {
        const b = goldenBatteries[i];
        if (!b) continue;
        const pul = 0.5 + 0.5 * Math.sin(t * 4.2 + i * 1.7 + b.x * 0.01);
        const s = 58 + pul * 18;
        ctx.globalAlpha = 0.55 + 0.3 * pul;
        ctx.drawImage(fxGlowSprite(FX_GOLD), b.x - s / 2, b.y - s / 2, s, s);
      }
    }
    if (hasMega) {
      const pul = 0.5 + 0.5 * Math.sin(t * 3.4 + 1.1);
      const s = 74 + pul * 22;
      ctx.globalAlpha = 0.5 + 0.3 * pul;
      ctx.drawImage(fxGlowSprite(FX_ORANGE), megaItem.x - s / 2, megaItem.y - s / 2, s, s);
    }
    if (hasHeals) {
      for (let i = 0; i < ghostHeals.length; i++) {
        const h = ghostHeals[i];
        if (!h) continue;
        const pul = 0.5 + 0.5 * Math.sin(t * 3.8 + i * 2.1 + h.x * 0.01);
        const s = 50 + pul * 16;
        ctx.globalAlpha = 0.42 + 0.26 * pul;
        ctx.drawImage(fxGlowSprite(FX_GREEN), h.x - s / 2, h.y - s / 2, s, s);
      }
    }
    ctx.restore();
  }
  // icônes lisibles dans tous les cas (y compris effets réduits)
  if (hasGolden) {
    for (let i = 0; i < goldenBatteries.length; i++) {
      const b = goldenBatteries[i];
      if (!b) continue;
      const pul = reduced ? 0.4 : (0.5 + 0.5 * Math.sin(t * 4.2 + i * 1.7 + b.x * 0.01));
      drawGoldenBatteryIcon(b.x, b.y, pul);
    }
  }
  if (hasMega) {
    const pul = reduced ? 0.4 : (0.5 + 0.5 * Math.sin(t * 3.4 + 1.1));
    drawMegaCookingIcon(megaItem.x, megaItem.y, pul);
  }
  if (hasHeals) {
    for (let i = 0; i < ghostHeals.length; i++) {
      const h = ghostHeals[i];
      if (!h) continue;
      const pul = reduced ? 0.4 : (0.5 + 0.5 * Math.sin(t * 3.8 + i * 2.1 + h.x * 0.01));
      drawGhostHealIcon(h.x, h.y, pul);
    }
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
    if (p.battery < BATTERY_MAX * 0.25) f *= 0.72 + 0.28 * (0.5 + 0.5 * Math.sin(t * 8.5 + y * 0.05));
    const range = flashRangeForBattery(p.battery) * (0.94 + 0.06 * f);
    ctx.save();
    ctx.globalCompositeOperation = "lighter";
    const grad = ctx.createRadialGradient(x, y, 8, x, y, range);
    grad.addColorStop(0, `rgba(255,240,180,${0.22 * f})`);
    grad.addColorStop(0.5, `rgba(255,226,150,${0.09 * f})`);
    grad.addColorStop(1, "rgba(255,226,150,0)");
    drawLightCone(x, y, p.aim, range, grad);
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
  // éclair de lumière : flash plein écran doré/blanc (version atténuée si effets réduits)
  if (flashScreenT > 0.01) {
    const fk = clamp(flashScreenT, 0, 1);
    if (!fxReduced()) {
      const a = fk * fk;
      ctx.fillStyle = `rgba(255,246,214,${0.42 * a})`;
      ctx.fillRect(0, 0, w, h);
      fxScreenVignette(w, h, "#ffd45e", a * 0.5, 0.3, 0.85);
      ctx.strokeStyle = `rgba(255,255,255,${0.65 * fk})`;
      ctx.lineWidth = 4;
      ctx.strokeRect(2, 2, w - 4, h - 4);
    } else {
      // mode réduit : simple liseré doré doux, sans flash plein écran
      ctx.strokeStyle = `rgba(255,220,130,${0.4 * fk})`;
      ctx.lineWidth = 4;
      ctx.strokeRect(2, 2, w - 4, h - 4);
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
  // taille adaptée au monde courant (aucune hypothèse 1600×1000)
  const cx = WORLD_W / 2, cy = WORLD_H / 2;
  const inner = Math.min(WORLD_W, WORLD_H) * 0.14;
  const outer = Math.hypot(WORLD_W, WORLD_H) * 0.58;
  const g = ctx.createRadialGradient(cx, cy, inner, cx, cy, outer);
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

/* ---------------- Éclair de lumière : faisceau + halo de révélation ---------------- */
function drawLightningBeacon(x, y) {
  const reduced = !!fxReduced();
  const dur = (typeof LIGHT_FLASH_REVEAL === "number" && LIGHT_FLASH_REVEAL > 0) ? LIGHT_FLASH_REVEAL : 1.4;
  const k = clamp(flashBeaconT / dur, 0, 1);
  const t = fxState.t;
  const top = 0, bottom = y;
  ctx.save();
  ctx.globalCompositeOperation = "lighter";
  // colonne de lumière verticale entre le haut du manoir et le fantôme
  const flick = reduced ? 1 : (0.78 + 0.22 * Math.sin(t * 43 + x * 0.07));
  const beamW = reduced ? 26 : 34 + 10 * flick;
  const grad = ctx.createLinearGradient(x - beamW, 0, x + beamW, 0);
  grad.addColorStop(0, "rgba(255,236,170,0)");
  grad.addColorStop(0.5, `rgba(255,244,200,${(reduced ? 0.26 : 0.42) * k})`);
  grad.addColorStop(1, "rgba(255,236,170,0)");
  ctx.fillStyle = grad;
  if (bottom > top) ctx.fillRect(x - beamW, top, beamW * 2, bottom - top);
  // éclair zigzagant (statique en mode réduit)
  ctx.strokeStyle = `rgba(255,250,220,${0.85 * k})`;
  ctx.lineWidth = reduced ? 3 : 4.5;
  ctx.lineJoin = "round";
  ctx.lineCap = "round";
  ctx.beginPath();
  ctx.moveTo(x, top);
  const segs = 9;
  const frame = reduced ? 0 : Math.floor(t * 30);
  for (let i = 1; i <= segs; i++) {
    const f = i / segs;
    const ny = top + (bottom - top) * f;
    const amp = (1 - f * 0.55) * (reduced ? 8 : 20);
    const seed = Math.sin(i * 12.9898 + frame * 78.233 + x * 0.13) * 43758.5453;
    const rnd = seed - Math.floor(seed);
    ctx.lineTo(x + (rnd - 0.5) * 2 * amp, ny);
  }
  ctx.stroke();
  // halo au point d'impact
  const R = reduced ? 70 : 96;
  const g2 = ctx.createRadialGradient(x, y, 4, x, y, R);
  g2.addColorStop(0, `rgba(255,246,216,${0.6 * k})`);
  g2.addColorStop(0.4, `rgba(255,212,94,${0.28 * k})`);
  g2.addColorStop(1, "rgba(255,212,94,0)");
  ctx.fillStyle = g2;
  ctx.beginPath(); ctx.arc(x, y, R, 0, Math.PI * 2); ctx.fill();
  // anneau au sol (diamètre fixe en mode réduit)
  const ringR = reduced ? 44 : 40 + (1 - k) * 18;
  ctx.strokeStyle = `rgba(255,236,170,${0.75 * k})`;
  ctx.lineWidth = reduced ? 2.5 : 4;
  ctx.beginPath(); ctx.ellipse(x, y + 10, ringR, ringR * 0.55, 0, 0, Math.PI * 2); ctx.stroke();
  ctx.restore();
}

function drawRevealHighlight(x, y) {
  const reduced = !!fxReduced();
  const t = fxState.t;
  const pulse = reduced ? 0.75 : (0.65 + 0.35 * Math.sin(t * 9));
  const col = flashBeaconT > 0 ? "255,236,170" : "255,212,94";
  ctx.save();
  ctx.globalCompositeOperation = "lighter";
  const R = 62 + (reduced ? 0 : pulse * 10);
  const g = ctx.createRadialGradient(x, y, 6, x, y, R);
  g.addColorStop(0, `rgba(${col},${0.34 * pulse})`);
  g.addColorStop(1, `rgba(${col},0)`);
  ctx.fillStyle = g;
  ctx.beginPath(); ctx.arc(x, y, R, 0, Math.PI * 2); ctx.fill();
  // anneau principal pulsant
  ctx.strokeStyle = `rgba(${col},${0.55 + 0.35 * pulse})`;
  ctx.lineWidth = reduced ? 2.5 : 3.5;
  ctx.beginPath(); ctx.arc(x, y + 2, 34 + (reduced ? 0 : pulse * 6), 0, Math.PI * 2); ctx.stroke();
  // anneau secondaire en pointillés
  ctx.strokeStyle = `rgba(255,246,216,${0.55 * pulse})`;
  ctx.lineWidth = 1.5;
  ctx.setLineDash([10, 8]);
  ctx.lineDashOffset = reduced ? 0 : -t * 40;
  ctx.beginPath(); ctx.arc(x, y + 2, 46 + (reduced ? 0 : pulse * 6), 0, Math.PI * 2); ctx.stroke();
  ctx.setLineDash([]);
  ctx.restore();
}

/* Aura « Mega Cooking » : anneau doré pulsant sous les pieds + braises montantes.
   En mode effets réduits : simple anneau pulsant, sans particules. */
function drawMegaAura(x, y, pul) {
  const reduced = !!fxReduced();
  const p = (typeof pul === "number" && Number.isFinite(pul)) ? clamp(pul, 0, 1) : 0.5;
  const t = fxState.t;
  ctx.save();
  ctx.translate(x, y);
  // halo doré au sol
  ctx.save();
  ctx.globalCompositeOperation = "lighter";
  const R = 36 + p * 7;
  const g = ctx.createRadialGradient(0, 8, 2, 0, 8, R);
  g.addColorStop(0, `rgba(255,196,70,${0.42 + 0.16 * p})`);
  g.addColorStop(0.55, `rgba(255,120,30,${0.18 + 0.08 * p})`);
  g.addColorStop(1, "rgba(255,90,20,0)");
  ctx.fillStyle = g;
  ctx.beginPath(); ctx.ellipse(0, 8, R, R * 0.62, 0, 0, Math.PI * 2); ctx.fill();
  ctx.restore();
  // anneau pulsant sous les pieds (toujours dessiné, y compris en mode réduit)
  const rx = 22 + p * 4, ry = rx * 0.5;
  ctx.lineWidth = reduced ? 2.5 : 3.2;
  ctx.strokeStyle = `rgba(255,196,86,${0.72 + 0.22 * p})`;
  ctx.beginPath(); ctx.ellipse(0, 9, rx, ry, 0, 0, Math.PI * 2); ctx.stroke();
  ctx.lineWidth = 1.5;
  ctx.strokeStyle = `rgba(255,246,210,${0.55 + 0.25 * p})`;
  ctx.beginPath(); ctx.ellipse(0, 9, rx * 0.72, ry * 0.72, 0, 0, Math.PI * 2); ctx.stroke();
  if (!reduced) {
    // braises montantes (6 petites particules, peu coûteuses)
    ctx.save();
    ctx.globalCompositeOperation = "lighter";
    for (let i = 0; i < 6; i++) {
      const ph = (t * 1.15 + i * 0.618 + x * 0.011) % 1;
      const ang = i * 2.399 + t * 0.7;
      const rr = 15 + 7 * Math.sin(i * 1.7 + t * 1.3);
      const ex = Math.cos(ang) * rr;
      const ey = 8 - ph * 32 + Math.sin(i * 2.1) * 3;
      const a = Math.sin(ph * Math.PI) * (0.78 - 0.3 * ph);
      const sz = 2.2 + 1.6 * (1 - ph);
      ctx.fillStyle = `rgba(255,${Math.round(150 + 90 * (1 - ph))},${Math.round(60 + 120 * (1 - ph))},${a})`;
      ctx.beginPath(); ctx.arc(ex, ey, sz, 0, Math.PI * 2); ctx.fill();
    }
    ctx.restore();
    // éclat doré orbitant
    const sa = t * 2.4;
    drawSparkle(Math.cos(sa) * 20, -2 + Math.sin(sa * 2) * 3, 2.6 + p * 1.2, "rgba(255,244,190,0.85)");
  }
  ctx.restore();
}

/* Position rendue du fantôme selon le point de vue (soi-même, ou position révélée) */
function getGhostRenderPos() {
  const me = players[myId];
  const gp = ghostId ? players[ghostId] : null;
  if (me && me.role === "ghost" && gp) return { x: gp.rx, y: gp.ry };
  if (ghostVisible) return { x: ghostRX, y: ghostRY };
  if (gp && gp.role === "ghost") return { x: gp.rx, y: gp.ry };
  return null;
}

/* Hôte : reflète l'état autoritaire du fantôme dans les globals de rendu, comme applyWorld côté invité.
   Indispensable quand l'hôte est Traqueur (applyWorld ne tourne jamais chez lui). */
function syncHostGhostVisibility() {
  if (!isHost) return;
  const gp = ghostId ? players[ghostId] : null;
  const visible = !!gp && (revealedT > 0 || lightFlashReveal > 0 || (gp.dashT || 0) > 0);
  const prevVisible = ghostVisible;
  ghostVisible = visible;
  ghostDashing = !!(gp && (gp.dashT || 0) > 0);
  ghostCharging = !!(gp && gp.charging);
  ghostMega = !!(gp && (gp.megaT || 0) > 0);
  if (gp && visible) {
    ghostX = gp.x;
    ghostY = gp.y;
    if (!prevVisible) { ghostRX = ghostX; ghostRY = ghostY; }
  }
}

/* Filet de sécurité : si WORLD_W/H ont changé (carte) et que scale/offX/offY sont périmés,
   on recalcule la vue via resize() (global, non redéfini ici). */
function ensureView() {
  if (typeof running !== "undefined" && !running) return;
  const w = fxViewW, h = fxViewH;
  if (!(w > 0 && h > 0)) { resize(); return; }
  const s = Math.min(w / WORLD_W, h / WORLD_H);
  const ox = (w - WORLD_W * s) / 2;
  const oy = (h - WORLD_H * s) / 2;
  if (Math.abs(scale - s) > 1e-4 * Math.max(1, s) || Math.abs(offX - ox) > 0.5 || Math.abs(offY - oy) > 0.5) {
    resize();
  }
}

function interpolate(dt) {
  ensureView();
  if (isHost) syncHostGhostVisibility();
  for (const id in players) {
    const p = players[id];
    if (p.role === "ghost" || p.isSelf) { p.rx = p.x; p.ry = p.y; }
    else { p.rx = lerp(p.rx, p.x, dt, 12); p.ry = lerp(p.ry, p.y, dt, 12); }
  }
  // hôte comme invité : la position révélée du fantôme est lissée vers sa cible
  ghostRX = lerp(ghostRX, ghostX, dt, 12);
  ghostRY = lerp(ghostRY, ghostY, dt, 12);
}

/* ============================================================
   Bandeau d'intro de carte — nom + sous-titre au vrai départ
   Purement visuel (aucun impact simulation/réseau) : dessiné en
   dernier, dans l'espace CSS de la vue, et totalement inactif
   une fois terminé (aucun timer, aucun RAF supplémentaire).
   ============================================================ */
const introBanner = {
  phase: null,     // phase vue à l'image précédente
  armed: false,    // manche en cours dont le bandeau n'a pas encore été joué
  t: -1,           // temps écoulé depuis le déclenchement ; < 0 = inactif
  name: "", desc: "", accent: FX_GOLD, glow: "rgba(255,212,94,0.22)",
};
const INTRO_BANNER_DUR = 2.5;          // durée totale (s)
const INTRO_BANNER_DUR_REDUCED = 1.6;  // durée en mode effets réduits
const INTRO_BANNER_FADE_IN = 0.25;     // fondu d'entrée (s)
const INTRO_BANNER_FADE_OUT = 0.55;    // fondu de sortie (s)

function introBannerDuration() {
  return fxReduced() ? INTRO_BANNER_DUR_REDUCED : INTRO_BANNER_DUR;
}

/* Capture le nom / sous-titre / couleurs de la carte active au moment du départ. */
function introBannerStart() {
  const map = (typeof ACTIVE_MAP !== "undefined" && ACTIVE_MAP) ? ACTIVE_MAP : null;
  const theme = getMapTheme();
  introBanner.name = (map && typeof map.name === "string") ? map.name : "";
  introBanner.desc = (map && typeof map.desc === "string") ? map.desc : "";
  introBanner.accent = theme.wallEdge || FX_GOLD;
  introBanner.glow = theme.bgGlow || "rgba(255,212,94,0.22)";
  introBanner.t = (introBanner.name || introBanner.desc) ? 0 : -1;
}

/* Détection du vrai départ : phase « playing » ET compte à rebours terminé.
   Le drapeau « armed » garantit un seul déclenchement par manche (rematch inclus,
   et pas de re-déclenchement si un snapshot retardé renvoie un countdown > 0). */
function introBannerUpdate(dt) {
  const ph = (typeof phase === "string") ? phase : "";
  const playing = ph === "playing";
  const counting = (typeof startCountdown === "number") && startCountdown > 0;
  const started = playing && !counting;
  if (playing && introBanner.phase !== "playing") introBanner.armed = true;
  if (!playing) introBanner.armed = false;
  if (started && introBanner.armed) { introBanner.armed = false; introBannerStart(); }
  if (!playing && introBanner.t >= 0) introBanner.t = -1; // retour menu/salle/fin : coupe net
  introBanner.phase = ph;
  if (introBanner.t >= 0) {
    const d = (typeof dt === "number" && dt > 0) ? Math.min(dt, 0.1) : 0; // dt borné (onglet en arrière-plan)
    introBanner.t += d;
    if (introBanner.t >= introBannerDuration()) introBanner.t = -1;
  }
}

function drawIntroBanner() {
  const t = introBanner.t;
  if (!(t >= 0)) return;                    // inactif : coût nul
  if (!introBanner.name && !introBanner.desc) return; // rien à annoncer
  const w = fxViewW || canvas.clientWidth || 0, h = fxViewH || canvas.clientHeight || 0;
  if (!w || !h) return;
  const reduced = !!fxReduced();
  const dur = introBannerDuration();
  // fondus d'entrée/sortie ; aucun déplacement en mode effets réduits
  let alpha = 1;
  if (t < INTRO_BANNER_FADE_IN) alpha = t / INTRO_BANNER_FADE_IN;
  const outStart = dur - INTRO_BANNER_FADE_OUT;
  if (t > outStart) alpha = Math.min(alpha, (dur - t) / INTRO_BANNER_FADE_OUT);
  alpha = clamp(alpha, 0, 1);
  if (alpha <= 0.004) return;

  const name = introBanner.name || "";
  const desc = introBanner.desc || "";
  const cx = w / 2, cy = h * 0.44;
  const maxW = Math.max(80, w - Math.max(28, w * 0.1));
  const dpr = fxDpr || 1;

  ctx.save();
  ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
  ctx.textAlign = "center";
  ctx.textBaseline = "middle";

  // taille du nom : proportionnelle à la vue, bornée, puis réduite pour tenir en largeur
  let nameSize = clamp(Math.min(w, h) * 0.12, 16, 96);
  if (name) {
    ctx.font = "400 " + nameSize + "px Creepster, Nunito, cursive";
    const nw = ctx.measureText(name).width;
    if (nw > maxW) nameSize = Math.max(12, nameSize * (maxW / nw));
  }
  let descSize = clamp(nameSize * 0.32, 11, 22);
  if (desc) {
    ctx.font = "600 " + descSize + "px Nunito, sans-serif";
    const dw = ctx.measureText(desc).width;
    if (dw > maxW) descSize = Math.max(9, descSize * (maxW / dw));
  }

  const ruleY = cy + nameSize * 0.62;
  const descY = ruleY + descSize * 1.45;
  const top = cy - nameSize * 0.8 - 14;
  const bottom = (desc ? descY : ruleY) + 16;
  const rise = reduced ? 0 : (1 - clamp(t / dur, 0, 1)) * 10; // léger glissement d'entrée
  ctx.translate(0, rise);
  ctx.globalAlpha = alpha;

  // voile sombre doux derrière le texte (lisibilité sur toutes les cartes)
  const bandV = ctx.createLinearGradient(0, top, 0, bottom);
  bandV.addColorStop(0, "rgba(8,5,16,0)");
  bandV.addColorStop(0.5, "rgba(8,5,16,0.3)");
  bandV.addColorStop(1, "rgba(8,5,16,0)");
  ctx.fillStyle = bandV;
  ctx.fillRect(0, top, w, bottom - top);
  const bandH = ctx.createLinearGradient(cx - maxW / 2 - 40, 0, cx + maxW / 2 + 40, 0);
  bandH.addColorStop(0, "rgba(8,5,16,0)");
  bandH.addColorStop(0.5, "rgba(8,5,16,0.3)");
  bandH.addColorStop(1, "rgba(8,5,16,0)");
  ctx.fillStyle = bandH;
  ctx.fillRect(0, top, w, bottom - top);

  // halo à la couleur du thème
  const gr = Math.max(nameSize * 2.2, 120);
  const halo = ctx.createRadialGradient(cx, cy, 0, cx, cy, gr);
  halo.addColorStop(0, themeColorAlpha(introBanner.glow, 0.6));
  halo.addColorStop(0.55, themeColorAlpha(introBanner.glow, 0.2));
  halo.addColorStop(1, themeColorAlpha(introBanner.glow, 0));
  ctx.save();
  ctx.globalCompositeOperation = "lighter";
  ctx.fillStyle = halo;
  ctx.beginPath(); ctx.ellipse(cx, cy, gr, gr * 0.5, 0, 0, Math.PI * 2); ctx.fill();
  ctx.restore();

  // nom de la carte (police d'affichage existante)
  if (name) {
    ctx.font = "400 " + nameSize + "px Creepster, Nunito, cursive";
    ctx.lineJoin = "round";
    ctx.lineWidth = Math.max(3, nameSize * 0.09);
    ctx.strokeStyle = "rgba(8,5,16,0.85)";
    ctx.strokeText(name, cx, cy);
    const fill = ctx.createLinearGradient(0, cy - nameSize * 0.55, 0, cy + nameSize * 0.55);
    fill.addColorStop(0, "#fff8e8");
    fill.addColorStop(0.55, "#ffe9b0");
    fill.addColorStop(1, themeColorAlpha(introBanner.accent, 2.5));
    ctx.shadowColor = themeColorAlpha(introBanner.accent, 1.5);
    ctx.shadowBlur = reduced ? 0 : nameSize * 0.35;
    ctx.fillStyle = fill;
    ctx.fillText(name, cx, cy);
    ctx.shadowBlur = 0;
  }

  // filet à la couleur du thème + petit losange central
  const ruleW = Math.min(maxW, Math.max(nameSize * 3.2, 110));
  const rl = cx - ruleW / 2, rr = cx + ruleW / 2;
  const rg = ctx.createLinearGradient(rl, 0, rr, 0);
  rg.addColorStop(0, themeColorAlpha(introBanner.accent, 0));
  rg.addColorStop(0.5, themeColorAlpha(introBanner.accent, 2.5));
  rg.addColorStop(1, themeColorAlpha(introBanner.accent, 0));
  ctx.strokeStyle = rg;
  ctx.lineWidth = Math.max(1.2, nameSize * 0.035);
  ctx.beginPath(); ctx.moveTo(rl, ruleY); ctx.lineTo(rr, ruleY); ctx.stroke();
  const dm = Math.max(2.2, nameSize * 0.07);
  ctx.fillStyle = themeColorAlpha(introBanner.accent, 2.5);
  ctx.beginPath();
  ctx.moveTo(cx, ruleY - dm); ctx.lineTo(cx + dm, ruleY);
  ctx.lineTo(cx, ruleY + dm); ctx.lineTo(cx - dm, ruleY);
  ctx.closePath(); ctx.fill();

  // sous-titre (uniquement si la carte en fournit un)
  if (desc) {
    ctx.font = "600 " + descSize + "px Nunito, sans-serif";
    ctx.lineWidth = Math.max(2.5, descSize * 0.28);
    ctx.strokeStyle = "rgba(8,5,16,0.8)";
    ctx.strokeText(desc, cx, descY);
    ctx.fillStyle = "rgba(255,246,220,0.92)";
    ctx.fillText(desc, cx, descY);
  }

  ctx.restore();
}

function render(dt) {
  ensureView();
  if (isHost) syncHostGhostVisibility();
  fxUpdate(dt);
  introBannerUpdate(dt);
  ctx.clearRect(0, 0, canvas.width, canvas.height);
  ctx.save();
  ctx.translate(offX + fxState.shakeX, offY + fxState.shakeY);
  ctx.scale(scale, scale);
  drawMansion();
  const me = players[myId];
  const isGhostView = !!(me && me.role === "ghost");
  fxDrawAmbient();
  fxDrawPickupGlow();
  for (const id in players) { const p = players[id]; if (p.role === "tracker") drawTracker(p); }
  fxDrawBeams();
  fxDrawAfterimages();
  // révélation : faisceau d'éclair + halo autour du fantôme (lisible aussi en effets réduits)
  const ghostPos = getGhostRenderPos();
  const gpSelf = isGhostView ? players[ghostId] : null;
  const ghostDrawn = isGhostView ? !!gpSelf : !!(ghostVisible && phase === "playing");
  // Vue du fantôme lui-même : halo uniquement si une révélation, un éclair ou un dash est actif
  const selfRevealed = !isGhostView ||
    flashBeaconT > 0 || ghostVisible || revealedT > 0 || lightFlashReveal > 0 ||
    !!(gpSelf && (gpSelf.dashT || 0) > 0);
  if (phase === "playing" && ghostDrawn && ghostPos && selfRevealed) {
    if (flashBeaconT > 0) drawLightningBeacon(ghostPos.x, ghostPos.y);
    drawRevealHighlight(ghostPos.x, ghostPos.y);
  }
  if (isGhostView) {
    if (gpSelf) { if (gpSelf.charging) drawChargeRing(gpSelf); drawGhostEntity(gpSelf.rx, gpSelf.ry); }
  } else if (ghostVisible && phase === "playing") {
    drawGhostEntity(ghostRX, ghostRY);
  }
  // Aura « Mega Cooking » : traqueurs sous Mega Cooking + fantôme (soi-même en vue fantôme, ou révélé)
  const tAura = fxState.t;
  let auraIdx = 0;
  for (const id in players) {
    const p = players[id];
    if (!p || p.role !== "tracker" || !((p.megaT || 0) > 0)) continue;
    const pul = 0.5 + 0.5 * Math.sin(tAura * 5 + (auraIdx++) * 1.3);
    drawMegaAura(p.rx, p.ry, pul);
  }
  if (isGhostView) {
    if (gpSelf && (gpSelf.megaT || 0) > 0) {
      drawMegaAura(gpSelf.rx, gpSelf.ry, 0.5 + 0.5 * Math.sin(tAura * 5 + 0.7));
    }
  } else if (ghostDrawn && ghostPos) {
    const gpOther = ghostId ? players[ghostId] : null;
    const otherMega = ghostMega || !!(gpOther && (gpOther.megaT || 0) > 0);
    if (otherMega) drawMegaAura(ghostPos.x, ghostPos.y, 0.5 + 0.5 * Math.sin(tAura * 5 + 0.7));
  }
  drawVortexRings(dt);
  fxDrawRings();
  fxDrawParticles();
  if (!isGhostView && phase === "playing") drawProximity();
  drawEffects(dt);
  ctx.restore();
  fxDrawScreen();
  drawIntroBanner(); // bandeau d'intro de carte, toujours au-dessus du reste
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
