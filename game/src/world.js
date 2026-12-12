// The run itself: one depth's state and rules. The interlocking heart of Lumen Tide —
//   · the TIDE rises and falls; low basins flood (slow, oil-hungry) and tide-gates
//     swing with it, so the shortest route keeps changing under your feet;
//   · SONAR inks the map and points at the exit, but the Warden hears every ping
//     and pathfinds to where you stood;
//   · LANTERN OIL is sight itself: as it drains your light shrinks, flasks refill it;
//   · CHART FRAGMENTS unseal the exit — no fragment, no way out, however fast you run.
// A wrong turn therefore costs time, oil, or a meeting with the Warden (+20s, back
// to the entrance). This module owns state transitions; render.js only draws them.

import { DEPTHS, PLAYER_WALK, PLAYER_SPRINT, PLAYER_RADIUS, SONAR_COOLDOWN,
         SONAR_RADIUS, OIL_DRAIN, OIL_FLASK, CATCH_PENALTY_SEC } from './config.js';
import { mulberry32, shuffle } from './random.js';
import { DIR, generateMaze, bfsDistances, bfsPath, farSpreadCells } from './maze.js';

export function createDepth(depthIndex, seed, carry) {
  const cfg = DEPTHS[depthIndex];
  const rng = mulberry32(seed + depthIndex * 7919);
  const { cols, rows } = cfg;
  const walls = generateMaze(cols, rows, rng);
  const start = [0, rows - 1];
  const dist = bfsDistances(walls, cols, rows, start[0], start[1], null);
  let exit = start, best = -1;
  for (let y = 0; y < rows; y++) for (let x = 0; x < cols; x++) {
    if (dist[y * cols + x] > best) { best = dist[y * cols + x]; exit = [x, y]; }
  }
  const banned = new Set([start[1] * cols + start[0], exit[1] * cols + exit[0]]);
  const fragCells = farSpreadCells(walls, cols, rows, start, cfg.fragments, rng, 8, banned);
  fragCells.forEach(([x, y]) => banned.add(y * cols + x));
  const flaskCells = farSpreadCells(walls, cols, rows, start, cfg.flasks, rng, 5, banned);

  // Tide-gates sit on open passages away from the entrance. Half open only at high
  // tide, half only at low — the maze graph literally rewires twice per cycle.
  const passages = [];
  for (let y = 0; y < rows; y++) for (let x = 0; x < cols; x++) {
    for (const i of [1, 2]) {                       // E and S edges, each passage once
      const d = DIR[i], nx = x + d.dx, ny = y + d.dy;
      if (nx >= cols || ny >= rows || (walls[y * cols + x] & d.bit)) continue;
      if (dist[y * cols + x] < 6) continue;
      if ((x === exit[0] && y === exit[1]) || (nx === exit[0] && ny === exit[1])) continue;
      passages.push({ x, y, dir: i });
    }
  }
  shuffle(rng, passages);
  const gates = passages.slice(0, cfg.gates).map((p, i) => ({
    ...p, kind: i % 2 === 0 ? 'high' : 'low', openAmount: 0,
  }));

  // Low basins: clusters of cells that flood first. Seeded by distance so the deep
  // end of the maze is the wettest — the exit approach is a timing problem.
  const basin = new Uint8Array(cols * rows);
  for (let y = 0; y < rows; y++) for (let x = 0; x < cols; x++) {
    const d = dist[y * cols + x];
    if (d > 5 && rng() < 0.16) basin[y * cols + x] = 1;
  }

  const wardenCells = farSpreadCells(walls, cols, rows, start, cfg.wardens, rng, 10, banned);
  return {
    cfg, depthIndex, seed, cols, rows, walls, start, exit, gates, basin,
    fragments: fragCells.map(([x, y]) => ({ x, y, taken: false })),
    flasks: flaskCells.map(([x, y]) => ({ x, y, taken: false })),
    player: { x: start[0] + 0.5, y: start[1] + 0.5, vx: 0, vy: 0, face: -Math.PI / 2,
              cellX: start[0], cellY: start[1], moving: false, sprinting: false, stepPhase: 0 },
    wardens: wardenCells.map(([x, y]) => ({
      x: x + 0.5, y: y + 0.5, homeX: x, homeY: y, state: 'dormant',
      path: null, pathI: 0, repath: 0, target: null, phase: rng() * 6.28,
    })),
    explored: new Uint8Array(cols * rows),
    breadcrumbs: new Uint8Array(cols * rows),
    chalk: [],
    oil: carry ? Math.max(55, carry.oil) : 100,
    time: 0, steps: 0, pings: 0, catches: 0, score: carry ? carry.score : 0,
    tidePhase: 0.18, tideLevel: 0, tideState: 'low', tideWarned: false,
    sonarCd: 0, pingRing: null, exitBearingUntil: -1, revealUntil: -1,
    toast: null, toastUntil: 0, flash: null, particles: [],
    waypoint: null, finished: false, grace: 1.2,
    stats: carry ? carry.stats : { time: 0, steps: 0, pings: 0, catches: 0, fragments: 0 },
  };
}

