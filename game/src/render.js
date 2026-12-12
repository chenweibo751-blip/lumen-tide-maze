// All drawing. The camera follows the cartographer through a lantern-lit labyrinth;
// unexplored dark is real dark, so the right-hand chart filling in as you walk (and
// inking wide on a sonar ping) is the record of the run. HUD, tide gauge, minimap,
// title, depth-clear and victory screens all live here; world.js owns the rules.

import { VIEW_W, VIEW_H, HUD_H, PANEL_W, PLAY_W, PLAY_H, SONAR_COOLDOWN, formatTime } from './config.js';
import { cellHash } from './random.js';
import { gateAt, gateIsOpen, isFlooded, fragmentsHeld, exitUnsealed, exploredShare } from './world.js';

const FONT = 'system-ui, "Segoe UI", sans-serif';
export const CELL = 56;

export function cameraFor(state, zoom) {
  const cell = CELL * zoom;
  const p = state.player;
  let camX = p.x * cell - PLAY_W / 2;
  let camY = p.y * cell - PLAY_H / 2;
  camX = Math.max(-cell, Math.min(state.cols * cell - PLAY_W + cell, camX));
  camY = Math.max(-cell, Math.min(state.rows * cell - PLAY_H + cell, camY));
  if (state.cols * cell < PLAY_W) camX = (state.cols * cell - PLAY_W) / 2;
  if (state.rows * cell < PLAY_H) camY = (state.rows * cell - PLAY_H) / 2;
  return { camX, camY, cell };
}

function rr(ctx, x, y, w, h, r) {
  ctx.beginPath();
  ctx.moveTo(x + r, y);
  ctx.arcTo(x + w, y, x + w, y + h, r);
  ctx.arcTo(x + w, y + h, x, y + h, r);
  ctx.arcTo(x, y + h, x, y, r);
  ctx.arcTo(x, y, x + w, y, r);
  ctx.closePath();
}

function text(ctx, str, x, y, { size = 15, color = '#e8f4f0', weight = 600, align = 'left', alpha = 1 } = {}) {
  ctx.save();
  ctx.globalAlpha = alpha;
  ctx.fillStyle = color;
  ctx.font = `${weight} ${size}px ${FONT}`;
  ctx.textAlign = align;
  ctx.textBaseline = 'middle';
  ctx.fillText(str, x, y);
  ctx.restore();
}

function drawFloorAndWalls(ctx, state, cam, now) {
  const { camX, camY, cell } = cam;
  const pal = state.cfg.palette;
  const x0 = Math.max(0, Math.floor(camX / cell) - 1), x1 = Math.min(state.cols - 1, Math.ceil((camX + PLAY_W) / cell) + 1);
  const y0 = Math.max(0, Math.floor(camY / cell) - 1), y1 = Math.min(state.rows - 1, Math.ceil((camY + PLAY_H) / cell) + 1);
  for (let y = y0; y <= y1; y++) for (let x = x0; x <= x1; x++) {
    const px = x * cell - camX, py = y * cell - camY + HUD_H;
    ctx.fillStyle = (x + y) % 2 === 0 ? pal.floorA : pal.floorB;
    ctx.fillRect(px, py, cell + 1, cell + 1);
    // worn stone speckle, stable per cell
    ctx.fillStyle = 'rgba(255,255,255,0.05)';
    for (let i = 0; i < 3; i++) {
      const hx = cellHash(x, y, i * 7 + 1), hy = cellHash(x, y, i * 13 + 3);
      ctx.fillRect(px + hx * cell * 0.85, py + hy * cell * 0.85, 3, 2);
    }
    if (state.basin[y * state.cols + x]) {
      // low basin: damp sheen always, real animated water when the tide covers it
      const flooded = isFlooded(state, x, y);
      ctx.fillStyle = flooded ? pal.water : 'rgba(70,150,170,0.20)';
      ctx.globalAlpha = flooded ? 0.78 : 1;
      rr(ctx, px + 3, py + 3, cell - 6, cell - 6, 8); ctx.fill();
      ctx.globalAlpha = 1;
      if (flooded) {
        ctx.strokeStyle = 'rgba(210,245,255,0.55)';
        ctx.lineWidth = 1.6;
        for (let i = 0; i < 2; i++) {
          const wy = py + cell * (0.32 + i * 0.34) + Math.sin(now * 2.2 + x * 1.7 + y + i * 2) * 2.5;
          ctx.beginPath();
          ctx.moveTo(px + 7, wy);
          ctx.quadraticCurveTo(px + cell / 2, wy - 4, px + cell - 7, wy);
          ctx.stroke();
        }
      } else {
        text(ctx, '≈', px + cell / 2, py + cell / 2, { size: 17, color: 'rgba(150,220,235,0.5)', align: 'center' });
      }
    }
    if (state.breadcrumbs[y * state.cols + x]) {
      ctx.fillStyle = 'rgba(255,240,200,0.30)';
      ctx.beginPath(); ctx.arc(px + cell / 2, py + cell / 2, 2.4, 0, 6.29); ctx.fill();
    }
  }
  // chalk marks
  for (const c of state.chalk) {
    const px = c.x * cell - camX + cell / 2, py = c.y * cell - camY + HUD_H + cell / 2;
    ctx.strokeStyle = 'rgba(255,255,255,0.9)'; ctx.lineWidth = 3; ctx.lineCap = 'round';
    ctx.beginPath();
    ctx.moveTo(px - 8, py - 8); ctx.lineTo(px + 8, py + 8);
    ctx.moveTo(px + 8, py - 8); ctx.lineTo(px - 8, py + 8);
    ctx.stroke();
  }
  drawExit(ctx, state, cam, now);
  drawPickups(ctx, state, cam, now);
  // walls: thick stone with a lit top edge, drawn as segments so corners join cleanly
  const thick = cell * 0.20;
  ctx.lineCap = 'square';
  const segments = [];
  for (let y = y0; y <= y1; y++) for (let x = x0; x <= x1; x++) {
    const w = state.walls[y * state.cols + x];
    if (w & 1) segments.push([x, y, x + 1, y]);
    if (w & 8) segments.push([x, y, x, y + 1]);
    if (y === state.rows - 1 && (w & 4)) segments.push([x, y + 1, x + 1, y + 1]);
    if (x === state.cols - 1 && (w & 2)) segments.push([x + 1, y, x + 1, y + 1]);
  }
  for (const pass of [0, 1]) {
    ctx.strokeStyle = pass === 0 ? pal.wallDark : pal.wall;
    ctx.lineWidth = pass === 0 ? thick + 5 : thick;
    ctx.beginPath();
    for (const [ax, ay, bx, by] of segments) {
      ctx.moveTo(ax * cell - camX, ay * cell - camY + HUD_H + (pass === 0 ? 3 : 0));
      ctx.lineTo(bx * cell - camX, by * cell - camY + HUD_H + (pass === 0 ? 3 : 0));
    }
    ctx.stroke();
  }
  ctx.strokeStyle = pal.wallTop; ctx.lineWidth = 2.4;
  ctx.beginPath();
  for (const [ax, ay, bx, by] of segments) {
    ctx.moveTo(ax * cell - camX, ay * cell - camY + HUD_H - thick / 2 + 1);
    ctx.lineTo(bx * cell - camX, by * cell - camY + HUD_H - thick / 2 + 1);
  }
  ctx.stroke();
  drawGates(ctx, state, cam, now);
}

