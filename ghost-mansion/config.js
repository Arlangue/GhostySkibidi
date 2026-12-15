/* ============================================================
   CONFIG — constantes, état partagé, utilitaires, audio
   ============================================================ */
"use strict";

/* ---------------- Constantes ---------------- */
let WORLD_W = 1600, WORLD_H = 1000, WALL = 26;     // grands manoirs (défini par la carte active, cf. MAP_DEFS)
const MOVE_SPEED = 200;
const MATCH_TIME = 300;          // 5 minutes
const GHOST_HP = 100;
const GHOST_HP_PER_TRACKER = 50; // vie supplémentaire par Traqueur au-delà du premier (1→100, 2→150, 3→200, 4→250)
const TRACKER_DPS = 14;          // dégâts/seconde quand la lumière touche
const FLASH_RANGE = 250, CONE_HALF = 0.5;
const REVIVE_RANGE = 90, REVIVE_TIME = 1.6;
const BATTERY_MAX = 70, BATTERY_DRAIN = 20, BATTERY_RECHARGE = 14; // batterie réduite : ~3,5 s de lampe à plein
const DASH_TIME = 0.25, DASH_CD = 2.0, DASH_MULT = 3.2;
const VORTEX_CHARGE = 1.3, VORTEX_CD = 4.0, VORTEX_RADIUS = 125, VORTEX_MIN = 0.3; // portée du vortex réduite
const SIDESTEP_TIME = 0.18, SIDESTEP_CD = 1.3, SIDESTEP_MULT = 2.6;
const REVEAL_TIME = 0.7;         // le fantôme reste visible après avoir été éclairé
const NETWORK_MS = 33;
const MAX_TRACKERS = 4;
const PROX_MAX = 700;
const PLAYER_RADIUS = 14;        // rayon de collision des joueurs (obstacles + bords)
const TRACKER_MAX_HP = 3;        // 3 coups de vortex pour assommer un Traqueur

/* Éclairs de lumière : révèlent brièvement le fantôme, sans dégâts */
const LIGHT_FLASH_MIN = 8, LIGHT_FLASH_MAX = 15, LIGHT_FLASH_REVEAL = 1.4, LIGHT_FLASH_FADE = 0.55;

/* Batteries dorées */
const GOLDEN_BATTERY_MAX = 3, GOLDEN_BATTERY_SPAWN_MIN = 6, GOLDEN_BATTERY_SPAWN_MAX = 11;
const GOLDEN_BATTERY_BUFF = 8, GOLDEN_PICKUP_RADIUS = 30;

/* Easter egg « Mega Cooking » */
const MEGA_COOKING_BUFF = 12, MEGA_SPEED_MULT = 1.3, MEGA_PICKUP_RADIUS = 34;
const MEGA_RESPAWN_MIN = 28, MEGA_RESPAWN_MAX = 42;

/* Petits soins du Fantôme (orbes d'énergie vitale) */
const GHOST_HEAL_MAX = 3;
const GHOST_HEAL_AMOUNT = 16;
const GHOST_HEAL_SPAWN_MIN = 7, GHOST_HEAL_SPAWN_MAX = 12;
const GHOST_HEAL_PICKUP_RADIUS = 28;

/* Vie du Fantôme selon le nombre de Traqueurs (au moins 1) */
function computeGhostMaxHealth(trackerCount) {
  return GHOST_HP + GHOST_HP_PER_TRACKER * Math.max(0, (Number(trackerCount) || 1) - 1);
}

