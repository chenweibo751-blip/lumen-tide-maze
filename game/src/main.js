// Lumen Tide — entry point. Owns the screen state machine (title → five depths →
// victory), the frame loop, and wiring between input, world rules, sound and render.
// The game in one line: chart flooding labyrinths where the tide rewires the gates,
// lantern oil is sight, and every sonar ping that inks your map wakes the Warden.

import { VIEW_W, VIEW_H, HUD_H, PLAY_W, DEPTHS } from './config.js';
import { Input } from './input.js';
import { SoundEngine } from './audio.js';
import { createDepth, updateDepth, sonarPing, placeChalk, setWaypoint,
         depthBonus, ratingFor } from './world.js';
import { drawPlay, drawTitle, drawClear, drawVictory, cameraFor } from './render.js';
import { applyShot } from './shots.js';

const canvas = document.getElementById('game');
const ctx = canvas.getContext('2d');
const params = new URLSearchParams(location.search);
const shotName = params.get('shot');
const seedParam = params.get('seed');

function fitCanvas() {
  const scale = Math.min((window.innerWidth - 16) / VIEW_W, (window.innerHeight - 52) / VIEW_H);
  canvas.style.width = Math.floor(VIEW_W * scale) + 'px';
  canvas.style.height = Math.floor(VIEW_H * scale) + 'px';
}
window.addEventListener('resize', fitCanvas);
fitCanvas();

function loadBest() {
  try { return JSON.parse(localStorage.getItem('lumen-tide-best') || 'null'); }
  catch { return null; }
}

const app = {
  screen: 'title',
  seed: seedParam ? Number(seedParam) : Math.floor(Math.random() * 900000) + 1000,
  depth: null,
  depthStart: null,
  zoom: 1,
  paused: false,
  help: false,
  muted: false,
  mouse: { x: 500, y: 360 },
  best: loadBest(),
  newBest: false,
  rating: '',
  lastBonus: { total: 0, timeBonus: 0, exploreBonus: 0 },
};
app.depth = createDepth(0, app.seed, null);
app.depth.toast = 'Find the chart fragments. Mind the tide.';
app.depth.toastUntil = 6;

const input = new Input(canvas);
const sound = new SoundEngine();

if (shotName) {
  applyShot(app, shotName, app.seed);
  const stagedToast = app.depth.toast, stagedOil = app.depth.oil;
  // One zero-step update so tide level, gate amounts and HUD derive from the staged phase.
  updateDepth(app.depth, 0.001, { moveX: 0, moveY: 0, sprint: false }, null);
  app.depth.toast = stagedToast; app.depth.oil = stagedOil;
  for (const g of app.depth.gates) g.openAmount = g.kind === 'high'
    ? (app.depth.tideLevel > 0.55 ? 1 : 0) : (app.depth.tideLevel < 0.45 ? 1 : 0);
}

function snapshotCarry(state) {
  return { oil: state.oil, score: state.score, stats: { ...state.stats } };
}

function startDepth(index, carry) {
  app.depth = createDepth(index, app.seed, carry);
  app.depthStart = carry
    ? { oil: carry.oil, score: carry.score, stats: { ...carry.stats } }
    : { oil: 100, score: 0, stats: { time: 0, steps: 0, pings: 0, catches: 0, fragments: 0 } };
  app.screen = 'play';
  app.paused = false;
  const hints = [
    'Depth I — WASD to move. SPACE pings sonar… the Warden hears it.',
    'Depth II — ▲ gates open at high tide, ▼ at low. Plan around the water.',
    'Depth III — four fragments now. Your lantern is your sight; feed it.',
    'Depth IV — two Wardens patrol the cisterns. Chalk (C) marks your way back.',
    'Depth V — the Sunken Heart. Chart it whole and run for the light.',
  ];
  app.depth.toast = hints[index];
  app.depth.toastUntil = 5.5;
}

function startDescent() {
  if (!seedParam) app.seed = Math.floor(Math.random() * 900000) + 1000;
  app.newBest = false;
  startDepth(0, null);
}

