/* ============================================================
   AUDIO — bande-son procédurale originale + sound design (WebAudio)
   Aucun fichier externe, aucun CDN. Tout est synthétisé.

   API publique : window.GMAudio
     GMAudio.unlock()                 // à appeler sur un geste utilisateur (fait aussi auto)
     GMAudio.setMusicState(state)     // { phase, role, proximity, hp, timeLeft, winner, intensity, finale }
     GMAudio.updateTension({...})     // alias partiel de setMusicState
     GMAudio.playSfx(name, opts)      // effets ponctuels (alias tolérants)
     GMAudio.setMuted(bool) / toggleMute() / isMuted()
     GMAudio.setVolume(v) / getVolume() // volume général 0..1 (persisté)
     GMAudio.setVortexCharge(level)   // 0..1 : tonalité de charge continue
     GMAudio.stopAll()
     GMAudio.syncGame()               // lit l'état global du jeu (appelé par la boucle + timer)
     GMAudio.getState()               // debug / tests
   ============================================================ */
(function () {
  "use strict";

  const LOOKAHEAD = 0.14;
  const TICK_MS = 30;
  const MASTER_LEVEL = 0.88;
  const MIN_GAIN = 0.0001;            // plancher (0 absolu interdit pour les rampes exponentielles)
  const STORAGE_KEY_VOL = "gm_audio_vol_v1";
  const STORAGE_KEY_MUTED = "gm_audio_muted_v1";

  let ctx = null, master = null, comp = null, mixBus = null, musicBus = null, sfxBus = null;
  let reverb = null, reverbGain = null, noiseBuf = null, heartBus = null, sfxWet = null;
  let tickId = null, syncId = null;
  let muteState = false, hiddenSuspended = false;
  let volume = 1;                     // volume général 0..1 (indépendant du mute)
  let modeKey = "stopped";
  // Ambiance de carte : ambKey = id de carte résolu (ou "none"), ambCur = profil (ou null).
  // ambAppliedKey = dernière ambiance réellement appliquée à la piste active (pour le fondu croisé).
  let ambKey = "none", ambCur = null, ambAppliedKey = "none";
  let ambCachedMap = null, ambCachedTheme = null;
  let nextHeart = 0;
  let finaleRamp = 0, finaleEntered = 0, wasFinale = false;

  const active = new Map();
  let activeList = [];
  const zombies = new Set();
  const timers = new Set();
  let sfxLast = {};
  let stingerLast = { kind: null, at: 0 };
  let chargeTone = null;

  const state = { phase: "menu", role: null, winner: null, proximity: 0, hp: 1, timeLeft: 300, intensity: 0, finale: false };
  const layers = { tension: 0, pulse: 0, perc: 0, diss: 0, heart: 0, heartRate: 1.4 };
  const prev = { phase: null, role: null, shining: false, hp: 1, revealedT: 0, vis: false };

  /* ---------------- Utilitaires ---------------- */
  function clamp(v, a, b) { return Math.max(a, Math.min(b, v)); }
  function num(v, d) { return typeof v === "number" && isFinite(v) ? v : d; }
  function mtof(m) { return 440 * Math.pow(2, (m - 69) / 12); }
  function sstep(a, b, x) { const t = clamp((x - a) / (b - a), 0, 1); return t * t * (3 - 2 * t); }
  function nowT() { return ctx ? ctx.currentTime : 0; }
  function perfNow() { return typeof performance !== "undefined" ? performance.now() : Date.now(); }
  function teardown(nodes) { for (let i = 0; i < nodes.length; i++) { try { nodes[i].disconnect(); } catch (e) {} } }
  function later(fn, ms) {
    const id = setTimeout(() => { timers.delete(id); try { fn(); } catch (e) {} }, ms);
    timers.add(id); return id;
  }
  function panOut(g, dest, pan, nodes) {
    if (pan && ctx.createStereoPanner) {
      const p = ctx.createStereoPanner(); p.pan.value = clamp(pan, -1, 1);
      g.connect(p); p.connect(dest); nodes.push(p);
    } else g.connect(dest);
  }

  /* ---------------- Enveloppes ---------------- */
  function envAdsr(param, t, peak, o) {
    const a = Math.max(0.002, o.a == null ? 0.01 : o.a);
    const d = Math.max(0.001, o.d == null ? 0.1 : o.d);
    const s = o.s == null ? 0.7 : o.s;
    const r = Math.max(0.01, o.r == null ? 0.2 : o.r);
    const hold = Math.max(t + a + 0.001, o.hold == null ? t + a + d + 0.05 : o.hold);
    const sl = Math.max(0.0001, peak * s);
    param.setValueAtTime(0.0001, t);
    param.linearRampToValueAtTime(peak, t + a);
    if (t + a + d <= hold) {
      param.linearRampToValueAtTime(sl, t + a + d);
      param.setValueAtTime(sl, hold);
    } else {
      const frac = Math.min(1, Math.max(0, (hold - (t + a)) / d));
      param.linearRampToValueAtTime(Math.max(0.0001, peak * (1 - (1 - s) * frac)), hold);
    }
    param.exponentialRampToValueAtTime(0.0001, hold + r);
    return hold + r;
  }

  /* ---------------- Voix synthétiques ---------------- */
  function vPluck(dest, t, freq, o) {
    o = o || {};
    const dur = Math.max(0.03, o.dur == null ? 0.35 : o.dur);
    const peak = o.gain == null ? 0.1 : o.gain;
    const attack = Math.min(dur * 0.5, o.attack == null ? 0.006 : o.attack);
    const end = t + dur;
    const g = ctx.createGain();
    const f = ctx.createBiquadFilter();
    f.type = "lowpass"; f.Q.value = o.q == null ? 0.8 : o.q;
    const c0 = Math.max(80, o.cutoff == null ? 1400 : o.cutoff);
    const c1 = Math.max(c0, o.cutoffPeak == null ? c0 * 2 : o.cutoffPeak);
    f.frequency.setValueAtTime(Math.min(9500, c1), t);
    f.frequency.exponentialRampToValueAtTime(Math.min(9500, c0), t + Math.max(0.01, dur * 0.85));
    g.gain.setValueAtTime(0.0001, t);
    g.gain.linearRampToValueAtTime(peak, t + attack);
    g.gain.exponentialRampToValueAtTime(0.0001, end);
    f.connect(g);
    const nodes = [g, f];
    panOut(g, dest, o.pan, nodes);
    let first = null;
    const addOsc = (type, det, lvl) => {
      const osc = ctx.createOscillator(); osc.type = type;
      osc.frequency.setValueAtTime(Math.max(20, freq), t);
      if (det) osc.detune.setValueAtTime(det, t);
      let tail = osc;
      if (lvl !== 1) { const og = ctx.createGain(); og.gain.value = lvl; osc.connect(og); tail = og; nodes.push(og); }
      tail.connect(f);
      osc.start(t); osc.stop(end + 0.03); nodes.push(osc);
      if (!first) first = osc;
    };
    addOsc(o.type || "sawtooth", o.detune || 0, 1);
    if (o.type2 !== null) addOsc(o.type2 || "triangle", (o.detune || 0) + (o.spread || 0), o.type2Gain == null ? 0.55 : o.type2Gain);
    if (first) first.onended = () => teardown(nodes);
    return g;
  }

  function vPad(dest, t, notes, dur, o) {
    o = o || {};
    const peak = o.gain == null ? 0.03 : o.gain;
    const release = o.release == null ? 1.4 : o.release;
    const hold = t + Math.max(0.05, dur);
    const end = hold + release;
    const attack = Math.min(o.attack == null ? 0.7 : o.attack, Math.max(0.02, hold - t));
    const f = ctx.createBiquadFilter(); f.type = "lowpass"; f.Q.value = o.q == null ? 0.5 : o.q;
    const cutoff = o.cutoff == null ? 800 : o.cutoff;
    f.frequency.setValueAtTime(cutoff, t);
    if (o.cutoffEnd) f.frequency.linearRampToValueAtTime(o.cutoffEnd, end);
    const g = ctx.createGain();
    envAdsr(g.gain, t, peak, { a: attack, d: 0.25, s: 0.85, hold: hold, r: release });
    f.connect(g);
    const nodes = [f, g];
    panOut(g, dest, o.pan, nodes);
    const per = o.voices == null ? 1 : o.voices;
    const type = o.type || "sawtooth";
    const dtn = o.detune || 7;
    let first = null;
    for (let n = 0; n < notes.length; n++) {
      const fr = mtof(notes[n]);
      for (let v = 0; v < per; v++) {
        const osc = ctx.createOscillator(); osc.type = type;
        osc.frequency.setValueAtTime(fr, t);
        if (per > 1) osc.detune.setValueAtTime((v === 0 ? -1 : 1) * dtn * (0.55 + 0.25 * v), t);
        else if (o.detune) osc.detune.setValueAtTime(o.detune, t);
        osc.connect(f);
        osc.start(t); osc.stop(end + 0.05); nodes.push(osc);
        if (!first) first = osc;
      }
    }
    if (first) first.onended = () => teardown(nodes);
    return g;
  }

  function vBass(dest, t, freq, dur, o) {
    o = o || {};
    const peak = o.gain == null ? 0.18 : o.gain;
    const attack = o.attack == null ? 0.008 : o.attack;
    const release = o.release == null ? 0.09 : o.release;
    const hold = t + Math.max(0.03, dur);
    const end = hold + release;
    const g = ctx.createGain();
    envAdsr(g.gain, t, peak, { a: attack, d: o.decay == null ? 0.12 : o.decay, s: o.sustain == null ? 0.62 : o.sustain, hold: hold, r: release });
    const nodes = [g];
    panOut(g, dest, o.pan, nodes);
    let f = null;
    if (o.cutoff) {
      f = ctx.createBiquadFilter(); f.type = "lowpass"; f.Q.value = o.q == null ? 0.9 : o.q;
      const cStart = o.cutoffPeak || o.cutoff, cEnd = Math.max(60, o.cutoff);
      f.frequency.setValueAtTime(cStart, t);
      if (cStart !== cEnd) f.frequency.exponentialRampToValueAtTime(cEnd, t + Math.max(0.03, Math.min(dur * 0.8, 0.3)));
      f.connect(g); nodes.push(f);
    }
    const target = f || g;
    let first = null;
    const mk = (type, lvl, det) => {
      const osc = ctx.createOscillator(); osc.type = type;
      osc.frequency.setValueAtTime(Math.max(20, freq), t);
      if (o.glideTo) osc.frequency.exponentialRampToValueAtTime(Math.max(20, o.glideTo), t + Math.max(0.03, dur * 0.9));
      if (det) osc.detune.setValueAtTime(det, t);
      let tail = target;
      if (lvl !== 1) { const og = ctx.createGain(); og.gain.value = lvl; og.connect(target); tail = og; nodes.push(og); }
      osc.connect(tail);
      osc.start(t); osc.stop(end + 0.03); nodes.push(osc);
      if (!first) first = osc;
    };
    mk("sine", 1, 0);
    mk("triangle", o.harm == null ? 0.32 : o.harm, 0);
    if (o.saw) mk("sawtooth", o.saw, o.detune || 0);
    if (first) first.onended = () => teardown(nodes);
    return g;
  }

  function vBell(dest, t, freq, o) {
    o = o || {};
    const dur = Math.max(0.08, o.dur == null ? 1.5 : o.dur);
    const peak = o.gain == null ? 0.08 : o.gain;
    const attack = Math.min(dur * 0.3, o.attack == null ? 0.005 : o.attack);
    const end = t + dur;
    const g = ctx.createGain();
    g.gain.setValueAtTime(0.0001, t);
    g.gain.linearRampToValueAtTime(peak, t + attack);
    g.gain.exponentialRampToValueAtTime(0.0001, end);
    const nodes = [g];
    panOut(g, dest, o.pan, nodes);
    const car = ctx.createOscillator(); car.type = "sine"; car.frequency.setValueAtTime(freq, t);
    const mod = ctx.createOscillator(); mod.type = "sine"; mod.frequency.setValueAtTime(freq * (o.ratio || 3.5), t);
    const mg = ctx.createGain();
    const idx = (o.index == null ? 2.0 : o.index) * freq * 0.7;
    mg.gain.setValueAtTime(idx, t);
    mg.gain.exponentialRampToValueAtTime(Math.max(0.5, idx * 0.02), end);
    mod.connect(mg); mg.connect(car.frequency);
    car.connect(g);
    mod.start(t); mod.stop(end + 0.03); nodes.push(mod, mg);
    if (o.hum) {
      const hum = ctx.createOscillator(); hum.type = "sine"; hum.frequency.setValueAtTime(Math.max(20, freq * 0.5), t);
      const hg = ctx.createGain();
      hg.gain.setValueAtTime(0.0001, t);
      hg.gain.linearRampToValueAtTime(peak * o.hum, t + Math.min(0.08, dur * 0.3));
      hg.gain.exponentialRampToValueAtTime(0.0001, end);
      hum.connect(hg); hg.connect(g);
      hum.start(t); hum.stop(end + 0.03); nodes.push(hum, hg);
    }
    car.start(t); car.stop(end + 0.03); nodes.push(car);
    car.onended = () => teardown(nodes);
    return g;
  }

  function vLead(dest, t, fromFreq, toFreq, dur, o) {
    o = o || {};
    const peak = o.gain == null ? 0.055 : o.gain;
    const release = o.release == null ? 0.7 : o.release;
    const hold = t + Math.max(0.05, dur);
    const end = hold + release;
    const attack = Math.min(o.attack == null ? 0.3 : o.attack, Math.max(0.02, dur * 0.6));
    const f = ctx.createBiquadFilter(); f.type = "lowpass"; f.Q.value = 0.6; f.frequency.value = o.cutoff == null ? 1800 : o.cutoff;
    const g = ctx.createGain();
    envAdsr(g.gain, t, peak, { a: attack, d: 0.3, s: 0.85, hold: hold, r: release });
    f.connect(g);
    const nodes = [f, g];
    panOut(g, dest, o.pan, nodes);
    const glide = t + Math.min(dur, o.glideTime || dur * 0.6);
    const osc = ctx.createOscillator(); osc.type = o.type || "sine";
    osc.frequency.setValueAtTime(Math.max(20, fromFreq), t);
    osc.frequency.exponentialRampToValueAtTime(Math.max(20, toFreq), glide);
    const osc2 = ctx.createOscillator(); osc2.type = "triangle";
    osc2.frequency.setValueAtTime(Math.max(20, fromFreq), t);
    osc2.frequency.exponentialRampToValueAtTime(Math.max(20, toFreq), glide);
    const g2 = ctx.createGain(); g2.gain.value = 0.45;
    osc.connect(f); osc2.connect(g2); g2.connect(f); nodes.push(g2);
    const lfo = ctx.createOscillator(); lfo.type = "sine"; lfo.frequency.value = o.vibRate == null ? 5 : o.vibRate;
    const lg = ctx.createGain(); lg.gain.value = o.vib == null ? 12 : o.vib;
    lfo.connect(lg); lg.connect(osc.detune); lg.connect(osc2.detune);
    osc.start(t); osc2.start(t); lfo.start(t);
    osc.stop(end + 0.04); osc2.stop(end + 0.04); lfo.stop(end + 0.04);
    nodes.push(osc, osc2, lfo, lg);
    osc.onended = () => teardown(nodes);
    return g;
  }

  function vBlip(dest, t, f0, f1, dur, o) {
    o = o || {};
    const peak = o.gain == null ? 0.1 : o.gain;
    const attack = Math.min(dur * 0.6, o.attack == null ? 0.004 : o.attack);
    const g = ctx.createGain();
    g.gain.setValueAtTime(0.0001, t);
    g.gain.linearRampToValueAtTime(peak, t + attack);
    g.gain.exponentialRampToValueAtTime(0.0001, t + dur);
    const nodes = [g];
    panOut(g, dest, o.pan, nodes);
    const types = o.types || [o.type || "sine"];
    let first = null;
    for (let i = 0; i < types.length; i++) {
      const mul = Array.isArray(o.mul) ? o.mul[i] : 1;
      const osc = ctx.createOscillator(); osc.type = types[i];
      osc.frequency.setValueAtTime(Math.max(20, f0 * mul), t);
      if (f1 !== f0) osc.frequency.exponentialRampToValueAtTime(Math.max(20, f1 * mul), t + dur);
      const lvl = Array.isArray(o.mix) ? o.mix[i] : 1;
      let tail = osc;
      if (lvl !== 1) { const og = ctx.createGain(); og.gain.value = lvl; osc.connect(og); tail = og; nodes.push(og); }
      tail.connect(g);
      osc.start(t); osc.stop(t + dur + 0.03); nodes.push(osc);
      if (!first) first = osc;
    }
    if (first) first.onended = () => teardown(nodes);
    return g;
  }

  function vNoise(dest, t, dur, o) {
    o = o || {};
    const peak = o.gain == null ? 0.1 : o.gain;
    const src = ctx.createBufferSource(); src.buffer = noiseBuf; src.loop = true;
    const offset = (Math.abs(Math.sin(t * 12.9898)) * 1.4) % 1.5;
    const f = ctx.createBiquadFilter(); f.type = o.type || "bandpass";
    const f0 = Math.max(40, o.f0 || 1000), f1 = Math.max(40, o.f1 || f0);
    f.frequency.setValueAtTime(f0, t);
    if (f1 !== f0) f.frequency.exponentialRampToValueAtTime(f1, t + dur * (o.freqDur || 1));
    f.Q.value = o.q == null ? 1 : o.q;
    const g = ctx.createGain();
    const attack = Math.min(dur * 0.5, o.attack == null ? 0.005 : o.attack);
    const peakAt = t + attack;
    g.gain.setValueAtTime(0.0001, t);
    g.gain.linearRampToValueAtTime(peak, peakAt);
    if (o.hold) { const he = Math.min(t + dur - 0.02, peakAt + o.hold); if (he > peakAt) g.gain.setValueAtTime(peak, he); }
    g.gain.exponentialRampToValueAtTime(0.0001, t + dur);
    src.connect(f); f.connect(g);
    const nodes = [src, f, g];
    panOut(g, dest, o.pan, nodes);
    src.start(t, offset); src.stop(t + dur + 0.03);
    src.onended = () => teardown(nodes);
    return g;
  }

  function vDrum(dest, t, f0, f1, dur, o) {
    o = o || {};
    const peak = o.gain == null ? 0.3 : o.gain;
    const attack = Math.min(dur * 0.4, o.attack == null ? 0.004 : o.attack);
    const g = ctx.createGain();
    g.gain.setValueAtTime(0.0001, t);
    g.gain.linearRampToValueAtTime(peak, t + attack);
    g.gain.exponentialRampToValueAtTime(0.0001, t + dur);
    g.connect(dest);
    const nodes = [g];
    let first = null;
    const mk = (type, f, endF, lvl, glide) => {
      const osc = ctx.createOscillator(); osc.type = type;
      osc.frequency.setValueAtTime(Math.max(20, f), t);
      osc.frequency.exponentialRampToValueAtTime(Math.max(18, endF), t + glide);
      let tail = osc;
      if (lvl !== 1) { const og = ctx.createGain(); og.gain.value = lvl; osc.connect(og); tail = og; nodes.push(og); }
      tail.connect(g);
      osc.start(t); osc.stop(t + dur + 0.03); nodes.push(osc);
      if (!first) first = osc;
    };
    mk("sine", f0, f1, 1, o.glide || dur * 0.55);
    mk("triangle", f0 * 2, f1 * 2, 0.2, Math.min(0.06, dur * 0.3));
    if (first) first.onended = () => teardown(nodes);
    return g;
  }
  function vKick(dest, t, o) { o = o || {}; return vDrum(dest, t, o.f0 || 142, o.f1 || 44, o.dur || 0.3, { gain: o.gain == null ? 0.32 : o.gain, attack: 0.004, glide: o.glide || 0.075 }); }
  function vHat(dest, t, gain, dur) { return vNoise(dest, t, dur || 0.04, { type: "bandpass", f0: 3600, q: 0.9, gain: gain, attack: 0.002 }); }
  function vSnare(dest, t, gain) {
    vNoise(dest, t, 0.16, { type: "bandpass", f0: 1900, f1: 1300, q: 0.8, gain: gain * 1.15, attack: 0.003 });
    vDrum(dest, t, 200, 150, 0.1, { gain: gain * 0.55 });
  }

  /* ---------------- Graphe audio ---------------- */
  function makeImpulse(seconds, decay) {
    const rate = ctx.sampleRate, len = Math.floor(rate * seconds);
    const buf = ctx.createBuffer(2, len, rate);
    for (let ch = 0; ch < 2; ch++) {
      const d = buf.getChannelData(ch); let lp = 0;
      for (let i = 0; i < len; i++) {
        const t = i / len, n = Math.random() * 2 - 1;
        lp += (n - lp) * 0.36;
        const fadeIn = i < rate * 0.012 ? i / (rate * 0.012) : 1;
        d[i] = lp * Math.pow(1 - t, decay) * fadeIn * 0.9;
      }
    }
    return buf;
  }
  function makeNoiseBuffer(seconds) {
    const rate = ctx.sampleRate, len = Math.floor(rate * seconds);
    const buf = ctx.createBuffer(1, len, rate); const d = buf.getChannelData(0);
    for (let i = 0; i < len; i++) d[i] = Math.random() * 2 - 1;
    return buf;
  }

  /* ---------------- Volume / mute (état + persistance) ---------------- */
  // Gain cible unique pour master : mute → plancher, sinon MASTER_LEVEL × volume (plancher si volume 0).
  function targetGain() {
    if (muteState) return MIN_GAIN;
    return Math.max(MIN_GAIN, MASTER_LEVEL * volume);
  }
  function applyMasterGain(rampSec) {
    if (!ctx || !master) return;
    const t = ctx.currentTime;
    try {
      master.gain.cancelScheduledValues(t);
      master.gain.setValueAtTime(Math.max(MIN_GAIN, master.gain.value), t);
      master.gain.linearRampToValueAtTime(targetGain(), t + (rampSec == null ? 0.05 : rampSec));
    } catch (e) {}
  }
  function loadAudioPrefs() {
    try {
      if (typeof localStorage === "undefined") return;
      const sv = localStorage.getItem(STORAGE_KEY_VOL);
      if (sv !== null && sv !== "") {
        const n = parseFloat(sv);
        if (isFinite(n)) volume = clamp(n, 0, 1);
      }
      const sm = localStorage.getItem(STORAGE_KEY_MUTED);
      if (sm === "1" || sm === "true") muteState = true;
      else if (sm === "0" || sm === "false") muteState = false;
    } catch (e) {}
    syncGlobalMuted();
  }
  function saveVolume() {
    try { if (typeof localStorage !== "undefined") localStorage.setItem(STORAGE_KEY_VOL, String(Math.round(volume * 1000) / 1000)); } catch (e) {}
  }
  function saveMuted() {
    try { if (typeof localStorage !== "undefined") localStorage.setItem(STORAGE_KEY_MUTED, muteState ? "1" : "0"); } catch (e) {}
  }
  function setVolume(v) {
    if (v === null || v === undefined || v === "") return volume;
    const n = Number(v);
    if (!isFinite(n)) return volume;
    volume = clamp(n, 0, 1);
    saveVolume();
    applyMasterGain(0.05);
    return volume;
  }
  function getVolume() { return volume; }

  function buildGraph() {
    const AC = window.AudioContext || window.webkitAudioContext;
    if (!AC) return;
    try { ctx = new AC({ latencyHint: "interactive" }); } catch (e) { ctx = null; return; }
    try { if (typeof muted !== "undefined" && muted) muteState = true; } catch (e) {}
    syncGlobalMuted();

    master = ctx.createGain(); master.gain.value = targetGain();
    comp = ctx.createDynamicsCompressor();
    comp.threshold.value = -12; comp.knee.value = 18; comp.ratio.value = 4.5;
    comp.attack.value = 0.004; comp.release.value = 0.22;
    mixBus = ctx.createGain(); mixBus.gain.value = 1;
    musicBus = ctx.createGain(); musicBus.gain.value = 0.62;
    sfxBus = ctx.createGain(); sfxBus.gain.value = 0.9;

    reverb = ctx.createGain(); reverb.gain.value = 1;
    const conv = ctx.createConvolver(); conv.buffer = makeImpulse(2.2, 2.6);
    const revLp = ctx.createBiquadFilter(); revLp.type = "lowpass"; revLp.frequency.value = 2800;
    reverbGain = ctx.createGain(); reverbGain.gain.value = 0.85;
    reverb.connect(revLp); revLp.connect(conv); conv.connect(reverbGain); reverbGain.connect(mixBus);

    heartBus = ctx.createGain(); heartBus.gain.value = 1; heartBus.connect(musicBus);
    sfxWet = ctx.createGain(); sfxWet.gain.value = 0.11; sfxBus.connect(sfxWet); sfxWet.connect(reverb);

    musicBus.connect(mixBus); sfxBus.connect(mixBus);
    mixBus.connect(comp); comp.connect(master); master.connect(ctx.destination);
    noiseBuf = makeNoiseBuffer(2);
  }

  /* ---------------- Moteur de pistes ---------------- */
  function createLoopTrack(key, cfg) {
    const t0 = nowT();
    const prof = ambCur;                // profil d'ambiance figé sur la piste (suit le fondu croisé)
    const input = ctx.createGain(); input.gain.value = cfg.level == null ? 1 : cfg.level;
    const out = ctx.createGain(); out.gain.setValueAtTime(0.0001, t0);
    input.connect(out); out.connect(musicBus);
    const nodes = [input, out];
    // Envoi réverbération modulé par la carte (borné pour éviter toute surcharge).
    const revAmt = clamp((cfg.rev || 0) * (prof && prof.rev != null ? prof.rev : 1), 0, 0.85);
    if (revAmt > 0.005) { const rv = ctx.createGain(); rv.gain.value = revAmt; out.connect(rv); rv.connect(reverb); nodes.push(rv); }
    // Écho propre à la piste (libéré avec tr.nodes au fondu croisé / stopAll) : couleur "grand volume" par carte.
    if (prof && prof.delay > 0.01) {
      const dl = ctx.createDelay(1.4); dl.delayTime.value = prof.delayTime || 0.34;
      const fb = ctx.createGain(); fb.gain.value = clamp(prof.delayFb == null ? 0.28 : prof.delayFb, 0.05, 0.5);
      const lp = ctx.createBiquadFilter(); lp.type = "lowpass"; lp.frequency.value = prof.delayCut || 1600; lp.Q.value = 0.4;
      const wet = ctx.createGain(); wet.gain.value = clamp(prof.delay, 0, 0.5);
      out.connect(dl); dl.connect(lp); lp.connect(fb); fb.connect(dl); lp.connect(wet); wet.connect(reverb);
      nodes.push(dl, lp, fb, wet);
    }
    const tr = { key: key, bpm: cfg.bpm, subdiv: cfg.subdiv || 4, input: input, out: out, step: 0, nextTime: t0 + 0.08, alive: true, render: cfg.render, nodes: nodes, amb: prof };
    if (cfg.layers) {
      tr.layerNodes = {};
      ["pulse", "perc", "diss"].forEach((n) => {
        const g = ctx.createGain(); g.gain.value = 0.0001; g.connect(input);
        tr.layerNodes[n] = g; nodes.push(g);
      });
    }
    return tr;
  }
  function ensureTrack(key, fadeInSec) {
    const cfg = TRACK_CFG[key]; if (!cfg) return null;
    let tr = active.get(key);
    if (tr && tr.alive) return tr;
    tr = createLoopTrack(key, cfg);
    active.set(key, tr); activeList.push(tr);
    const t = nowT();
    tr.out.gain.setValueAtTime(0.0001, t);
    tr.out.gain.linearRampToValueAtTime(1, t + fadeInSec);
    return tr;
  }
  function fadeOutTrack(tr, sec) {
    if (!tr || !tr.alive) return;
    tr.alive = false;
    active.delete(tr.key);
    const i = activeList.indexOf(tr); if (i >= 0) activeList.splice(i, 1);
    zombies.add(tr);
    const t = nowT(), g = tr.out.gain;
    try {
      g.cancelScheduledValues(t);
      g.setValueAtTime(Math.max(0.0001, g.value), t);
      g.linearRampToValueAtTime(0.0001, t + sec);
    } catch (e) {}
    later(() => { zombies.delete(tr); teardown(tr.nodes); }, (sec + 0.45) * 1000);
  }
  function stopLoopTracks(keepKey, fade) {
    const list = activeList.slice();
    for (let i = 0; i < list.length; i++) if (list[i].key !== keepKey) fadeOutTrack(list[i], fade);
  }

  /* ---------------- Grille / couches adaptatives ---------------- */
  function recomputeLayers() {
    const ph = state.phase;
    let tension = 0, heart = 0, pulse = 0, diss = 0, perc = 0;
    const prox = clamp(num(state.proximity, 0), 0, 1);
    const hp = clamp(num(state.hp, 1), 0, 1);
    const hpP = 1 - hp;
    const tLeft = num(state.timeLeft, 300);
    const timeP = ph === "playing" ? clamp(1 - tLeft / 90, 0, 1) * 0.45 : 0;
    const explicit = clamp(num(state.intensity, 0), 0, 1);
    const isFinale = ph === "playing" && (state.finale === true || tLeft <= 30);
    if (isFinale) {
      if (!wasFinale) { finaleEntered = perfNow(); wasFinale = true; }
      let R;
      if (state.finale === true && state.timeLeft == null) R = clamp((perfNow() - finaleEntered) / 30000, 0, 1);
      else R = clamp(1 - tLeft / 30, 0, 1);
      if (state.role === "ghost") R = clamp(Math.max(R, 0.25 + hpP * 0.55), 0, 1);
      finaleRamp = R;
      tension = 0.68 + 0.32 * R;
      pulse = 0.4 + 0.55 * R + 0.1 * explicit;
      perc = 0.5 + 0.5 * R;
      diss = 0.45 + 0.5 * R;
      heart = (state.role === "ghost" ? 0.5 + 0.45 * hpP : 0.55 + 0.42 * prox) + 0.22 * R + 0.18 * hpP;
    } else {
      wasFinale = false; finaleRamp = 0;
      if (ph === "playing") {
        if (state.role === "ghost") tension = 0.5 * hpP + 0.25 * prox + 0.3 * timeP + 0.45 * explicit;
        else tension = 0.68 * prox + 0.28 * hpP + 0.3 * timeP + 0.4 * explicit;
        tension = clamp(tension, 0, 1);
        heart = state.role === "ghost"
          ? 0.34 * hpP + 0.2 * prox + 0.3 * explicit + 0.2 * timeP
          : 0.95 * prox + 0.12 * hpP + 0.3 * explicit + 0.2 * timeP;
        pulse = sstep(0.1, 0.7, tension);
        perc = sstep(0.26, 0.84, tension);
        diss = sstep(0.45, 0.95, tension);
      }
    }
    heart = clamp(heart, 0, 1);
    layers.tension = tension;
    layers.pulse = clamp(pulse, 0, 1);
    layers.perc = clamp(perc, 0, 1);
    layers.diss = clamp(diss, 0, 1);
    layers.heart = heart < 0.07 ? 0 : heart;
    layers.heartRate = 1.45 - layers.heart * 0.95;
  }

  function updateLayerGains() {
    if (!ctx) return;
    const t = nowT();
    for (let i = 0; i < activeList.length; i++) {
      const tr = activeList[i];
      if (!tr.layerNodes) continue;
      ["pulse", "perc", "diss"].forEach((n) => {
        try { tr.layerNodes[n].gain.setTargetAtTime(Math.max(0.0001, layers[n]), t, 0.22); } catch (e) {}
      });
    }
  }

  function computeMode() {
    const ph = state.phase;
    if (ph === "playing") {
      if (state.finale === true || num(state.timeLeft, 999) <= 30) return "finale";
      return state.role === "ghost" ? "ghost" : "tracker";
    }
    if (ph === "over") return state.winner && state.role === state.winner ? "over:win" : "over:lose";
    return "menu";
  }

  function applyMode() {
    refreshAmbience();
    const key = computeMode();
    if (!ctx) { modeKey = key; return; }
    const sameMode = key === modeKey && active.has(key);
    const ambChanged = ambKey !== ambAppliedKey;
    if (sameMode && !ambChanged) return;
    if (sameMode && ambChanged) {
      // Même mode, nouvelle carte : fondu croisé ancienne piste → nouvelle piste (sans rejouer de stinger).
      // L'ancienne piste passe en zombie, ses nœuds (y compris écho) sont libérés après le fondu.
      ambAppliedKey = ambKey;
      stopLoopTracks(null, 0.9);
      ensureTrack(key, 1.0);
      updateLayerGains();
      return;
    }
    const prevKey = modeKey;
    modeKey = key;
    ambAppliedKey = ambKey;
    if (key === "menu") {
      stopLoopTracks("menu", 1.0);
      ensureTrack("menu", 1.4);
    } else if (key === "tracker" || key === "ghost" || key === "finale") {
      stopLoopTracks(key, 0.85);
      ensureTrack(key, key === "finale" ? 0.7 : 1.1);
    } else {
      stopLoopTracks(key, 1.0);
      ensureTrack(key, 2.0);
      playStinger(key === "over:win" ? "win" : "lose");
    }
    if (prevKey !== key) updateLayerGains();
  }

  /* ---------------- Séquenceur ---------------- */
  function tick() {
    if (!ctx || ctx.state !== "running") return;
    const t = ctx.currentTime, until = t + LOOKAHEAD;
    for (let i = activeList.length - 1; i >= 0; i--) {
      const tr = activeList[i];
      if (!tr.alive) continue;
      if (tr.nextTime < t - 0.25) tr.nextTime = t + 0.04;
      let guard = 0;
      while (tr.nextTime < until && guard++ < 24) {
        const sd = 60 / tr.bpm / tr.subdiv;
        try { tr.render(tr, tr.nextTime, tr.step, sd); } catch (e) {}
        tr.step++;
        tr.nextTime += sd;
      }
    }
    tickHeart(t, until);
  }

  function inGameplayMode() { return modeKey === "tracker" || modeKey === "ghost" || modeKey === "finale"; }

  function tickHeart(t, until) {
    if (!inGameplayMode()) { nextHeart = 0; return; }
    const h = layers.heart;
    if (h < 0.07) { nextHeart = 0; return; }
    if (!nextHeart || nextHeart < t - 0.5) nextHeart = t + 0.08;
    let guard = 0;
    while (nextHeart < until && guard++ < 4) {
      const interval = Math.max(0.42, layers.heartRate);
      const amp = 0.2 + 0.34 * h;
      vDrum(heartBus, nextHeart, 66, 38, 0.2, { gain: amp, attack: 0.012 });
      vDrum(heartBus, nextHeart + Math.min(0.2, interval * 0.34), 57, 34, 0.18, { gain: amp * 0.7, attack: 0.012 });
      nextHeart += interval;
    }
  }

  /* ============================================================
     COMPOSITIONS ORIGINALES (ré mineur, motif "Ghost Mansion")
     ============================================================ */
  const MENU_CHORDS = [
    { bass: 38, pad: [50, 53, 57, 62], tones: [62, 65, 69, 74] },
    { bass: 46, pad: [46, 50, 53, 58], tones: [58, 62, 65, 70] },
    { bass: 43, pad: [43, 50, 55, 58], tones: [55, 58, 62, 67] },
    { bass: 45, pad: [45, 52, 57, 61], tones: [57, 61, 64, 69] },
    { bass: 38, pad: [50, 53, 57, 62], tones: [62, 65, 69, 74] },
    { bass: 46, pad: [46, 50, 53, 58], tones: [58, 62, 65, 70] },
    { bass: 41, pad: [41, 48, 53, 57], tones: [53, 57, 60, 65] },
    { bass: 45, pad: [45, 52, 57, 61], tones: [57, 61, 64, 69] }
  ];
  const MENU_ARP_A = [0, 1, 2, 1, 3, 2, 1, 2];
  const MENU_ARP_B = [0, 2, 1, 3, 2, 1, 3, 2];

  function renderMenu(tr, t, step, sd) {
    const s = step % 16, bar = Math.floor(step / 16) % 8, ch = MENU_CHORDS[bar];
    const barDur = sd * 16;
    renderAmbience(tr, t, s, sd, step);
    if (bar === 0 && s === 0) {
      // thème principal énoncé doucement à la cloche (motif signature)
      [[0, 74], [2, 69], [4, 77], [8, 76], [10, 74], [12, 69]].forEach((n) => {
        vBell(tr.input, t + n[0] * sd, mtof(n[1]), { gain: 0.075, dur: 1.6, ratio: 3.0, index: 1.25, hum: 0.25, pan: n[0] % 4 === 0 ? -0.12 : 0.12 });
      });
    }
    if (s === 0) {
      vPad(tr.input, t, ch.pad, barDur * 0.96, { gain: 0.03, cutoff: 780, attack: 0.85, release: 1.6, type: "sawtooth", detune: 8, voices: 2 });
      vBass(tr.input, t, mtof(ch.bass), sd * 6, { gain: 0.19, attack: 0.025, decay: 1.0, sustain: 0.42, release: 0.9, cutoff: 430, cutoffPeak: 700 });
      if (bar === 4) vBell(tr.input, t, mtof(ch.bass + 24), { gain: 0.05, dur: 2.6, ratio: 2.0, index: 1.0, hum: 0.25 });
    }
    if (s === 8) vBass(tr.input, t, mtof(ch.bass + 7), sd * 5, { gain: 0.11, attack: 0.03, decay: 0.9, sustain: 0.36, release: 0.8, cutoff: 420 });
    if (s % 2 === 0 && !(bar === 0 && s === 0)) {
      const idx = s / 2, pat = bar < 4 ? MENU_ARP_A : MENU_ARP_B;
      const note = ch.tones[pat[idx] % ch.tones.length];
      const acc = idx === 0 ? 1.0 : (idx % 2 === 0 ? 0.82 : 0.64);
      const lvl = (bar === 1 || bar === 5 ? 0.72 : 1) * acc;
      vBell(tr.input, t, mtof(note), { gain: 0.062 * lvl, dur: 1.15, ratio: 3.5, index: 1.3, attack: 0.004, pan: idx % 2 ? 0.22 : -0.22 });
    }
    if (bar === 2 && s === 8) vLead(tr.input, t, mtof(76), mtof(81), sd * 6, { gain: 0.04, attack: 0.45, release: 0.9, cutoff: 2200, vib: 16, vibRate: 5.4, pan: 0.25 });
    if (bar === 4 && s === 0) vLead(tr.input, t, mtof(69), mtof(74), sd * 11, { gain: 0.062, attack: 0.55, release: 1.0, cutoff: 2100, vib: 14, vibRate: 5.1, pan: -0.15 });
    if (bar === 7 && s === 0) vLead(tr.input, t, mtof(76), mtof(73), sd * 12, { gain: 0.058, attack: 0.6, release: 1.1, cutoff: 2000, vib: 15, vibRate: 4.8, pan: 0.15 });
  }

  const GAME_CHORDS = [
    { r: 38, pad: [50, 53, 57, 62] }, { r: 38, pad: [50, 53, 57, 62] },
    { r: 46, pad: [46, 50, 53, 58] }, { r: 45, pad: [45, 52, 57, 61] },
    { r: 38, pad: [50, 53, 57, 62] }, { r: 41, pad: [41, 48, 53, 57] },
    { r: 43, pad: [43, 50, 55, 58] }, { r: 45, pad: [45, 52, 57, 61] }
  ];
  const TRACKER_BASS = [0, 0, 12, 0, null, 7, 0, 12, 0, 0, 12, 0, null, 7, 12, 7];
  // Motif principal "Ghost Mansion" : D5 A4 F5 E5 D5 A4 | ... (original)
  const TRACKER_MELODY = [
    [[0, 74, 4], [2, 69, 3], [4, 77, 6], [8, 76, 3], [10, 74, 3], [12, 69, 4]],
    [[0, 74, 3], [2, 77, 3], [4, 76, 3], [6, 74, 3], [8, 72, 3], [10, 69, 3], [12, 74, 5]],
    [[0, 70, 3], [2, 74, 3], [4, 77, 3], [6, 74, 3], [8, 70, 3], [10, 72, 3], [12, 74, 4]],
    [[0, 73, 3], [2, 76, 3], [4, 69, 3], [6, 73, 3], [8, 76, 7], [14, 74, 2]],
    [[0, 74, 3], [2, 69, 3], [4, 77, 3], [6, 76, 3], [8, 74, 3], [10, 77, 3], [12, 81, 4]],
    [[0, 81, 3], [2, 77, 3], [4, 72, 3], [6, 77, 3], [8, 76, 3], [10, 72, 3], [12, 69, 4]],
    [[0, 70, 3], [2, 74, 3], [4, 67, 3], [6, 70, 3], [8, 74, 3], [10, 77, 3], [12, 79, 4]],
    [[0, 76, 3], [2, 73, 3], [4, 69, 3], [6, 73, 3], [8, 76, 3], [10, 81, 3], [12, 79, 3], [14, 76, 2]]
  ];

  function renderTracker(tr, t, step, sd) {
    const s = step % 16, bar = Math.floor(step / 16) % 8, ch = GAME_CHORDS[bar];
    const barDur = sd * 16, T = layers.tension;
    renderAmbience(tr, t, s, sd, step);
    if (s === 0) {
      vPad(tr.input, t, ch.pad, barDur * 0.95, { gain: 0.021, cutoff: 620 + 420 * T, attack: 0.45, release: 0.9, type: "sawtooth", detune: 8, voices: 2 });
      vKick(tr.input, t, { gain: 0.4, dur: 0.3, f0: 150 });
      vDrum(tr.input, t + 0.01, 62, 40, 0.34, { gain: 0.2, attack: 0.02, glide: 0.2 }); // sub
    }
    if (s === 8) { vKick(tr.input, t, { gain: 0.33, dur: 0.27, f0: 140 }); vDrum(tr.input, t + 0.01, 60, 40, 0.3, { gain: 0.15, attack: 0.02, glide: 0.18 }); }
    if (s === 10) vKick(tr.input, t, { gain: 0.16, dur: 0.17, f0: 112 });
    if (s === 15 && bar % 2 === 1) vKick(tr.input, t, { gain: 0.15, dur: 0.15, f0: 120 });
    const bo = TRACKER_BASS[s];
    if (bo !== null) {
      const vel = s % 4 === 0 ? 1 : (s % 2 === 0 ? 0.84 : 0.72);
      vBass(tr.input, t, mtof(ch.r + bo), sd * 1.15, { gain: 0.19 * vel, attack: 0.006, decay: 0.1, sustain: 0.4, release: 0.07, saw: 0.95, cutoff: 950 + 350 * T, cutoffPeak: 480 + 250 * T, q: 1.6, detune: -5 });
    }
    if (s % 2 === 0) vHat(tr.input, t, ((s % 4 === 2) ? 0.052 : 0.028) * ambPerc(tr), 0.04);
    if (s === 3 || s === 6 || s === 11 || s === 14) {
      const v = s === 11 ? 1 : (s === 3 ? 0.8 : 0.68);
      vBlip(tr.input, t, 880, 760, 0.045, { types: ["triangle"], gain: 0.05 * v, attack: 0.001 });
      vNoise(tr.input, t, 0.028, { type: "bandpass", f0: 1900, q: 2.6, gain: 0.065 * v, attack: 0.001 });
    }
    const mel = TRACKER_MELODY[bar];
    for (let i = 0; i < mel.length; i++) {
      if (mel[i][0] === s) {
        const n = mel[i];
        vPluck(tr.input, t, mtof(n[1]), { type: "sawtooth", type2: "triangle", type2Gain: 0.75, gain: 0.095, dur: Math.max(sd * 1.8, n[2] * sd * 0.96), attack: 0.007, cutoff: 1900 + 600 * T, cutoffPeak: 3100 + 900 * T, q: 0.9, spread: 6, pan: -0.08 });
        vBell(tr.input, t, mtof(n[1] + 12), { gain: 0.028, dur: 0.5, ratio: 3.0, index: 0.9, pan: 0.18 });
        break;
      }
    }
    renderLayers(tr, t, s, sd, bar, { pulseNotes: [69, 74, 77, 74, 76, 74, 72, 69], dissNotes: [61, 62, 69, 75] });
  }

  const GHOST_CHORDS = [
    { r: 38, pad: [50, 53, 57, 62] }, { r: 38, pad: [50, 53, 57, 62] },
    { r: 39, pad: [51, 55, 58, 63] }, { r: 38, pad: [50, 53, 57, 62] },
    { r: 46, pad: [46, 50, 53, 58] }, { r: 45, pad: [45, 52, 57, 61] },
    { r: 38, pad: [50, 53, 57, 62] }, { r: 45, pad: [45, 52, 57, 61] }
  ];
  const GHOST_RIFF = [0, 0, null, 3, 0, null, 6, 0, 0, 12, null, 0, null, 3, 6, null];
  // Variante fantôme du motif : plus lente, inquiétante (D5 -> A4, E5 -> A5)
  const GHOST_MOTIF = [[0, 74], [3, 69], [6, 77], [9, 76], [12, 74]];

  function renderGhost(tr, t, step, sd) {
    const s = step % 16, bar = Math.floor(step / 16) % 8, ch = GHOST_CHORDS[bar];
    const barDur = sd * 16, T = layers.tension;
    renderAmbience(tr, t, s, sd, step);
    if (s === 0) {
      vPad(tr.input, t, ch.pad, barDur * 0.95, { gain: 0.027, cutoff: 560 + 250 * T, attack: 0.9, release: 1.5, type: "sawtooth", detune: 11, voices: 2 });
      vBass(tr.input, t, mtof(ch.r), sd * 7, { gain: 0.26, attack: 0.03, decay: 1.2, sustain: 0.58, release: 0.45, cutoff: 330, cutoffPeak: 520, harm: 0.3 });
      vDrum(tr.input, t, 80, 38, 0.72, { gain: 0.42, attack: 0.006, glide: 0.35 });
      vNoise(tr.input, t, 0.32, { type: "lowpass", f0: 520, f1: 150, q: 0.8, gain: 0.085, attack: 0.004 });
      if (bar === 0 || bar === 4) vBell(tr.input, t, mtof(ch.r + 36), { gain: 0.05, dur: 2.6, ratio: 2.76, index: 1.1, hum: 0.3, pan: 0.15 });
      // énoncé du motif à la cloche grave (2 premières mesures)
      if (bar === 4) GHOST_MOTIF.forEach((n) => vBell(tr.input, t + n[0] * sd, mtof(n[1] - 12), { gain: 0.06, dur: 1.5, ratio: 2.5, index: 1.2, hum: 0.3, pan: -0.1 }));
    }
    if (s === 8) {
      vBass(tr.input, t, mtof(ch.r), sd * 5, { gain: 0.17, attack: 0.03, decay: 0.9, sustain: 0.5, release: 0.4, cutoff: 300, harm: 0.3 });
      if (bar !== 0 && bar !== 4) vDrum(tr.input, t, 86, 44, 0.54, { gain: 0.27, attack: 0.006, glide: 0.26 });
    }
    if (s === 10 && bar % 2 === 1) vDrum(tr.input, t, 98, 50, 0.44, { gain: 0.24, attack: 0.006, glide: 0.2 });
    const off = GHOST_RIFF[s];
    if (off !== null) {
      const acc = (s === 0 || s === 8) ? 1.0 : (s % 2 === 0 ? 0.8 : 0.68);
      vBass(tr.input, t, mtof(ch.r + off), sd * 0.95, { gain: 0.16 * acc, attack: 0.012, decay: 0.12, sustain: 0.32, release: 0.12, saw: 1.0, cutoff: 540 + 250 * T, cutoffPeak: 1000, q: 3.0, detune: -7 });
    }
    if (s === 4 || s === 12) {
      const gp = ambPerc(tr);
      vNoise(tr.input, t, 0.03, { type: "bandpass", f0: s === 4 ? 2300 : 1900, q: 2.2, gain: 0.055 * gp, attack: 0.001, pan: -0.22 });
      vBlip(tr.input, t, s === 4 ? 1250 : 1050, s === 4 ? 1100 : 940, 0.04, { types: ["triangle"], gain: 0.03 * gp, attack: 0.001, pan: -0.22 });
    }
    if (s === 14 && bar % 2 === 0) vNoise(tr.input, t, 0.3, { type: "bandpass", f0: 800, f1: 1400, q: 1.3, gain: 0.05, attack: 0.08, hold: 0.08, pan: 0.3 });
    // mélodie : version boîte à musique faussée du motif
    const mel = TRACKER_MELODY[bar];
    for (let i = 0; i < mel.length; i++) {
      if (mel[i][0] === s && (i % 2 === 0 || bar >= 4)) {
        const n = mel[i];
        vPluck(tr.input, t, mtof(n[1] - 12), { type: "triangle", type2: "sawtooth", type2Gain: 0.35, gain: 0.085, dur: Math.max(sd * 2.2, n[2] * sd), attack: 0.012, cutoff: 1100 + 500 * T, cutoffPeak: 1900, q: 1.2, spread: -8, pan: 0.1 });
        break;
      }
    }
    if (bar === 3 && s === 0) vLead(tr.input, t, mtof(74), mtof(69), sd * 12, { gain: 0.055, attack: 0.5, release: 0.9, cutoff: 1500, vib: 18, vibRate: 4.6, pan: -0.2 });
    if (bar === 5 && s === 4) vLead(tr.input, t, mtof(73), mtof(76), sd * 8, { gain: 0.048, attack: 0.4, release: 0.8, cutoff: 1600, vib: 16, vibRate: 4.9, pan: 0.2 });
    if (bar === 7 && s === 0) vLead(tr.input, t, mtof(76), mtof(81), sd * 12, { gain: 0.06, attack: 0.5, release: 1.0, cutoff: 1700, vib: 18, vibRate: 4.4, pan: 0 });
    renderLayers(tr, t, s, sd, bar, { pulseNotes: [57, 62, 65, 62, 64, 62, 63, 62], dissNotes: [62, 63, 69, 74], backbeat: false });
  }

  const FINALE_BASS = [0, 0, 12, 0, 0, 0, 12, 0, 0, 0, 12, 0, 0, 7, 12, 7];
  const FINALE_ARP_SEQ = [0, 1, 2, 3, 2, 1, 0, 1, 2, 3, 2, 1, 0, 2, 1, 3];

  function renderFinale(tr, t, step, sd) {
    const s = step % 16, bar = Math.floor(step / 16) % 8, ch = GAME_CHORDS[bar];
    const barDur = sd * 16, R = clamp(finaleRamp, 0, 1), gh = state.role === "ghost";
    const bellNote = ch.r + 12;
    renderAmbience(tr, t, s, sd, step);
    if (s === 0) {
      vPad(tr.input, t, ch.pad, barDur * 0.95, { gain: 0.023 + 0.006 * R, cutoff: 650 + 1000 * R, cutoffEnd: 800 + 1400 * R, attack: 0.35, release: 0.8, type: "sawtooth", detune: 9, voices: 2 });
      vBell(tr.input, t, mtof(bellNote), { gain: (0.14 + 0.05 * R), dur: 2.3, ratio: 2.76, index: 1.7 + 0.7 * R, hum: 0.4, pan: -0.12 });
      vKick(tr.input, t, { gain: 0.46 + 0.06 * R, dur: 0.32, f0: 155 });
      vDrum(tr.input, t + 0.01, 66, 38, 0.4, { gain: 0.24, attack: 0.02, glide: 0.22 });
      if (gh) vBass(tr.input, t, mtof(ch.r), sd * 14, { gain: 0.24, attack: 0.03, decay: 1.0, sustain: 0.6, release: 0.25, cutoff: 300, harm: 0.3 });
      // note de basse de l'arpège pour l'impact
      vBass(tr.input, t, mtof(ch.r + 12), sd * 2.2, { gain: 0.13, attack: 0.008, decay: 0.2, sustain: 0.4, release: 0.15, saw: 0.6, cutoff: 1100, cutoffPeak: 600 });
    }
    if (s === 4 || s === 12) {
      vKick(tr.input, t, { gain: 0.36 + 0.04 * R, dur: 0.26, f0: 148 });
      vSnare(tr.input, t, 0.15 + 0.03 * R);
    }
    if (s === 8) {
      vKick(tr.input, t, { gain: 0.4, dur: 0.29, f0: 150 });
      if (R > 0.4) vBell(tr.input, t, mtof(bellNote + 12), { gain: 0.055 + 0.045 * R, dur: 1.4, ratio: 3.0, index: 1.3, pan: 0.18 });
    }
    if (R > 0.3 && s === 10) vKick(tr.input, t, { gain: 0.19 + 0.08 * R, dur: 0.18, f0: 112 });
    if (R > 0.6 && s === 15) vKick(tr.input, t, { gain: 0.17, dur: 0.16, f0: 118 });
    if (R > 0.45 && s === 14) vSnare(tr.input, t, 0.06 + 0.04 * R);
    const bo = FINALE_BASS[s];
    if (bo !== null) {
      const vel = s % 4 === 0 ? 1 : (s % 2 === 0 ? 0.84 : 0.74);
      vBass(tr.input, t, mtof(ch.r + bo), sd * 1.05, { gain: (0.18 + 0.035 * R) * vel, attack: 0.006, decay: 0.09, sustain: 0.4, release: 0.06, saw: 0.95, cutoff: 950 + 700 * R, cutoffPeak: 500 + 400 * R, q: 1.6, detune: gh ? -8 : -5 });
    }
    const fp = ambPerc(tr);
    if (s % 2 === 0) vHat(tr.input, t, ((s % 4 === 2) ? 0.055 : 0.032) * fp, 0.04);
    else if (R > 0.25) vHat(tr.input, t, (0.024 + 0.014 * R) * fp, 0.03);
    const arp = [ch.pad[0] + 12, ch.pad[1] + 12, ch.pad[2] + 12, ch.pad[0] + 24];
    const note = arp[FINALE_ARP_SEQ[s] % 4];
    const acc = s % 4 === 0 ? 1.15 : (s % 2 === 0 ? 0.9 : 0.72);
    vPluck(tr.input, t, mtof(note), { type: "sawtooth", type2: "triangle", type2Gain: 0.8, gain: (0.07 + 0.03 * R) * acc, dur: sd * 1.05, attack: 0.004, cutoff: (1500 + 2400 * R) * (gh ? 0.82 : 1), cutoffPeak: 3000 + 3000 * R, q: 0.9, spread: 7, pan: s % 2 ? 0.25 : -0.25 });
    // contre-chant : le motif principal par-dessus la cloche
    const mel = TRACKER_MELODY[bar];
    for (let i = 0; i < mel.length; i++) {
      if (mel[i][0] === s) {
        vPluck(tr.input, t, mtof(mel[i][1] + 12), { type: "sawtooth", type2: "triangle", type2Gain: 0.7, gain: 0.05 + 0.025 * R, dur: Math.max(sd * 1.8, mel[i][2] * sd), attack: 0.006, cutoff: 2400 + 1400 * R, cutoffPeak: 3600 + 1800 * R, q: 0.8, spread: 6, pan: -0.1 });
        break;
      }
    }
    if (R > 0.5 && s % 4 === 0) vBell(tr.input, t, mtof(note + 12), { gain: 0.04 + 0.022 * R, dur: 0.85, ratio: 3.5, index: 1.0 });
    renderLayers(tr, t, s, sd, bar, { noPulse: true, percPattern: "toms", dissNotes: [61, 62, 69, 75] });
  }

  function renderLayers(tr, t, s, sd, bar, cfg) {
    const L = layers;
    if (!cfg.noPulse && L.pulse > 0.03) {
      const notes = cfg.pulseNotes || [69, 74, 77, 74, 76, 74, 72, 69];
      const acc = s % 4 === 0 ? 1.25 : (s % 2 === 0 ? 0.95 : 0.76);
      vPluck(tr.layerNodes.pulse, t, mtof(notes[s % notes.length]), {
        type: "triangle", type2: "sawtooth", type2Gain: 0.32, gain: 0.075 * acc, dur: sd * 0.9, attack: 0.004,
        cutoff: 1500 + 1500 * L.pulse, cutoffPeak: 2800 + 2200 * L.pulse, q: 0.7, spread: 5, pan: s % 2 ? 0.28 : -0.28
      });
    }
    if (L.perc > 0.03) {
      const pp = ambPerc(tr);
      if (cfg.percPattern === "toms") {
        if (s === 3 || s === 11) vDrum(tr.layerNodes.perc, t, s === 3 ? 122 : 102, 68, 0.24, { gain: 0.115 * pp });
        if (s === 7) vDrum(tr.layerNodes.perc, t, 144, 84, 0.2, { gain: 0.095 * pp });
        if (s === 15) vNoise(tr.layerNodes.perc, t, 0.1, { type: "bandpass", f0: 1600, f1: 1200, q: 0.8, gain: 0.065 * pp, attack: 0.002 });
      } else {
        if (s === 0) vDrum(tr.layerNodes.perc, t, 100, 60, 0.36, { gain: 0.17 * pp });
        if (s === 6) vDrum(tr.layerNodes.perc, t, 132, 82, 0.24, { gain: 0.1 * pp });
        if (s === 14) vDrum(tr.layerNodes.perc, t, 114, 72, 0.26, { gain: 0.1 * pp });
        if (s === 8 && cfg.backbeat !== false) vSnare(tr.layerNodes.perc, t, 0.11 * pp);
        if (s % 2 === 1) vHat(tr.layerNodes.perc, t, 0.05 * pp, 0.035);
      }
    }
    if (L.diss > 0.03 && s === 0) {
      vPad(tr.layerNodes.diss, t, cfg.dissNotes || [61, 62, 69, 75], 16 * sd * 0.92, {
        gain: 0.026, cutoff: 720 + 550 * L.diss, attack: 1.0, release: 1.3, type: "sawtooth", detune: 13, voices: 2, q: 1.4
      });
    }
  }

  const WIN_PADS = [[50, 57, 62, 66, 69], [47, 54, 59, 62, 66], [43, 50, 55, 59, 62], [45, 52, 57, 61, 64]];
  const WIN_SPARK = [[74, 78, 81, 86], [71, 74, 78, 83], [67, 71, 74, 79], [69, 73, 76, 81]];
  function renderOverWin(tr, t, step, sd) {
    const s = step % 16, bar = Math.floor(step / 16) % 4, barDur = sd * 16;
    renderAmbience(tr, t, s, sd, step);
    if (s === 0) {
      vPad(tr.input, t, WIN_PADS[bar], barDur * 0.85, { gain: 0.025, cutoff: 950, cutoffEnd: 1300, attack: 1.3, release: 2.0, type: "sawtooth", detune: 8, voices: 2 });
      vBass(tr.input, t, mtof(WIN_PADS[bar][0] - 12), barDur * 0.6, { gain: 0.13, attack: 0.4, decay: 1.2, sustain: 0.6, release: 1.2, cutoff: 300, harm: 0.25 });
    }
    if (s % 4 === 0) {
      const idx = s / 4;
      vBell(tr.input, t, mtof(WIN_SPARK[bar][idx]), { gain: 0.05, dur: 1.8, ratio: 3.5, index: 1.0, pan: idx % 2 ? 0.25 : -0.25 });
    }
  }
  const LOSE_PADS = [[50, 53, 57, 62], [46, 53, 58, 62], [43, 50, 55, 58], [50, 53, 57, 63]];
  function renderOverLose(tr, t, step, sd) {
    const s = step % 16, bar = Math.floor(step / 16) % 4, barDur = sd * 16;
    renderAmbience(tr, t, s, sd, step);
    if (s === 0) {
      vPad(tr.input, t, LOSE_PADS[bar], barDur * 0.85, { gain: 0.027, cutoff: 520, attack: 1.4, release: 2.2, type: "sawtooth", detune: 11, voices: 2 });
      vBass(tr.input, t, mtof(LOSE_PADS[bar][0] - 12), barDur * 0.7, { gain: 0.14, attack: 0.5, decay: 1.4, sustain: 0.6, release: 1.4, cutoff: 260, harm: 0.25 });
      if (bar === 0) vBell(tr.input, t, mtof(50), { gain: 0.055, dur: 3.2, ratio: 2.76, index: 1.4, hum: 0.35, pan: 0.1 });
    }
  }

  const TRACK_CFG = {
    menu: { bpm: 84, subdiv: 4, level: 0.95, rev: 0.42, render: renderMenu },
    tracker: { bpm: 114, subdiv: 4, level: 0.93, rev: 0.22, layers: true, render: renderTracker },
    ghost: { bpm: 92, subdiv: 4, level: 0.96, rev: 0.3, layers: true, render: renderGhost },
    finale: { bpm: 124, subdiv: 4, level: 0.96, rev: 0.24, layers: true, render: renderFinale },
    "over:win": { bpm: 60, subdiv: 4, level: 0.85, rev: 0.45, render: renderOverWin },
    "over:lose": { bpm: 60, subdiv: 4, level: 0.85, rev: 0.45, render: renderOverLose }
  };

  /* ============================================================
     AMBIANCE DE CARTE — couche discrète greffée sur le séquenceur existant
     Chaque carte (MAP_DEFS dans config.js) teinte la piste en cours :
     - drone tenu re-programmé à chaque mesure (vPad, auto-libéré par onended)
     - réverbération / écho propres à la piste (nœuds dans tr.nodes)
     - densité de percussions (hats / couche perc)
     - accents d'ambiance occasionnels (goutte, vent, chœur, bourdon, etc.)
     Tout est optionnel : sans ACTIVE_MAP, carte inconnue ou WebAudio absent,
     ambCur vaut null et le moteur se comporte exactement comme avant.
     ============================================================ */
  const DEFAULT_SCALE = [0, 3, 7, 10, 12]; // mineur pentatonique (relative à la fondamentale)
  // Profils : root = note MIDI de drone, drone = intervalles (demi-tons), accents = événements
  // { kind, every (mesures), offset (pas dans la mesure 0..15), gain, pan?, dur? }.
  const MAP_AMBIENCE = {
    manoir: { // Manoir Hanté : couleur d'origine, grave boisé et cloche lointaine
      root: 38, drone: [0, 12, 19], scale: [0, 3, 7, 10, 12],
      wave: "sawtooth", cutoff: 520, q: 0.5, detune: 7, voices: 1, droneGain: 0.019,
      rev: 1.0, delay: 0.16, delayTime: 0.34, delayFb: 0.28, perc: 1.0,
      accents: [{ kind: "chime", every: 4, offset: 8, gain: 1 }]
    },
    cave: { // Cave Voûtée : quinte ouverte sombre, gouttes d'eau et longue réverbération
      root: 38, drone: [0, 7, 12], scale: [0, 2, 3, 7, 10],
      wave: "triangle", cutoff: 360, q: 0.7, detune: 4, voices: 1, droneGain: 0.023,
      rev: 1.35, delay: 0.34, delayTime: 0.42, delayFb: 0.36, perc: 0.82,
      accents: [{ kind: "drip", every: 2, offset: 5, gain: 1 }, { kind: "drip", every: 3, offset: 11, gain: 0.7, pan: 0.32 }]
    },
    crypte: { // Crypte Maudite : drone très grave, cloche funèbre tous les 4 cycles
      root: 36, drone: [0, 7, 12], scale: [0, 1, 3, 7, 10],
      wave: "sawtooth", cutoff: 300, q: 0.6, detune: 9, voices: 1, droneGain: 0.021,
      rev: 1.3, delay: 0.28, delayTime: 0.46, delayFb: 0.34, perc: 0.85,
      accents: [{ kind: "toll", every: 4, offset: 0, gain: 1 }]
    },
    catacombes: { // Catacombes : timbre sec, os qui s'entrechoquent et craquements
      root: 38, drone: [0, 7, 15], scale: [0, 1, 3, 7, 10],
      wave: "triangle", cutoff: 400, q: 0.6, detune: 5, voices: 1, droneGain: 0.021,
      rev: 1.15, delay: 0.22, delayTime: 0.3, delayFb: 0.26, perc: 0.92,
      accents: [{ kind: "rattle", every: 3, offset: 7, gain: 1 }, { kind: "creak", every: 5, offset: 10, gain: 0.8 }]
    },
    grenier: { // Grenier Poussiéreux : bois chaud, courant d'air et grincements
      root: 41, drone: [0, 7, 12, 16], scale: [0, 2, 4, 7, 9],
      wave: "sawtooth", cutoff: 560, q: 0.5, detune: 6, voices: 1, droneGain: 0.018,
      rev: 0.95, delay: 0.14, delayTime: 0.28, delayFb: 0.24, perc: 1.02,
      accents: [{ kind: "wind", every: 2, offset: 6, gain: 0.9, dur: 2.0 }, { kind: "creak", every: 5, offset: 13, gain: 0.7 }]
    },
    serre: { // Serre Oubliée : accord majeur clair, feuillage et carillon végétal
      root: 43, drone: [0, 4, 7, 12], scale: [0, 2, 4, 7, 9, 12],
      wave: "triangle", cutoff: 700, q: 0.5, detune: 5, voices: 1, droneGain: 0.018,
      rev: 1.2, delay: 0.3, delayTime: 0.36, delayFb: 0.32, perc: 0.95,
      accents: [{ kind: "rustle", every: 2, offset: 12, gain: 1 }, { kind: "chime", every: 4, offset: 4, gain: 0.8, pan: 0.25 }]
    },
    chapelle: { // Chapelle Abandonnée : nappe orgue, chœur lointain et glas
      root: 36, drone: [0, 7, 12, 16], scale: [0, 2, 4, 7, 9],
      wave: "sawtooth", cutoff: 880, q: 0.4, detune: 10, voices: 2, droneGain: 0.014,
      rev: 1.65, delay: 0.4, delayTime: 0.5, delayFb: 0.38, perc: 0.78,
      accents: [{ kind: "choir", every: 3, offset: 0, gain: 0.9 }, { kind: "toll", every: 6, offset: 8, gain: 0.7 }]
    },
    laboratoire: { // Laboratoire Alchimique : cluster triton, bourdon électrique et bulles
      root: 38, drone: [0, 6, 7], scale: [0, 1, 6, 7, 11],
      wave: "square", cutoff: 260, q: 1.4, detune: 3, voices: 1, droneGain: 0.015,
      rev: 0.85, delay: 0.26, delayTime: 0.24, delayFb: 0.3, perc: 0.9,
      accents: [{ kind: "hum", every: 2, offset: 4, gain: 1 }, { kind: "bubble", every: 3, offset: 9, gain: 0.8 }]
    },
    neige: { // Manoir de Glace : sinus cristallins, vent froid et éclats de glace
      root: 40, drone: [0, 7, 12, 19], scale: [0, 2, 4, 7, 11],
      wave: "sine", cutoff: 1100, q: 0.4, detune: 9, voices: 2, droneGain: 0.018,
      rev: 1.55, delay: 0.4, delayTime: 0.48, delayFb: 0.36, perc: 0.8,
      accents: [{ kind: "wind", every: 2, offset: 2, gain: 0.95, dur: 2.4 }, { kind: "ice", every: 3, offset: 10, gain: 0.9, pan: -0.2 }]
    }
  };

  // Multiplicateur de percussions du profil (1 si aucun profil).
  function ambPerc(tr) { return tr && tr.amb && tr.amb.perc != null ? tr.amb.perc : 1; }

  // Teinte theme.bgTop (hex) → léger décalage de brillance (-1..1), 0 si absent/invalide.
  function themeLift(theme) {
    try {
      if (!theme || typeof theme.bgTop !== "string") return 0;
      const m = /^#?([0-9a-f]{6})$/i.exec(theme.bgTop.trim());
      if (!m) return 0;
      const n = parseInt(m[1], 16);
      const lum = (0.2126 * ((n >> 16) & 255) + 0.7152 * ((n >> 8) & 255) + 0.0722 * (n & 255)) / 255;
      return clamp((lum - 0.08) * 4, -1, 1);
    } catch (e) { return 0; }
  }

  // Résout la carte active en profil d'ambiance (copie + teinte du thème). Ne jette jamais.
  function resolveAmbience(def, theme) {
    const lift = themeLift(theme);
    const p = Object.assign({}, def);
    p.id = def.id;
    p.cutoff = def.cutoff * (1 + lift * 0.14);
    p.droneGain = def.droneGain * (1 + lift * 0.12);
    p.scale = def.scale || DEFAULT_SCALE;
    p.accents = def.accents || [];
    return p;
  }

  // Lit ACTIVE_MAP (défini par config.js, chargé après audio.js) et met à jour ambKey / ambCur.
  // Mémorise la dernière carte vue pour ne rien réallouer tant qu'elle ne change pas.
  function refreshAmbience() {
    let map = null;
    try { if (typeof ACTIVE_MAP !== "undefined" && ACTIVE_MAP) map = ACTIVE_MAP; } catch (e) { map = null; }
    const theme = map && map.theme ? map.theme : null;
    if (map === ambCachedMap && theme === ambCachedTheme) return;
    ambCachedMap = map; ambCachedTheme = theme;
    let def = null;
    try {
      const id = map && typeof map.id === "string" ? map.id : "";
      if (id && Object.prototype.hasOwnProperty.call(MAP_AMBIENCE, id)) def = Object.assign({ id: id }, MAP_AMBIENCE[id]);
    } catch (e) { def = null; }
    if (!def) { ambCur = null; ambKey = "none"; return; }
    ambCur = resolveAmbience(def, theme);
    ambKey = def.id;
  }

  // Note d'accent issue de la gamme du profil (index déterministe).
  function ambNote(P, idx, oct) {
    const sc = P.scale && P.scale.length ? P.scale : DEFAULT_SCALE;
    const i = ((idx % sc.length) + sc.length) % sc.length;
    return P.root + (oct == null ? 24 : oct) + sc[i];
  }

  // Accents d'ambiance ponctuels (uniquement via les voix existantes → auto-libérés par onended).
  function renderAccent(P, dest, t, a, barAbs) {
    const kind = a.kind, g = a.gain == null ? 1 : a.gain, pan = a.pan || 0;
    try {
      if (kind === "drip") {
        // goutte d'eau : "plip" sinusoïdal montant + micro trace filtrée
        const f = mtof(ambNote(P, barAbs, 36));
        vBlip(dest, t, f * 0.72, f * 1.45, 0.11, { types: ["sine", "triangle"], mix: [1, 0.25], gain: 0.05 * g, attack: 0.003, pan: pan });
        vNoise(dest, t + 0.004, 0.06, { type: "bandpass", f0: 2600, q: 3.2, gain: 0.02 * g, attack: 0.002, pan: pan });
      } else if (kind === "wind") {
        // courant d'air : deux nappes de bruit filtré qui respirent
        const dur = a.dur || 2.2;
        vNoise(dest, t, dur, { type: "bandpass", f0: 380, f1: 260, q: 0.8, gain: 0.06 * g, attack: dur * 0.42, freqDur: 0.95, pan: pan || -0.15 });
        vNoise(dest, t + 0.12, dur * 0.8, { type: "bandpass", f0: 1800, f1: 1100, q: 0.7, gain: 0.018 * g, attack: dur * 0.35, freqDur: 0.8, pan: pan || 0.2 });
      } else if (kind === "choir") {
        // chœur lointain : nappe triangulaire large et détendue
        const chord = [P.root + 12, P.root + 19, P.root + 24, P.root + 28];
        vPad(dest, t, chord, 2.8, { gain: 0.024 * g, cutoff: 1250, attack: 1.0, release: 1.6, type: "triangle", detune: 14, voices: 2, pan: pan || 0.1 });
      } else if (kind === "hum") {
        // bourdon électrique : basse ronflante + nappe carrée étouffée
        vBass(dest, t, mtof(P.root), 2.4, { gain: 0.085 * g, attack: 0.35, decay: 0.7, sustain: 0.7, release: 0.6, saw: 0.55, cutoff: 190, cutoffPeak: 260, detune: 14 });
        vPad(dest, t, [P.root + 12, P.root + 18, P.root + 24], 2.4, { gain: 0.013 * g, cutoff: 320, q: 1.8, attack: 0.5, release: 0.8, type: "square", detune: 2 });
      } else if (kind === "chime") {
        // carillon lointain dans la gamme de la carte
        vBell(dest, t, mtof(ambNote(P, barAbs, 24)), { gain: 0.035 * g, dur: 2.2, ratio: 2.76, index: 1.0, hum: 0.22, pan: pan });
      } else if (kind === "toll") {
        // glas : cloche grave et longue
        vBell(dest, t, mtof(P.root + 24), { gain: 0.05 * g, dur: 3.2, ratio: 1.5, index: 2.0, hum: 0.45, pan: pan || 0.08 });
      } else if (kind === "rattle") {
        // ossements : trois cliquetis filtrés + petit choc grave
        vNoise(dest, t, 0.035, { type: "bandpass", f0: 2600, q: 4.0, gain: 0.032 * g, attack: 0.001, pan: pan });
        vNoise(dest, t + 0.075, 0.03, { type: "bandpass", f0: 2200, q: 4.0, gain: 0.026 * g, attack: 0.001, pan: pan });
        vNoise(dest, t + 0.14, 0.04, { type: "bandpass", f0: 1900, q: 4.0, gain: 0.022 * g, attack: 0.001, pan: pan });
        vBlip(dest, t + 0.02, 300, 180, 0.05, { types: ["sine", "triangle"], mix: [1, 0.4], gain: 0.022 * g, attack: 0.002, pan: pan });
      } else if (kind === "creak") {
        // grincement : glissando descendant filtré + souffle étroit
        vBlip(dest, t, 210, 128, 0.52, { types: ["sawtooth", "triangle"], mix: [0.35, 1], gain: 0.03 * g, attack: 0.06, pan: pan });
        vNoise(dest, t, 0.42, { type: "bandpass", f0: 520, f1: 380, q: 2.5, gain: 0.016 * g, attack: 0.1, pan: pan });
      } else if (kind === "rustle") {
        // feuillage : deux froissements aigus
        vNoise(dest, t, 1.6, { type: "bandpass", f0: 2600, f1: 3300, q: 0.6, gain: 0.042 * g, attack: 0.55, freqDur: 0.7, pan: pan || 0.15 });
        vNoise(dest, t + 0.35, 1.1, { type: "bandpass", f0: 4200, f1: 3000, q: 0.7, gain: 0.02 * g, attack: 0.4, pan: pan || -0.12 });
      } else if (kind === "ice") {
        // éclat de glace : deux cloches cristallines très aiguës
        const n = ambNote(P, barAbs + 1, 36);
        vBell(dest, t, mtof(n), { gain: 0.026 * g, dur: 1.6, ratio: 4.0, index: 0.8, pan: pan });
        vBell(dest, t + 0.07, mtof(n + 7), { gain: 0.018 * g, dur: 1.3, ratio: 4.0, index: 0.7, pan: pan ? -pan : 0.22 });
      } else if (kind === "bubble") {
        // bulles d'alchimie : trois petites bulles montantes
        vBlip(dest, t, 190, 430, 0.13, { types: ["sine"], gain: 0.035 * g, attack: 0.008, pan: pan });
        vBlip(dest, t + 0.14, 260, 520, 0.1, { types: ["sine"], gain: 0.028 * g, attack: 0.008, pan: pan });
        vBlip(dest, t + 0.25, 230, 470, 0.12, { types: ["sine"], gain: 0.022 * g, attack: 0.008, pan: pan });
      }
    } catch (e) {}
  }

  // Appelé par chaque fonction de rendu de piste (une fois par pas, mais n'agit qu'aux temps forts).
  function renderAmbience(tr, t, s, sd, step) {
    const P = tr.amb;
    if (!P) return;
    const barDur = sd * 16;
    if (s === 0) {
      // drone tenu sur la mesure : attaque/relâche longs pour un chevauchement doux d'une mesure à l'autre
      const notes = [];
      const iv = P.drone && P.drone.length ? P.drone : [0, 7, 12];
      for (let i = 0; i < iv.length; i++) notes.push(P.root + iv[i]);
      vPad(tr.input, t, notes, barDur * 0.98, {
        gain: P.droneGain, cutoff: P.cutoff, q: P.q == null ? 0.5 : P.q,
        attack: Math.min(1.2, barDur * 0.4), release: 1.8,
        type: P.wave || "sawtooth", detune: P.detune == null ? 6 : P.detune, voices: P.voices || 1
      });
    }
    const accs = P.accents;
    if (!accs || !accs.length) return;
    const barAbs = Math.floor(step / 16);
    for (let i = 0; i < accs.length; i++) {
      const a = accs[i];
      if (!a) continue;
      const every = a.every || 2;
      if (s === (a.offset || 0) && barAbs % every === (a.phase || 0)) renderAccent(P, tr.input, t, a, barAbs);
    }
  }

  /* ---------------- Stingers de fin ---------------- */
  function stingerWin(t) {
    vPad(sfxBus, t, [50, 57, 62, 66, 69], 1.5, { gain: 0.045, cutoff: 1300, cutoffEnd: 2200, attack: 0.3, release: 1.6, type: "sawtooth", detune: 8, voices: 1 });
    const run = [[0, 74, 0.095], [0.09, 78, 0.095], [0.18, 81, 0.1], [0.27, 86, 0.12], [0.39, 81, 0.085], [0.48, 86, 0.105]];
    for (let i = 0; i < run.length; i++) {
      const n = run[i];
      vBell(sfxBus, t + n[0], mtof(n[1]), { gain: n[2], dur: 1.9, ratio: 3.5, index: 1.45, hum: 0.2, pan: i % 2 ? 0.2 : -0.16 });
    }
    vBell(sfxBus, t + 0.6, mtof(74), { gain: 0.075, dur: 2.6, ratio: 2.0, index: 1.1, hum: 0.3 });
    vBell(sfxBus, t + 0.6, mtof(86), { gain: 0.05, dur: 2.4, ratio: 2.76, index: 1.0 });
    vPad(sfxBus, t + 0.5, [62, 66, 69, 74], 1.2, { gain: 0.036, cutoff: 1700, attack: 0.15, release: 1.8, type: "sawtooth", detune: 7, voices: 1 });
    vDrum(sfxBus, t + 0.27, 158, 72, 0.55, { gain: 0.26 });
    vNoise(sfxBus, t + 0.1, 0.85, { type: "bandpass", f0: 2500, f1: 3900, q: 0.8, gain: 0.04, attack: 0.25, freqDur: 0.5 });
  }
  function stingerLose(t) {
    vDrum(sfxBus, t, 104, 32, 1.0, { gain: 0.52, attack: 0.008, glide: 0.3 });
    vBell(sfxBus, t, mtof(38), { gain: 0.16, dur: 3.0, ratio: 2.76, index: 2.2, hum: 0.5 });
    vPad(sfxBus, t + 0.05, [50, 51, 57, 62], 1.6, { gain: 0.033, cutoff: 680, cutoffEnd: 420, attack: 0.7, release: 1.8, type: "sawtooth", detune: 13, voices: 2 });
    const desc = [[0.06, 74, 72], [0.4, 72, 70], [0.74, 70, 69], [1.08, 69, 63], [1.42, 63, 62]];
    for (let i = 0; i < desc.length; i++) {
      vLead(sfxBus, t + desc[i][0], mtof(desc[i][1]), mtof(desc[i][2]), 0.3, { gain: 0.07, attack: 0.04, release: 0.35, cutoff: 1300, vib: 10, vibRate: 5.2, glideTime: 0.28, type: "sawtooth" });
    }
    vNoise(sfxBus, t, 1.6, { type: "lowpass", f0: 620, f1: 105, q: 0.7, gain: 0.12, attack: 0.05, hold: 0.2, freqDur: 0.9 });
  }
  function playStinger(kind) {
    if (!ctx || muteState || ctx.state !== "running") return;
    const pn = perfNow();
    if (stingerLast.kind === kind && pn - stingerLast.at < 3500) return;
    stingerLast = { kind: kind, at: pn };
    const t = ctx.currentTime + 0.03;
    try { if (kind === "win") stingerWin(t); else stingerLose(t); } catch (e) {}
  }

  /* ---------------- Sound design (SFX) ---------------- */
  function makeChargeTone(t) {
    const osc1 = ctx.createOscillator(); osc1.type = "triangle"; osc1.frequency.setValueAtTime(90, t);
    const osc2 = ctx.createOscillator(); osc2.type = "sine"; osc2.frequency.setValueAtTime(180, t);
    const osc3 = ctx.createOscillator(); osc3.type = "sawtooth"; osc3.frequency.setValueAtTime(135, t); osc3.detune.setValueAtTime(9, t);
    const g2 = ctx.createGain(); g2.gain.value = 0.35;
    const g3 = ctx.createGain(); g3.gain.value = 0.18;
    const f = ctx.createBiquadFilter(); f.type = "lowpass"; f.frequency.value = 900; f.Q.value = 1.2;
    const g = ctx.createGain(); g.gain.setValueAtTime(0.0001, t);
    osc1.connect(f); osc2.connect(g2); g2.connect(f); osc3.connect(g3); g3.connect(f);
    f.connect(g); g.connect(sfxBus);
    osc1.start(t); osc2.start(t); osc3.start(t);
    return { osc1: osc1, osc2: osc2, osc3: osc3, g: g, f: f, g2: g2, g3: g3 };
  }
  function chargeNodes(c) { return [c.osc1, c.osc2, c.osc3, c.g, c.f, c.g2, c.g3]; }
  function stopChargeTone(fade) {
    const c = chargeTone; if (!c) return; chargeTone = null;
    const t = ctx.currentTime;
    try {
      const g = c.g.gain; g.cancelScheduledValues(t); g.setValueAtTime(Math.max(0.0001, g.value), t); g.linearRampToValueAtTime(0.0001, t + fade);
      c.osc1.stop(t + fade + 0.05); c.osc2.stop(t + fade + 0.05); c.osc3.stop(t + fade + 0.05);
      c.osc1.onended = () => teardown(chargeNodes(c));
    } catch (e) { teardown(chargeNodes(c)); }
  }
  function setVortexCharge(level) {
    if (!ctx || muteState || ctx.state !== "running") { if (chargeTone) stopChargeTone(0.07); return; }
    level = clamp(num(level, 0), 0, 1);
    const t = ctx.currentTime;
    if (level > 0.02) {
      if (!chargeTone) chargeTone = makeChargeTone(t);
      const c = chargeTone, f = 80 + level * 260;
      c.osc1.frequency.setTargetAtTime(f, t, 0.05);
      c.osc2.frequency.setTargetAtTime(f * 2, t, 0.05);
      c.osc3.frequency.setTargetAtTime(f * 1.5, t, 0.05);
      c.g.gain.setTargetAtTime(0.03 + 0.13 * level, t, 0.06);
      c.f.frequency.setTargetAtTime(750 + 900 * level, t, 0.08);
    } else if (chargeTone) stopChargeTone(0.09);
  }
  function vortexChargeOnce(t) {
    vBlip(sfxBus, t, 88, 380, 1.22, { types: ["triangle", "sawtooth"], mix: [1, 0.25], gain: 0.14, attack: 0.22 });
    vNoise(sfxBus, t, 1.22, { type: "bandpass", f0: 320, f1: 1900, q: 0.9, gain: 0.07, attack: 0.5, hold: 0.45, freqDur: 0.92 });
  }

  const SFX_DEFS = {
    uiClick: { throttle: 30, fn: function (t) {
      vBlip(sfxBus, t, 760, 540, 0.06, { types: ["triangle", "sine"], mix: [1, 0.4], gain: 0.11, attack: 0.002 });
      vNoise(sfxBus, t, 0.02, { type: "bandpass", f0: 2500, q: 1.2, gain: 0.035, attack: 0.001 });
    } },
    ready: { throttle: 150, fn: function (t) {
      vBell(sfxBus, t, mtof(74), { gain: 0.085, dur: 0.5, ratio: 3.0, index: 1.1 });
      vBell(sfxBus, t + 0.13, mtof(81), { gain: 0.095, dur: 0.8, ratio: 3.0, index: 1.1 });
      vBlip(sfxBus, t, 220, 294, 0.25, { types: ["triangle", "sine"], mix: [0.7, 0.5], gain: 0.065, attack: 0.02 });
    } },
    join: { throttle: 180, fn: function (t) {
      [74, 78, 81].forEach(function (m, i) { vBell(sfxBus, t + i * 0.085, mtof(m), { gain: 0.075, dur: 0.6, ratio: 3.0, index: 1.0, pan: i === 1 ? 0.18 : -0.12 }); });
    } },
    matchStart: { throttle: 400, fn: function (t) {
      vNoise(sfxBus, t, 0.7, { type: "bandpass", f0: 260, f1: 1500, q: 0.9, gain: 0.15, attack: 0.25, hold: 0.1, freqDur: 0.85 });
      vDrum(sfxBus, t + 0.42, 126, 44, 0.55, { gain: 0.34 });
      [62, 69, 74, 77].forEach(function (m, i) { vBell(sfxBus, t + 0.44 + i * 0.015, mtof(m), { gain: 0.065, dur: 1.4, ratio: 2.6, index: 1.2, hum: 0.25 }); });
    } },
    flashlightOn: { throttle: 60, fn: function (t) {
      vNoise(sfxBus, t, 0.025, { type: "bandpass", f0: 2300, q: 1.6, gain: 0.07, attack: 0.001 });
      vBlip(sfxBus, t + 0.01, 126, 148, 0.42, { types: ["triangle", "sine"], mul: [1, 2], mix: [0.85, 0.3], gain: 0.115, attack: 0.055 });
      vBlip(sfxBus, t + 0.01, 252, 296, 0.36, { types: ["sine"], gain: 0.035, attack: 0.07 });
      vNoise(sfxBus, t + 0.02, 0.3, { type: "bandpass", f0: 2800, q: 0.6, gain: 0.022, attack: 0.05 });
    } },
    flashlightOff: { throttle: 60, fn: function (t) {
      vNoise(sfxBus, t, 0.022, { type: "bandpass", f0: 2000, q: 1.6, gain: 0.06, attack: 0.001 });
      vBlip(sfxBus, t + 0.005, 146, 74, 0.21, { types: ["triangle", "sine"], mul: [1, 2], mix: [0.85, 0.25], gain: 0.105, attack: 0.004 });
    } },
    beamHit: { throttle: 140, fn: function (t) {
      vNoise(sfxBus, t, 0.24, { type: "bandpass", f0: 2100, f1: 1300, q: 1.1, gain: 0.105, attack: 0.004 });
      vBlip(sfxBus, t, 880, 640, 0.2, { types: ["triangle", "sine"], gain: 0.052, attack: 0.006 });
      vNoise(sfxBus, t + 0.03, 0.18, { type: "bandpass", f0: 3200, f1: 2500, q: 0.7, gain: 0.03, attack: 0.01 });
    } },
    ghostDamage: { throttle: 160, fn: function (t) {
      vDrum(sfxBus, t, 155, 52, 0.38, { gain: 0.4, attack: 0.004, glide: 0.1 });
      vBlip(sfxBus, t, 430, 190, 0.3, { types: ["triangle", "sawtooth"], mix: [1, 0.32], gain: 0.09, attack: 0.008 });
      vNoise(sfxBus, t, 0.18, { type: "bandpass", f0: 760, f1: 300, q: 1.2, gain: 0.065, attack: 0.004 });
    } },
    vortexRelease: { throttle: 80, fn: function (t) {
      // sub-thump + whoosh montant + nappe descendante
      vDrum(sfxBus, t, 150, 34, 0.95, { gain: 0.6, attack: 0.005, glide: 0.2 });
      vNoise(sfxBus, t, 0.22, { type: "bandpass", f0: 340, f1: 1800, q: 0.9, gain: 0.17, attack: 0.03, freqDur: 0.9 });
      vNoise(sfxBus, t + 0.1, 0.78, { type: "lowpass", f0: 1700, f1: 160, q: 0.8, gain: 0.3, attack: 0.02, hold: 0.07, freqDur: 0.9 });
      vBlip(sfxBus, t, 660, 140, 0.52, { types: ["sine", "triangle"], mix: [1, 0.45], gain: 0.11, attack: 0.012 });
      vDrum(sfxBus, t + 0.1, 78, 36, 0.6, { gain: 0.26, attack: 0.012, glide: 0.3 });
    } },
    dash: { throttle: 60, fn: function (t) {
      vNoise(sfxBus, t, 0.24, { type: "bandpass", f0: 480, f1: 1900, q: 0.9, gain: 0.17, attack: 0.04, freqDur: 0.45, pan: -0.1 });
      vNoise(sfxBus, t + 0.09, 0.2, { type: "bandpass", f0: 1700, f1: 620, q: 0.9, gain: 0.08, attack: 0.02, pan: 0.1 });
      vBlip(sfxBus, t, 260, 520, 0.18, { types: ["sine", "triangle"], mix: [1, 0.5], gain: 0.06, attack: 0.02 });
    } },
    trackerDown: { throttle: 120, fn: function (t) {
      vBlip(sfxBus, t, 560, 120, 0.42, { types: ["triangle", "sine"], mul: [1, 2], mix: [1, 0.28], gain: 0.16, attack: 0.008 });
      vBlip(sfxBus, t + 0.09, 420, 92, 0.34, { types: ["sine"], gain: 0.075, attack: 0.008 });
      vDrum(sfxBus, t + 0.36, 118, 46, 0.36, { gain: 0.36, glide: 0.12 });
      vNoise(sfxBus, t + 0.36, 0.13, { type: "bandpass", f0: 900, f1: 300, q: 1.0, gain: 0.065, attack: 0.003 });
    } },
    revive: { throttle: 120, fn: function (t) {
      [67, 71, 74, 79].forEach(function (m, i) { vBell(sfxBus, t + i * 0.085, mtof(m), { gain: 0.07 + i * 0.008, dur: 0.7, ratio: 2.6, index: 1.1, hum: 0.2, pan: i % 2 ? 0.16 : -0.16 }); });
      vBell(sfxBus, t + 0.34, mtof(86), { gain: 0.055, dur: 0.9, ratio: 3.0, index: 1.0 });
      vNoise(sfxBus, t + 0.05, 0.45, { type: "bandpass", f0: 2400, f1: 3400, q: 0.8, gain: 0.032, attack: 0.15, freqDur: 0.6 });
    } },
    goldenBattery: { throttle: 80, fn: function (t) {
      // carillon brillant et distinctif (ré majeur ascendant + sparkle)
      [74, 78, 81, 86, 90].forEach(function (m, i) { vBell(sfxBus, t + i * 0.052, mtof(m), { gain: 0.075 + i * 0.006, dur: 0.65, ratio: 3.0, index: 1.15, hum: i >= 3 ? 0.3 : 0.12, pan: i % 2 ? 0.24 : -0.22 }); });
      vBlip(sfxBus, t, 220, 370, 0.22, { types: ["triangle", "sine"], mix: [0.8, 0.5], gain: 0.075, attack: 0.02 });
      vNoise(sfxBus, t + 0.06, 0.38, { type: "bandpass", f0: 2900, f1: 3900, q: 0.8, gain: 0.038, attack: 0.1, freqDur: 0.6 });
    } },
    lightFlash: { throttle: 160, fn: function (t) {
      vNoise(sfxBus, t, 0.4, { type: "bandpass", f0: 850, f1: 2500, q: 0.8, gain: 0.16, attack: 0.014, hold: 0.05, freqDur: 0.42 });
      vNoise(sfxBus, t + 0.12, 0.3, { type: "bandpass", f0: 2400, f1: 1050, q: 0.8, gain: 0.07, attack: 0.02 });
      vBell(sfxBus, t + 0.02, mtof(76), { gain: 0.085, dur: 0.75, ratio: 3.5, index: 1.2, pan: 0.12 });
      vBell(sfxBus, t + 0.09, mtof(83), { gain: 0.06, dur: 0.7, ratio: 3.5, index: 1.1, pan: -0.12 });
      vBlip(sfxBus, t, 300, 520, 0.22, { types: ["sine", "triangle"], gain: 0.045, attack: 0.02 });
    } },
    roleSwap: { throttle: 250, fn: function (t) {
      // glissandos croisés + "pop" tactile + cloche
      vBlip(sfxBus, t, 196, 392, 0.5, { types: ["triangle", "sine"], mix: [0.9, 0.4], gain: 0.1, attack: 0.04 });
      vBlip(sfxBus, t, 392, 196, 0.5, { types: ["sine", "triangle"], mix: [0.9, 0.5], gain: 0.085, attack: 0.04 });
      vNoise(sfxBus, t, 0.48, { type: "bandpass", f0: 520, f1: 2100, q: 1.0, gain: 0.07, attack: 0.16, freqDur: 0.55 });
      vDrum(sfxBus, t + 0.42, 170, 60, 0.26, { gain: 0.24, glide: 0.08 });
      vBell(sfxBus, t + 0.43, mtof(74), { gain: 0.09, dur: 0.9, ratio: 3.0, index: 1.15, hum: 0.22 });
      vBell(sfxBus, t + 0.5, mtof(81), { gain: 0.065, dur: 0.8, ratio: 3.0, index: 1.1 });
    } },
    megaCooking: { throttle: 250, fn: function (t) {
      // fanfare chaleureuse "ta-da" (marimba/cloches en ré majeur) + nappe montante
      const seq = [[0, 69], [0.07, 74], [0.14, 78], [0.21, 81], [0.3, 86]];
      seq.forEach(function (n, i) {
        vBell(sfxBus, t + n[0], mtof(n[1]), { gain: [0.08, 0.08, 0.085, 0.09, 0.1][i], dur: i === 4 ? 1.2 : 0.6, ratio: 2.0, index: 1.05, hum: 0.24, pan: i % 2 ? 0.2 : -0.18 });
      });
      [86, 90, 93].forEach(function (m, i) { vBell(sfxBus, t + 0.3 + i * 0.06, mtof(m), { gain: 0.06, dur: 0.9, ratio: 3.5, index: 1.1, pan: i === 1 ? 0.25 : -0.2 }); });
      vPad(sfxBus, t + 0.08, [62, 66, 69, 74], 0.6, { gain: 0.026, cutoff: 1500, cutoffEnd: 2300, attack: 0.2, release: 0.9, type: "sawtooth", detune: 7, voices: 1 });
      vDrum(sfxBus, t + 0.3, 160, 60, 0.35, { gain: 0.22, glide: 0.1 });
      vNoise(sfxBus, t + 0.2, 0.55, { type: "bandpass", f0: 2600, f1: 3600, q: 0.8, gain: 0.035, attack: 0.15, freqDur: 0.6 });
    } },
    goldenSpawn: { throttle: 200, fn: function (t) {
      // apparition discrète d'une batterie dorée (deux notes cristallines)
      vBell(sfxBus, t, mtof(81), { gain: 0.05, dur: 0.7, ratio: 3.0, index: 1.0, pan: -0.2 });
      vBell(sfxBus, t + 0.09, mtof(88), { gain: 0.05, dur: 0.9, ratio: 3.0, index: 1.0, pan: 0.2 });
      vNoise(sfxBus, t, 0.3, { type: "bandpass", f0: 3000, f1: 3800, q: 0.8, gain: 0.022, attack: 0.1, freqDur: 0.6 });
    } },
    megaSpawn: { throttle: 200, fn: function (t) {
      // odeur alléchante du Mega Cooking : deux notes chaleureuses + petit frémissement
      vBell(sfxBus, t, mtof(74), { gain: 0.055, dur: 0.7, ratio: 2.0, index: 1.0, hum: 0.25, pan: -0.15 });
      vBell(sfxBus, t + 0.12, mtof(81), { gain: 0.06, dur: 0.9, ratio: 2.0, index: 1.0, hum: 0.25, pan: 0.15 });
      vBlip(sfxBus, t, 200, 300, 0.25, { types: ["triangle", "sine"], mix: [0.8, 0.5], gain: 0.055, attack: 0.03 });
    } },
    ghostHeal: { throttle: 120, fn: function (t) {
      // soin du Fantôme : carillon doux et ascendant (mi mineur → sol), plus feutré que la batterie dorée
      [72, 76, 79].forEach(function (m, i) {
        vBell(sfxBus, t + i * 0.075, mtof(m), { gain: 0.07 + i * 0.006, dur: 0.85, ratio: 2.4, index: 0.95, hum: 0.22, pan: i === 1 ? 0.16 : -0.14 });
      });
      vBell(sfxBus, t + 0.24, mtof(84), { gain: 0.05, dur: 1.0, ratio: 3.0, index: 0.9, pan: 0.1 });
      vBlip(sfxBus, t, 196, 294, 0.3, { types: ["sine", "triangle"], mix: [0.9, 0.4], gain: 0.06, attack: 0.04 });
      vNoise(sfxBus, t + 0.04, 0.42, { type: "bandpass", f0: 1500, f1: 2300, q: 0.7, gain: 0.024, attack: 0.14, freqDur: 0.6 });
    } },
    fakePickup: { throttle: 120, fn: function (t) {
      // faux objet : glissando faussé et descendant + petit "pop" comique
      vBlip(sfxBus, t, 440, 130, 0.42, { types: ["triangle", "sawtooth"], mix: [0.7, 0.18], gain: 0.12, attack: 0.012 });
      vBlip(sfxBus, t + 0.08, 330, 92, 0.38, { types: ["sine", "square"], mix: [0.8, 0.12], gain: 0.075, attack: 0.012 });
      vDrum(sfxBus, t + 0.02, 130, 58, 0.24, { gain: 0.22, glide: 0.1 });
    } }
  };
  const SFX_ALIASES = {
    click: "uiClick", ui: "uiClick", button: "uiClick",
    uiReady: "ready", start: "ready", confirm: "ready", playerJoin: "join",
    gameStart: "matchStart", go: "matchStart",
    flashlight: "flashlightOn", torchOn: "flashlightOn", lightOn: "flashlightOn",
    torchOff: "flashlightOff", lightOff: "flashlightOff",
    hit: "beamHit", burn: "beamHit", beam: "beamHit", lightHit: "beamHit",
    ghostHurt: "ghostDamage", ghostHit: "ghostDamage", damage: "ghostDamage", ghostDamaged: "ghostDamage",
    vortex: "vortexRelease", vortexFire: "vortexRelease", vortexShot: "vortexRelease",
    vortexChargeStart: "vortexCharge", vortexStart: "vortexCharge",
    vortexStop: "vortexStop", vortexChargeStop: "vortexStop", vortexCancel: "vortexStop",
    ghostDash: "dash",
    faint: "trackerDown", fainted: "trackerDown", downed: "trackerDown", trackerFaint: "trackerDown", knockout: "trackerDown",
    revived: "revive", wake: "revive", trackerRevive: "revive",
    battery: "goldenBattery", golden: "goldenBattery", goldenBatteryPickup: "goldenBattery", batteryPickup: "goldenBattery",
    heal: "ghostHeal", ghostPickup: "ghostHeal", ghostHealPickup: "ghostHeal", healPickup: "ghostHeal", pickupHeal: "ghostHeal",
    fake: "fakePickup", itemFake: "fakePickup", fakeItem: "fakePickup", trap: "fakePickup",
    flash: "lightFlash", reveal: "lightFlash", lightReveal: "lightFlash", flashReveal: "lightFlash",
    swap: "roleSwap", roleSwapped: "roleSwap", roleswap: "roleSwap",
    cooking: "megaCooking", mega: "megaCooking", megaCookingPickup: "megaCooking", megaCook: "megaCooking", buff: "megaCooking",
    victory: "win", defeat: "lose", gameWin: "win", gameLose: "lose"
  };

  function playSfx(name, opts) {
    if (!name) return;
    const key = SFX_ALIASES[name] || name;
    if (key === "win" || key === "lose") { playStinger(key); return; }
    if (key === "vortexStop") { if (ctx) setVortexCharge(0); return; }
    if (key === "vortexCharge") {
      if (!ctx || muteState || ctx.state !== "running") return;
      const pn = perfNow();
      if (sfxLast.vortexCharge && pn - sfxLast.vortexCharge < 250) return;
      sfxLast.vortexCharge = pn;
      try { vortexChargeOnce(ctx.currentTime + 0.006); } catch (e) {}
      return;
    }
    if (!ctx || muteState) return;
    const def = SFX_DEFS[key]; if (!def) return;
    if (ctx.state !== "running") { tryResume(); return; }
    const pn = perfNow();
    if (def.throttle && sfxLast[key] && pn - sfxLast[key] < def.throttle) return;
    sfxLast[key] = pn;
    try { def.fn(ctx.currentTime + 0.006); } catch (e) {}
  }
  function playTone(freq, dur, type, gain, slideTo) {
    if (!ctx || muteState || ctx.state !== "running") return;
    try {
      vBlip(sfxBus, ctx.currentTime + 0.004, freq || 440, slideTo || freq || 440, Math.max(0.03, dur || 0.12), { types: [type || "sine", "sine"], mix: [1, 0.2], gain: clamp(gain == null ? 0.1 : gain, 0.005, 0.2), attack: 0.005 });
    } catch (e) {}
  }

  /* ---------------- État / sync avec le jeu ---------------- */
  function tryResume() {
    if (!ctx || muteState || hiddenSuspended) return;
    if (ctx.state === "suspended") { try { const p = ctx.resume(); if (p && p.catch) p.catch(function () {}); } catch (e) {} }
  }
  function syncGlobalMuted() {
    try { if (typeof muted !== "undefined") muted = muteState; } catch (e) {}
  }
  function setMuted(v) {
    v = !!v;
    if (v === muteState) { syncGlobalMuted(); saveMuted(); return; }
    muteState = v; syncGlobalMuted(); saveMuted();
    if (!ctx) return;
    applyMasterGain(0.12);
    if (muteState) {
      if (chargeTone) stopChargeTone(0.03);
      later(function () { if (muteState && ctx && ctx.state === "running") { try { const p = ctx.suspend(); if (p && p.catch) p.catch(function () {}); } catch (e) {} } }, 200);
    } else {
      tryResume();
      applyMode();
    }
  }
  function toggleMute() { setMuted(!muteState); return muteState; }
  function isMuted() { return muteState; }

  function unlock() {
    if (typeof window === "undefined") return;
    if (!ctx) {
      buildGraph();
      if (!ctx) return;
      startScheduler();
      try {
        ctx.onstatechange = function () {
          if (ctx.state === "running") { const t = ctx.currentTime; for (let i = 0; i < activeList.length; i++) if (activeList[i].nextTime < t) activeList[i].nextTime = t + 0.06; }
        };
      } catch (e) {}
    }
    if (muteState) {
      if (ctx.state === "running") { try { const p = ctx.suspend(); if (p && p.catch) p.catch(function () {}); } catch (e) {} }
      return;
    }
    tryResume();
    applyMode();
  }
  function startScheduler() {
    if (tickId != null) return;
    tickId = setInterval(function () { try { tick(); } catch (e) {} }, TICK_MS);
  }
  function stopAll() {
    for (const id of timers) clearTimeout(id);
    timers.clear();
    for (let i = 0; i < activeList.length; i++) { activeList[i].alive = false; teardown(activeList[i].nodes); }
    active.clear(); activeList.length = 0;
    zombies.forEach(function (tr) { teardown(tr.nodes); }); zombies.clear();
    if (chargeTone) stopChargeTone(0.04);
    modeKey = "stopped"; ambAppliedKey = "none"; nextHeart = 0;
    stingerLast = { kind: null, at: 0 }; sfxLast = {};
  }

  function setMusicState(next, extra) {
    if (typeof next === "string") next = Object.assign({ phase: next }, extra || {});
    else if (next && typeof next === "object") next = Object.assign({}, next);
    if (!next) return;
    ["phase", "role", "winner", "proximity", "hp", "timeLeft", "intensity", "finale"].forEach(function (k) {
      if (next[k] !== undefined) state[k] = next[k];
    });
    if (state.phase === "lobby" || state.phase === "title") state.phase = "menu";
    if (state.phase === "game") state.phase = "playing";
    if (state.phase === "gameover" || state.phase === "ended") state.phase = "over";
    if (state.phase !== "menu" && state.phase !== "room" && state.phase !== "playing" && state.phase !== "over") state.phase = "menu";
    recomputeLayers();
    applyMode();
    updateLayerGains();
  }

  function syncGame() {
    if (typeof phase === "undefined" || typeof players === "undefined") return;
    try {
      const me = (typeof myId !== "undefined" && myId != null) ? players[myId] : null;
      const role = me ? me.role : (state.role || null);
      const proxMax = (typeof PROX_MAX !== "undefined" && PROX_MAX > 0) ? PROX_MAX : 700;
      let proximity = 0;
      if (me && role === "tracker") {
        const gd = me.ghostDist == null ? proxMax : me.ghostDist;
        proximity = 1 - clamp(gd / proxMax, 0, 1);
      } else if (me && role === "ghost") {
        proximity = me.charging ? clamp(me.charge || 0, 0, 1) * 0.5 : 0;
      }
      const hp = (typeof ghostHealth === "number" && typeof ghostMaxHealth === "number" && ghostMaxHealth > 0) ? clamp(ghostHealth / ghostMaxHealth, 0, 1) : 1;
      setMusicState({
        phase: phase, role: role, proximity: proximity, hp: hp,
        timeLeft: (typeof timeLeft === "number" ? timeLeft : 300),
        winner: (typeof winnerKind !== "undefined" ? winnerKind : state.winner)
      });

      if (prev.phase !== phase) {
        prev.phase = phase;
        if (phase === "playing") playSfx("matchStart");
      }
      const playing = phase === "playing";

      // Échange de rôle : le rôle local change en cours de manche → feedback tactile + bascule musicale.
      if (playing && prev.role && role && prev.role !== role) playSfx("roleSwap");
      prev.role = role;

      // Lampe torche locale : allumage / extinction
      const shining = !!(playing && me && me.role === "tracker" && me.shining && !me.fainted && me.battery > 0);
      if (shining !== prev.shining) {
        prev.shining = shining;
        if (shining) playSfx("flashlightOn"); else playSfx("flashlightOff");
      }
      // Dégâts du fantôme
      if (playing && hp < prev.hp - 0.0003) {
        if (role === "ghost") playSfx("ghostDamage");
        else if (role === "tracker") playSfx("beamHit");
      }
      prev.hp = hp;
      // Révélation par la lumière
      if (playing && role !== "ghost") {
        let revealEdge = false;
        if (typeof isHost !== "undefined" && isHost && typeof revealedT === "number") {
          if (revealedT > 0 && prev.revealedT <= 0) revealEdge = true;
          prev.revealedT = revealedT;
        } else if (typeof ghostVisible !== "undefined") {
          const vis = !!ghostVisible && !(typeof ghostDashing !== "undefined" && ghostDashing);
          if (vis && !prev.vis) revealEdge = true;
          prev.vis = vis;
        }
        if (revealEdge) playSfx("lightFlash");
      }
      if (!playing) { prev.revealedT = 0; prev.vis = false; }
      // Charge de vortex (fantôme local)
      if (me && me.role === "ghost") setVortexCharge(playing && me.charging ? clamp(me.charge || 0, 0, 1) : 0);
      else if (chargeTone) setVortexCharge(0);
    } catch (e) {}
  }

  function getState() {
    return {
      unlocked: !!ctx, ctxState: ctx ? ctx.state : "none", muted: muteState, volume: volume,
      targetGain: targetGain(), mode: modeKey, map: ambKey, ambience: ambCur ? ambCur.id : null,
      tracks: activeList.map(function (tr) { return tr.key; }), zombies: zombies.size, timers: timers.size,
      layers: { tension: layers.tension, pulse: layers.pulse, perc: layers.perc, diss: layers.diss, heart: layers.heart, heartRate: layers.heartRate },
      finaleRamp: finaleRamp, charging: !!chargeTone, state: Object.assign({}, state)
    };
  }

  /* ---------------- API ---------------- */
  const GM = {
    unlock: unlock, resume: unlock, ensureContext: function () { unlock(); return ctx; }, ctx: function () { return ctx; },
    setMusicState: setMusicState, updateMusic: setMusicState,
    setPhase: function (ph) { setMusicState({ phase: ph }); },
    setRole: function (role) { setMusicState({ role: role }); },
    updateTension: function (o) { setMusicState(o || {}); },
    playSfx: playSfx, sfx: playSfx, playStinger: playStinger, playTone: playTone,
    setMuted: setMuted, toggleMute: toggleMute, isMuted: isMuted, setMutedState: function (v) { setMuted(v); },
    setVolume: setVolume, getVolume: getVolume,
    stopAll: stopAll, setVortexCharge: setVortexCharge, syncGame: syncGame, getState: getState
  };
  // Préférences chargées avant toute création du graphe audio (unlock différé au premier geste).
  loadAudioPrefs();
  if (typeof window !== "undefined") {
    window.GMAudio = GM;
    const onGesture = function () { try { unlock(); } catch (e) {} };
    ["pointerdown", "keydown", "touchend", "click"].forEach(function (ev) {
      window.addEventListener(ev, onGesture, { capture: true, passive: true });
    });
    if (typeof document !== "undefined") {
      document.addEventListener("visibilitychange", function () {
        if (!ctx) return;
        if (document.hidden) { hiddenSuspended = true; if (ctx.state === "running") { try { const p = ctx.suspend(); if (p && p.catch) p.catch(function () {}); } catch (e) {} } }
        else if (hiddenSuspended) { hiddenSuspended = false; tryResume(); }
      });
    }
    syncId = setInterval(function () { syncGame(); }, 150);
  }
})();