/* ---------------- Obstacles du manoir (collisions AABB) ---------------- */
let OBSTACLES = [
  // Aile nord-ouest
  { x: 100, y: 26, w: 260, h: 44, type: "shelf" },
  { x: 26, y: 140, w: 44, h: 170, type: "shelf" },
  { x: 270, y: 210, w: 170, h: 80, type: "table" },
  { x: 450, y: 100, w: 58, h: 58, type: "crate" },
  // Aile nord-est
  { x: 1240, y: 26, w: 260, h: 44, type: "shelf" },
  { x: 1530, y: 140, w: 44, h: 170, type: "shelf" },
  { x: 1160, y: 210, w: 170, h: 80, type: "table" },
  { x: 1092, y: 100, w: 58, h: 58, type: "crate" },
  // Hall central : colonnes + statues
  { x: 556, y: 318, w: 52, h: 52, type: "pillar" },
  { x: 992, y: 318, w: 52, h: 52, type: "pillar" },
  { x: 556, y: 630, w: 52, h: 52, type: "pillar" },
  { x: 992, y: 630, w: 52, h: 52, type: "pillar" },
  { x: 748, y: 40, w: 44, h: 44, type: "statue" },
  { x: 748, y: 916, w: 44, h: 44, type: "statue" },
  // Couloirs latéraux
  { x: 26, y: 430, w: 44, h: 130, type: "shelf" },
  { x: 170, y: 470, w: 190, h: 76, type: "table" },
  { x: 1240, y: 470, w: 190, h: 76, type: "table" },
  { x: 1530, y: 430, w: 44, h: 130, type: "shelf" },
  // Aile sud-ouest
  { x: 110, y: 600, w: 52, h: 52, type: "pillar" },
  { x: 290, y: 610, w: 150, h: 76, type: "table" },
  { x: 140, y: 770, w: 200, h: 64, type: "sofa" },
  { x: 470, y: 700, w: 58, h: 58, type: "crate" },
  { x: 170, y: 912, w: 180, h: 62, type: "fireplace" },
  // Aile sud-est
  { x: 1438, y: 600, w: 52, h: 52, type: "pillar" },
  { x: 1160, y: 610, w: 150, h: 76, type: "table" },
  { x: 1260, y: 770, w: 200, h: 64, type: "sofa" },
  { x: 1072, y: 700, w: 58, h: 58, type: "crate" },
  { x: 1250, y: 912, w: 180, h: 62, type: "fireplace" },
];

/* ============================================================
   CARTES (data-driven) — pour ajouter une carte, ajouter une entrée dans MAP_DEFS :
   {
     id, name, w, h, wall,
     obstacles: [{ x, y, w, h, type: "shelf"|"table"|"pillar"|"crate"|"sofa"|"fireplace"|"statue" }],
     spawns: { ghost: {x,y}, trackers: [{x,y}...], ring: {rx, ry} (repli) },
     decor: { rugs: [{x,y,w,h,fill,stroke}], torches: [{x,y}], beams: [{x1,x2,x3,x4}] },
   }
   puis appeler setActiveMap("id") avant de lancer la partie.
   ============================================================ */