function drawGates(ctx, state, cam, now) {
  const { camX, camY, cell } = cam;
  for (const g of state.gates) {
    const horiz = g.dir === 2;                       // S edge: bars run horizontally
    const ex = (g.x + (horiz ? 0 : 1)) * cell - camX;
    const ey = (g.y + (horiz ? 1 : 0)) * cell - camY + HUD_H;
    if (ex < -cell || ey < HUD_H - cell || ex > PLAY_W + cell || ey > VIEW_H + cell) continue;
    const open = gateIsOpen(state, g);
    const slide = g.openAmount * cell * 0.82;        // bars retract as the gate opens
    const color = g.kind === 'high' ? '#57c8ff' : '#ffc46b';
    // posts
    ctx.fillStyle = '#0d2229';
    if (horiz) { ctx.fillRect(ex - 4, ey - 7, 8, 14); ctx.fillRect(ex + cell - 4, ey - 7, 8, 14); }
    else { ctx.fillRect(ex - 7, ey - 4, 14, 8); ctx.fillRect(ex - 7, ey + cell - 4, 14, 8); }
    // bars
    ctx.strokeStyle = color; ctx.lineWidth = 4; ctx.lineCap = 'round';
    ctx.globalAlpha = 0.35 + 0.65 * (1 - g.openAmount);
    for (let i = 0; i < 5; i++) {
      const t = (i + 0.5) / 5 * cell;
      ctx.beginPath();
      if (horiz) { ctx.moveTo(ex + t, ey - cell * 0.16 + slide * 0.2); ctx.lineTo(ex + t, ey + cell * 0.16 - slide * 0.55); }
      else { ctx.moveTo(ex - cell * 0.16 + slide * 0.2, ey + t); ctx.lineTo(ex + cell * 0.16 - slide * 0.55, ey + t); }
      ctx.stroke();
    }
    ctx.globalAlpha = 1;
    // tide badge: which water opens this gate
    const bx = horiz ? ex + cell / 2 : ex, by = horiz ? ey : ey + cell / 2;
    ctx.fillStyle = 'rgba(4,20,26,0.88)';
    ctx.beginPath(); ctx.arc(bx, by, 11, 0, 6.29); ctx.fill();
    ctx.strokeStyle = color; ctx.lineWidth = 1.6; ctx.stroke();
    text(ctx, g.kind === 'high' ? '▲' : '▼', bx, by + 0.5, { size: 10, color, align: 'center' });
    if (!open) text(ctx, g.kind === 'high' ? 'HIGH' : 'LOW', bx, by + 19, { size: 9, color, align: 'center', weight: 800 });
  }
}

function drawExit(ctx, state, cam, now) {
  const { camX, camY, cell } = cam;
  const [ex, ey] = state.exit;
  const px = ex * cell - camX, py = ey * cell - camY + HUD_H;
  if (px < -cell * 2 || py < HUD_H - cell * 2 || px > PLAY_W + cell || py > VIEW_H + cell) return;
  const unsealed = exitUnsealed(state);
  const pulse = 0.6 + 0.4 * Math.sin(now * 3);
  const grad = ctx.createRadialGradient(px + cell / 2, py + cell / 2, 4, px + cell / 2, py + cell / 2, cell * 0.95);
  grad.addColorStop(0, unsealed ? `rgba(255,233,168,${0.75 * pulse + 0.25})` : 'rgba(140,160,170,0.35)');
  grad.addColorStop(1, 'rgba(255,233,168,0)');
  ctx.fillStyle = grad;
  ctx.fillRect(px - cell / 2, py - cell / 2, cell * 2, cell * 2);
  // arch doorway
  ctx.fillStyle = unsealed ? '#ffe9a8' : '#5a6d72';
  rr(ctx, px + cell * 0.22, py + cell * 0.10, cell * 0.56, cell * 0.82, cell * 0.26); ctx.fill();
  ctx.fillStyle = unsealed ? '#fff7dd' : '#33444a';
  rr(ctx, px + cell * 0.31, py + cell * 0.19, cell * 0.38, cell * 0.73, cell * 0.19); ctx.fill();
  text(ctx, 'EXIT', px + cell / 2, py + cell * 0.52, { size: 13, color: unsealed ? '#7a5a12' : '#b9cdd2', align: 'center', weight: 900 });
  if (!unsealed) {
    // seal chains: one link per missing fragment
    ctx.strokeStyle = 'rgba(20,30,34,0.85)'; ctx.lineWidth = 4;
    for (let i = 0; i < state.fragments.length - fragmentsHeld(state); i++) {
      const ly = py + cell * (0.30 + i * 0.16);
      ctx.beginPath(); ctx.moveTo(px + cell * 0.18, ly); ctx.lineTo(px + cell * 0.82, ly + 5); ctx.stroke();
    }
    text(ctx, `SEALED ${fragmentsHeld(state)}/${state.fragments.length}`, px + cell / 2, py - 8,
         { size: 11, color: '#ffd98a', align: 'center', weight: 900 });
  }
}

