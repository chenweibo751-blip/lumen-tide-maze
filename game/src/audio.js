// Procedural sound: no audio files, everything is oscillators and filtered noise.
// A low tide-drone underpins play; the sonar ping is a clean sine that falls away,
// the Warden is a heartbeat that quickens as it nears, gates groan as the tide turns.

export class SoundEngine {
  constructor() {
    this.ctx = null;
    this.muted = false;
    this.master = null;
    this.droneGain = null;
    this.lastBeat = 0;
  }

  ensure() {
    if (this.ctx) { if (this.ctx.state === 'suspended') this.ctx.resume(); return; }
    const AC = window.AudioContext || window.webkitAudioContext;
    if (!AC) return;
    this.ctx = new AC();
    this.master = this.ctx.createGain();
    this.master.gain.value = this.muted ? 0 : 0.9;
    this.master.connect(this.ctx.destination);
    this.startDrone();
  }

  toggleMute() {
    this.muted = !this.muted;
    if (this.master) this.master.gain.value = this.muted ? 0 : 0.9;
    return this.muted;
  }

  startDrone() {
    const ctx = this.ctx;
    this.droneGain = ctx.createGain();
    this.droneGain.gain.value = 0.05;
    const filter = ctx.createBiquadFilter();
    filter.type = 'lowpass'; filter.frequency.value = 320;
    for (const freq of [55, 82.4, 110.3]) {
      const osc = ctx.createOscillator();
      osc.type = 'sine'; osc.frequency.value = freq;
      osc.connect(filter); osc.start();
    }
    // Slow LFO breathing on the filter = waves against stone.
    const lfo = ctx.createOscillator(); lfo.frequency.value = 0.07;
    const lfoGain = ctx.createGain(); lfoGain.gain.value = 130;
    lfo.connect(lfoGain); lfoGain.connect(filter.frequency); lfo.start();
    filter.connect(this.droneGain); this.droneGain.connect(this.master);
  }

  tone(freq, dur, { type = 'sine', gain = 0.16, slideTo = null, delay = 0 } = {}) {
    if (!this.ctx) return;
    const t0 = this.ctx.currentTime + delay;
    const osc = this.ctx.createOscillator();
    const g = this.ctx.createGain();
    osc.type = type; osc.frequency.setValueAtTime(freq, t0);
    if (slideTo) osc.frequency.exponentialRampToValueAtTime(slideTo, t0 + dur);
    g.gain.setValueAtTime(0, t0);
    g.gain.linearRampToValueAtTime(gain, t0 + 0.015);
    g.gain.exponentialRampToValueAtTime(0.0001, t0 + dur);
    osc.connect(g); g.connect(this.master);
    osc.start(t0); osc.stop(t0 + dur + 0.05);
  }

  noise(dur, { gain = 0.12, freq = 900, q = 0.8, delay = 0 } = {}) {
    if (!this.ctx) return;
    const t0 = this.ctx.currentTime + delay;
    const len = Math.max(1, Math.floor(this.ctx.sampleRate * dur));
    const buffer = this.ctx.createBuffer(1, len, this.ctx.sampleRate);
    const data = buffer.getChannelData(0);
    for (let i = 0; i < len; i++) data[i] = Math.random() * 2 - 1;
    const src = this.ctx.createBufferSource(); src.buffer = buffer;
    const filter = this.ctx.createBiquadFilter();
    filter.type = 'bandpass'; filter.frequency.value = freq; filter.Q.value = q;
    const g = this.ctx.createGain();
    g.gain.setValueAtTime(gain, t0);
    g.gain.exponentialRampToValueAtTime(0.0001, t0 + dur);
    src.connect(filter); filter.connect(g); g.connect(this.master);
    src.start(t0);
  }

  step(sprinting, flooded) {
    if (flooded) this.noise(0.16, { gain: 0.10, freq: 700 });
    else this.noise(0.07, { gain: sprinting ? 0.07 : 0.045, freq: 380, q: 1.4 });
  }

  ping() { this.tone(1180, 0.9, { gain: 0.20, slideTo: 760 }); this.tone(2360, 0.5, { gain: 0.05 }); }
  pickup() { this.tone(880, 0.22, { gain: 0.14 }); this.tone(1318, 0.34, { gain: 0.14, delay: 0.09 }); }
  flask() { this.tone(520, 0.18, { type: 'triangle', gain: 0.16, slideTo: 780 }); this.noise(0.12, { gain: 0.05, freq: 1800 }); }
  chalk() { this.noise(0.09, { gain: 0.08, freq: 2600, q: 2 }); }
  gateGroan(opening) { this.tone(opening ? 92 : 128, 0.7, { type: 'sawtooth', gain: 0.05, slideTo: opening ? 140 : 84 }); this.noise(0.5, { gain: 0.05, freq: 240 }); }
  tideWarn() { this.tone(392, 0.4, { type: 'triangle', gain: 0.10 }); this.tone(392, 0.4, { type: 'triangle', gain: 0.10, delay: 0.45 }); }
  caught() { this.tone(196, 0.8, { type: 'sawtooth', gain: 0.18, slideTo: 65 }); this.noise(0.6, { gain: 0.16, freq: 500 }); }
  sealed() { this.tone(164, 0.35, { type: 'square', gain: 0.07 }); this.tone(155, 0.45, { type: 'square', gain: 0.07, delay: 0.12 }); }
  unsealed() { for (const [f, d] of [[523, 0], [659, 0.12], [784, 0.24], [1046, 0.38]]) this.tone(f, 0.6, { gain: 0.14, delay: d }); }
  depthClear() { for (const [f, d] of [[440, 0], [554, 0.14], [659, 0.28], [880, 0.46]]) this.tone(f, 0.9, { type: 'triangle', gain: 0.16, delay: d }); }
  victory() { for (const [f, d] of [[392, 0], [523, 0.18], [659, 0.36], [784, 0.54], [1046, 0.8], [1318, 1.1]]) this.tone(f, 1.4, { type: 'triangle', gain: 0.16, delay: d }); }

  // Called every frame with 0..1 nearness; beats faster and louder as the Warden closes in.
  heartbeat(nearness, now) {
    if (!this.ctx || nearness <= 0.02) return;
    const interval = 1.05 - nearness * 0.62;
    if (now - this.lastBeat < interval) return;
    this.lastBeat = now;
    const gain = 0.05 + nearness * 0.20;
    this.tone(58, 0.16, { gain }); this.tone(52, 0.14, { gain: gain * 0.7, delay: 0.16 });
  }
}