export function gateAt(state, x, y, dirIndex) {
  // An edge is named from one side only; check both directions of travel.
  for (const g of state.gates) {
    if (g.x === x && g.y === y && g.dir === dirIndex) return g;
    const d = DIR[g.dir];
    if (g.x + d.dx === x && g.y + d.dy === y && (g.dir + 2) % 4 === dirIndex) return g;
  }
  return null;
}

export function gateIsOpen(state, gate) {
  // Thresholds overlap at mid-tide: for a window both kinds stand open, so a route
  // is never sealed for a whole half-cycle — timing helps, waiting is never forced long.
  return gate.kind === 'high' ? state.tideLevel > 0.45 : state.tideLevel < 0.55;
}

export function blockedEdgeFn(state) {
  return (x, y, dirIndex) => {
    const g = gateAt(state, x, y, dirIndex);
    return g !== null && !gateIsOpen(state, g);
  };
}

export function isFlooded(state, cx, cy) {
  return state.basin[cy * state.cols + cx] === 1 && state.tideLevel > 0.62;
}

export function fragmentsHeld(state) {
  return state.fragments.filter((f) => f.taken).length;
}
export function exitUnsealed(state) {
  return fragmentsHeld(state) === state.fragments.length;
}
export function exploredShare(state) {
  let n = 0;
  for (const v of state.explored) n += v;
  return n / state.explored.length;
}

function toast(state, text, seconds = 3.2) {
  state.toast = text;
  state.toastUntil = state.time + seconds;
}

function burst(state, x, y, color, count = 16, speed = 1.6) {
  for (let i = 0; i < count; i++) {
    const a = Math.random() * Math.PI * 2, v = (0.3 + Math.random() * 0.7) * speed;
    state.particles.push({ x, y, vx: Math.cos(a) * v, vy: Math.sin(a) * v,
                           life: 0.7 + Math.random() * 0.5, age: 0, color, size: 2 + Math.random() * 3 });
  }
}

function revealAround(state, cx, cy, radius) {
  const { cols, rows } = state;
  for (let y = Math.max(0, cy - radius); y <= Math.min(rows - 1, cy + radius); y++) {
    for (let x = Math.max(0, cx - radius); x <= Math.min(cols - 1, cx + radius); x++) {
      if (Math.hypot(x - cx, y - cy) <= radius + 0.4) state.explored[y * cols + x] = 1;
    }
  }
}

// Wall segments near a point, as [x1,y1,x2,y2]; closed gates count as walls.
function nearbySegments(state, px, py) {
  const segs = [];
  const cx = Math.floor(px), cy = Math.floor(py);
  for (let y = cy - 1; y <= cy + 1; y++) for (let x = cx - 1; x <= cx + 1; x++) {
    if (x < 0 || y < 0 || x >= state.cols || y >= state.rows) continue;
    const w = state.walls[y * state.cols + x];
    if (w & 1) segs.push([x, y, x + 1, y]);
    if (w & 8) segs.push([x, y, x, y + 1]);
    if (y === state.rows - 1 && (w & 4)) segs.push([x, y + 1, x + 1, y + 1]);
    if (x === state.cols - 1 && (w & 2)) segs.push([x + 1, y, x + 1, y + 1]);
    for (let i = 0; i < 4; i++) {
      const g = gateAt(state, x, y, i);
      if (g && !gateIsOpen(state, g)) {
        if (i === 0) segs.push([x, y, x + 1, y]);
        if (i === 2) segs.push([x, y + 1, x + 1, y + 1]);
        if (i === 3) segs.push([x, y, x, y + 1]);
        if (i === 1) segs.push([x + 1, y, x + 1, y + 1]);
      }
    }
  }
  return segs;
}

