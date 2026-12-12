// Keyboard and mouse. Movement is WASD/arrows; the mouse aims the lantern and
// click-to-walk pathfinds through corridors (cancelled by any movement key).
// Discrete actions (ping, chalk, pause…) are queued as events for main.js so a
// keypress is never lost between frames.

export class Input {
  constructor(canvas) {
    this.keys = new Set();
    this.events = [];
    this.mouse = { x: 640, y: 360, down: false };
    this.zoomDelta = 0;
    window.addEventListener('keydown', (e) => {
      const k = e.key.toLowerCase();
      if ([' ', 'arrowup', 'arrowdown', 'arrowleft', 'arrowright'].includes(k)) e.preventDefault();
      if (!e.repeat) this.events.push({ type: 'key', key: k });
      this.keys.add(k);
    });
    window.addEventListener('keyup', (e) => this.keys.delete(e.key.toLowerCase()));
    window.addEventListener('blur', () => this.keys.clear());
    const toLocal = (e) => {
      const rect = canvas.getBoundingClientRect();
      return {
        x: (e.clientX - rect.left) * (canvas.width / rect.width),
        y: (e.clientY - rect.top) * (canvas.height / rect.height),
      };
    };
    canvas.addEventListener('mousemove', (e) => { Object.assign(this.mouse, toLocal(e)); });
    canvas.addEventListener('mousedown', (e) => {
      Object.assign(this.mouse, toLocal(e));
      this.mouse.down = true;
      this.events.push({ type: 'click', ...this.mouse, button: e.button });
    });
    window.addEventListener('mouseup', () => { this.mouse.down = false; });
    canvas.addEventListener('contextmenu', (e) => e.preventDefault());
    canvas.addEventListener('wheel', (e) => {
      e.preventDefault();
      this.zoomDelta += e.deltaY < 0 ? 1 : -1;
    }, { passive: false });
  }

  // Continuous movement vector + sprint, read fresh each frame.
  axes() {
    const k = this.keys;
    let x = 0, y = 0;
    if (k.has('a') || k.has('arrowleft')) x -= 1;
    if (k.has('d') || k.has('arrowright')) x += 1;
    if (k.has('w') || k.has('arrowup')) y -= 1;
    if (k.has('s') || k.has('arrowdown')) y += 1;
    return { moveX: x, moveY: y, sprint: k.has('shift') };
  }

  drain() {
    const out = this.events;
    this.events = [];
    return out;
  }
}