const MAP_DEFS = {
  manoir: {
    id: "manoir", name: "Manoir Hanté", w: 1600, h: 1000, wall: 26,
    theme: {
      bgTop: "#120a24", bgBottom: "#2b1748", bgGlow: "rgba(120,70,210,0.22)",
      floorA: "#1b1030", floorB: "#241646",
      wall: "#2a1a4a", wallEdge: "rgba(120,90,200,0.40)", wallTrim: "rgba(170,140,240,0.16)",
      wallInner: "rgba(80,50,150,0.45)", wallOutline: "rgba(60,35,120,0.9)",
      fog: ["#6a4bd8", "#2f8f9e"], vignette: "rgba(0,0,0,0.55)",
    },
    obstacles: OBSTACLES,
    spawns: {
      ghost: { x: 800, y: 500 },
      trackers: [{ x: 1130, y: 500 }, { x: 800, y: 740 }, { x: 470, y: 500 }, { x: 800, y: 260 }],
      ring: { rx: 330, ry: 240 },
    },
    decor: {
      rugs: [
        { x: 610, y: 360, w: 380, h: 280, fill: "rgba(120,40,60,0.30)", stroke: "rgba(210,130,150,0.30)" },
        { x: 230, y: 150, w: 270, h: 210, fill: "rgba(50,80,140,0.20)", stroke: "rgba(120,160,230,0.22)" },
        { x: 1100, y: 150, w: 270, h: 210, fill: "rgba(50,80,140,0.20)", stroke: "rgba(120,160,230,0.22)" },
        { x: 150, y: 690, w: 330, h: 190, fill: "rgba(90,50,130,0.22)", stroke: "rgba(180,130,230,0.22)" },
        { x: 1120, y: 690, w: 330, h: 190, fill: "rgba(90,50,130,0.22)", stroke: "rgba(180,130,230,0.22)" },
      ],
      torches: [
        { x: 430, y: 13 }, { x: 1170, y: 13 }, { x: 430, y: 987 }, { x: 1170, y: 987 },
        { x: 13, y: 360 }, { x: 13, y: 680 }, { x: 1587, y: 360 }, { x: 1587, y: 680 },
      ],
      beams: [
        { x1: 560, x2: 760, x3: 980, x4: 620 },
        { x1: 1000, x2: 1140, x3: 1280, x4: 1060 },
      ],
    },
  },
  cave: {
    id: "cave", name: "Cave Voûtée", w: 1800, h: 920, wall: 30,
    theme: {
      bgTop: "#0b171b", bgBottom: "#1c3530", bgGlow: "rgba(60,190,170,0.18)",
      floorA: "#152428", floorB: "#1d3236",
      wall: "#28323a", wallEdge: "rgba(110,200,185,0.38)", wallTrim: "rgba(170,235,220,0.14)",
      wallInner: "rgba(50,105,105,0.50)", wallOutline: "rgba(40,75,78,0.9)",
      fog: ["#2f9e8f", "#3a7a54"], vignette: "rgba(0,10,8,0.58)",
    },
    obstacles: [
      // Paroi ouest
      { x: 120, y: 30, w: 300, h: 48, type: "shelf" },
      { x: 30, y: 170, w: 48, h: 180, type: "shelf" },
      { x: 260, y: 200, w: 150, h: 70, type: "table" },
      { x: 520, y: 120, w: 56, h: 56, type: "crate" },
      { x: 160, y: 500, w: 170, h: 70, type: "table" },
      { x: 110, y: 700, w: 54, h: 54, type: "pillar" },
      { x: 280, y: 790, w: 200, h: 60, type: "fireplace" },
      { x: 480, y: 640, w: 56, h: 56, type: "crate" },
      // Paroi est
      { x: 1380, y: 30, w: 300, h: 48, type: "shelf" },
      { x: 1722, y: 170, w: 48, h: 180, type: "shelf" },
      { x: 1390, y: 200, w: 150, h: 70, type: "table" },
      { x: 1224, y: 120, w: 56, h: 56, type: "crate" },
      { x: 1470, y: 500, w: 170, h: 70, type: "table" },
      { x: 1636, y: 700, w: 54, h: 54, type: "pillar" },
      { x: 1320, y: 790, w: 200, h: 60, type: "fireplace" },
      { x: 1264, y: 640, w: 56, h: 56, type: "crate" },
      // Voûte centrale : colonnes, statues et tables
      { x: 620, y: 300, w: 52, h: 52, type: "pillar" },
      { x: 1128, y: 300, w: 52, h: 52, type: "pillar" },
      { x: 620, y: 568, w: 52, h: 52, type: "pillar" },
      { x: 1128, y: 568, w: 52, h: 52, type: "pillar" },
      { x: 878, y: 30, w: 44, h: 44, type: "statue" },
      { x: 878, y: 846, w: 44, h: 44, type: "statue" },
      { x: 740, y: 140, w: 120, h: 44, type: "table" },
      { x: 740, y: 736, w: 120, h: 44, type: "table" },
    ],
    spawns: {
      ghost: { x: 900, y: 460 },
      trackers: [{ x: 1220, y: 460 }, { x: 900, y: 700 }, { x: 580, y: 460 }, { x: 900, y: 220 }],
      ring: { rx: 360, ry: 230 },
    },
    decor: {
      rugs: [
        { x: 690, y: 320, w: 420, h: 280, fill: "rgba(30,90,110,0.28)", stroke: "rgba(90,190,210,0.28)" },
        { x: 200, y: 290, w: 280, h: 220, fill: "rgba(60,110,80,0.22)", stroke: "rgba(130,210,150,0.24)" },
        { x: 1320, y: 290, w: 280, h: 220, fill: "rgba(60,110,80,0.22)", stroke: "rgba(130,210,150,0.24)" },
        { x: 660, y: 640, w: 480, h: 120, fill: "rgba(110,70,40,0.24)", stroke: "rgba(210,150,90,0.24)" },
      ],
      torches: [
        { x: 520, y: 15 }, { x: 1280, y: 15 }, { x: 520, y: 905 }, { x: 1280, y: 905 },
        { x: 15, y: 300 }, { x: 15, y: 640 }, { x: 1785, y: 300 }, { x: 1785, y: 640 },
      ],
      beams: [
        { x1: 560, x2: 760, x3: 1040, x4: 700 },
        { x1: 1080, x2: 1220, x3: 1360, x4: 1140 },
        { x1: 280, x2: 420, x3: 520, x4: 340 },
      ],
    },
  },
};
const DEFAULT_MAP_ID = "manoir";
let selectedMapId = DEFAULT_MAP_ID;   // carte choisie par l'hôte (synchronisée aux invités)
let ACTIVE_MAP = MAP_DEFS[DEFAULT_MAP_ID];
function getMapDef(id) {
  return (typeof id === "string" && Object.prototype.hasOwnProperty.call(MAP_DEFS, id)) ? MAP_DEFS[id] : null;
}
function setActiveMap(id) {
  const m = getMapDef(id);
  if (!m) return false;
  ACTIVE_MAP = m;
  selectedMapId = id;
  WORLD_W = m.w; WORLD_H = m.h; WALL = m.wall;
  OBSTACLES = m.obstacles || [];
  return true;
}
function getSelectedMapId() {
  return getMapDef(selectedMapId) ? selectedMapId : DEFAULT_MAP_ID;
}
/* Choix de carte (hôte) : local avant la création du salon, diffusé ensuite aux invités. */
function hostSelectMap(id) {
  const m = getMapDef(id);
  if (!m) return false;
  // Carte modifiable uniquement dans le menu ou le salon (pas en pleine partie).
  if (phase !== "menu" && phase !== "room") return false;
  // En salon, seul l'hôte peut changer de carte (un invité ne doit pas désynchroniser la salle).
  if (phase !== "menu" && !isHost) return false;
  selectedMapId = id;
  setActiveMap(id);
  // En salon : repousser les joueurs déjà présents hors des obstacles/murs de la nouvelle carte.
  if (phase === "room" && typeof players !== "undefined" && players) {
    for (const pid in players) {
      const p = players[pid];
      if (!p) continue;
      resolveObstacles(p, PLAYER_RADIUS);
      p.rx = p.x; p.ry = p.y;
    }
  }
  if (typeof isHost !== "undefined" && isHost && typeof broadcastToAll === "function") {
    try { broadcastToAll({ type: "map", mapId: id }); } catch (e) {}
  }
  if (typeof resize === "function") { try { resize(); } catch (e) {} }
  return true;
}
/* Applique la carte choisie par l'hôte (invités : welcome, message "map", monde). */
function applyMapFromHost(id) {
  if (!getMapDef(id)) return false;
  if (!(ACTIVE_MAP && ACTIVE_MAP.id === id)) {
    if (!setActiveMap(id)) return false;
    if (typeof resize === "function") { try { resize(); } catch (e) {} }
  }
  // Rafraîchir l'UI carte (sélecteurs + libellé du salon) sans jamais reboucler sur le réseau.
  if (typeof syncMapUI === "function") { try { syncMapUI(); } catch (e) {} }
  return true;
}
function getGhostSpawn() {
  const s = (ACTIVE_MAP.spawns && ACTIVE_MAP.spawns.ghost) || { x: WORLD_W / 2, y: WORLD_H / 2 };
  return findFreeSpot(s.x, s.y, 22);
}
function getTrackerSpawn(i = 0, n = 1) {
  const sp = ACTIVE_MAP.spawns || {};
  if (Array.isArray(sp.trackers) && sp.trackers.length) {
    const base = sp.trackers[((i % sp.trackers.length) + sp.trackers.length) % sp.trackers.length];
    return findFreeSpot(base.x, base.y, 22);
  }
  const g = (sp.ghost) || { x: WORLD_W / 2, y: WORLD_H / 2 };
  const rx = (sp.ring && sp.ring.rx) || 330, ry = (sp.ring && sp.ring.ry) || 240;
  const ang = (i / Math.max(1, n)) * Math.PI * 2;
  return findFreeSpot(
    clamp(g.x + Math.cos(ang) * rx, WALL + 40, WORLD_W - WALL - 40),
    clamp(g.y + Math.sin(ang) * ry, WALL + 40, WORLD_H - WALL - 40), 22);
}