function drawPickups(ctx, state, cam, now) {
  const { camX, camY, cell } = cam;
  for (const f of state.fragments) {
    if (f.taken) continue;
    const px = f.x * cell - camX + cell / 2, py = f.y * cell - camY + HUD_H + cell / 2 + Math.sin(now * 2.4 + f.x) * 3;
    const glow = ctx.createRadialGradient(px, py, 2, px, py, cell * 0.55);
    glow.addColorStop(0, 'rgba(255,217,138,0.55)'); glow.addColorStop(1, 'rgba(255,217,138,0)');
    ctx.fillStyle = glow; ctx.fillRect(px - cell / 2, py - cell / 2, cell, cell);
    ctx.save(); ctx.translate(px, py); ctx.rotate(Math.sin(now * 1.8 + f.y) * 0.35);
    ctx.fillStyle = '#ffe9a8';
    ctx.beginPath(); ctx.moveTo(0, -15); ctx.lineTo(11, 4); ctx.lineTo(3, 14); ctx.lineTo(-9, 9); ctx.lineTo(-12, -5); ctx.closePath(); ctx.fill();
    ctx.strokeStyle = '#b98a2e'; ctx.lineWidth = 1.6; ctx.stroke();
    ctx.strokeStyle = 'rgba(122,90,18,0.8)';
    ctx.beginPath(); ctx.moveTo(-7, -2); ctx.quadraticCurveTo(0, -7, 7, -1); ctx.moveTo(-5, 5); ctx.quadraticCurveTo(1, 1, 6, 6); ctx.stroke();
    ctx.restore();
  }
  for (const f of state.flasks) {
    if (f.taken) continue;
    const px = f.x * cell - camX + cell / 2, py = f.y * cell - camY + HUD_H + cell / 2;
    const glow = ctx.createRadialGradient(px, py, 2, px, py, cell * 0.42);
    glow.addColorStop(0, 'rgba(255,179,127,0.5)'); glow.addColorStop(1, 'rgba(255,179,127,0)');
    ctx.fillStyle = glow; ctx.fillRect(px - cell / 2, py - cell / 2, cell, cell);
    ctx.fillStyle = '#8a5a2b'; rr(ctx, px - 4, py - 14, 8, 7, 2); ctx.fill();
    ctx.fillStyle = '#ffb37f'; rr(ctx, px - 8, py - 8, 16, 20, 6); ctx.fill();
    ctx.fillStyle = 'rgba(255,240,210,0.85)'; rr(ctx, px - 5, py - 4, 5, 12, 2); ctx.fill();
    text(ctx, 'OIL', px, py + 20, { size: 9, color: '#ffcf9e', align: 'center', weight: 800 });
  }
}

function drawPlayer(ctx, state, cam, now) {
  const { camX, camY, cell } = cam;
  const p = state.player;
  const px = p.x * cell - camX, py = p.y * cell - camY + HUD_H;
  const bob = p.moving ? Math.sin(p.stepPhase * Math.PI) * 2.2 : Math.sin(now * 2) * 0.8;
  ctx.save();
  ctx.translate(px, py); ctx.scale(1.32, 1.32); ctx.translate(-px, -py);
  if (state.grace > 0 && Math.floor(now * 8) % 2 === 0) ctx.globalAlpha = 0.55;
  ctx.fillStyle = 'rgba(0,0,0,0.35)';
  ctx.beginPath(); ctx.ellipse(px, py + 15, 13, 5, 0, 0, 6.29); ctx.fill();
  // cloak
  const sway = Math.sin(p.stepPhase * Math.PI) * (p.moving ? 3 : 0.6);
  ctx.fillStyle = '#1f7a72';
  ctx.beginPath();
  ctx.moveTo(px, py - 14 + bob);
  ctx.quadraticCurveTo(px + 14, py + 2 + bob, px + 10 + sway, py + 16);
  ctx.quadraticCurveTo(px, py + 11, px - 10 + sway, py + 16);
  ctx.quadraticCurveTo(px - 14, py + 2 + bob, px, py - 14 + bob);
  ctx.fill();
  ctx.fillStyle = '#2b9a8e';
  ctx.beginPath(); ctx.arc(px, py - 12 + bob, 9.5, 0, 6.29); ctx.fill();   // hood
  ctx.fillStyle = '#f2c99a';
  ctx.beginPath(); ctx.arc(px + Math.cos(p.face) * 3, py - 11 + bob + Math.sin(p.face) * 2, 6, 0, 6.29); ctx.fill();
  // lantern in the facing hand
  const lx = px + Math.cos(p.face) * 17, ly = py + Math.sin(p.face) * 10 + 4 + bob;
  ctx.strokeStyle = '#5a4326'; ctx.lineWidth = 2.4;
  ctx.beginPath(); ctx.moveTo(px + Math.cos(p.face) * 8, py + 2 + bob); ctx.lineTo(lx, ly - 6); ctx.stroke();
  ctx.fillStyle = '#3a2c18'; rr(ctx, lx - 6, ly - 7, 12, 15, 3); ctx.fill();
  ctx.fillStyle = '#ffd98a'; rr(ctx, lx - 4, ly - 4, 8, 9, 2); ctx.fill();
  ctx.globalAlpha = 1;
  ctx.restore();
}