function collide(state, body, radius) {
  for (const [x1, y1, x2, y2] of nearbySegments(state, body.x, body.y)) {
    const dx = x2 - x1, dy = y2 - y1;
    const len2 = dx * dx + dy * dy || 1;
    let t = ((body.x - x1) * dx + (body.y - y1) * dy) / len2;
    t = Math.max(0, Math.min(1, t));
    const px = x1 + t * dx, py = y1 + t * dy;
    let ox = body.x - px, oy = body.y - py;
    const d = Math.hypot(ox, oy);
    if (d > 0.0001 && d < radius) {
      ox /= d; oy /= d;
      body.x = px + ox * radius;
      body.y = py + oy * radius;
    } else if (d <= 0.0001) {
      body.x += radius;
    }
  }
  body.x = Math.max(radius, Math.min(state.cols - radius, body.x));
  body.y = Math.max(radius, Math.min(state.rows - radius, body.y));
}

export function sonarPing(state, sound) {
  if (state.sonarCd > 0 || state.finished) return false;
  state.sonarCd = SONAR_COOLDOWN;
  state.pings++; state.stats.pings++;
  const p = state.player;
  revealAround(state, Math.floor(p.x), Math.floor(p.y), Math.ceil(SONAR_RADIUS));
  state.pingRing = { x: p.x, y: p.y, age: 0 };
  state.exitBearingUntil = state.time + 3.5;
  state.revealUntil = state.time + 5;
  // The price of sight: every Warden now knows exactly where that sound came from.
  for (const w of state.wardens) {
    w.state = 'hunt';
    w.target = [Math.floor(p.x), Math.floor(p.y)];
    w.repath = 0;
  }
  toast(state, 'Sonar inks the map — and the Warden heard it.');
  if (sound) sound.ping();
  return true;
}

export function placeChalk(state, sound) {
  const cx = Math.floor(state.player.x), cy = Math.floor(state.player.y);
  const existing = state.chalk.findIndex((c) => c.x === cx && c.y === cy);
  if (existing >= 0) state.chalk.splice(existing, 1);
  else {
    if (state.chalk.length >= 14) state.chalk.shift();
    state.chalk.push({ x: cx, y: cy });
    if (sound) sound.chalk();
  }
}

export function setWaypoint(state, cx, cy) {
  const p = state.player;
  const path = bfsPath(state.walls, state.cols, state.rows,
                       Math.floor(p.x), Math.floor(p.y), cx, cy, blockedEdgeFn(state));
  state.waypoint = path && path.length > 1 ? { path, i: 1, tx: cx, ty: cy } : null;
  return state.waypoint !== null;
}

function updateTide(state, dt, sound) {
  const period = state.cfg.tidePeriod;
  const before = state.tideLevel;
  state.tidePhase = (state.tidePhase + dt / period) % 1;
  // Smooth level 0..1; long low, quick rise, held high, falling — a readable rhythm.
  const ph = state.tidePhase;
  state.tideLevel = ph < 0.38 ? 0.08 + ph * 0.35
    : ph < 0.52 ? 0.21 + (ph - 0.38) / 0.14 * 0.74
    : ph < 0.78 ? 0.95
    : 0.95 - (ph - 0.78) / 0.22 * 0.87;
  state.tideState = state.tideLevel > 0.62 ? 'high' : state.tideLevel < 0.35 ? 'low'
    : state.tideLevel > before ? 'rising' : 'falling';
  if (ph > 0.34 && ph < 0.38 && !state.tideWarned) {
    state.tideWarned = true;
    toast(state, 'The tide is turning — low basins flood, HIGH gates open.');
    if (sound) sound.tideWarn();
  }
  if (ph < 0.3) state.tideWarned = false;
  for (const g of state.gates) {
    const target = gateIsOpen(state, g) ? 1 : 0;
    if (target !== (g.openAmount > 0.5 ? 1 : 0) && Math.abs(g.openAmount - target) > 0.98 && sound) {
      sound.gateGroan(target === 1);
    }
    g.openAmount += Math.max(-dt * 0.9, Math.min(dt * 0.9, target - g.openAmount));
  }
}

