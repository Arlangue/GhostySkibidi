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
const FLASH_RANGE_MIN_MULT = 0.4; // portée restante à batterie vide (40 % de la portée max)
/* Portée effective de la lampe selon la batterie restante (0 → 40 %, pleine → 100 %) */
function flashRangeForBattery(battery) {
  const ratio = Math.max(0, Math.min(1, (Number(battery) || 0) / BATTERY_MAX));
  return FLASH_RANGE * (FLASH_RANGE_MIN_MULT + (1 - FLASH_RANGE_MIN_MULT) * ratio);
}
const REVIVE_RANGE = 90, REVIVE_TIME = 1.6;
const BATTERY_MAX = 70, BATTERY_DRAIN = 20, BATTERY_RECHARGE = 14; // batterie réduite : ~3,5 s de lampe à plein
const DASH_TIME = 0.25, DASH_CD = 2.0, DASH_MULT = 3.2;
const VORTEX_CHARGE = 1.3, VORTEX_CD = 4.0, VORTEX_RADIUS = 125, VORTEX_MIN = 0.3; // portée du vortex réduite
const SIDESTEP_TIME = 0.18, SIDESTEP_CD = 1.3, SIDESTEP_MULT = 2.6;
const REVEAL_TIME = 0.7;         // le fantôme reste visible après avoir été éclairé
const NETWORK_MS = 33;
const START_COUNTDOWN = 3;       // compte à rebours (s) avant le début effectif de chaque manche
const PORTAL_RADIUS = 26, PORTAL_COOLDOWN = 1.2; // portails hantés : rayon d'activation + anti-rebond
const LAMP_RADIUS = 160, LAMP_REVEAL_TIME = 0.35; // lampadaires : révèlent le Fantôme tant qu'il est dans leur lumière
const LAMP_TOGGLE_MIN = 4, LAMP_TOGGLE_MAX = 9;   // durée aléatoire entre deux basculements allumé/éteint
const MAX_TRACKERS = 4;
const PROX_MAX = 700;
const PLAYER_RADIUS = 14;        // rayon de collision des joueurs (obstacles + bords)
const TRACKER_MAX_HP = 3;        // 3 coups de vortex pour assommer un Traqueur

/* Éclairs de lumière : révèlent brièvement le fantôme, sans dégâts */
const LIGHT_FLASH_MIN = 8, LIGHT_FLASH_MAX = 15, LIGHT_FLASH_REVEAL = 1.4, LIGHT_FLASH_FADE = 0.55;

/* Batteries dorées */
const GOLDEN_BATTERY_MAX = 3, GOLDEN_BATTERY_SPAWN_MIN = 6, GOLDEN_BATTERY_SPAWN_MAX = 11;
const GOLDEN_BATTERY_BUFF = 8, GOLDEN_PICKUP_RADIUS = 30;

/* Easter egg « Mega Cooking » : festin puissant (vitesse, talents, recharge) */
const MEGA_COOKING_BUFF = 15, MEGA_SPEED_MULT = 1.35, MEGA_PICKUP_RADIUS = 34;
const MEGA_COOLDOWN_MULT = 1.6;       // recharge des capacités accélérée
const MEGA_VORTEX_CHARGE_MULT = 2.2;  // vortex chargé plus vite
const MEGA_RESPAWN_MIN = 22, MEGA_RESPAWN_MAX = 34;

/* Petits soins du Fantôme (orbes d'énergie vitale) */
const GHOST_HEAL_MAX = 3;
const GHOST_HEAL_AMOUNT = 10;
const GHOST_HEAL_SPAWN_MIN = 7, GHOST_HEAL_SPAWN_MAX = 12;
const GHOST_HEAL_PICKUP_RADIUS = 28;