/* ---------------- Personnages ---------------- */
const CHAR_ORDER = ["luigi", "mario", "waluigi", "wario"];
const CHARACTERS = {
  luigi:   { color: "#2fae5b", label: "Luigi" },
  mario:   { color: "#e03131", label: "Mario" },
  waluigi: { color: "#b06cff", label: "Waluigi" },
  wario:   { color: "#ffd45e", label: "Wario" },
};
const GHOST_COLOR = "#ffd45e";

/* ---------------- État partagé ---------------- */
let phase = "menu";              // 'menu' | 'room' | 'playing' | 'over'
let peer = null, isHost = false, hostId = null, myId = null, myName = "Joueur", conn = null;
const conns = {};                // host : peerId -> DataConnection
const players = {};              // id -> joueur
let ghostId = null;              // id du joueur Fantôme (hôte ou invité après échange de rôle)
let ghostName = "";
let ghostHealth = GHOST_HP, ghostMaxHealth = GHOST_HP;
let timeLeft = MATCH_TIME;
let revealedT = 0;
// état du fantôme vu par les Traqueurs (reçu via le réseau)
let ghostVisible = false, ghostX = 0, ghostY = 0, ghostDashing = false, ghostCharging = false, ghostMega = false;
let ghostRX = 0, ghostRY = 0, ghostWob = 0;
let winnerKind = null, overReason = "";