function drawWardens(ctx, state, cam, now) {
  const { camX, camY, cell } = cam;
  for (const w of state.wardens) {
    const px = w.x * cell - camX, py = w.y * cell - camY + HUD_H;
    if (px < -80 || py < HUD_H - 80 || px > PLAY_W + 80 || py > VIEW_H + 80) continue;
    const hunt = w.state === 'hunt';
    const breathe = Math.sin(w.phase) * 2;
    ctx.fillStyle = 'rgba(0,0,0,0.45)';
    ctx.beginPath(); ctx.ellipse(px, py + 18, 16, 6, 0, 0, 6.29); ctx.fill();
    const grad = ctx.createLinearGradient(px, py - 30, px, py + 20);
    grad.addColorStop(0, hunt ? '#3d1020' : '#1a2233');
    grad.addColorStop(1, 'rgba(8,10,18,0.25)');
    ctx.fillStyle = grad;
    ctx.beginPath();
    ctx.moveTo(px, py - 30 + breathe);
    ctx.quadraticCurveTo(px + 17, py - 8, px + 13, py + 19 + Math.sin(w.phase * 1.7) * 3);
    ctx.quadraticCurveTo(px + 5, py + 12, px, py + 20);
    ctx.quadraticCurveTo(px - 5, py + 12, px - 13, py + 19 + Math.cos(w.phase * 1.7) * 3);
    ctx.quadraticCurveTo(px - 17, py - 8, px, py - 30 + breathe);
    ctx.fill();
    // antler-like tide antlers
    ctx.strokeStyle = hunt ? '#7a2438' : '#33455e'; ctx.lineWidth = 3; ctx.lineCap = 'round';
    for (const s of [-1, 1]) {
      ctx.beginPath();
      ctx.moveTo(px + s * 7, py - 26 + breathe);
      ctx.quadraticCurveTo(px + s * 18, py - 38 + breathe, px + s * 15, py - 48 + breathe);
      ctx.moveTo(px + s * 13, py - 34 + breathe);
      ctx.lineTo(px + s * 22, py - 40 + breathe);
      ctx.stroke();
    }
    // eyes — visible even through dark, which is the warning
    const eye = hunt ? '#ff4d4d' : '#ffb37f';
    ctx.fillStyle = eye;
    ctx.shadowColor = eye; ctx.shadowBlur = hunt ? 14 : 7;
    ctx.beginPath(); ctx.arc(px - 5, py - 17 + breathe, 2.6, 0, 6.29); ctx.fill();
    ctx.beginPath(); ctx.arc(px + 5, py - 17 + breathe, 2.6, 0, 6.29); ctx.fill();
    ctx.shadowBlur = 0;
    if (hunt) text(ctx, 'WARDEN', px, py - 58 + breathe, { size: 10, color: '#ff8a7a', align: 'center', weight: 900 });
  }
}

function drawDarkness(ctx, state, cam, mouse) {
  const { camX, camY, cell } = cam;
  const p = state.player;
  const px = p.x * cell - camX, py = p.y * cell - camY + HUD_H;
  const lightCells = 2.5 + (state.oil / 100) * 4.1;
  const r = lightCells * cell;
  // lantern leans toward the mouse: aim your light, not just your feet
  let lx = px, ly = py;
  if (mouse && mouse.x < PLAY_W) {
    const dx = mouse.x - px, dy = mouse.y - py, d = Math.hypot(dx, dy) || 1;
    lx += (dx / d) * cell * 0.55; ly += (dy / d) * cell * 0.55;
  }
  const grad = ctx.createRadialGradient(lx, ly, r * 0.25, lx, ly, r);
  grad.addColorStop(0, 'rgba(2,10,14,0)');
  grad.addColorStop(0.62, 'rgba(2,10,14,0.18)');
  grad.addColorStop(1, 'rgba(2,10,14,0.80)');
  ctx.fillStyle = grad;
  ctx.fillRect(0, HUD_H, PLAY_W, PLAY_H);
  // warm lantern tint inside the light
  const warm = ctx.createRadialGradient(lx, ly, 6, lx, ly, r * 0.75);
  warm.addColorStop(0, 'rgba(255,205,120,0.16)');
  warm.addColorStop(1, 'rgba(255,205,120,0)');
  ctx.fillStyle = warm;
  ctx.fillRect(0, HUD_H, PLAY_W, PLAY_H);
  // Warden eyes pierce the dark: redraw eye glints after darkness
  for (const w of state.wardens) {
    const wx = w.x * cell - camX, wy = w.y * cell - camY + HUD_H - 17;
    if (Math.hypot(wx - px, wy - py) < r * 1.7) {
      ctx.fillStyle = w.state === 'hunt' ? '#ff4d4d' : '#ffb37f';
      ctx.shadowColor = ctx.fillStyle; ctx.shadowBlur = 12;
      ctx.beginPath(); ctx.arc(wx - 5, wy, 2.4, 0, 6.29); ctx.fill();
      ctx.beginPath(); ctx.arc(wx + 5, wy, 2.4, 0, 6.29); ctx.fill();
      ctx.shadowBlur = 0;
    }
  }
}