/* Objets piégés (faux) : 5 % de chance, ralentissent la victime 4 s (-15 % vitesse) */
const FAKE_PICKUP_CHANCE = 0.05, SLOW_DURATION = 4, SLOW_SPEED_MULT = 0.85;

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
      bgImage: "assets/backgrounds/manoir.svg",
    },
    obstacles: [
      // Murs asymétriques : pièces de tailles différentes reliées par des portes
      // Aile ouest : couloir central + pièces nord/sud communicantes
      { x: 620, y: 26, w: 24, h: 274, type: "wall" },   // 26→300
      { x: 620, y: 380, w: 24, h: 40, type: "wall" },   // 380→420
      { x: 620, y: 570, w: 24, h: 80, type: "wall" },   // 570→650
      { x: 620, y: 740, w: 24, h: 260, type: "wall" },  // 740→1000
      { x: 26, y: 420, w: 224, h: 24, type: "wall" },   // 26→250
      { x: 340, y: 420, w: 280, h: 24, type: "wall" },  // 340→620
      { x: 26, y: 580, w: 74, h: 24, type: "wall" },    // 26→100
      { x: 190, y: 580, w: 430, h: 24, type: "wall" },  // 190→620
      // Aile est : salle nord-est et pièces sud communicantes
      { x: 900, y: 26, w: 24, h: 124, type: "wall" },   // 26→150
      { x: 900, y: 240, w: 24, h: 190, type: "wall" },  // 240→430
      { x: 1240, y: 26, w: 24, h: 94, type: "wall" },   // 26→120
      { x: 1240, y: 200, w: 24, h: 100, type: "wall" }, // 200→300
      { x: 900, y: 300, w: 120, h: 24, type: "wall" },  // 900→1020
      { x: 1100, y: 300, w: 164, h: 24, type: "wall" }, // 1100→1264
      { x: 900, y: 640, w: 200, h: 24, type: "wall" },  // 900→1100
      { x: 1180, y: 640, w: 420, h: 24, type: "wall" }, // 1180→1600
      { x: 1264, y: 664, w: 24, h: 116, type: "wall" }, // 664→780
      { x: 1264, y: 860, w: 24, h: 140, type: "wall" }, // 860→1000
      // Aile nord-ouest
      { x: 60, y: 26, w: 190, h: 34, type: "shelf" },
      { x: 26, y: 120, w: 30, h: 130, type: "shelf" },
      { x: 120, y: 170, w: 140, h: 58, type: "table" },
      { x: 420, y: 70, w: 52, h: 52, type: "crate" },
      { x: 400, y: 300, w: 42, h: 42, type: "pillar" },
      // Aile sud-ouest
      { x: 140, y: 902, w: 170, h: 56, type: "fireplace" },
      { x: 310, y: 640, w: 150, h: 54, type: "sofa" },
      { x: 60, y: 710, w: 130, h: 56, type: "table" },
      { x: 440, y: 740, w: 40, h: 40, type: "pillar" },
      { x: 100, y: 840, w: 50, h: 50, type: "crate" },
      // Salle centrale nord
      { x: 778, y: 26, w: 44, h: 44, type: "statue" },
      { x: 450, y: 140, w: 46, h: 46, type: "pillar" },
      { x: 968, y: 130, w: 46, h: 46, type: "pillar" },
      { x: 700, y: 290, w: 120, h: 42, type: "table" },
      { x: 544, y: 70, w: 30, h: 110, type: "shelf" },
      // Salle centrale sud
      { x: 778, y: 904, w: 44, h: 44, type: "statue" },
      { x: 540, y: 690, w: 46, h: 46, type: "pillar" },
      { x: 968, y: 690, w: 46, h: 46, type: "pillar" },
      { x: 700, y: 830, w: 120, h: 42, type: "table" },
      { x: 1026, y: 680, w: 30, h: 110, type: "shelf" },
      // Aile nord-est
      { x: 1330, y: 26, w: 190, h: 34, type: "shelf" },
      { x: 1300, y: 160, w: 150, h: 58, type: "table" },
      { x: 1110, y: 80, w: 52, h: 52, type: "crate" },
      { x: 1180, y: 250, w: 42, h: 42, type: "pillar" },
      { x: 1544, y: 120, w: 30, h: 130, type: "shelf" },
      // Aile sud-est
      { x: 1290, y: 902, w: 170, h: 56, type: "fireplace" },
      { x: 1080, y: 700, w: 150, h: 54, type: "sofa" },
      { x: 1420, y: 710, w: 120, h: 56, type: "table" },
      { x: 1120, y: 780, w: 40, h: 40, type: "pillar" },
      { x: 1460, y: 840, w: 50, h: 50, type: "crate" },
    ],
    spawns: {
      ghost: { x: 800, y: 512 },
      trackers: [{ x: 800, y: 200 }, { x: 1330, y: 512 }, { x: 800, y: 800 }, { x: 250, y: 512 }],
      ring: { rx: 330, ry: 240 },
    },
    portals: [{ x: 160, y: 512 }, { x: 1400, y: 560 }],
    lamps: [{ x: 420, y: 512 }, { x: 1150, y: 520 }],
    decor: {
      rugs: [
        { x: 610, y: 90, w: 380, h: 270, fill: "rgba(120,40,60,0.30)", stroke: "rgba(210,130,150,0.30)" },
        { x: 120, y: 120, w: 280, h: 220, fill: "rgba(50,80,140,0.20)", stroke: "rgba(120,160,230,0.22)" },
        { x: 1200, y: 120, w: 280, h: 220, fill: "rgba(50,80,140,0.20)", stroke: "rgba(120,160,230,0.22)" },
        { x: 110, y: 650, w: 300, h: 220, fill: "rgba(90,50,130,0.22)", stroke: "rgba(180,130,230,0.22)" },
        { x: 620, y: 630, w: 360, h: 230, fill: "rgba(90,50,130,0.22)", stroke: "rgba(180,130,230,0.22)" },
        { x: 1210, y: 650, w: 290, h: 220, fill: "rgba(90,50,130,0.22)", stroke: "rgba(180,130,230,0.22)" },
        { x: 420, y: 468, w: 760, h: 84, fill: "rgba(140,60,80,0.22)", stroke: "rgba(220,150,160,0.24)" },
      ],
      torches: [
        { x: 430, y: 13 }, { x: 1170, y: 13 }, { x: 430, y: 987 }, { x: 1170, y: 987 },
        { x: 13, y: 360 }, { x: 13, y: 680 }, { x: 1587, y: 360 }, { x: 1587, y: 680 },
        { x: 390, y: 442 }, { x: 1210, y: 442 }, { x: 390, y: 582 }, { x: 1210, y: 582 },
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
      bgImage: "assets/backgrounds/cave.svg",
    },
    obstacles: [
      // Parois asymétriques : trois salles à gauche reliées en enfilade,
      // salle centrale, grande salle nord-est et deux salles à droite.
      { x: 640, y: 30, w: 24, h: 90, type: "wall" },    // 30→120
      { x: 640, y: 200, w: 24, h: 130, type: "wall" },  // 200→330 (porte 120→200)
      { x: 30, y: 330, w: 250, h: 24, type: "wall" },   // 30→280
      { x: 360, y: 330, w: 304, h: 24, type: "wall" },  // 360→664 (porte 280→360)
      { x: 640, y: 354, w: 24, h: 266, type: "wall" },  // 354→620
      { x: 640, y: 710, w: 24, h: 180, type: "wall" },  // 710→890 (porte 620→710)
      { x: 30, y: 600, w: 400, h: 24, type: "wall" },   // 30→430
      { x: 510, y: 600, w: 130, h: 24, type: "wall" },  // 510→640 (porte 430→510)
      { x: 1240, y: 30, w: 24, h: 120, type: "wall" },  // 30→150
      { x: 1240, y: 240, w: 24, h: 320, type: "wall" }, // 240→560 (porte 150→240)
      { x: 1240, y: 650, w: 24, h: 240, type: "wall" }, // 650→890 (porte 560→650)
      { x: 1264, y: 400, w: 256, h: 24, type: "wall" }, // 1264→1520
      { x: 1610, y: 400, w: 160, h: 24, type: "wall" }, // 1610→1770 (porte 1520→1610)
      { x: 664, y: 720, w: 376, h: 24, type: "wall" },  // 664→1040
      { x: 1120, y: 720, w: 120, h: 24, type: "wall" }, // 1120→1240 (porte 1040→1120)
      // Salle nord-ouest
      { x: 60, y: 30, w: 240, h: 38, type: "shelf" },
      { x: 280, y: 90, w: 46, h: 46, type: "pillar" },
      { x: 540, y: 90, w: 52, h: 52, type: "crate" },
      { x: 120, y: 200, w: 140, h: 58, type: "table" },
      // Salle ouest centrale
      { x: 140, y: 400, w: 150, h: 62, type: "table" },
      { x: 540, y: 370, w: 52, h: 52, type: "crate" },
      { x: 180, y: 500, w: 44, h: 44, type: "pillar" },
      { x: 680, y: 500, w: 44, h: 44, type: "statue" },
      // Salle sud-ouest
      { x: 150, y: 834, w: 180, h: 56, type: "fireplace" },
      { x: 420, y: 810, w: 160, h: 54, type: "sofa" },
      { x: 120, y: 700, w: 130, h: 56, type: "table" },
      { x: 540, y: 660, w: 52, h: 52, type: "crate" },
      // Salle nord-est
      { x: 1300, y: 30, w: 260, h: 38, type: "shelf" },
      { x: 1380, y: 100, w: 46, h: 46, type: "pillar" },
      { x: 1450, y: 190, w: 140, h: 58, type: "table" },
      { x: 1660, y: 120, w: 52, h: 52, type: "crate" },
      // Salle est centrale
      { x: 1500, y: 460, w: 150, h: 62, type: "table" },
      { x: 1120, y: 360, w: 52, h: 52, type: "crate" },
      { x: 1680, y: 540, w: 44, h: 44, type: "pillar" },
      { x: 1080, y: 500, w: 44, h: 44, type: "statue" },
      // Salle sud-est
      { x: 1440, y: 834, w: 180, h: 56, type: "fireplace" },
      { x: 1050, y: 812, w: 160, h: 54, type: "sofa" },
      { x: 1540, y: 700, w: 130, h: 56, type: "table" },
      { x: 1000, y: 640, w: 52, h: 52, type: "crate" },
    ],
    spawns: {
      ghost: { x: 900, y: 460 },
      trackers: [{ x: 900, y: 180 }, { x: 1300, y: 460 }, { x: 900, y: 760 }, { x: 500, y: 460 }],
      ring: { rx: 360, ry: 230 },
    },
    portals: [{ x: 760, y: 460 }, { x: 1600, y: 300 }],
    lamps: [{ x: 980, y: 600 }, { x: 1320, y: 640 }],
    decor: {
      rugs: [
        { x: 140, y: 80, w: 280, h: 170, fill: "rgba(30,90,110,0.28)", stroke: "rgba(90,190,210,0.28)" },
        { x: 110, y: 360, w: 300, h: 200, fill: "rgba(60,110,80,0.22)", stroke: "rgba(130,210,150,0.24)" },
        { x: 100, y: 660, w: 340, h: 150, fill: "rgba(110,70,40,0.24)", stroke: "rgba(210,150,90,0.24)" },
        { x: 1360, y: 80, w: 280, h: 170, fill: "rgba(30,90,110,0.28)", stroke: "rgba(90,190,210,0.28)" },
        { x: 1370, y: 360, w: 280, h: 200, fill: "rgba(60,110,80,0.22)", stroke: "rgba(130,210,150,0.24)" },
        { x: 1300, y: 660, w: 340, h: 150, fill: "rgba(110,70,40,0.24)", stroke: "rgba(210,150,90,0.24)" },
        { x: 870, y: 260, w: 60, h: 330, fill: "rgba(70,130,150,0.22)", stroke: "rgba(140,220,230,0.24)" },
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
  crypte: {
    id: "crypte", name: "Crypte Maudite", w: 1400, h: 900, wall: 28,
    theme: {
      bgTop: "#0a1220", bgBottom: "#1b2a3a", bgGlow: "rgba(80,170,220,0.18)",
      floorA: "#121c28", floorB: "#182634",
      wall: "#263244", wallEdge: "rgba(120,180,230,0.38)", wallTrim: "rgba(180,220,250,0.14)",
      wallInner: "rgba(50,90,130,0.50)", wallOutline: "rgba(35,60,85,0.9)",
      fog: ["#3f7fd0", "#4aa89a"], vignette: "rgba(0,4,12,0.60)",
      bgImage: "assets/backgrounds/crypte.svg",
    },
    obstacles: [
      // Murs asymétriques : trois pièces à gauche, trois à droite, reliées par des portes
      { x: 480, y: 28, w: 24, h: 112, type: "wall" },   // 28→140
      { x: 480, y: 220, w: 24, h: 400, type: "wall" },  // 220→620 (porte 140→220)
      { x: 480, y: 700, w: 24, h: 172, type: "wall" },  // 700→872 (porte 620→700)
      { x: 28, y: 380, w: 152, h: 24, type: "wall" },   // 28→180
      { x: 260, y: 380, w: 220, h: 24, type: "wall" },  // 260→480 (porte 180→260)
      { x: 28, y: 540, w: 302, h: 24, type: "wall" },   // 28→330
      { x: 410, y: 540, w: 70, h: 24, type: "wall" },   // 410→480 (porte 330→410)
      { x: 920, y: 28, w: 24, h: 92, type: "wall" },    // 28→120
      { x: 920, y: 200, w: 24, h: 250, type: "wall" },  // 200→450 (porte 120→200)
      { x: 920, y: 530, w: 24, h: 342, type: "wall" },  // 530→872 (porte 450→530)
      { x: 944, y: 300, w: 176, h: 24, type: "wall" },  // 944→1120
      { x: 1200, y: 300, w: 172, h: 24, type: "wall" }, // 1200→1372 (porte 1120→1200)
      { x: 944, y: 600, w: 56, h: 24, type: "wall" },   // 944→1000
      { x: 1080, y: 600, w: 292, h: 24, type: "wall" }, // 1080→1372 (porte 1000→1080)
      { x: 504, y: 740, w: 76, h: 24, type: "wall" },   // 504→580
      { x: 660, y: 740, w: 260, h: 24, type: "wall" },  // 660→920 (porte 580→660)
      // Coin nord-ouest
      { x: 60, y: 28, w: 200, h: 34, type: "shelf" },
      { x: 100, y: 150, w: 150, h: 56, type: "table" },
      { x: 400, y: 80, w: 52, h: 52, type: "crate" },
      { x: 410, y: 250, w: 44, h: 44, type: "pillar" },
      // Coin nord-est
      { x: 1100, y: 28, w: 200, h: 34, type: "shelf" },
      { x: 1130, y: 150, w: 140, h: 56, type: "table" },
      { x: 800, y: 80, w: 52, h: 52, type: "crate" },
      { x: 850, y: 270, w: 44, h: 44, type: "statue" },
      // Coin sud-ouest
      { x: 120, y: 816, w: 170, h: 56, type: "fireplace" },
      { x: 110, y: 580, w: 150, h: 54, type: "sofa" },
      { x: 80, y: 660, w: 120, h: 54, type: "table" },
      { x: 400, y: 760, w: 52, h: 52, type: "crate" },
      // Coin sud-est
      { x: 1120, y: 816, w: 170, h: 56, type: "fireplace" },
      { x: 1100, y: 650, w: 150, h: 54, type: "sofa" },
      { x: 1200, y: 720, w: 120, h: 54, type: "table" },
      { x: 1000, y: 760, w: 52, h: 52, type: "crate" },
    ],
    spawns: {
      ghost: { x: 700, y: 450 },
      trackers: [{ x: 320, y: 185 }, { x: 700, y: 180 }, { x: 1080, y: 185 }, { x: 700, y: 700 }],
      ring: { rx: 300, ry: 220 },
    },
    portals: [{ x: 700, y: 260 }, { x: 250, y: 720 }],
    lamps: [{ x: 700, y: 560 }, { x: 320, y: 450 }],
    decor: {
      rugs: [
        { x: 80, y: 120, w: 300, h: 200, fill: "rgba(40,100,140,0.26)", stroke: "rgba(110,200,235,0.26)" },
        { x: 1000, y: 120, w: 300, h: 200, fill: "rgba(40,100,140,0.26)", stroke: "rgba(110,200,235,0.26)" },
        { x: 80, y: 620, w: 300, h: 200, fill: "rgba(50,90,110,0.24)", stroke: "rgba(120,190,210,0.24)" },
        { x: 1000, y: 620, w: 300, h: 200, fill: "rgba(50,90,110,0.24)", stroke: "rgba(120,190,210,0.24)" },
        { x: 200, y: 414, w: 1000, h: 72, fill: "rgba(70,110,150,0.20)", stroke: "rgba(140,200,240,0.22)" },
      ],
      torches: [
        { x: 350, y: 14 }, { x: 1050, y: 14 }, { x: 350, y: 886 }, { x: 1050, y: 886 },
        { x: 14, y: 250 }, { x: 14, y: 650 }, { x: 1386, y: 250 }, { x: 1386, y: 650 },
        { x: 500, y: 388 }, { x: 900, y: 388 }, { x: 500, y: 512 }, { x: 900, y: 512 },
      ],
      beams: [
        { x1: 320, x2: 560, x3: 760, x4: 420 },
        { x1: 860, x2: 1020, x3: 1180, x4: 920 },
      ],
    },
  },
  catacombes: {
    id: "catacombes", name: "Catacombes", w: 1900, h: 1000, wall: 26,
    theme: {
      bgTop: "#12100a", bgBottom: "#262014", bgGlow: "rgba(210,170,90,0.16)",
      floorA: "#1f1a12", floorB: "#282118",
      wall: "#332b20", wallEdge: "rgba(220,190,130,0.36)", wallTrim: "rgba(245,225,180,0.13)",
      wallInner: "rgba(100,80,50,0.50)", wallOutline: "rgba(70,55,35,0.9)",
      fog: ["#b08a4a", "#5a7a4a"], vignette: "rgba(8,6,2,0.60)",
      bgImage: "assets/backgrounds/catacombes.svg",
    },
    obstacles: [
      // Murs asymétriques : aile ouest à trois pièces, centre, aile est à quatre pièces
      { x: 520, y: 26, w: 24, h: 114, type: "wall" },   // 26→140
      { x: 520, y: 220, w: 24, h: 220, type: "wall" },  // 220→440 (porte 140→220)
      { x: 520, y: 440, w: 24, h: 80, type: "wall" },   // 440→520
      { x: 520, y: 600, w: 24, h: 160, type: "wall" },  // 600→760 (porte 520→600)
      { x: 520, y: 840, w: 24, h: 134, type: "wall" },  // 840→974 (porte 760→840)
      { x: 26, y: 420, w: 174, h: 24, type: "wall" },   // 26→200
      { x: 280, y: 420, w: 264, h: 24, type: "wall" },  // 280→544 (porte 200→280)
      { x: 26, y: 680, w: 94, h: 24, type: "wall" },    // 26→120
      { x: 200, y: 680, w: 344, h: 24, type: "wall" },  // 200→544 (porte 120→200)
      { x: 544, y: 250, w: 216, h: 24, type: "wall" },  // 544→760
      { x: 840, y: 250, w: 240, h: 24, type: "wall" },  // 840→1080 (porte 760→840)
      { x: 544, y: 640, w: 396, h: 24, type: "wall" },  // 544→940
      { x: 1020, y: 640, w: 60, h: 24, type: "wall" },  // 1020→1080 (porte 940→1020)
      { x: 1080, y: 26, w: 24, h: 294, type: "wall" },  // 26→320
      { x: 1080, y: 400, w: 24, h: 320, type: "wall" }, // 400→720 (porte 320→400)
      { x: 1080, y: 800, w: 24, h: 174, type: "wall" }, // 800→974 (porte 720→800)
      { x: 1104, y: 460, w: 196, h: 24, type: "wall" }, // 1104→1300
      { x: 1390, y: 460, w: 484, h: 24, type: "wall" }, // 1390→1874 (porte 1300→1390)
      { x: 1560, y: 26, w: 24, h: 94, type: "wall" },   // 26→120
      { x: 1560, y: 200, w: 24, h: 440, type: "wall" }, // 200→640 (porte 120→200)
      { x: 1560, y: 720, w: 24, h: 254, type: "wall" }, // 720→974 (porte 640→720)
      // Salle nord-ouest extérieure
      { x: 60, y: 26, w: 160, h: 32, type: "shelf" },
      { x: 100, y: 180, w: 130, h: 54, type: "table" },
      { x: 300, y: 300, w: 48, h: 48, type: "crate" },
      // Salle nord-ouest intérieure
      { x: 620, y: 26, w: 42, h: 42, type: "statue" },
      { x: 570, y: 150, w: 44, h: 44, type: "pillar" },
      { x: 760, y: 120, w: 44, h: 44, type: "pillar" },
      { x: 580, y: 300, w: 120, h: 44, type: "table" },
      // Salle sud-ouest extérieure
      { x: 110, y: 916, w: 150, h: 52, type: "fireplace" },
      { x: 240, y: 740, w: 130, h: 50, type: "sofa" },
      { x: 70, y: 760, w: 110, h: 52, type: "table" },
      // Salle sud-ouest intérieure
      { x: 640, y: 918, w: 42, h: 42, type: "statue" },
      { x: 580, y: 690, w: 44, h: 44, type: "pillar" },
      { x: 760, y: 690, w: 44, h: 44, type: "pillar" },
      { x: 640, y: 760, w: 48, h: 48, type: "crate" },
      // Salle nord-est intérieure
      { x: 1280, y: 26, w: 160, h: 32, type: "shelf" },
      { x: 1180, y: 26, w: 42, h: 42, type: "statue" },
      { x: 1120, y: 120, w: 44, h: 44, type: "pillar" },
      { x: 1240, y: 280, w: 120, h: 44, type: "table" },
      // Salle nord-est extérieure
      { x: 1640, y: 26, w: 190, h: 32, type: "shelf" },
      { x: 1620, y: 180, w: 130, h: 54, type: "table" },
      { x: 1680, y: 300, w: 48, h: 48, type: "crate" },
      // Salle sud-est intérieure
      { x: 1160, y: 916, w: 150, h: 52, type: "fireplace" },
      { x: 1200, y: 640, w: 130, h: 50, type: "sofa" },
      { x: 1180, y: 720, w: 110, h: 52, type: "table" },
      { x: 1340, y: 820, w: 48, h: 48, type: "crate" },
      // Salle sud-est extérieure
      { x: 1620, y: 916, w: 150, h: 52, type: "fireplace" },
      { x: 1640, y: 620, w: 130, h: 50, type: "sofa" },
      { x: 1640, y: 760, w: 110, h: 52, type: "table" },
      { x: 1780, y: 760, w: 48, h: 48, type: "crate" },
    ],
    spawns: {
      ghost: { x: 950, y: 500 },
      trackers: [{ x: 300, y: 180 }, { x: 950, y: 200 }, { x: 1760, y: 120 }, { x: 950, y: 780 }],
      ring: { rx: 380, ry: 240 },
    },
    portals: [{ x: 800, y: 500 }, { x: 1700, y: 860 }],
    lamps: [{ x: 800, y: 360 }, { x: 1820, y: 260 }],
    decor: {
      rugs: [
        { x: 70, y: 110, w: 280, h: 220, fill: "rgba(120,90,40,0.24)", stroke: "rgba(220,180,100,0.24)" },
        { x: 500, y: 90, w: 290, h: 250, fill: "rgba(90,100,50,0.22)", stroke: "rgba(180,200,110,0.22)" },
        { x: 1100, y: 90, w: 290, h: 250, fill: "rgba(90,100,50,0.22)", stroke: "rgba(180,200,110,0.22)" },
        { x: 1520, y: 110, w: 300, h: 220, fill: "rgba(120,90,40,0.24)", stroke: "rgba(220,180,100,0.24)" },
        { x: 70, y: 620, w: 290, h: 250, fill: "rgba(110,80,45,0.22)", stroke: "rgba(210,165,95,0.22)" },
        { x: 500, y: 620, w: 290, h: 250, fill: "rgba(80,95,50,0.22)", stroke: "rgba(165,195,105,0.22)" },
        { x: 1100, y: 620, w: 290, h: 250, fill: "rgba(80,95,50,0.22)", stroke: "rgba(165,195,105,0.22)" },
        { x: 1520, y: 620, w: 300, h: 250, fill: "rgba(110,80,45,0.22)", stroke: "rgba(210,165,95,0.22)" },
        { x: 260, y: 452, w: 1380, h: 80, fill: "rgba(120,95,45,0.18)", stroke: "rgba(205,170,95,0.20)" },
      ],
      torches: [
        { x: 450, y: 13 }, { x: 1450, y: 13 }, { x: 450, y: 987 }, { x: 1450, y: 987 },
        { x: 13, y: 300 }, { x: 13, y: 700 }, { x: 1887, y: 300 }, { x: 1887, y: 700 },
        { x: 600, y: 428 }, { x: 1300, y: 428 }, { x: 600, y: 572 }, { x: 1300, y: 572 },
      ],
      beams: [
        { x1: 480, x2: 700, x3: 950, x4: 560 },
        { x1: 1000, x2: 1220, x3: 1420, x4: 1080 },
      ],
    },
  },
  grenier: {
    id: "grenier", name: "Grenier Poussiéreux", w: 1500, h: 900, wall: 26,
    theme: {
      bgTop: "#1a130c", bgBottom: "#3a2a18", bgGlow: "rgba(220,160,80,0.16)",
      floorA: "#241b12", floorB: "#2f2418",
      wall: "#3a2c1e", wallEdge: "rgba(230,190,120,0.36)", wallTrim: "rgba(255,225,170,0.13)",
      wallInner: "rgba(105,80,50,0.50)", wallOutline: "rgba(65,48,28,0.9)",
      fog: ["#c08a45", "#6a8a5a"], vignette: "rgba(6,4,1,0.58)",
      bgImage: "assets/backgrounds/grenier.svg",
    },
    obstacles: [
      // Murs asymétriques : trois pièces à gauche, centre, trois pièces à droite
      { x: 460, y: 26, w: 24, h: 124, type: "wall" },   // 26→150
      { x: 460, y: 230, w: 24, h: 200, type: "wall" },  // 230→430 (porte 150→230)
      { x: 460, y: 510, w: 24, h: 130, type: "wall" },  // 510→640 (porte 430→510)
      { x: 460, y: 720, w: 24, h: 154, type: "wall" },  // 720→874 (porte 640→720)
      { x: 26, y: 320, w: 114, h: 24, type: "wall" },   // 26→140
      { x: 220, y: 320, w: 264, h: 24, type: "wall" },  // 220→484 (porte 140→220)
      { x: 26, y: 600, w: 274, h: 24, type: "wall" },   // 26→300
      { x: 380, y: 600, w: 104, h: 24, type: "wall" },  // 380→484 (porte 300→380)
      { x: 1040, y: 26, w: 24, h: 94, type: "wall" },   // 26→120
      { x: 1040, y: 200, w: 24, h: 360, type: "wall" }, // 200→560 (porte 120→200)
      { x: 1040, y: 640, w: 24, h: 234, type: "wall" }, // 640→874 (porte 560→640)
      { x: 1064, y: 340, w: 136, h: 24, type: "wall" }, // 1064→1200
      { x: 1280, y: 340, w: 194, h: 24, type: "wall" }, // 1280→1474 (porte 1200→1280)
      { x: 1064, y: 620, w: 36, h: 24, type: "wall" },  // 1064→1100
      { x: 1180, y: 620, w: 294, h: 24, type: "wall" }, // 1180→1474 (porte 1100→1180)
      { x: 484, y: 760, w: 216, h: 24, type: "wall" },  // 484→700
      { x: 780, y: 760, w: 260, h: 24, type: "wall" },  // 780→1040 (porte 700→780)
      // Aile nord-ouest
      { x: 50, y: 26, w: 180, h: 32, type: "shelf" },
      { x: 90, y: 170, w: 140, h: 54, type: "table" },
      { x: 340, y: 90, w: 48, h: 48, type: "crate" },
      { x: 360, y: 240, w: 42, h: 42, type: "pillar" },
      // Aile ouest centrale
      { x: 80, y: 400, w: 140, h: 48, type: "sofa" },
      { x: 330, y: 470, w: 46, h: 46, type: "crate" },
      { x: 160, y: 520, w: 120, h: 48, type: "table" },
      // Aile sud-ouest
      { x: 90, y: 806, w: 150, h: 50, type: "fireplace" },
      { x: 300, y: 690, w: 130, h: 50, type: "table" },
      { x: 160, y: 720, w: 42, h: 42, type: "pillar" },
      { x: 390, y: 800, w: 46, h: 46, type: "crate" },
      // Centre
      { x: 740, y: 40, w: 42, h: 42, type: "statue" },
      { x: 580, y: 120, w: 42, h: 42, type: "pillar" },
      { x: 600, y: 330, w: 130, h: 46, type: "table" },
      { x: 940, y: 80, w: 32, h: 110, type: "shelf" },
      { x: 880, y: 480, w: 48, h: 48, type: "crate" },
      { x: 560, y: 640, w: 42, h: 42, type: "statue" },
      // Niche sud centrale
      { x: 620, y: 784, w: 46, h: 46, type: "crate" },
      { x: 900, y: 784, w: 42, h: 42, type: "statue" },
      // Aile nord-est
      { x: 1120, y: 26, w: 190, h: 32, type: "shelf" },
      { x: 1280, y: 120, w: 140, h: 52, type: "table" },
      { x: 1100, y: 240, w: 48, h: 48, type: "crate" },
      { x: 1380, y: 250, w: 42, h: 42, type: "pillar" },
      // Aile est centrale
      { x: 1090, y: 420, w: 140, h: 48, type: "sofa" },
      { x: 1320, y: 450, w: 120, h: 50, type: "table" },
      { x: 1260, y: 540, w: 40, h: 40, type: "pillar" },
      { x: 1140, y: 550, w: 44, h: 44, type: "crate" },
      // Aile sud-est
      { x: 1240, y: 806, w: 150, h: 50, type: "fireplace" },
      { x: 1080, y: 690, w: 130, h: 50, type: "table" },
      { x: 1390, y: 700, w: 46, h: 46, type: "crate" },
      { x: 1180, y: 780, w: 40, h: 40, type: "pillar" },
    ],
    spawns: {
      ghost: { x: 760, y: 460 },
      trackers: [{ x: 250, y: 170 }, { x: 1280, y: 190 }, { x: 1280, y: 740 }, { x: 760, y: 820 }],
      ring: { rx: 340, ry: 230 },
    },
    portals: [{ x: 720, y: 560 }, { x: 1320, y: 290 }],
    lamps: [{ x: 900, y: 620 }, { x: 1200, y: 300 }],
    decor: {
      rugs: [
        { x: 80, y: 100, w: 300, h: 180, fill: "rgba(130,90,40,0.22)", stroke: "rgba(220,170,100,0.22)" },
        { x: 560, y: 340, w: 300, h: 240, fill: "rgba(120,90,50,0.20)", stroke: "rgba(215,175,110,0.20)" },
        { x: 1090, y: 100, w: 280, h: 190, fill: "rgba(100,85,45,0.20)", stroke: "rgba(205,180,120,0.20)" },
        { x: 1100, y: 400, w: 290, h: 180, fill: "rgba(100,85,45,0.20)", stroke: "rgba(205,180,120,0.20)" },
      ],
      torches: [
        { x: 380, y: 13 }, { x: 1120, y: 13 }, { x: 380, y: 887 }, { x: 1120, y: 887 },
        { x: 13, y: 250 }, { x: 13, y: 760 }, { x: 1487, y: 250 }, { x: 1487, y: 760 },
        { x: 700, y: 332 }, { x: 1180, y: 332 }, { x: 900, y: 632 },
      ],
      beams: [
        { x1: 520, x2: 680, x3: 860, x4: 590 },
        { x1: 880, x2: 1060, x3: 1260, x4: 960 },
      ],
    },
  },
  serre: {
    id: "serre", name: "Serre Oubliée", w: 1700, h: 960, wall: 26,
    theme: {
      bgTop: "#081814", bgBottom: "#14342a", bgGlow: "rgba(90,220,160,0.16)",
      floorA: "#10261f", floorB: "#17352b",
      wall: "#1e3d32", wallEdge: "rgba(130,230,180,0.36)", wallTrim: "rgba(200,255,220,0.12)",
      wallInner: "rgba(55,110,85,0.50)", wallOutline: "rgba(35,70,55,0.9)",
      fog: ["#3fbf8f", "#2f7fbf"], vignette: "rgba(0,8,5,0.58)",
      bgImage: "assets/backgrounds/serre.svg",
    },
    obstacles: [
      // Murs asymétriques : trois salles à gauche, grande nef centrale, trois salles à droite
      { x: 540, y: 26, w: 24, h: 104, type: "wall" },   // 26→130
      { x: 540, y: 210, w: 24, h: 260, type: "wall" },  // 210→470 (porte 130→210)
      { x: 540, y: 550, w: 24, h: 150, type: "wall" },  // 550→700 (porte 470→550)
      { x: 540, y: 780, w: 24, h: 154, type: "wall" },  // 780→934 (porte 700→780)
      { x: 26, y: 380, w: 194, h: 24, type: "wall" },   // 26→220
      { x: 300, y: 380, w: 264, h: 24, type: "wall" },  // 300→564 (porte 220→300)
      { x: 26, y: 660, w: 54, h: 24, type: "wall" },    // 26→80
      { x: 160, y: 660, w: 404, h: 24, type: "wall" },  // 160→564 (porte 80→160)
      { x: 1200, y: 26, w: 24, h: 94, type: "wall" },   // 26→120
      { x: 1200, y: 200, w: 24, h: 270, type: "wall" }, // 200→470 (porte 120→200)
      { x: 1200, y: 550, w: 24, h: 210, type: "wall" }, // 550→760 (porte 470→550)
      { x: 1200, y: 840, w: 24, h: 94, type: "wall" },  // 840→934 (porte 760→840)
      { x: 1224, y: 260, w: 226, h: 24, type: "wall" }, // 1224→1450
      { x: 1530, y: 260, w: 144, h: 24, type: "wall" }, // 1530→1674 (porte 1450→1530)
      { x: 1224, y: 650, w: 76, h: 24, type: "wall" },  // 1224→1300
      { x: 1380, y: 650, w: 294, h: 24, type: "wall" }, // 1380→1674 (porte 1300→1380)
      { x: 564, y: 760, w: 256, h: 24, type: "wall" },  // 564→820
      { x: 900, y: 760, w: 300, h: 24, type: "wall" },  // 900→1200 (porte 820→900)
      // Salle nord-ouest
      { x: 50, y: 26, w: 180, h: 32, type: "shelf" },
      { x: 90, y: 180, w: 130, h: 52, type: "table" },
      { x: 360, y: 110, w: 42, h: 42, type: "pillar" },
      { x: 420, y: 250, w: 46, h: 46, type: "crate" },
      { x: 300, y: 290, w: 40, h: 40, type: "statue" },
      // Salle ouest centrale
      { x: 100, y: 450, w: 140, h: 48, type: "sofa" },
      { x: 320, y: 470, w: 120, h: 48, type: "table" },
      { x: 440, y: 580, w: 46, h: 46, type: "crate" },
      { x: 80, y: 570, w: 40, h: 40, type: "pillar" },
      // Salle sud-ouest
      { x: 100, y: 860, w: 160, h: 50, type: "fireplace" },
      { x: 300, y: 720, w: 130, h: 48, type: "table" },
      { x: 420, y: 840, w: 46, h: 46, type: "crate" },
      { x: 80, y: 760, w: 40, h: 40, type: "pillar" },
      // Nef centrale
      { x: 850, y: 40, w: 42, h: 42, type: "statue" },
      { x: 660, y: 120, w: 42, h: 42, type: "pillar" },
      { x: 1080, y: 120, w: 42, h: 42, type: "pillar" },
      { x: 760, y: 260, w: 150, h: 44, type: "table" },
      { x: 1100, y: 300, w: 32, h: 120, type: "shelf" },
      { x: 600, y: 480, w: 48, h: 48, type: "crate" },
      { x: 850, y: 520, w: 160, h: 60, type: "table" },
      { x: 700, y: 650, w: 42, h: 42, type: "statue" },
      // Salle sud centrale
      { x: 620, y: 840, w: 46, h: 46, type: "crate" },
      { x: 1050, y: 820, w: 42, h: 42, type: "pillar" },
      { x: 880, y: 850, w: 120, h: 46, type: "table" },
      // Salle nord-est
      { x: 1280, y: 26, w: 180, h: 32, type: "shelf" },
      { x: 1320, y: 110, w: 140, h: 50, type: "table" },
      { x: 1580, y: 120, w: 42, h: 42, type: "pillar" },
      { x: 1260, y: 180, w: 44, h: 44, type: "crate" },
      // Salle est centrale
      { x: 1260, y: 340, w: 140, h: 48, type: "sofa" },
      { x: 1480, y: 360, w: 120, h: 48, type: "table" },
      { x: 1560, y: 520, w: 46, h: 46, type: "crate" },
      { x: 1300, y: 560, w: 42, h: 42, type: "pillar" },
      // Salle sud-est
      { x: 1400, y: 860, w: 160, h: 50, type: "fireplace" },
      { x: 1280, y: 720, w: 130, h: 48, type: "table" },
      { x: 1600, y: 720, w: 46, h: 46, type: "crate" },
      { x: 1580, y: 820, w: 42, h: 42, type: "pillar" },
    ],
    spawns: {
      ghost: { x: 880, y: 480 },
      trackers: [{ x: 280, y: 180 }, { x: 1520, y: 150 }, { x: 1450, y: 800 }, { x: 760, y: 860 }],
      ring: { rx: 380, ry: 250 },
    },
    portals: [{ x: 980, y: 680 }, { x: 1520, y: 800 }],
    lamps: [{ x: 880, y: 420 }, { x: 1420, y: 560 }],
    decor: {
      rugs: [
        { x: 80, y: 100, w: 320, h: 200, fill: "rgba(40,110,80,0.24)", stroke: "rgba(110,210,160,0.24)" },
        { x: 620, y: 200, w: 480, h: 360, fill: "rgba(35,100,90,0.20)", stroke: "rgba(100,200,190,0.20)" },
        { x: 1260, y: 80, w: 320, h: 140, fill: "rgba(40,110,80,0.20)", stroke: "rgba(110,210,160,0.20)" },
        { x: 1260, y: 400, w: 340, h: 200, fill: "rgba(35,100,90,0.20)", stroke: "rgba(100,200,190,0.20)" },
        { x: 1260, y: 700, w: 340, h: 180, fill: "rgba(40,110,80,0.20)", stroke: "rgba(110,210,160,0.20)" },
      ],
      torches: [
        { x: 460, y: 13 }, { x: 1280, y: 13 }, { x: 460, y: 947 }, { x: 1280, y: 947 },
        { x: 13, y: 340 }, { x: 13, y: 800 }, { x: 1687, y: 340 }, { x: 1687, y: 800 },
        { x: 940, y: 392 }, { x: 1400, y: 272 }, { x: 1400, y: 662 },
      ],
      beams: [
        { x1: 560, x2: 740, x3: 980, x4: 680 },
        { x1: 1020, x2: 1180, x3: 1360, x4: 1100 },
      ],
    },
  },
  chapelle: {
    id: "chapelle", name: "Chapelle Abandonnée", w: 1400, h: 1000, wall: 28,
    theme: {
      bgTop: "#0b1024", bgBottom: "#1e2448", bgGlow: "rgba(120,140,255,0.16)",
      floorA: "#161c36", floorB: "#1d2546",
      wall: "#2a3358", wallEdge: "rgba(150,170,255,0.34)", wallTrim: "rgba(210,220,255,0.12)",
      wallInner: "rgba(65,80,140,0.50)", wallOutline: "rgba(40,50,95,0.9)",
      fog: ["#6f7fe0", "#4fb0b8"], vignette: "rgba(0,2,12,0.62)",
      bgImage: "assets/backgrounds/chapelle.svg",
    },
    obstacles: [
      // Murs asymétriques : quatre pièces à gauche, nef centrale, trois à droite
      { x: 480, y: 28, w: 24, h: 92, type: "wall" },    // 28→120
      { x: 480, y: 200, w: 24, h: 220, type: "wall" },  // 200→420 (porte 120→200)
      { x: 480, y: 500, w: 24, h: 100, type: "wall" },  // 500→600 (porte 420→500)
      { x: 480, y: 680, w: 24, h: 140, type: "wall" },  // 680→820 (porte 600→680)
      { x: 480, y: 900, w: 24, h: 72, type: "wall" },   // 900→972 (porte 820→900)
      { x: 28, y: 320, w: 152, h: 24, type: "wall" },   // 28→180
      { x: 260, y: 320, w: 244, h: 24, type: "wall" },  // 260→504 (porte 180→260)
      { x: 28, y: 560, w: 292, h: 24, type: "wall" },   // 28→320
      { x: 400, y: 560, w: 104, h: 24, type: "wall" },  // 400→504 (porte 320→400)
      { x: 28, y: 760, w: 92, h: 24, type: "wall" },    // 28→120
      { x: 200, y: 760, w: 304, h: 24, type: "wall" },  // 200→504 (porte 120→200)
      { x: 900, y: 28, w: 24, h: 82, type: "wall" },    // 28→110
      { x: 900, y: 190, w: 24, h: 270, type: "wall" },  // 190→460 (porte 110→190)
      { x: 900, y: 540, w: 24, h: 220, type: "wall" },  // 540→760 (porte 460→540)
      { x: 900, y: 840, w: 24, h: 132, type: "wall" },  // 840→972 (porte 760→840)
      { x: 924, y: 260, w: 126, h: 24, type: "wall" },  // 924→1050
      { x: 1130, y: 260, w: 242, h: 24, type: "wall" }, // 1130→1372 (porte 1050→1130)
      { x: 924, y: 640, w: 276, h: 24, type: "wall" },  // 924→1200
      { x: 1280, y: 640, w: 92, h: 24, type: "wall" },  // 1280→1372 (porte 1200→1280)
      { x: 504, y: 700, w: 146, h: 24, type: "wall" },  // 504→650
      { x: 730, y: 700, w: 170, h: 24, type: "wall" },  // 730→900 (porte 650→730)
      // Pièce nord-ouest
      { x: 55, y: 28, w: 170, h: 32, type: "shelf" },
      { x: 90, y: 150, w: 130, h: 52, type: "table" },
      { x: 390, y: 80, w: 46, h: 46, type: "crate" },
      { x: 400, y: 220, w: 42, h: 42, type: "pillar" },
      // Pièce ouest 2
      { x: 100, y: 390, w: 140, h: 48, type: "sofa" },
      { x: 380, y: 430, w: 46, h: 46, type: "crate" },
      { x: 120, y: 500, w: 40, h: 40, type: "pillar" },
      { x: 260, y: 500, w: 120, h: 44, type: "table" },
      // Pièce ouest 3
      { x: 90, y: 700, w: 150, h: 48, type: "fireplace" },
      { x: 280, y: 630, w: 120, h: 48, type: "table" },
      { x: 390, y: 700, w: 44, h: 44, type: "crate" },
      { x: 80, y: 620, w: 38, h: 38, type: "pillar" },
      // Pièce sud-ouest
      { x: 110, y: 920, w: 150, h: 48, type: "fireplace" },
      { x: 300, y: 820, w: 140, h: 48, type: "sofa" },
      { x: 90, y: 840, w: 120, h: 46, type: "table" },
      { x: 380, y: 900, w: 44, h: 44, type: "crate" },
      // Nef centrale
      { x: 680, y: 40, w: 42, h: 42, type: "statue" },
      { x: 570, y: 140, w: 40, h: 40, type: "pillar" },
      { x: 820, y: 140, w: 40, h: 40, type: "pillar" },
      { x: 620, y: 300, w: 130, h: 46, type: "table" },
      { x: 550, y: 450, w: 46, h: 46, type: "crate" },
      { x: 800, y: 380, w: 32, h: 110, type: "shelf" },
      { x: 600, y: 600, w: 40, h: 40, type: "statue" },
      // Chœur sud
      { x: 600, y: 800, w: 46, h: 46, type: "crate" },
      { x: 800, y: 800, w: 40, h: 40, type: "pillar" },
      { x: 560, y: 900, w: 120, h: 46, type: "table" },
      // Pièce nord-est
      { x: 1080, y: 28, w: 180, h: 32, type: "shelf" },
      { x: 1120, y: 130, w: 140, h: 50, type: "table" },
      { x: 960, y: 80, w: 46, h: 46, type: "crate" },
      { x: 1300, y: 170, w: 40, h: 40, type: "pillar" },
      // Pièce est centrale
      { x: 960, y: 330, w: 140, h: 48, type: "sofa" },
      { x: 1200, y: 360, w: 120, h: 48, type: "table" },
      { x: 960, y: 560, w: 40, h: 40, type: "pillar" },
      { x: 1280, y: 540, w: 44, h: 44, type: "crate" },
      // Pièce sud-est
      { x: 1180, y: 920, w: 150, h: 48, type: "fireplace" },
      { x: 1000, y: 720, w: 130, h: 48, type: "table" },
      { x: 1290, y: 720, w: 44, h: 44, type: "crate" },
      { x: 1080, y: 840, w: 40, h: 40, type: "pillar" },
      { x: 1160, y: 820, w: 140, h: 46, type: "sofa" },
    ],
    spawns: {
      ghost: { x: 700, y: 500 },
      trackers: [{ x: 300, y: 170 }, { x: 700, y: 150 }, { x: 1040, y: 160 }, { x: 700, y: 820 }],
      ring: { rx: 310, ry: 230 },
    },
    portals: [{ x: 700, y: 380 }, { x: 1240, y: 740 }],
    lamps: [{ x: 700, y: 580 }, { x: 1080, y: 520 }],
    decor: {
      rugs: [
        { x: 70, y: 100, w: 340, h: 180, fill: "rgba(50,70,140,0.24)", stroke: "rgba(130,160,235,0.24)" },
        { x: 60, y: 600, w: 350, h: 140, fill: "rgba(45,65,125,0.22)", stroke: "rgba(120,150,225,0.22)" },
        { x: 560, y: 80, w: 280, h: 540, fill: "rgba(55,70,140,0.20)", stroke: "rgba(140,160,240,0.22)" },
        { x: 960, y: 80, w: 340, h: 150, fill: "rgba(50,70,140,0.22)", stroke: "rgba(130,160,235,0.22)" },
        { x: 960, y: 300, w: 360, h: 310, fill: "rgba(45,65,125,0.20)", stroke: "rgba(120,150,225,0.20)" },
        { x: 560, y: 760, w: 300, h: 180, fill: "rgba(55,70,140,0.20)", stroke: "rgba(140,160,240,0.20)" },
      ],
      torches: [
        { x: 360, y: 14 }, { x: 1040, y: 14 }, { x: 360, y: 986 }, { x: 1040, y: 986 },
        { x: 14, y: 300 }, { x: 14, y: 700 }, { x: 1386, y: 300 }, { x: 1386, y: 800 },
        { x: 660, y: 412 }, { x: 1120, y: 412 }, { x: 640, y: 652 }, { x: 1120, y: 652 },
      ],
      beams: [
        { x1: 300, x2: 520, x3: 760, x4: 420 },
        { x1: 820, x2: 1000, x3: 1200, x4: 900 },
      ],
    },
  },
  laboratoire: {
    id: "laboratoire", name: "Laboratoire Alchimique", w: 1600, h: 900, wall: 26,
    theme: {
      bgTop: "#07140f", bgBottom: "#152a1e", bgGlow: "rgba(110,230,140,0.14)",
      floorA: "#112019", floorB: "#182c22",
      wall: "#22362a", wallEdge: "rgba(160,230,170,0.34)", wallTrim: "rgba(220,255,215,0.12)",
      wallInner: "rgba(60,95,70,0.50)", wallOutline: "rgba(40,65,48,0.9)",
      fog: ["#58c07a", "#c0a04a"], vignette: "rgba(0,8,4,0.58)",
      bgImage: "assets/backgrounds/laboratoire.svg",
    },
    obstacles: [
      // Murs asymétriques : aile ouest, trois salles centrales, aile est reliée par portes
      { x: 420, y: 26, w: 24, h: 134, type: "wall" },   // 26→160
      { x: 420, y: 240, w: 24, h: 220, type: "wall" },  // 240→460 (porte 160→240)
      { x: 420, y: 484, w: 24, h: 56, type: "wall" },   // 484→540
      { x: 420, y: 620, w: 24, h: 100, type: "wall" },  // 620→720 (porte 540→620)
      { x: 420, y: 800, w: 24, h: 74, type: "wall" },   // 800→874 (porte 720→800)
      { x: 26, y: 460, w: 194, h: 24, type: "wall" },   // 26→220
      { x: 300, y: 460, w: 144, h: 24, type: "wall" },  // 300→444 (porte 220→300)
      { x: 444, y: 300, w: 176, h: 24, type: "wall" },  // 444→620
      { x: 700, y: 300, w: 144, h: 24, type: "wall" },  // 700→844 (porte 620→700)
      { x: 444, y: 640, w: 56, h: 24, type: "wall" },   // 444→500
      { x: 580, y: 640, w: 264, h: 24, type: "wall" },  // 580→844 (porte 500→580)
      { x: 820, y: 26, w: 24, h: 84, type: "wall" },    // 26→110
      { x: 820, y: 190, w: 24, h: 370, type: "wall" },  // 190→560 (porte 110→190)
      { x: 820, y: 640, w: 24, h: 234, type: "wall" },  // 640→874 (porte 560→640)
      { x: 844, y: 430, w: 176, h: 24, type: "wall" },  // 844→1020
      { x: 1100, y: 430, w: 120, h: 24, type: "wall" }, // 1100→1220 (porte 1020→1100)
      { x: 1220, y: 26, w: 24, h: 114, type: "wall" },  // 26→140
      { x: 1220, y: 220, w: 24, h: 460, type: "wall" }, // 220→680 (porte 140→220)
      { x: 1220, y: 760, w: 24, h: 114, type: "wall" }, // 760→874 (porte 680→760)
      { x: 1244, y: 340, w: 136, h: 24, type: "wall" }, // 1244→1380
      { x: 1460, y: 340, w: 114, h: 24, type: "wall" }, // 1460→1574 (porte 1380→1460)
      { x: 1244, y: 620, w: 36, h: 24, type: "wall" },  // 1244→1280
      { x: 1360, y: 620, w: 214, h: 24, type: "wall" }, // 1360→1574 (porte 1280→1360)
      // Aile nord-ouest
      { x: 55, y: 26, w: 180, h: 32, type: "shelf" },
      { x: 90, y: 130, w: 140, h: 52, type: "table" },
      { x: 340, y: 130, w: 42, h: 42, type: "pillar" },
      { x: 90, y: 320, w: 48, h: 48, type: "crate" },
      { x: 250, y: 300, w: 120, h: 46, type: "table" },
      { x: 320, y: 390, w: 42, h: 42, type: "statue" },
      // Aile sud-ouest
      { x: 90, y: 810, w: 150, h: 48, type: "fireplace" },
      { x: 240, y: 560, w: 140, h: 48, type: "sofa" },
      { x: 90, y: 620, w: 120, h: 46, type: "table" },
      { x: 330, y: 720, w: 46, h: 46, type: "crate" },
      { x: 100, y: 740, w: 40, h: 40, type: "pillar" },
      // Salle centrale nord
      { x: 650, y: 40, w: 42, h: 42, type: "statue" },
      { x: 520, y: 120, w: 40, h: 40, type: "pillar" },
      { x: 760, y: 120, w: 40, h: 40, type: "pillar" },
      { x: 560, y: 210, w: 130, h: 44, type: "table" },
      { x: 470, y: 50, w: 32, h: 90, type: "shelf" },
      // Salle centrale milieu
      { x: 620, y: 380, w: 130, h: 46, type: "table" },
      { x: 470, y: 360, w: 44, h: 44, type: "crate" },
      { x: 760, y: 500, w: 40, h: 40, type: "pillar" },
      { x: 740, y: 560, w: 32, h: 70, type: "shelf" },
      { x: 560, y: 540, w: 40, h: 40, type: "statue" },
      // Salle centrale sud
      { x: 520, y: 760, w: 46, h: 46, type: "crate" },
      { x: 620, y: 730, w: 120, h: 46, type: "table" },
      { x: 760, y: 800, w: 40, h: 40, type: "pillar" },
      { x: 480, y: 680, w: 38, h: 38, type: "statue" },
      // Aile milieu-haut
      { x: 880, y: 40, w: 160, h: 32, type: "shelf" },
      { x: 1000, y: 120, w: 140, h: 50, type: "table" },
      { x: 900, y: 220, w: 42, h: 42, type: "pillar" },
      { x: 1120, y: 260, w: 46, h: 46, type: "crate" },
      { x: 980, y: 330, w: 40, h: 40, type: "statue" },
      // Aile milieu-bas
      { x: 1020, y: 810, w: 150, h: 48, type: "fireplace" },
      { x: 880, y: 520, w: 140, h: 48, type: "sofa" },
      { x: 1040, y: 560, w: 120, h: 48, type: "table" },
      { x: 860, y: 700, w: 44, h: 44, type: "crate" },
      { x: 1140, y: 700, w: 40, h: 40, type: "pillar" },
      // Salle nord-est
      { x: 1300, y: 26, w: 170, h: 32, type: "shelf" },
      { x: 1320, y: 110, w: 140, h: 50, type: "table" },
      { x: 1480, y: 220, w: 44, h: 44, type: "crate" },
      { x: 1280, y: 280, w: 40, h: 40, type: "pillar" },
      // Salle est centrale
      { x: 1290, y: 420, w: 140, h: 48, type: "sofa" },
      { x: 1460, y: 480, w: 100, h: 44, type: "table" },
      { x: 1280, y: 540, w: 44, h: 44, type: "crate" },
      { x: 1470, y: 400, w: 38, h: 38, type: "pillar" },
      // Salle sud-est
      { x: 1300, y: 810, w: 150, h: 48, type: "fireplace" },
      { x: 1340, y: 700, w: 120, h: 46, type: "table" },
      { x: 1500, y: 730, w: 44, h: 44, type: "crate" },
      { x: 1270, y: 720, w: 40, h: 40, type: "pillar" },
    ],
    spawns: {
      ghost: { x: 650, y: 500 },
      trackers: [{ x: 220, y: 220 }, { x: 650, y: 120 }, { x: 1520, y: 160 }, { x: 650, y: 840 }],
      ring: { rx: 340, ry: 230 },
    },
    portals: [{ x: 560, y: 450 }, { x: 1180, y: 500 }],
    lamps: [{ x: 650, y: 490 }, { x: 1000, y: 740 }],
    decor: {
      rugs: [
        { x: 70, y: 100, w: 310, h: 300, fill: "rgba(50,110,70,0.22)", stroke: "rgba(120,220,150,0.22)" },
        { x: 480, y: 80, w: 300, h: 180, fill: "rgba(45,100,75,0.20)", stroke: "rgba(110,205,150,0.20)" },
        { x: 480, y: 360, w: 300, h: 250, fill: "rgba(45,100,75,0.20)", stroke: "rgba(110,205,150,0.20)" },
        { x: 870, y: 470, w: 300, h: 280, fill: "rgba(50,110,70,0.20)", stroke: "rgba(120,220,150,0.20)" },
        { x: 1270, y: 380, w: 260, h: 200, fill: "rgba(45,100,75,0.20)", stroke: "rgba(110,205,150,0.20)" },
      ],
      torches: [
        { x: 400, y: 13 }, { x: 1200, y: 13 }, { x: 400, y: 887 }, { x: 1200, y: 887 },
        { x: 13, y: 300 }, { x: 13, y: 760 }, { x: 1587, y: 300 }, { x: 1587, y: 780 },
        { x: 600, y: 312 }, { x: 1060, y: 442 }, { x: 950, y: 652 },
      ],
      beams: [
        { x1: 500, x2: 680, x3: 900, x4: 600 },
        { x1: 940, x2: 1100, x3: 1280, x4: 1020 },
      ],
    },
  },
  neige: {
    id: "neige", name: "Manoir de Glace", w: 1600, h: 950, wall: 28,
    slippery: true,
    theme: {
      bgTop: "#081626", bgBottom: "#2a4664", bgGlow: "rgba(160,215,255,0.18)",
      floorA: "#1b3247", floorB: "#25465f",
      wall: "#36546c", wallEdge: "rgba(190,235,255,0.4)", wallTrim: "rgba(230,248,255,0.14)",
      wallInner: "rgba(80,125,155,0.5)", wallOutline: "rgba(40,70,95,0.9)",
      fog: ["#8fd0ff", "#5f8fc0"], vignette: "rgba(0,6,16,0.60)",
      bgImage: "assets/backgrounds/neige.svg",
    },
    obstacles: [
      // Murs asymétriques : trois pièces à gauche, grand hall glacé, trois pièces à droite
      { x: 480, y: 28, w: 24, h: 92, type: "wall" },   // 28→120
      { x: 480, y: 200, w: 24, h: 250, type: "wall" }, // 200→450 (porte 120→200)
      { x: 480, y: 530, w: 24, h: 120, type: "wall" }, // 530→650 (porte 450→530)
      { x: 480, y: 730, w: 24, h: 192, type: "wall" }, // 730→922 (porte 650→730)
      { x: 28, y: 360, w: 152, h: 24, type: "wall" },  // 28→180
      { x: 260, y: 360, w: 244, h: 24, type: "wall" }, // 260→504 (porte 180→260)
      { x: 28, y: 620, w: 312, h: 24, type: "wall" },  // 28→340
      { x: 420, y: 620, w: 84, h: 24, type: "wall" },  // 420→504 (porte 340→420)
      { x: 1120, y: 28, w: 24, h: 112, type: "wall" }, // 28→140
      { x: 1120, y: 220, w: 24, h: 200, type: "wall" },// 220→420 (porte 140→220)
      { x: 1120, y: 500, w: 24, h: 160, type: "wall" },// 500→660 (porte 420→500)
      { x: 1120, y: 730, w: 24, h: 192, type: "wall" },// 730→922 (porte 660→730)
      { x: 1144, y: 320, w: 196, h: 24, type: "wall" },// 1144→1340
      { x: 1420, y: 320, w: 152, h: 24, type: "wall" },// 1420→1572 (porte 1340→1420)
      { x: 1144, y: 600, w: 56, h: 24, type: "wall" }, // 1144→1200
      { x: 1280, y: 600, w: 292, h: 24, type: "wall" },// 1280→1572 (porte 1200→1280)
      { x: 504, y: 760, w: 256, h: 24, type: "wall" }, // 504→760
      { x: 840, y: 760, w: 280, h: 24, type: "wall" }, // 840→1120 (porte 760→840)
      // Pièce nord-ouest
      { x: 55, y: 28, w: 170, h: 32, type: "shelf" },
      { x: 90, y: 160, w: 130, h: 52, type: "table" },
      { x: 360, y: 90, w: 46, h: 46, type: "crate" },
      { x: 390, y: 250, w: 42, h: 42, type: "pillar" },
      // Pièce ouest centrale
      { x: 100, y: 430, w: 140, h: 48, type: "sofa" },
      { x: 300, y: 460, w: 120, h: 48, type: "table" },
      { x: 120, y: 550, w: 46, h: 46, type: "crate" },
      { x: 400, y: 540, w: 40, h: 40, type: "pillar" },
      // Pièce sud-ouest
      { x: 100, y: 850, w: 150, h: 50, type: "fireplace" },
      { x: 300, y: 690, w: 130, h: 48, type: "table" },
      { x: 420, y: 820, w: 46, h: 46, type: "crate" },
      { x: 90, y: 710, w: 40, h: 40, type: "pillar" },
      // Grand hall glacé
      { x: 800, y: 40, w: 42, h: 42, type: "statue" },
      { x: 600, y: 110, w: 40, h: 40, type: "pillar" },
      { x: 1000, y: 110, w: 40, h: 40, type: "pillar" },
      { x: 740, y: 260, w: 150, h: 46, type: "table" },
      { x: 560, y: 480, w: 48, h: 48, type: "crate" },
      { x: 1040, y: 300, w: 32, h: 110, type: "shelf" },
      { x: 900, y: 620, w: 42, h: 42, type: "statue" },
      // Pièce sud centrale
      { x: 580, y: 830, w: 46, h: 46, type: "crate" },
      { x: 1020, y: 830, w: 40, h: 40, type: "pillar" },
      { x: 840, y: 860, w: 130, h: 46, type: "table" },
      // Pièce nord-est
      { x: 1240, y: 28, w: 180, h: 32, type: "shelf" },
      { x: 1320, y: 130, w: 140, h: 50, type: "table" },
      { x: 1520, y: 230, w: 44, h: 44, type: "crate" },
      { x: 1200, y: 200, w: 40, h: 40, type: "pillar" },
      // Pièce est centrale
      { x: 1180, y: 380, w: 140, h: 48, type: "sofa" },
      { x: 1420, y: 400, w: 120, h: 48, type: "table" },
      { x: 1440, y: 540, w: 46, h: 46, type: "crate" },
      { x: 1220, y: 520, w: 40, h: 40, type: "pillar" },
      // Pièce sud-est
      { x: 1320, y: 850, w: 150, h: 48, type: "fireplace" },
      { x: 1200, y: 690, w: 130, h: 48, type: "table" },
      { x: 1500, y: 700, w: 44, h: 44, type: "crate" },
      { x: 1480, y: 820, w: 40, h: 40, type: "pillar" },
    ],
    spawns: {
      ghost: { x: 820, y: 560 },
      trackers: [{ x: 260, y: 180 }, { x: 820, y: 180 }, { x: 1500, y: 110 }, { x: 720, y: 850 }],
      ring: { rx: 350, ry: 240 },
    },
    portals: [{ x: 700, y: 560 }, { x: 1420, y: 780 }],
    lamps: [{ x: 700, y: 420 }, { x: 1320, y: 500 }],
    decor: {
      rugs: [
        { x: 70, y: 100, w: 330, h: 200, fill: "rgba(120,180,225,0.20)", stroke: "rgba(190,230,255,0.22)" },
        { x: 540, y: 340, w: 520, h: 320, fill: "rgba(130,195,240,0.18)", stroke: "rgba(200,235,255,0.20)" },
        { x: 1190, y: 80, w: 300, h: 170, fill: "rgba(120,180,225,0.18)", stroke: "rgba(190,230,255,0.20)" },
        { x: 1190, y: 400, w: 320, h: 160, fill: "rgba(120,180,225,0.18)", stroke: "rgba(190,230,255,0.20)" },
        { x: 1190, y: 680, w: 320, h: 190, fill: "rgba(120,180,225,0.18)", stroke: "rgba(190,230,255,0.20)" },
      ],
      torches: [
        { x: 440, y: 14 }, { x: 1180, y: 14 }, { x: 440, y: 936 }, { x: 1180, y: 936 },
        { x: 14, y: 300 }, { x: 14, y: 780 }, { x: 1586, y: 300 }, { x: 1586, y: 780 },
        { x: 900, y: 372 }, { x: 1360, y: 612 }, { x: 900, y: 772 },
      ],
      beams: [
        { x1: 560, x2: 740, x3: 960, x4: 660 },
        { x1: 1020, x2: 1180, x3: 1360, x4: 1100 },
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
  // Carte modifiable dans le menu, le salon ou à la fin de partie (pas en pleine partie).
  if (phase !== "menu" && phase !== "room" && phase !== "over") return false;
  // En salon ou en fin de partie, seul l'hôte peut changer de carte (un invité ne doit pas désynchroniser la salle).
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
// Les Traqueurs n'ont pas de nom de personnage : seule la couleur les distingue,
// et leur identité affichée est uniquement le pseudo choisi par le joueur.
const CHAR_ORDER = ["green", "red", "purple", "yellow"];
const CHARACTERS = {
  green:  { color: "#2fae5b" },
  red:    { color: "#e03131" },
  purple: { color: "#b06cff" },
  yellow: { color: "#ffd45e" },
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
let startCountdown = 0;          // > 0 : manche en compte à rebours (jeu gelé), synchronisé par l'hôte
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

// Lampadaires : état allumé/éteint (allumés ~la moitié du temps, aléatoire ; synchronisé par l'hôte)
let lampLit = [];                // booléens indexés comme ACTIVE_MAP.lamps
let lampTimers = [];             // hôte : temps restant avant le prochain basculement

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
const countdownOverlay = $("countdownOverlay"), countdownRole = $("countdownRole"),
      countdownNum = $("countdownNum"), countdownHint = $("countdownHint");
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
/* Pousse un cercle (pos.x, pos.y, rayon) hors des obstacles et des murs.
   ignoreWalls = true : le Fantôme traverse les murs intérieurs (type "wall")
   mais reste bloqué par les meubles et les bords du manoir. */
function resolveObstacles(pos, radius = PLAYER_RADIUS, ignoreWalls = false) {
  pos.x = clamp(pos.x, WALL + radius, WORLD_W - WALL - radius);
  pos.y = clamp(pos.y, WALL + radius, WORLD_H - WALL - radius);
  for (let iter = 0; iter < 3; iter++) {
    let hit = false;
    for (const o of OBSTACLES) {
      if (ignoreWalls && o.type === "wall") continue;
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
const sfxFake = () => playSfx("fakePickup");