// Éclairs de lumière (révélation sans dégâts)
let lightFlashCd = 0;            // hôte : temps avant le prochain éclair
let lightFlashReveal = 0;        // hôte : fenêtre de révélation en cours
let flashScreenT = 0;            // client : intensité visuelle de l'éclair (1 → 0)
let flashBeaconT = 0;            // client : durée du faisceau révélant le fantôme

// Objets au sol
const goldenBatteries = [];      // {id, x, y}
let goldenNextId = 1, goldenSpawnCd = 0;
let megaItem = null;             // {x, y} ou null
let megaRespawnCd = 0;
const ghostHeals = [];           // {id, x, y} — petits soins réservés au Fantôme
let ghostHealNextId = 1, ghostHealSpawnCd = 0;

// Synchronisation des téléportations (début de manche, échange de rôle)
let posEpoch = 0, worldEpoch = -1;

// Échange de rôle (UI)
let pendingSwapOffer = null;     // {fromId, fromName}
let swapPanelOpen = false;

const vortexRings = [];          // {x,y,r,maxR,life}
const popups = [];               // {x,y,text,life,color}

let running = false, lastNet = 0, lastTime = 0, muted = false, listTimer = 0;
const mouse = { x: WORLD_W / 2, y: WORLD_H / 2, down: false, rightDown: false };
const pressed = new Set();       // e.code + e.key (minuscule) → QWERTY & AZERTY
// Entrées unifiées : mêmes touches/gestes pour le Fantôme et le Traqueur.
// Fronts (impulsions à consommer une seule fois) + états maintenus dérivés des sources
// (Espace / clic gauche / appui = action principale ; Maj / E / clic droit / appui long = action secondaire).
let primaryPressed = false;      // front montant action principale (dash fantôme / rien traqueur)
let secondaryPressed = false;    // front montant action secondaire (rien fantôme / esquive traqueur)
const TOUCH_LONG_PRESS_MS = 450; // délai avant qu'un appui tactile maintenu = action secondaire
let scale = 1, offX = 0, offY = 0;