function drawFx(ctx, state, cam, now) {
  const { camX, camY, cell } = cam;
  if (state.pingRing) {
    const { x, y, age } = state.pingRing;
    const px = x * cell - camX, py = y * cell - camY + HUD_H;
    for (let i = 0; i < 3; i++) {
      const t = age - i * 0.22;
      if (t < 0) continue;
      ctx.strokeStyle = `rgba(127,232,216,${Math.max(0, 0.75 - t * 0.55)})`;
      ctx.lineWidth = 3 - i * 0.7;
      ctx.beginPath(); ctx.arc(px, py, t * cell * 5.2, 0, 6.29); ctx.stroke();
    }
    text(ctx, 'SONAR', px, py - 34 - age * 14, { size: 12, color: '#7fe8d8', align: 'center', weight: 900, alpha: Math.max(0, 1 - age) });
  }
  if (state.time < state.exitBearingUntil) {
    const p = state.player;
    const px = p.x * cell - camX, py = p.y * cell - camY + HUD_H;
    const a = Math.atan2(state.exit[1] + 0.5 - p.y, state.exit[0] + 0.5 - p.x);
    const alpha = Math.min(1, state.exitBearingUntil - state.time);
    ctx.save(); ctx.translate(px + Math.cos(a) * 52, py + Math.sin(a) * 52); ctx.rotate(a);
    ctx.globalAlpha = alpha;
    ctx.fillStyle = '#ffd98a';
    ctx.beginPath(); ctx.moveTo(14, 0); ctx.lineTo(-8, -8); ctx.lineTo(-3, 0); ctx.lineTo(-8, 8); ctx.closePath(); ctx.fill();
    ctx.restore();
    text(ctx, 'EXIT →', px + Math.cos(a) * 52, py + Math.sin(a) * 52 - 20,
         { size: 11, color: '#ffd98a', align: 'center', weight: 900, alpha });
  }
  if (state.waypoint) {
    const [tx, ty] = [state.waypoint.tx, state.waypoint.ty];
    const px = (tx + 0.5) * cell - camX, py = (ty + 0.5) * cell - camY + HUD_H;
    ctx.strokeStyle = 'rgba(255,240,200,0.85)'; ctx.lineWidth = 2;
    ctx.beginPath(); ctx.arc(px, py, 9 + Math.sin(now * 5) * 2, 0, 6.29); ctx.stroke();
    ctx.fillStyle = 'rgba(255,240,200,0.9)';
    ctx.beginPath(); ctx.arc(px, py, 2.6, 0, 6.29); ctx.fill();
  }
  for (const pt of state.particles) {
    const px = pt.x * cell - camX, py = pt.y * cell - camY + HUD_H;
    ctx.globalAlpha = Math.max(0, 1 - pt.age / pt.life);
    ctx.fillStyle = pt.color;
    ctx.beginPath(); ctx.arc(px, py, pt.size, 0, 6.29); ctx.fill();
  }
  ctx.globalAlpha = 1;
  if (state.flash) {
    ctx.fillStyle = state.flash.color + Math.max(0, 0.34 - state.flash.age * 0.42) + ')';
    ctx.fillRect(0, HUD_H, PLAY_W, PLAY_H);
  }
  // low-oil warning vignette
  if (state.oil < 22) {
    const a = 0.16 + 0.10 * Math.sin(now * 4);
    const grad = ctx.createRadialGradient(PLAY_W / 2, HUD_H + PLAY_H / 2, PLAY_H * 0.32, PLAY_W / 2, HUD_H + PLAY_H / 2, PLAY_H * 0.72);
    grad.addColorStop(0, 'rgba(60,10,0,0)');
    grad.addColorStop(1, `rgba(60,10,0,${a})`);
    ctx.fillStyle = grad; ctx.fillRect(0, HUD_H, PLAY_W, PLAY_H);
  }
}

function bar(ctx, x, y, w, h, frac, color, bg = 'rgba(255,255,255,0.13)') {
  ctx.fillStyle = bg; rr(ctx, x, y, w, h, h / 2); ctx.fill();
  if (frac > 0) { ctx.fillStyle = color; rr(ctx, x, y, Math.max(h, w * Math.min(1, frac)), h, h / 2); ctx.fill(); }
}

function drawMinimap(ctx, state, x, y, w, now) {
  const { cols, rows } = state;
  const cw = w / cols, ch = cw;
  const h = rows * ch;
  text(ctx, 'CHART — fills as you explore', x, y - 12, { size: 11.5, color: '#9fd8cc', weight: 800 });
  ctx.fillStyle = 'rgba(6,26,32,0.92)'; rr(ctx, x - 5, y - 5, w + 10, h + 10, 8); ctx.fill();
  ctx.strokeStyle = 'rgba(140,220,210,0.35)'; ctx.lineWidth = 1; rr(ctx, x - 5, y - 5, w + 10, h + 10, 8); ctx.stroke();
  const reveal = state.time < state.revealUntil;
  for (let cy = 0; cy < rows; cy++) for (let cx = 0; cx < cols; cx++) {
    if (!state.explored[cy * cols + cx]) continue;
    const px = x + cx * cw, py = y + cy * ch;
    ctx.fillStyle = state.basin[cy * cols + cx] ? 'rgba(45,140,170,0.75)' : 'rgba(120,190,180,0.34)';
    ctx.fillRect(px, py, cw, ch);
    const walls = state.walls[cy * cols + cx];
    ctx.strokeStyle = 'rgba(215,245,238,0.85)'; ctx.lineWidth = 1.3;
    ctx.beginPath();
    if (walls & 1) { ctx.moveTo(px, py); ctx.lineTo(px + cw, py); }
    if (walls & 8) { ctx.moveTo(px, py); ctx.lineTo(px, py + ch); }
    if (cy === rows - 1 && (walls & 4)) { ctx.moveTo(px, py + ch); ctx.lineTo(px + cw, py + ch); }
    if (cx === cols - 1 && (walls & 2)) { ctx.moveTo(px + cw, py); ctx.lineTo(px + cw, py + ch); }
    ctx.stroke();
  }
  for (const g of state.gates) {
    if (!state.explored[g.y * cols + g.x]) continue;
    ctx.fillStyle = g.kind === 'high' ? '#57c8ff' : '#ffc46b';
    ctx.fillRect(x + g.x * cw + cw * 0.3, y + g.y * ch + ch * 0.3, cw * 0.4, ch * 0.4);
  }
  for (const c of state.chalk) {
    text(ctx, '×', x + (c.x + 0.5) * cw, y + (c.y + 0.5) * ch, { size: 11, color: '#fff', align: 'center', weight: 900 });
  }
  if (reveal || state.explored[state.exit[1] * cols + state.exit[0]]) {
    const px = x + (state.exit[0] + 0.5) * cw, py = y + (state.exit[1] + 0.5) * ch;
    ctx.fillStyle = exitUnsealed(state) ? '#ffe9a8' : '#8aa5ab';
    ctx.beginPath(); ctx.arc(px, py, 5 + Math.sin(now * 4) * 1.2, 0, 6.29); ctx.fill();
    text(ctx, 'EXIT', px, py - 11, { size: 8.5, color: '#ffe9a8', align: 'center', weight: 900 });
  }
  if (reveal) {
    for (const f of state.fragments) if (!f.taken) {
      ctx.fillStyle = '#ffd98a';
      ctx.save(); ctx.translate(x + (f.x + 0.5) * cw, y + (f.y + 0.5) * ch); ctx.rotate(0.78);
      ctx.fillRect(-3.4, -3.4, 6.8, 6.8); ctx.restore();
    }
    for (const wd of state.wardens) {
      ctx.fillStyle = '#ff4d4d';
      ctx.beginPath(); ctx.arc(x + wd.x * cw, y + wd.y * ch, 4, 0, 6.29); ctx.fill();
    }
  }
  const p = state.player;
  ctx.fillStyle = '#fff';
  ctx.beginPath(); ctx.arc(x + p.x * cw, y + p.y * ch, 4.2, 0, 6.29); ctx.fill();
  ctx.strokeStyle = '#1f7a72'; ctx.lineWidth = 2; ctx.stroke();
  return h;
}

