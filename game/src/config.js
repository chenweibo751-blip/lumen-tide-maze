// Lumen Tide — shared constants: canvas layout, the five depths, and each depth's palette.
// A depth is a fresh procedurally-carved labyrinth; deeper ones are larger, flood faster,
// hold more chart fragments, and wake a faster (eventually second) Warden.

export const VIEW_W = 1280;
export const VIEW_H = 720;
export const HUD_H = 58;          // top bar: depth, timer, steps, score
export const PANEL_W = 252;       // right rail: minimap, tide gauge, oil, objective
export const PLAY_W = VIEW_W - PANEL_W;
export const PLAY_H = VIEW_H - HUD_H;

export const DEPTHS = [
  { name: 'I · The Shallows',      cols: 17, rows: 13, fragments: 3, flasks: 4, gates: 4,
    tidePeriod: 44, wardens: 1, wardenSpeed: 3.15, par: 150,
    palette: { floorA: '#173f45', floorB: '#14373e', wall: '#2b6a6e', wallTop: '#3f8f8a',
               wallDark: '#12333a', water: '#1d7f96', accent: '#ffd98a', glow: '#7fe8d8' } },
  { name: 'II · Silt Galleries',   cols: 19, rows: 15, fragments: 3, flasks: 4, gates: 5,
    tidePeriod: 40, wardens: 1, wardenSpeed: 3.35, par: 180,
    palette: { floorA: '#1d3a4a', floorB: '#182f3d', wall: '#33627a', wallTop: '#4a84a3',
               wallDark: '#10242f', water: '#1f7ea6', accent: '#ffd98a', glow: '#8fd8ff' } },
  { name: 'III · The Violet Deep', cols: 21, rows: 15, fragments: 4, flasks: 5, gates: 6,
    tidePeriod: 36, wardens: 1, wardenSpeed: 3.55, par: 215,
    palette: { floorA: '#2c2748', floorB: '#241f3d', wall: '#4c4478', wallTop: '#6d60a8',
               wallDark: '#171233', water: '#3a5fb0', accent: '#ffe3a3', glow: '#c4a8ff' } },
  { name: 'IV · Ember Cisterns',   cols: 23, rows: 17, fragments: 4, flasks: 5, gates: 7,
    tidePeriod: 33, wardens: 2, wardenSpeed: 3.55, par: 250,
    palette: { floorA: '#3d2c2a', floorB: '#332422', wall: '#6e4a3a', wallTop: '#96634a',
               wallDark: '#241512', water: '#2a6f8e', accent: '#ffd98a', glow: '#ffb37f' } },
  { name: 'V · The Sunken Heart',  cols: 25, rows: 19, fragments: 4, flasks: 6, gates: 8,
    tidePeriod: 30, wardens: 2, wardenSpeed: 3.75, par: 290,
    palette: { floorA: '#123a33', floorB: '#0e2f2a', wall: '#1f5c4c', wallTop: '#2f8266',
               wallDark: '#08211c', water: '#159a8c', accent: '#ffe9a8', glow: '#8fffc9' } },
];

export const PLAYER_WALK = 3.35;    // cells per second
export const PLAYER_SPRINT = 4.85;
export const PLAYER_RADIUS = 0.30;  // in cells
export const SONAR_COOLDOWN = 6;    // seconds between pings
export const SONAR_RADIUS = 7.5;    // cells of map a ping inks in
export const OIL_DRAIN = 0.62;      // per second, lantern always burning
export const OIL_FLASK = 38;
export const CATCH_PENALTY_SEC = 20;

export function formatTime(sec) {
  sec = Math.max(0, Math.floor(sec));
  const m = Math.floor(sec / 60), s = sec % 60;
  return m + ':' + String(s).padStart(2, '0');
}
