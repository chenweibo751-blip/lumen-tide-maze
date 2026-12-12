// Deterministic screenshot scenes (?shot=play|sonar|deep|end&seed=N). Each scene puts
// the real game into a real mid-run state — player partway along the true route to the
// exit, chart inked where they have walked, tide mid-turn, Warden awake — so the four
// submitted screenshots show the systems interlocking, not a staged mock-up.

import { bfsPath } from './maze.js';
import { createDepth, sonarPing } from './world.js';

function stageAlongRoute(state, routeFrac, { fragmentsTaken, time, steps, oil, tidePhase }) {
  const path = bfsPath(state.walls, state.cols, state.rows,
                       state.start[0], state.start[1], state.exit[0], state.exit[1], null);
  const idx = Math.min(path.length - 2, Math.floor(path.length * routeFrac));
  const [cx, cy] = path[idx];
  state.player.x = cx + 0.5; state.player.y = cy + 0.5;
  state.player.cellX = cx; state.player.cellY = cy;
  const [nx, ny] = path[idx + 1];
  state.player.face = Math.atan2(ny - cy, nx - cx);
  // Ink the chart along the walked route with a lantern-width brush, plus breadcrumbs.
  for (let i = 0; i <= idx; i++) {
    const [x, y] = path[i];
    state.breadcrumbs[y * state.cols + x] = 1;
    for (let dy = -2; dy <= 2; dy++) for (let dx = -2; dx <= 2; dx++) {
      const ex = x + dx, ey = y + dy;
      if (ex < 0 || ey < 0 || ex >= state.cols || ey >= state.rows) continue;
      if (Math.hypot(dx, dy) <= 2.4) state.explored[ey * state.cols + ex] = 1;
    }
  }
  state.fragments.forEach((f, i) => { f.taken = i < fragmentsTaken; });
  state.time = time; state.steps = steps; state.oil = oil;
  state.tidePhase = tidePhase;
  state.score = fragmentsTaken * 500 + 150;
  state.stats = { time, steps, pings: 4, catches: 1, fragments: fragmentsTaken };
  state.pings = 4; state.catches = 1;
  // Warden a few cells behind on the same route, hunting — eyes in frame.
  const behind = path[Math.max(0, idx - 4)];
  const w = state.wardens[0];
  w.x = behind[0] + 0.5; w.y = behind[1] + 0.5;
  w.state = 'hunt'; w.target = [cx, cy];
  if (state.wardens[1]) {
    const ahead = path[Math.min(path.length - 1, idx + 6)];
    state.wardens[1].x = ahead[0] + 0.5; state.wardens[1].y = ahead[1] + 0.5;
    state.wardens[1].state = 'hunt'; state.wardens[1].target = [cx, cy];
  }
  state.chalk = [path[Math.max(0, idx - 7)], path[Math.max(0, idx - 12)]]
    .map(([x, y]) => ({ x, y }));
  return state;
}

export function applyShot(app, name, seed) {
  if (name === 'play') {
    app.depth = stageAlongRoute(createDepth(0, seed, null), 0.52,
      { fragmentsTaken: 2, time: 107, steps: 148, oil: 68, tidePhase: 0.60 });
    app.depth.toast = 'High tide: basins flooded, ▲ gates open — the Warden is hunting.';
    app.depth.toastUntil = app.depth.time + 30;
    app.screen = 'play';
  } else if (name === 'sonar') {
    app.depth = stageAlongRoute(createDepth(1, seed, null), 0.44,
      { fragmentsTaken: 1, time: 96, steps: 121, oil: 81, tidePhase: 0.30 });
    sonarPing(app.depth, null);                    // real ping: ring, bearing, reveal, Warden target
    app.depth.pingRing.age = 0.42;
    app.depth.toast = 'Sonar inks the map — and the Warden heard it.';
    app.depth.toastUntil = app.depth.time + 30;
    app.screen = 'play';
  } else if (name === 'deep') {
    app.depth = stageAlongRoute(createDepth(2, seed, null), 0.63,
      { fragmentsTaken: 3, time: 171, steps: 236, oil: 34, tidePhase: 0.66 });
    app.depth.toast = 'Oil low: your light is shrinking. A flask glows somewhere near…';
    app.depth.toastUntil = app.depth.time + 30;
    app.screen = 'play';
  } else if (name === 'end') {
    app.depth = stageAlongRoute(createDepth(4, seed, null), 0.9,
      { fragmentsTaken: 4, time: 248, steps: 412, oil: 57, tidePhase: 0.45 });
    app.depth.score = 6840;
    app.depth.stats = { time: 1036, steps: 1493, pings: 23, catches: 2, fragments: 18 };
    app.rating = 'A — Tide Reader';
    app.newBest = true;
    app.screen = 'victory';
  }
  return app;
}