function drawPanel(ctx, state, now, app) {
  const x = PLAY_W, w = PANEL_W;
  ctx.fillStyle = '#07202a'; ctx.fillRect(x, HUD_H, w, PLAY_H);
  ctx.fillStyle = 'rgba(140,220,210,0.25)'; ctx.fillRect(x, HUD_H, 1.5, PLAY_H);
  const px = x + 16, pw = w - 32;
  let y = HUD_H + 30;
  const mapH = drawMinimap(ctx, state, px, y, pw, now);
  y += mapH + 26;
  text(ctx, `Explored ${Math.round(exploredShare(state) * 100)}%`, px, y, { size: 12.5, color: '#9fd8cc' });
  text(ctx, `seed ${state.seed}`, px + pw, y, { size: 11.5, color: '#5f8a84', align: 'right' });
  y += 26;
  // objective
  ctx.fillStyle = 'rgba(255,217,138,0.10)'; rr(ctx, px - 4, y - 13, pw + 8, 52, 8); ctx.fill();
  text(ctx, 'OBJECTIVE', px, y, { size: 10.5, color: '#ffd98a', weight: 900 });
  const held = fragmentsHeld(state), total = state.fragments.length;
  text(ctx, exitUnsealed(state) ? 'Exit unsealed — run!'
       : `Find ${total} fragments, then escape`, px, y + 19, { size: 13.5, color: '#fff3d6' });
  for (let i = 0; i < total; i++) {
    ctx.save(); ctx.translate(px + 10 + i * 24, y + 38); ctx.rotate(0.78);
    ctx.fillStyle = i < held ? '#ffd98a' : 'rgba(255,217,138,0.22)';
    ctx.fillRect(-6, -6, 12, 12); ctx.restore();
  }
  text(ctx, `${held}/${total}`, px + 16 + total * 24, y + 38, { size: 13, color: '#ffd98a', weight: 800 });
  y += 66;
  // tide gauge
  const tideLabel = { low: 'LOW TIDE', rising: 'TIDE RISING ▲', high: 'HIGH TIDE — flooded', falling: 'TIDE FALLING ▼' }[state.tideState];
  text(ctx, 'TIDE', px, y, { size: 10.5, color: '#8fd8ff', weight: 900 });
  text(ctx, tideLabel, px + pw, y, { size: 12, color: state.tideState === 'high' ? '#57c8ff' : '#cfeef5', align: 'right', weight: 800 });
  bar(ctx, px, y + 9, pw, 10, state.tideLevel, '#2a9ec4');
  text(ctx, '▲ HIGH gates open · ▼ LOW gates open', px, y + 32, { size: 11, color: '#7fa8b4' });
  y += 56;
  // lantern oil
  text(ctx, 'LANTERN OIL = your sight', px, y, { size: 10.5, color: '#ffcf9e', weight: 900 });
  text(ctx, `${Math.round(state.oil)}`, px + pw, y, { size: 12.5, color: state.oil < 22 ? '#ff8a7a' : '#ffe3c2', align: 'right', weight: 800 });
  bar(ctx, px, y + 9, pw, 10, state.oil / 100, state.oil < 22 ? '#ff7a5c' : '#ffb37f');
  y += 42;
  // sonar
  const ready = state.sonarCd <= 0;
  text(ctx, 'SONAR [SPACE]', px, y, { size: 10.5, color: '#7fe8d8', weight: 900 });
  text(ctx, ready ? 'READY!' : `recharging ${state.sonarCd.toFixed(1)}s`,
       px + pw, y, { size: 11.5, color: ready ? '#7fe8d8' : '#6f9a94', align: 'right', weight: 800 });
  bar(ctx, px, y + 9, pw, 8, 1 - state.sonarCd / SONAR_COOLDOWN, '#3ec9b4');
  y += 40;
  // warden warning
  const nearest = Math.min(...state.wardens.map((wd) => Math.hypot(wd.x - state.player.x, wd.y - state.player.y)));
  const hunting = state.wardens.some((wd) => wd.state === 'hunt');
  if (hunting || nearest < 5) {
    const a = 0.55 + 0.45 * Math.sin(now * 6);
    ctx.fillStyle = `rgba(255,70,60,${0.14 * a + 0.08})`; rr(ctx, px - 4, y - 13, pw + 8, 30, 8); ctx.fill();
    text(ctx, hunting ? '⚠ THE WARDEN IS HUNTING YOU' : '⚠ Warden eyes in the dark…',
         px + pw / 2, y + 2, { size: 12.5, color: '#ff9a8a', align: 'center', weight: 900 });
  } else {
    text(ctx, 'The Warden sleeps… for now.', px, y + 2, { size: 12, color: '#5f8a84' });
  }
  y += 34;
  text(ctx, 'WASD move · SHIFT sprint (burns oil)', px, y, { size: 11.5, color: '#6f9a94' });
  text(ctx, 'Click corridor = walk there · C chalk', px, y + 17, { size: 11.5, color: '#6f9a94' });
  text(ctx, `P pause · M ${app.muted ? 'unmute' : 'mute'} · wheel zoom`, px, y + 34, { size: 11.5, color: '#6f9a94' });
}