function onDepthExit() {
  const bonus = depthBonus(app.depth);
  app.lastBonus = bonus;
  app.depth.score += bonus.total;
  if (app.depth.depthIndex >= DEPTHS.length - 1) {
    const totalPar = DEPTHS.reduce((sum, d) => sum + d.par, 0);
    app.rating = ratingFor(app.depth.stats, totalPar);
    const prev = app.best;
    if (!prev || app.depth.score > prev.score) {
      app.best = { time: Math.round(app.depth.stats.time), score: app.depth.score };
      app.newBest = true;
      try { localStorage.setItem('lumen-tide-best', JSON.stringify(app.best)); } catch { /* private mode */ }
    }
    app.screen = 'victory';
    sound.victory();
  } else {
    app.screen = 'clear';
    sound.depthClear();
  }
}

function advance() {
  sound.ensure();
  if (app.screen === 'title' || app.screen === 'victory') startDescent();
  else if (app.screen === 'clear') startDepth(app.depth.depthIndex + 1, snapshotCarry(app.depth));
}

function handleEvent(ev) {
  if (ev.type === 'click') {
    sound.ensure();
    if (app.screen !== 'play') { advance(); return; }
    if (app.paused || app.help) return;
    if (ev.button === 2) { sonarPing(app.depth, sound); return; }
    if (ev.x < PLAY_W && ev.y > HUD_H) {
      const cam = cameraFor(app.depth, app.zoom);
      const cx = Math.floor((ev.x + cam.camX) / cam.cell);
      const cy = Math.floor((ev.y - HUD_H + cam.camY) / cam.cell);
      if (cx >= 0 && cy >= 0 && cx < app.depth.cols && cy < app.depth.rows) {
        if (!setWaypoint(app.depth, cx, cy)) {
          app.depth.toast = 'No route there right now — a tide-gate is shut.';
          app.depth.toastUntil = app.depth.time + 2.4;
        }
      }
    }
    return;
  }
  if (ev.type !== 'key') return;
  const k = ev.key;
  if (k === 'm') { app.muted = sound.toggleMute(); return; }
  if (app.screen !== 'play') {
    if (k === 'enter' || k === ' ') advance();
    if (k === 'h') app.help = !app.help;
    return;
  }
  if (k === 'p' || k === 'escape') { app.paused = !app.paused; app.help = false; return; }
  if (k === 'h') { app.help = !app.help; return; }
  if (app.paused || app.help) return;
  sound.ensure();
  if (k === ' ' || k === 'f') sonarPing(app.depth, sound);
  else if (k === 'c') placeChalk(app.depth, sound);
  else if (k === 'r') startDepth(app.depth.depthIndex, app.depthStart);
}

let last = performance.now();
function frame(nowMs) {
  requestAnimationFrame(frame);
  const now = nowMs / 1000;
  let dt = Math.min(0.05, (nowMs - last) / 1000);
  last = nowMs;
  app.mouse = input.mouse;
  if (input.zoomDelta !== 0) {
    app.zoom = Math.max(0.72, Math.min(1.45, app.zoom + input.zoomDelta * 0.09));
    input.zoomDelta = 0;
  }
  for (const ev of input.drain()) handleEvent(ev);
  if (!shotName && app.screen === 'play' && !app.paused && !app.help) {
    const result = updateDepth(app.depth, dt, input.axes(), sound);
    if (result === 'exit') onDepthExit();
    const nearest = Math.min(...app.depth.wardens.map(
      (w) => Math.hypot(w.x - app.depth.player.x, w.y - app.depth.player.y)));
    sound.heartbeat(Math.max(0, 1 - nearest / 6.5), now);
  }
  if (app.screen === 'title') drawTitle(ctx, app, now);
  else if (app.screen === 'clear') drawClear(ctx, app, now);
  else if (app.screen === 'victory') drawVictory(ctx, app, now);
  else drawPlay(ctx, app, now);
}
requestAnimationFrame(frame);