/* ---------------- DOM ---------------- */
const $ = (id) => document.getElementById(id);
const lobby = $("lobby"), game = $("game");
const canvas = $("canvas"), ctx = canvas.getContext("2d");
const nameInput = $("nameInput"), codeInput = $("codeInput");
const createBtn = $("createBtn"), joinBtn = $("joinBtn");
const lobbyStatus = $("lobbyStatus");
const roleBadge = $("roleBadge"), timerVal = $("timerVal");
const ghostHpWrap = $("ghostHpWrap"), ghpFill = $("ghpFill"), ghpVal = $("ghpVal"), ghpLabel = $("ghpLabel");
const trackersWrap = $("trackersWrap"), trackersVal = $("trackersVal");
const roomCodeVal = $("roomCodeVal"), muteBtn = $("muteBtn"), leaveBtn = $("leaveBtn");
const proximityWrap = $("proximityWrap"), proxFill = $("proxFill"), chargeWarn = $("chargeWarn");
const waitOverlay = $("waitOverlay"), waitTitle = $("waitTitle"), waitMsg = $("waitMsg"),
      waitPlayers = $("waitPlayers"), startBtn = $("startBtn");
const overOverlay = $("overOverlay"), overTitle = $("overTitle"), overMsg = $("overMsg"),
      rematchBtn = $("rematchBtn"), menuBtn = $("menuBtn");
const playerList = $("playerList");
const batteryWrap = $("batteryWrap"), batteryFill = $("batteryFill"), batteryLabel = $("batteryLabel");
const vortexWrap = $("vortexWrap"), vortexFill = $("vortexFill");
const dashWrap = $("dashWrap"), dashFill = $("dashFill");
const megaWrap = $("megaWrap"), megaFill = $("megaFill"), megaTime = $("megaTime");
const controlsBody = $("controlsBody");
const toast = $("toast");
const swapBtn = $("swapBtn"), swapOverlay = $("swapOverlay"), swapMsg = $("swapMsg"),
      swapList = $("swapList"), swapCloseBtn = $("swapCloseBtn");
const swapOfferOverlay = $("swapOfferOverlay"), swapOfferMsg = $("swapOfferMsg"),
      swapAcceptBtn = $("swapAcceptBtn"), swapDeclineBtn = $("swapDeclineBtn");