function drawHud(ctx, state, app) {
  ctx.fillStyle = '#051a22'; ctx.fillRect(0, 0, VIEW_W, HUD_H);
  ctx.fillStyle = 'rgba(140,220,210,0.30)'; ctx.fillRect(0, HUD_H - 1.5, VIEW_W, 1.5);
  text(ctx, 'LUMEN TIDE', 18, HUD_H / 2, { size: 21, color: '#ffe9a8', weight: 900 });
  text(ctx, state.cfg.name, 178, HUD_H / 2, { size: 15, color: '#9fd8cc', weight: 700 });
  const items = [
    ['TIME', formatTime(state.time) + ` / par ${formatTime(state.cfg.par)}`],
    ['STEPS', String(state.steps)],
    ['PINGS', String(state.pings)],
    ['CAUGHT', String(state.catches)],
    ['SCORE', String(state.score)],
  ];
  let x = 470;
  for (const [label, value] of items) {
    text(ctx, label, x, 17, { size: 10, color: '#6f9a94', weight: 900 });
    text(ctx, value, x, 39, { size: 17, color: '#f2fbf8', weight: 800 });
    x += label === 'TIME' ? 168 : 104;
  }
  text(ctx, `DEPTH ${state.depthIndex + 1}/5`, VIEW_W - 18, HUD_H / 2,
       { size: 15, color: '#ffd98a', align: 'right', weight: 900 });
}

export function drawPlay(ctx, app, now) {
  const state = app.depth;
  ctx.fillStyle = '#04141a'; ctx.fillRect(0, 0, VIEW_W, VIEW_H);
  const cam = cameraFor(state, app.zoom);
  ctx.save();
  ctx.beginPath(); ctx.rect(0, HUD_H, PLAY_W, PLAY_H); ctx.clip();
  ctx.fillStyle = state.cfg.palette.wallDark; ctx.fillRect(0, HUD_H, PLAY_W, PLAY_H);
  drawFloorAndWalls(ctx, state, cam, now);
  drawWardens(ctx, state, cam, now);
  drawPlayer(ctx, state, cam, now);
  drawDarkness(ctx, state, cam, app.mouse);
  drawFx(ctx, state, cam, now);
  ctx.restore();
  drawHud(ctx, state, app);
  drawPanel(ctx, state, now, app);
  if (state.toast && state.time < state.toastUntil) {
    const a = Math.min(1, (state.toastUntil - state.time) / 0.5);
    ctx.save(); ctx.globalAlpha = a;
    ctx.font = `700 16px ${FONT}`;
    const w = ctx.measureText(state.toast).width + 36;
    ctx.fillStyle = 'rgba(4,22,28,0.92)'; rr(ctx, (PLAY_W - w) / 2, VIEW_H - 56, w, 38, 10); ctx.fill();
    ctx.strokeStyle = 'rgba(255,217,138,0.55)'; ctx.stroke();
    text(ctx, state.toast, PLAY_W / 2, VIEW_H - 37, { size: 16, color: '#fff3d6', align: 'center' });
    ctx.restore();
  }
  if (app.paused) overlay(ctx, 'PAUSED', ['The tide waits for no one — except now.', 'P or ESC to resume · R restart depth']);
  if (app.help) drawHelp(ctx);
}

function overlay(ctx, title, lines) {
  ctx.fillStyle = 'rgba(3,14,18,0.78)'; ctx.fillRect(0, 0, VIEW_W, VIEW_H);
  text(ctx, title, VIEW_W / 2, VIEW_H / 2 - 60, { size: 52, color: '#ffe9a8', align: 'center', weight: 900 });
  lines.forEach((line, i) => text(ctx, line, VIEW_W / 2, VIEW_H / 2 + i * 30, { size: 18, color: '#d9efe9', align: 'center' }));
}

function drawHelp(ctx) {
  ctx.fillStyle = 'rgba(3,14,18,0.88)'; ctx.fillRect(0, 0, VIEW_W, VIEW_H);
  text(ctx, 'HOW TO READ THE TIDE', VIEW_W / 2, 110, { size: 36, color: '#ffe9a8', align: 'center', weight: 900 });
  const lines = [
    'Goal: collect every ◆ chart fragment to unseal the EXIT, across 5 deepening labyrinths.',
    'TIDE: basins (≈) flood at high tide — slow wading, oil burns fast. ▲ gates open only',
    '        at high tide, ▼ gates only at low. The best route changes twice a cycle.',
    'SONAR [SPACE]: inks the chart around you and points to the exit — but the Warden',
    '        hears the ping and pathfinds to where you stood. Sight has a price.',
    'LANTERN OIL is your sight radius. Sprinting and floodwater burn it faster; flasks refill.',
    'WARDEN: catch = +20s, back to the entrance, dimmer lantern. Watch for red eyes.',
    'Mouse: aim your lantern, click a corridor to walk there, wheel zooms. C drops chalk.',
    '',
    'H or ESC to close',
  ];
  lines.forEach((line, i) => text(ctx, line, VIEW_W / 2, 170 + i * 34, { size: 17.5, color: '#d9efe9', align: 'center', weight: 500 }));
}