function updatePlayer(state, dt, input, sound) {
  const p = state.player;
  let mx = input.moveX, my = input.moveY;
  if (mx !== 0 || my !== 0) state.waypoint = null;
  if (state.waypoint) {
    const wp = state.waypoint;
    const [tx, ty] = wp.path[wp.i];
    const dx = tx + 0.5 - p.x, dy = ty + 0.5 - p.y;
    if (Math.hypot(dx, dy) < 0.12) {
      wp.i++;
      if (wp.i >= wp.path.length) state.waypoint = null;
    } else { mx = dx; my = dy; }
  }
  const len = Math.hypot(mx, my);
  p.moving = len > 0.01;
  p.sprinting = p.moving && input.sprint && state.oil > 2;
  const flooded = isFlooded(state, Math.floor(p.x), Math.floor(p.y));
  let speed = p.sprinting ? PLAYER_SPRINT : PLAYER_WALK;
  if (flooded) speed *= 0.52;
  if (p.moving) {
    mx /= len; my /= len;
    p.face = Math.atan2(my, mx);
    p.x += mx * speed * dt;
    p.y += my * speed * dt;
    collide(state, p, PLAYER_RADIUS);
    const prevPhase = p.stepPhase;
    p.stepPhase += dt * speed * 2.4;
    if (Math.floor(prevPhase) !== Math.floor(p.stepPhase) && sound) sound.step(p.sprinting, flooded);
    if (flooded && Math.random() < dt * 14) {
      state.particles.push({ x: p.x, y: p.y + 0.2, vx: (Math.random() - 0.5) * 0.8,
        vy: -0.6 - Math.random() * 0.7, life: 0.45, age: 0, color: '#bfefff', size: 2 });
    }
  }
  const cx = Math.floor(p.x), cy = Math.floor(p.y);
  if (cx !== p.cellX || cy !== p.cellY) {
    p.cellX = cx; p.cellY = cy;
    state.steps++; state.stats.steps++;
    state.breadcrumbs[cy * state.cols + cx] = 1;
  }
  revealAround(state, cx, cy, 2);
  // Lantern: sight itself burns down; floodwater and sprinting burn it faster.
  state.oil = Math.max(0, state.oil - OIL_DRAIN * dt * (flooded ? 2.1 : 1) * (p.sprinting ? 1.5 : 1));
}

function updateWardens(state, dt, sound) {
  const p = state.player;
  for (const w of state.wardens) {
    w.phase += dt * 3;
    const wcx = Math.floor(w.x), wcy = Math.floor(w.y);
    const distToPlayer = Math.hypot(w.x - p.x, w.y - p.y);
    if (w.state === 'dormant') {
      if (distToPlayer < 3.2) { w.state = 'hunt'; w.target = [Math.floor(p.x), Math.floor(p.y)]; }
      else continue;
    }
    // It tracks you while close; otherwise it goes to the last sound it heard.
    if (distToPlayer < 4.5) w.target = [Math.floor(p.x), Math.floor(p.y)];
    w.repath -= dt;
    if (w.repath <= 0 && w.target) {
      w.repath = 0.45;
      w.path = bfsPath(state.walls, state.cols, state.rows, wcx, wcy,
                       w.target[0], w.target[1], blockedEdgeFn(state));
      w.pathI = w.path && w.path.length > 1 ? 1 : 0;
      if (!w.path) w.state = 'search';
    }
    let tx = p.x, ty = p.y;
    if (distToPlayer >= 1.1 && w.path && w.pathI < w.path.length) {
      [tx, ty] = [w.path[w.pathI][0] + 0.5, w.path[w.pathI][1] + 0.5];
      if (Math.hypot(tx - w.x, ty - w.y) < 0.14) w.pathI++;
    }
    const dx = tx - w.x, dy = ty - w.y, d = Math.hypot(dx, dy);
    if (d > 0.05) {
      const sp = state.cfg.wardenSpeed * (w.state === 'search' ? 0.7 : 1);
      w.x += (dx / d) * sp * dt;
      w.y += (dy / d) * sp * dt;
      collide(state, w, 0.30);
    }
    if (w.state === 'hunt' && w.target && wcx === w.target[0] && wcy === w.target[1]
        && distToPlayer >= 4.5) {
      w.state = 'search';
      w.target = [w.homeX, w.homeY];
      w.repath = 0;
    }
    if (w.state === 'search' && wcx === w.homeX && wcy === w.homeY) w.state = 'dormant';
    if (distToPlayer < 0.52 && state.grace <= 0) {
      state.catches++; state.stats.catches++;
      state.time += CATCH_PENALTY_SEC; state.stats.time += CATCH_PENALTY_SEC;
      state.oil = Math.max(12, state.oil - 26);
      state.flash = { color: 'rgba(255,60,60,', age: 0 };
      burst(state, p.x, p.y, '#ff7a6b', 22, 2.2);
      p.x = state.start[0] + 0.5; p.y = state.start[1] + 0.5;
      p.cellX = state.start[0]; p.cellY = state.start[1];
      state.waypoint = null;
      state.grace = 2.5;
      for (const other of state.wardens) { other.state = 'search'; other.target = [other.homeX, other.homeY]; other.repath = 0; }
      toast(state, `The Warden caught you. +${CATCH_PENALTY_SEC}s — back to the entrance, lantern dimmer.`, 4);
      if (sound) sound.caught();
    }
  }
}

