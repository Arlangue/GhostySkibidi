/* ============================================================
   CONFIG — constantes, état partagé, utilitaires, audio
   ============================================================ */
"use strict";

/* ---------------- Constantes ---------------- */
const WORLD_W = 960, WORLD_H = 600, WALL = 26;
const MOVE_SPEED = 200;
const MATCH_TIME = 300;          // 5 minutes
const GHOST_HP = 100;
const TRACKER_DPS = 14;          // dégâts/seconde quand la lumière touche
const FLASH_RANGE = 250, CONE_HALF = 0.5;
const REVIVE_RANGE = 90, REVIVE_TIME = 1.6;
const BATTERY_MAX = 100, BATTERY_DRAIN = 20, BATTERY_RECHARGE = 14;
const DASH_TIME = 0.25, DASH_CD = 2.0, DASH_MULT = 3.2;
const VORTEX_CHARGE = 1.3, VORTEX_CD = 4.0, VORTEX_RADIUS = 190, VORTEX_MIN = 0.3;
const SIDESTEP_TIME = 0.18, SIDESTEP_CD = 1.3, SIDESTEP_MULT = 2.6;
const REVEAL_TIME = 0.7;         // le fantôme reste visible après avoir été éclairé
const NETWORK_MS = 33;
const MAX_TRACKERS = 4;
const PROX_MAX = 700;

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
let ghostId = null;              // id du joueur Fantôme (hôte)
let ghostName = "";
let ghostHealth = GHOST_HP, ghostMaxHealth = GHOST_HP;
let timeLeft = MATCH_TIME;
let revealedT = 0;
// état du fantôme vu par les Traqueurs (reçu via le réseau)
let ghostVisible = false, ghostX = 0, ghostY = 0, ghostDashing = false, ghostCharging = false;
let ghostRX = 0, ghostRY = 0, ghostWob = 0;
let winnerKind = null, overReason = "";

const vortexRings = [];          // {x,y,r,maxR,life}
const popups = [];               // {x,y,text,life,color}

let running = false, lastNet = 0, lastTime = 0, muted = false, listTimer = 0;
const mouse = { x: WORLD_W / 2, y: WORLD_H / 2, down: false, rightDown: false };
const pressed = new Set();       // e.code + e.key (minuscule) → QWERTY & AZERTY
let wantDash = false, wantSidestep = false;
let scale = 1, offX = 0, offY = 0;

/* ---------------- DOM ---------------- */
const $ = (id) => document.getElementById(id);
const lobby = $("lobby"), game = $("game");
const canvas = $("canvas"), ctx = canvas.getContext("2d");
const nameInput = $("nameInput"), codeInput = $("codeInput");
const createBtn = $("createBtn"), joinBtn = $("joinBtn");
const lobbyStatus = $("lobbyStatus");
const roleBadge = $("roleBadge"), timerVal = $("timerVal");
const ghostHpWrap = $("ghostHpWrap"), ghpFill = $("ghpFill"), ghpVal = $("ghpVal");
const trackersWrap = $("trackersWrap"), trackersVal = $("trackersVal");
const roomCodeVal = $("roomCodeVal"), muteBtn = $("muteBtn"), leaveBtn = $("leaveBtn");
const proximityWrap = $("proximityWrap"), proxFill = $("proxFill"), chargeWarn = $("chargeWarn");
const waitOverlay = $("waitOverlay"), waitTitle = $("waitTitle"), waitMsg = $("waitMsg"),
      waitPlayers = $("waitPlayers"), startBtn = $("startBtn");
const overOverlay = $("overOverlay"), overTitle = $("overTitle"), overMsg = $("overMsg"),
      rematchBtn = $("rematchBtn"), menuBtn = $("menuBtn");
const playerList = $("playerList");
const batteryWrap = $("batteryWrap"), batteryFill = $("batteryFill");
const vortexWrap = $("vortexWrap"), vortexFill = $("vortexFill");
const dashWrap = $("dashWrap"), dashFill = $("dashFill");
const controlsBody = $("controlsBody");
const toast = $("toast");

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

/* ---------------- Audio (WebAudio, léger) ---------------- */
let AC = null;
function audio() {
  if (!AC) { try { AC = new (window.AudioContext || window.webkitAudioContext)(); } catch (e) { AC = null; } }
  if (AC && AC.state === "suspended") AC.resume();
  return AC;
}
function beep(freq, dur, type = "sine", gain = 0.12, slideTo = null) {
  if (muted) return;
  const ac = audio(); if (!ac) return;
  try {
    const o = ac.createOscillator(), g = ac.createGain();
    o.type = type; o.frequency.value = freq;
    if (slideTo) o.frequency.exponentialRampToValueAtTime(slideTo, ac.currentTime + dur);
    g.gain.value = gain;
    g.gain.exponentialRampToValueAtTime(0.0001, ac.currentTime + dur);
    o.connect(g); g.connect(ac.destination);
    o.start(); o.stop(ac.currentTime + dur);
  } catch (e) {}
}
const sfxJoin = () => beep(440, 0.12, "sine", 0.1, 660);
const sfxDash = () => beep(300, 0.1, "square", 0.07, 520);
const sfxVortex = () => { beep(700, 0.35, "sawtooth", 0.12, 120); beep(200, 0.4, "triangle", 0.08, 60); };
const sfxFaint = () => beep(400, 0.3, "sawtooth", 0.1, 90);
const sfxRevive = () => beep(300, 0.25, "sine", 0.1, 700);
const sfxWin = () => { beep(520, 0.15, "triangle", 0.12, 780); setTimeout(() => beep(780, 0.25, "triangle", 0.12, 1040), 140); };
const sfxLose = () => { beep(300, 0.2, "sawtooth", 0.1, 150); setTimeout(() => beep(150, 0.3, "sawtooth", 0.1, 70), 160); };