export function drawTitle(ctx, app, now) {
  // Animated maze backdrop: the actual first depth, slowly panning under the title.
  drawPlay(ctx, app, now);
  const grad = ctx.createLinearGradient(0, 0, 0, VIEW_H);
  grad.addColorStop(0, 'rgba(3,16,22,0.72)');
  grad.addColorStop(0.55, 'rgba(3,16,22,0.45)');
  grad.addColorStop(1, 'rgba(3,16,22,0.85)');
  ctx.fillStyle = grad; ctx.fillRect(0, 0, VIEW_W, VIEW_H);
  text(ctx, 'LUMEN TIDE', VIEW_W / 2, 168, { size: 92, color: '#ffe9a8', align: 'center', weight: 900 });
  text(ctx, 'THE DROWNED CARTOGRAPHER', VIEW_W / 2, 228, { size: 24, color: '#7fe8d8', align: 'center', weight: 800 });
  const lines = [
    'Chart five flooding labyrinths. The tide rewires the gates, your lantern is your sight,',
    'and every sonar ping that inks your map tells the Warden exactly where you stand.',
  ];
  lines.forEach((line, i) => text(ctx, line, VIEW_W / 2, 282 + i * 30, { size: 19, color: '#eaf6f2', align: 'center', weight: 500 }));
  const pulse = 0.75 + 0.25 * Math.sin(now * 3.4);
  ctx.save(); ctx.globalAlpha = pulse;
  ctx.fillStyle = 'rgba(255,217,138,0.16)'; rr(ctx, VIEW_W / 2 - 230, 386, 460, 58, 14); ctx.fill();
  ctx.strokeStyle = '#ffd98a'; ctx.lineWidth = 2; rr(ctx, VIEW_W / 2 - 230, 386, 460, 58, 14); ctx.stroke();
  text(ctx, 'CLICK OR PRESS ENTER TO DESCEND', VIEW_W / 2, 416, { size: 20, color: '#ffe9a8', align: 'center', weight: 900 });
  ctx.restore();
  text(ctx, 'WASD move · SPACE sonar (Warden hears it) · SHIFT sprint · click = walk there · C chalk · H help',
       VIEW_W / 2, 492, { size: 16, color: '#b9dcd4', align: 'center' });
  if (app.best) text(ctx, `Best full descent: ${formatTime(app.best.time)} · score ${app.best.score}`,
                     VIEW_W / 2, 532, { size: 15, color: '#8fb8b0', align: 'center' });
  text(ctx, `seed ${app.seed} — every descent a new labyrinth`, VIEW_W / 2, 566, { size: 13.5, color: '#5f8a84', align: 'center' });
}

export function drawClear(ctx, app, now) {
  drawPlay(ctx, app, now);
  ctx.fillStyle = 'rgba(3,16,22,0.80)'; ctx.fillRect(0, 0, VIEW_W, VIEW_H);
  const s = app.depth, b = app.lastBonus;
  text(ctx, 'DEPTH CHARTED', VIEW_W / 2, 150, { size: 58, color: '#ffe9a8', align: 'center', weight: 900 });
  text(ctx, s.cfg.name, VIEW_W / 2, 202, { size: 21, color: '#7fe8d8', align: 'center', weight: 800 });
  const rows = [
    ['Time', `${formatTime(s.time)}  (par ${formatTime(s.cfg.par)})`],
    ['Steps counted', String(s.steps)],
    ['Sonar pings', String(s.pings)],
    ['Caught by Warden', String(s.catches)],
    ['Chart explored', `${Math.round(exploredShare(s) * 100)}%`],
    ['Depth bonus', `+${b.total}  (clear 1000 · time ${b.timeBonus} · explore ${b.exploreBonus})`],
    ['Total score', String(s.score)],
  ];
  rows.forEach(([k, v], i) => {
    text(ctx, k, VIEW_W / 2 - 24, 268 + i * 36, { size: 18, color: '#9fd8cc', align: 'right' });
    text(ctx, v, VIEW_W / 2 + 24, 268 + i * 36, { size: 18, color: '#fff3d6', weight: 800 });
  });
  const pulse = 0.75 + 0.25 * Math.sin(now * 3.4);
  ctx.save(); ctx.globalAlpha = pulse;
  text(ctx, s.depthIndex >= 4 ? 'ENTER — FACE THE SUNKEN HEART’S END' : 'ENTER / CLICK — DESCEND DEEPER',
       VIEW_W / 2, 268 + rows.length * 36 + 34, { size: 19, color: '#ffe9a8', align: 'center', weight: 900 });
  ctx.restore();
}

export function drawVictory(ctx, app, now) {
  drawPlay(ctx, app, now);
  ctx.fillStyle = 'rgba(3,16,22,0.84)'; ctx.fillRect(0, 0, VIEW_W, VIEW_H);
  const s = app.depth, st = s.stats;
  text(ctx, 'THE CHART IS WHOLE', VIEW_W / 2, 132, { size: 60, color: '#ffe9a8', align: 'center', weight: 900 });
  text(ctx, app.rating, VIEW_W / 2, 188, { size: 24, color: '#7fe8d8', align: 'center', weight: 800 });
  const rows = [
    ['Total time (5 depths)', formatTime(st.time)],
    ['Steps counted', String(st.steps)],
    ['Sonar pings', String(st.pings)],
    ['Fragments recovered', String(st.fragments)],
    ['Caught by Wardens', String(st.catches)],
    ['Final score', String(s.score)],
  ];
  rows.forEach(([k, v], i) => {
    text(ctx, k, VIEW_W / 2 - 24, 252 + i * 38, { size: 19, color: '#9fd8cc', align: 'right' });
    text(ctx, v, VIEW_W / 2 + 24, 252 + i * 38, { size: 19, color: '#fff3d6', weight: 800 });
  });
  if (app.newBest) text(ctx, '★ NEW BEST DESCENT ★', VIEW_W / 2, 252 + rows.length * 38 + 6,
                        { size: 18, color: '#ffd98a', align: 'center', weight: 900 });
  const pulse = 0.75 + 0.25 * Math.sin(now * 3.4);
  ctx.save(); ctx.globalAlpha = pulse;
  text(ctx, 'ENTER / CLICK — NEW DESCENT, NEW LABYRINTH', VIEW_W / 2, 252 + rows.length * 38 + 52,
       { size: 19, color: '#ffe9a8', align: 'center', weight: 900 });
  ctx.restore();
}