function updatePickups(state, sound) {
  const p = state.player;
  for (const f of state.fragments) {
    if (!f.taken && Math.hypot(f.x + 0.5 - p.x, f.y + 0.5 - p.y) < 0.55) {
      f.taken = true;
      state.stats.fragments++;
      state.score += 500;
      burst(state, f.x + 0.5, f.y + 0.5, '#ffd98a', 26, 2);
      for (const w of state.wardens) {           // taking a fragment wakes the deep
        if (w.state === 'dormant') { w.state = 'hunt'; w.target = [Math.floor(p.x), Math.floor(p.y)]; w.repath = 0; }
      }
      if (exitUnsealed(state)) {
        toast(state, 'The chart is whole — the exit seal breaks. Run for the light!', 4.5);
        state.flash = { color: 'rgba(255,217,138,', age: 0 };
        if (sound) sound.unsealed();
      } else {
        toast(state, `Chart fragment ${fragmentsHeld(state)}/${state.fragments.length}. Something woke up…`);
        if (sound) sound.pickup();
      }
    }
  }
  for (const f of state.flasks) {
    if (!f.taken && Math.hypot(f.x + 0.5 - p.x, f.y + 0.5 - p.y) < 0.55) {
      f.taken = true;
      state.oil = Math.min(100, state.oil + OIL_FLASK);
      state.score += 50;
      burst(state, f.x + 0.5, f.y + 0.5, '#ffb37f', 14, 1.4);
      toast(state, 'Lantern oil +38. Your light pushes the dark back.', 2.2);
      if (sound) sound.flask();
    }
  }
}

// Returns 'exit' when the player steps through an unsealed exit, else null.
export function updateDepth(state, dt, input, sound) {
  if (state.finished) return null;
  state.time += dt; state.stats.time += dt;
  state.grace = Math.max(0, state.grace - dt);
  state.sonarCd = Math.max(0, state.sonarCd - dt);
  if (state.pingRing) { state.pingRing.age += dt; if (state.pingRing.age > 1.6) state.pingRing = null; }
  if (state.flash) { state.flash.age += dt; if (state.flash.age > 0.8) state.flash = null; }
  for (const pt of state.particles) {
    pt.age += dt; pt.x += pt.vx * dt; pt.y += pt.vy * dt; pt.vy += dt * 1.1;
  }
  state.particles = state.particles.filter((pt) => pt.age < pt.life);
  updateTide(state, dt, sound);
  updatePlayer(state, dt, input, sound);
  updateWardens(state, dt, sound);
  updatePickups(state, sound);
  const p = state.player;
  if (Math.floor(p.x) === state.exit[0] && Math.floor(p.y) === state.exit[1]) {
    if (exitUnsealed(state)) { state.finished = true; return 'exit'; }
    if (!state.sealedToastAt || state.time - state.sealedToastAt > 4) {
      state.sealedToastAt = state.time;
      toast(state, `Sealed. The exit needs all ${state.fragments.length} chart fragments (${fragmentsHeld(state)} held).`, 3.6);
      if (sound) sound.sealed();
    }
  }
  return null;
}

export function depthBonus(state) {
  const timeBonus = Math.max(0, Math.round((state.cfg.par - state.time) * 4));
  const exploreBonus = Math.round(exploredShare(state) * 300);
  return { timeBonus, exploreBonus, total: 1000 + timeBonus + exploreBonus };
}

export function ratingFor(stats, totalPar) {
  const ratio = stats.time / totalPar;
  if (ratio < 0.85 && stats.catches === 0) return 'S — Drowned Cartographer';
  if (ratio < 1.1) return 'A — Tide Reader';
  if (ratio < 1.45) return 'B — Lantern Keeper';
  return 'C — Still Breathing';
}
