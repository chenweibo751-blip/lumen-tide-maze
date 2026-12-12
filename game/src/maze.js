// Maze carving and pathfinding. Cells carry a wall bitmask (N=1,E=2,S=4,W=8).
// A recursive backtracker carves a perfect maze, then a few walls are knocked through
// to make loops — loops are what let you dodge the Warden and reroute around a flood.

import { shuffle } from './random.js';

export const DIR = [
  { dx: 0, dy: -1, bit: 1, opp: 4, name: 'N' },
  { dx: 1, dy: 0, bit: 2, opp: 8, name: 'E' },
  { dx: 0, dy: 1, bit: 4, opp: 1, name: 'S' },
  { dx: -1, dy: 0, bit: 8, opp: 2, name: 'W' },
];

export function generateMaze(cols, rows, rng) {
  const walls = new Uint8Array(cols * rows).fill(15);
  const seen = new Uint8Array(cols * rows);
  const stack = [[0, rows - 1]];
  seen[(rows - 1) * cols] = 1;
  while (stack.length) {
    const [cx, cy] = stack[stack.length - 1];
    const options = [];
    for (const d of DIR) {
      const nx = cx + d.dx, ny = cy + d.dy;
      if (nx < 0 || ny < 0 || nx >= cols || ny >= rows) continue;
      if (!seen[ny * cols + nx]) options.push(d);
    }
    if (!options.length) { stack.pop(); continue; }
    const d = options[Math.floor(rng() * options.length)];
    const nx = cx + d.dx, ny = cy + d.dy;
    walls[cy * cols + cx] &= ~d.bit;
    walls[ny * cols + nx] &= ~d.opp;
    seen[ny * cols + nx] = 1;
    stack.push([nx, ny]);
  }
  // Knock through ~7% of remaining interior walls to create escape loops.
  const knock = Math.floor(cols * rows * 0.07);
  for (let i = 0; i < knock; i++) {
    const cx = 1 + Math.floor(rng() * (cols - 2));
    const cy = 1 + Math.floor(rng() * (rows - 2));
    const d = DIR[Math.floor(rng() * 4)];
    const nx = cx + d.dx, ny = cy + d.dy;
    walls[cy * cols + cx] &= ~d.bit;
    walls[ny * cols + nx] &= ~d.opp;
  }
  return walls;
}

// Neighbours reachable from a cell. `blockedEdge(x,y,dirIndex)` may veto a passage
// (a closed tide-gate), which is how the tide rewrites the route graph live.
export function neighbours(walls, cols, rows, x, y, blockedEdge) {
  const out = [];
  const w = walls[y * cols + x];
  for (let i = 0; i < 4; i++) {
    const d = DIR[i];
    if (w & d.bit) continue;
    const nx = x + d.dx, ny = y + d.dy;
    if (nx < 0 || ny < 0 || nx >= cols || ny >= rows) continue;
    if (blockedEdge && blockedEdge(x, y, i)) continue;
    out.push([nx, ny]);
  }
  return out;
}

// Breadth-first distances from (sx,sy); -1 = unreachable under current gate state.
export function bfsDistances(walls, cols, rows, sx, sy, blockedEdge) {
  const dist = new Int32Array(cols * rows).fill(-1);
  const queue = [sx, sy];
  dist[sy * cols + sx] = 0;
  for (let head = 0; head < queue.length; head += 2) {
    const x = queue[head], y = queue[head + 1];
    for (const [nx, ny] of neighbours(walls, cols, rows, x, y, blockedEdge)) {
      if (dist[ny * cols + nx] === -1) {
        dist[ny * cols + nx] = dist[y * cols + x] + 1;
        queue.push(nx, ny);
      }
    }
  }
  return dist;
}

// Shortest cell path from A to B (inclusive), or null when gates/flood seal it off.
export function bfsPath(walls, cols, rows, sx, sy, tx, ty, blockedEdge) {
  if (sx === tx && sy === ty) return [[sx, sy]];
  const prev = new Int32Array(cols * rows).fill(-2);
  const queue = [sx, sy];
  prev[sy * cols + sx] = -1;
  for (let head = 0; head < queue.length; head += 2) {
    const x = queue[head], y = queue[head + 1];
    for (const [nx, ny] of neighbours(walls, cols, rows, x, y, blockedEdge)) {
      if (prev[ny * cols + nx] !== -2) continue;
      prev[ny * cols + nx] = y * cols + x;
      if (nx === tx && ny === ty) {
        const path = [];
        let cur = ty * cols + tx;
        while (cur !== -1) { path.push([cur % cols, Math.floor(cur / cols)]); cur = prev[cur]; }
        return path.reverse();
      }
      queue.push(nx, ny);
    }
  }
  return null;
}

export function deadEnds(walls, cols, rows) {
  const out = [];
  for (let y = 0; y < rows; y++) for (let x = 0; x < cols; x++) {
    const w = walls[y * cols + x];
    const open = 4 - [1, 2, 4, 8].filter((b) => w & b).length;
    if (open === 1) out.push([x, y]);
  }
  return out;
}

// Pick `count` cells far from `from` and spread apart — fragment and flask placement,
// so no two prizes sit in the same corner and none is a freebie next to the entrance.
export function farSpreadCells(walls, cols, rows, from, count, rng, minDist, banned) {
  const dist = bfsDistances(walls, cols, rows, from[0], from[1], null);
  let candidates = [];
  for (let y = 0; y < rows; y++) for (let x = 0; x < cols; x++) {
    if (dist[y * cols + x] >= minDist && !banned.has(y * cols + x)) candidates.push([x, y, dist[y * cols + x]]);
  }
  shuffle(rng, candidates);
  candidates.sort((a, b) => b[2] - a[2]);
  candidates = candidates.slice(0, Math.max(count * 6, count));
  const chosen = [];
  for (const c of candidates) {
    if (chosen.length >= count) break;
    if (chosen.every(([x, y]) => Math.abs(x - c[0]) + Math.abs(y - c[1]) >= 5)) chosen.push([c[0], c[1]]);
  }
  for (const c of candidates) {           // relax spacing if the maze is tight
    if (chosen.length >= count) break;
    if (!chosen.some(([x, y]) => x === c[0] && y === c[1])) chosen.push([c[0], c[1]]);
  }
  return chosen;
}
