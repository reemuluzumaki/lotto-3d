// Tiny WebAudio synth: every sound is generated, no audio files.
export class Sfx {
  ctx: AudioContext | null = null;
  master: GainNode | null = null;
  rollGain: GainNode | null = null;
  enabled = true;
  private noise: AudioBuffer | null = null;
  private last: Record<string, number> = {};

  /** must be called from a user gesture */
  unlock() {
    if (this.ctx) {
      if (this.ctx.state === 'suspended') this.ctx.resume();
      return;
    }
    const AC = window.AudioContext || (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext;
    if (!AC) return;
    this.ctx = new AC();
    this.master = this.ctx.createGain();
    this.master.gain.value = 0.5;
    this.master.connect(this.ctx.destination);
    const len = this.ctx.sampleRate * 2;
    this.noise = this.ctx.createBuffer(1, len, this.ctx.sampleRate);
    const d = this.noise.getChannelData(0);
    for (let i = 0; i < len; i++) d[i] = Math.random() * 2 - 1;
    // continuous rolling rumble whose volume follows the average ball speed
    const src = this.ctx.createBufferSource();
    src.buffer = this.noise;
    src.loop = true;
    const lp = this.ctx.createBiquadFilter();
    lp.type = 'lowpass';
    lp.frequency.value = 380;
    this.rollGain = this.ctx.createGain();
    this.rollGain.gain.value = 0;
    src.connect(lp).connect(this.rollGain).connect(this.master);
    src.start();
  }

  setEnabled(on: boolean) {
    this.enabled = on;
    if (this.master && this.ctx) this.master.gain.setTargetAtTime(on ? 0.5 : 0, this.ctx.currentTime, 0.05);
  }

  private ok(key: string, minGap: number) {
    if (!this.ctx || !this.enabled) return false;
    const t = this.ctx.currentTime;
    if ((this.last[key] ?? -1) + minGap > t) return false;
    this.last[key] = t;
    return true;
  }

  private tone(type: OscillatorType, f0: number, f1: number, dur: number, vol: number, delay = 0) {
    const c = this.ctx!;
    const t = c.currentTime + delay;
    const o = c.createOscillator();
    const g = c.createGain();
    o.type = type;
    o.frequency.setValueAtTime(f0, t);
    o.frequency.exponentialRampToValueAtTime(Math.max(20, f1), t + dur);
    g.gain.setValueAtTime(0.0001, t);
    g.gain.exponentialRampToValueAtTime(vol, t + 0.005);
    g.gain.exponentialRampToValueAtTime(0.0001, t + dur);
    o.connect(g).connect(this.master!);
    o.start(t);
    o.stop(t + dur + 0.02);
  }

  private hiss(f0: number, f1: number, dur: number, vol: number, q = 4) {
    const c = this.ctx!;
    const t = c.currentTime;
    const s = c.createBufferSource();
    s.buffer = this.noise;
    const bp = c.createBiquadFilter();
    bp.type = 'bandpass';
    bp.Q.value = q;
    bp.frequency.setValueAtTime(f0, t);
    bp.frequency.exponentialRampToValueAtTime(f1, t + dur);
    const g = c.createGain();
    g.gain.setValueAtTime(0.0001, t);
    g.gain.exponentialRampToValueAtTime(vol, t + dur * 0.25);
    g.gain.exponentialRampToValueAtTime(0.0001, t + dur);
    s.connect(bp).connect(g).connect(this.master!);
    s.start(t, Math.random());
    s.stop(t + dur + 0.05);
  }

  bumper() { if (this.ok('bumper', 0.04)) { this.tone('triangle', 1100 + Math.random() * 300, 500, 0.12, 0.35); this.tone('square', 2200, 1800, 0.03, 0.05); } }
  wormhole() { if (this.ok('worm', 0.08)) { this.hiss(300, 3200, 0.45, 0.5, 6); this.tone('sine', 220, 880, 0.35, 0.12); } }
  boost() { if (this.ok('boost', 0.06)) { this.tone('sawtooth', 160, 900, 0.22, 0.12); this.hiss(800, 4000, 0.2, 0.2, 2); } }
  vacuum() { if (this.ok('vac', 0.1)) { this.hiss(1800, 250, 0.5, 0.35, 1.5); this.tone('sine', 140, 60, 0.25, 0.2); } }
  click() { if (this.ok('click', 0.03)) this.tone('square', 1800, 1200, 0.02, 0.05); }
  gate() { if (this.ok('gate', 0.15)) { this.tone('square', 180, 90, 0.08, 0.15); this.tone('triangle', 90, 60, 0.12, 0.2); } }
  release() { if (this.ok('rel', 0.3)) { this.hiss(200, 1200, 0.8, 0.4, 0.8); this.tone('sine', 80, 40, 0.6, 0.3); } }
  capture(gold = false) {
    if (!this.ok('cap', 0.1)) return;
    const base = gold ? 659.25 : 523.25;
    [1, 1.25, 1.5, 2].forEach((m, i) => this.tone('sine', base * m, base * m, 0.6, 0.18, i * 0.07));
  }
  done() {
    if (!this.ok('done', 0.5)) return;
    [523.25, 659.25, 783.99, 1046.5, 1318.5].forEach((f, i) => this.tone('triangle', f, f, 0.5, 0.15, i * 0.11));
  }
  setRoll(level: number) {
    if (!this.ctx || !this.rollGain) return;
    this.rollGain.gain.setTargetAtTime(this.enabled ? Math.min(0.5, level) : 0, this.ctx.currentTime, 0.15);
  }
}