/* ---------------- Utilitaires ---------------- */
const rand = (a, b) => a + Math.random() * (b - a);
const clamp = (v, a, b) => Math.max(a, Math.min(b, v));
const dist = (ax, ay, bx, by) => Math.hypot(bx - ax, by - ay);
const lerp = (cur, target, dt, speed) => cur + (target - cur) * Math.min(1, dt * speed);
const angDiff = (a, b) => {
  let d = a - b;
  while (d > Math.PI) d -= Math.PI * 2;
  while (d < -Math.PI) d += Math.PI * 2;
  return d;
};
function inCone(px, py, aim, gx, gy, range) {
  if (dist(px, py, gx, gy) > range) return false;
  const a = Math.atan2(gy - py, gx - px);
  return Math.abs(angDiff(a, aim)) <= CONE_HALF;
}
/* Test segment / rectangle (AABB) par l'algorithme de Liang-Barsky */
function segmentIntersectsRect(x1, y1, x2, y2, r) {
  let t0 = 0, t1 = 1;
  const dx = x2 - x1, dy = y2 - y1;
  const p = [-dx, dx, -dy, dy];
  const q = [x1 - r.x, r.x + r.w - x1, y1 - r.y, r.y + r.h - y1];
  for (let i = 0; i < 4; i++) {
    if (p[i] === 0) {
      if (q[i] < 0) return false;
    } else {
      const t = q[i] / p[i];
      if (p[i] < 0) { if (t > t1) return false; if (t > t0) t0 = t; }
      else { if (t < t0) return false; if (t < t1) t1 = t; }
    }
  }
  return t0 <= t1;
}
/* Ligne de vue : la lumière est bloquée par les obstacles (murs, meubles, colonnes...) */
function hasLineOfSight(x1, y1, x2, y2) {
  for (let i = 0; i < OBSTACLES.length; i++) {
    if (segmentIntersectsRect(x1, y1, x2, y2, OBSTACLES[i])) return false;
  }
  return true;
}
/* Distance parcourue par un rayon avant de heurter un obstacle (ou maxDist) */
function raycastObstacles(ox, oy, angle, maxDist) {
  const dx = Math.cos(angle), dy = Math.sin(angle);
  let best = maxDist;
  for (let i = 0; i < OBSTACLES.length; i++) {
    const r = OBSTACLES[i];
    // Slab method sur le rayon
    let tmin = 0, tmax = best;
    if (Math.abs(dx) < 1e-8) {
      if (ox < r.x || ox > r.x + r.w) continue;
    } else {
      let t1 = (r.x - ox) / dx, t2 = (r.x + r.w - ox) / dx;
      if (t1 > t2) { const tmp = t1; t1 = t2; t2 = tmp; }
      tmin = Math.max(tmin, t1); tmax = Math.min(tmax, t2);
      if (tmin > tmax) continue;
    }
    if (Math.abs(dy) < 1e-8) {
      if (oy < r.y || oy > r.y + r.h) continue;
    } else {
      let t1 = (r.y - oy) / dy, t2 = (r.y + r.h - oy) / dy;
      if (t1 > t2) { const tmp = t1; t1 = t2; t2 = tmp; }
      tmin = Math.max(tmin, t1); tmax = Math.min(tmax, t2);
      if (tmin > tmax) continue;
    }
    if (tmin >= 0 && tmin < best) best = tmin;
  }
  return best;
}
function generateCode() {
  const chars = "ABCDEFGHJKLMNPQRSTUVWXYZ23456789";
  let s = "";
  for (let i = 0; i < 5; i++) s += chars[Math.floor(Math.random() * chars.length)];
  return "GM" + s;
}
function setStatus(msg, cls = "") {
  lobbyStatus.textContent = msg;
  lobbyStatus.className = "status " + cls;
}
let toastTimer = null;
function showToast(msg) {
  toast.textContent = msg;
  toast.classList.remove("hidden");
  toast.style.opacity = "1";
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => { toast.style.opacity = "0"; }, 1700);
}

/* ---------------- Collisions (obstacles + bords) ---------------- */
function isFreeSpot(x, y, radius = 22) {
  if (x < WALL + radius || x > WORLD_W - WALL - radius || y < WALL + radius || y > WORLD_H - WALL - radius) return false;
  for (const o of OBSTACLES) {
    const cx = clamp(x, o.x, o.x + o.w);
    const cy = clamp(y, o.y, o.y + o.h);
    const dx = x - cx, dy = y - cy;
    if (dx * dx + dy * dy < radius * radius) return false;
  }
  return true;
}
/* Pousse un cercle (pos.x, pos.y, rayon) hors des obstacles et des murs */
function resolveObstacles(pos, radius = PLAYER_RADIUS) {
  pos.x = clamp(pos.x, WALL + radius, WORLD_W - WALL - radius);
  pos.y = clamp(pos.y, WALL + radius, WORLD_H - WALL - radius);
  for (let iter = 0; iter < 3; iter++) {
    let hit = false;
    for (const o of OBSTACLES) {
      const cx = clamp(pos.x, o.x, o.x + o.w);
      const cy = clamp(pos.y, o.y, o.y + o.h);
      let dx = pos.x - cx, dy = pos.y - cy;
      const d2 = dx * dx + dy * dy;
      if (d2 >= radius * radius) continue;
      hit = true;
      if (d2 > 0.0001) {
        const d = Math.sqrt(d2);
        const push = radius - d;
        pos.x += (dx / d) * push;
        pos.y += (dy / d) * push;
      } else {
        // centre à l'intérieur du rectangle : sortir par le côté le plus proche
        const left = pos.x - o.x, right = o.x + o.w - pos.x;
        const top = pos.y - o.y, bottom = o.y + o.h - pos.y;
        const m = Math.min(left, right, top, bottom);
        if (m === left) pos.x = o.x - radius;
        else if (m === right) pos.x = o.x + o.w + radius;
        else if (m === top) pos.y = o.y - radius;
        else pos.y = o.y + o.h + radius;
      }
    }
    if (!hit) break;
  }
  pos.x = clamp(pos.x, WALL + radius, WORLD_W - WALL - radius);
  pos.y = clamp(pos.y, WALL + radius, WORLD_H - WALL - radius);
  return pos;
}
/* Cherche le point libre le plus proche autour de (x, y) */
function findFreeSpot(x, y, radius = 22) {
  if (isFreeSpot(x, y, radius)) return { x, y };
  for (let r = 24; r <= 720; r += 24) {
    for (let a = 0; a < Math.PI * 2; a += Math.PI / 8) {
      const nx = clamp(x + Math.cos(a) * r, WALL + radius, WORLD_W - WALL - radius);
      const ny = clamp(y + Math.sin(a) * r, WALL + radius, WORLD_H - WALL - radius);
      if (isFreeSpot(nx, ny, radius)) return { x: nx, y: ny };
    }
  }
  return { x: WORLD_W / 2, y: WORLD_H / 2 };
}
/* Point libre aléatoire, loin des joueurs (et filtre optionnel) */
function findRandomFreeSpot(minPlayerDist = 140, extraCheck = null) {
  for (let i = 0; i < 300; i++) {
    const x = rand(WALL + 50, WORLD_W - WALL - 50);
    const y = rand(WALL + 50, WORLD_H - WALL - 50);
    if (!isFreeSpot(x, y, 26)) continue;
    if (extraCheck && !extraCheck(x, y)) continue;
    let ok = true;
    for (const id in players) {
      const p = players[id];
      if (p.role !== "ghost" && p.role !== "tracker") continue;
      if (dist(x, y, p.x, p.y) < minPlayerDist) { ok = false; break; }
    }
    if (ok) return { x, y };
  }
  return null;
}
/* Intensité du battement de cœur (très atténuée avec la distance) */
function proxIntensity(d) {
  const dd = (d == null || !isFinite(d)) ? PROX_MAX : d;
  return Math.pow(1 - clamp(dd / PROX_MAX, 0, 1), 2.6);
}
/* Remet à zéro les capacités propres au Fantôme */
function resetGhostState(gp) {
  gp.dashT = 0; gp.dashCd = 0; gp.dashDir = 0;
  gp.charging = false; gp.charge = 0; gp.vortexCd = 0;
  gp.megaT = 0;
}

/* ---------------- Audio — délègue à audio.js (window.GMAudio) ---------------- */
// Toute la synthèse (musique adaptative + SFX) vit dans audio.js.
// Les wrappers ci-dessous conservent les noms globaux historiques (sfx*) et
// tolerent l'absence de GMAudio (aucune erreur, silence).
function playSfx(name, opts) {
  if (typeof GMAudio !== "undefined" && GMAudio) { try { GMAudio.playSfx(name, opts); } catch (e) {} }
}
function audio() {
  if (typeof GMAudio !== "undefined" && GMAudio) { try { GMAudio.unlock(); return GMAudio.ctx(); } catch (e) { return null; } }
  return null;
}
function beep(freq, dur, type = "sine", gain = 0.12, slideTo = null) {
  if (muted) return;
  if (typeof GMAudio !== "undefined" && GMAudio) { try { GMAudio.playTone(freq, dur, type, gain, slideTo); } catch (e) {} }
}
const sfxJoin = () => playSfx("join");
const sfxDash = () => playSfx("dash");
const sfxVortex = () => playSfx("vortexRelease");
const sfxFaint = () => playSfx("trackerDown");
const sfxRevive = () => playSfx("revive");
const sfxWin = () => playSfx("win");
const sfxLose = () => playSfx("lose");
const sfxHit = () => playSfx("beamHit");
const sfxFlash = () => playSfx("lightFlash");
const sfxGolden = () => playSfx("goldenBattery");
const sfxGoldenSpawn = () => playSfx("goldenSpawn");
const sfxMega = () => playSfx("megaCooking");
const sfxMegaSpawn = () => playSfx("megaSpawn");
const sfxSwap = () => playSfx("roleSwap");
const sfxCharge = () => playSfx("vortexCharge");
const sfxReady = () => playSfx("ready");
const sfxHeal = () => playSfx("ghostHeal");
