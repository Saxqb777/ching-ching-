// Procedural sound: Hijaz-mode tension music, the "ching ching" bell, coins, glass, crowd.
// Everything is synthesised in WebAudio; no audio files.

const HIJAZ = [0, 1, 4, 5, 7, 8, 10, 12, 13, 16, 17, 19];
const D2 = 73.42;
const hz = (base: number, semi: number) => base * Math.pow(2, semi / 12);
const rnd = (a: number, b: number) => a + Math.random() * (b - a);

type MusicMode = "off" | "title" | "play" | "suspense";

class Sound {
  ctx: AudioContext | null = null;
  master!: GainNode;
  music!: GainNode;
  sfx!: GainNode;
  voice!: GainNode;
  private comp!: DynamicsCompressorNode;
  private noiseBuf!: AudioBuffer;
  private drone: { osc: OscillatorNode[]; filter: BiquadFilterNode; gain: GainNode; lfo: OscillatorNode } | null = null;
  private pad: { osc: OscillatorNode[]; gain: GainNode; filter: BiquadFilterNode } | null = null;
  private mode: MusicMode = "off";
  private intensity = 0;
  private nextNote = 0;
  private step = 0;
  private timer: number | null = null;
  private melodyIdx = 4;
  private heart: { bpm: number; next: number } | null = null;
  private duck = 1;
  muted = false;
  musicOn = true;

  unlock() {
    if (!this.ctx) {
      const AC = window.AudioContext || (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext;
      if (!AC) return;
      const ctx = new AC({ latencyHint: "interactive" });
      this.ctx = ctx;
      this.comp = ctx.createDynamicsCompressor();
      this.comp.threshold.value = -14;
      this.comp.ratio.value = 4;
      this.master = ctx.createGain();
      this.master.gain.value = this.muted ? 0 : 0.9;
      this.music = ctx.createGain();
      this.music.gain.value = 0.55;
      this.sfx = ctx.createGain();
      this.sfx.gain.value = 0.9;
      this.voice = ctx.createGain();
      this.voice.gain.value = 1;
      this.music.connect(this.comp);
      this.sfx.connect(this.comp);
      this.voice.connect(this.master);
      this.comp.connect(this.master);
      this.master.connect(ctx.destination);
      const len = ctx.sampleRate * 2;
      this.noiseBuf = ctx.createBuffer(1, len, ctx.sampleRate);
      const d = this.noiseBuf.getChannelData(0);
      for (let i = 0; i < len; i++) d[i] = Math.random() * 2 - 1;
      this.timer = window.setInterval(() => this.schedule(), 30);
    }
    if (this.ctx.state === "suspended") this.ctx.resume().catch(() => {});
  }

  setMuted(m: boolean) {
    this.muted = m;
    if (this.ctx) this.master.gain.setTargetAtTime(m ? 0 : 0.9, this.ctx.currentTime, 0.05);
  }
  setMusicOn(on: boolean) {
    this.musicOn = on;
    if (this.ctx) this.music.gain.setTargetAtTime(on ? 0.55 * this.duck : 0, this.ctx.currentTime, 0.2);
  }
  /** Lower the music while someone speaks. */
  duckMusic(on: boolean) {
    this.duck = on ? 0.5 : 1;
    if (this.ctx && this.musicOn) this.music.gain.setTargetAtTime(0.55 * this.duck, this.ctx.currentTime, 0.25);
  }

  // ---------------------------------------------------------- helpers
  private now() {
    return this.ctx!.currentTime;
  }
  private noise(dur: number, at = this.now()) {
    const s = this.ctx!.createBufferSource();
    s.buffer = this.noiseBuf;
    s.loop = true;
    s.start(at, Math.random() * 1.5);
    s.stop(at + dur + 0.05);
    return s;
  }
  private env(g: GainNode, at: number, a: number, peak: number, d: number) {
    g.gain.setValueAtTime(0.0001, at);
    g.gain.exponentialRampToValueAtTime(Math.max(0.0002, peak), at + a);
    g.gain.exponentialRampToValueAtTime(0.0001, at + a + d);
  }
  private osc(type: OscillatorType, f: number, at: number, dur: number, out: AudioNode, peak: number, a = 0.005) {
    const ctx = this.ctx!;
    const o = ctx.createOscillator();
    const g = ctx.createGain();
    o.type = type;
    o.frequency.value = f;
    this.env(g, at, a, peak, dur);
    o.connect(g).connect(out);
    o.start(at);
    o.stop(at + a + dur + 0.05);
    return o;
  }

  // ---------------------------------------------------------- music
  setMusic(mode: MusicMode, intensity?: number) {
    if (intensity != null) this.intensity = Math.max(0, Math.min(1, intensity));
    if (!this.ctx) {
      this.mode = mode;
      return;
    }
    const ctx = this.ctx;
    this.mode = mode;
    if (mode === "off") {
      this.stopDrone();
      this.stopPad();
      return;
    }
    if (!this.drone) {
      const filter = ctx.createBiquadFilter();
      filter.type = "lowpass";
      filter.Q.value = 3;
      const gain = ctx.createGain();
      gain.gain.value = 0.0001;
      const osc = [hz(D2, 0), hz(D2, 7), hz(D2, 12) * 1.003].map((f, i) => {
        const o = ctx.createOscillator();
        o.type = i === 1 ? "triangle" : "sawtooth";
        o.frequency.value = f;
        o.connect(filter);
        o.start();
        return o;
      });
      const lfo = ctx.createOscillator();
      const lg = ctx.createGain();
      lfo.frequency.value = 0.07;
      lg.gain.value = 120;
      lfo.connect(lg).connect(filter.frequency);
      lfo.start();
      filter.connect(gain).connect(this.music);
      this.drone = { osc, filter, gain, lfo };
    }
    const t = this.now();
    const target = mode === "suspense" ? 0.05 : mode === "title" ? 0.045 : 0.035 + this.intensity * 0.03;
    this.drone.gain.gain.setTargetAtTime(target, t, 0.8);
    this.drone.filter.frequency.setTargetAtTime(mode === "suspense" ? 180 : 260 + this.intensity * 700, t, 1.2);
    if (mode === "play" && this.intensity > 0.45) this.startPad();
    else if (mode === "suspense") this.startPad(true);
    else this.stopPad();
  }

  private startPad(dark = false) {
    const ctx = this.ctx!;
    if (!this.pad) {
      const filter = ctx.createBiquadFilter();
      filter.type = "lowpass";
      filter.frequency.value = 900;
      const gain = ctx.createGain();
      gain.gain.value = 0.0001;
      const notes = [12, 16, 19, 13];
      const osc = notes.map((n, i) => {
        const o = ctx.createOscillator();
        o.type = "sawtooth";
        o.frequency.value = hz(D2 * 2, n);
        o.detune.value = (i - 1.5) * 7;
        o.connect(filter);
        o.start();
        return o;
      });
      filter.connect(gain).connect(this.music);
      this.pad = { osc, gain, filter };
    }
    const t = this.now();
    this.pad.gain.gain.setTargetAtTime(dark ? 0.012 : 0.01 + this.intensity * 0.018, t, 2.5);
    this.pad.filter.frequency.setTargetAtTime(dark ? 420 : 700 + this.intensity * 900, t, 2);
    this.pad.osc[3].frequency.setTargetAtTime(hz(D2 * 2, dark || this.intensity > 0.8 ? 13 : 12), t, 1);
  }
  private stopPad() {
    if (!this.pad || !this.ctx) return;
    const p = this.pad;
    this.pad = null;
    p.gain.gain.setTargetAtTime(0.0001, this.now(), 0.6);
    setTimeout(() => p.osc.forEach((o) => o.stop()), 3000);
  }
  private stopDrone() {
    if (!this.drone || !this.ctx) return;
    const d = this.drone;
    this.drone = null;
    d.gain.gain.setTargetAtTime(0.0001, this.now(), 0.5);
    setTimeout(() => {
      d.osc.forEach((o) => o.stop());
      d.lfo.stop();
    }, 2500);
  }

  private schedule() {
    const ctx = this.ctx;
    if (!ctx) return;
    const ahead = ctx.currentTime + 0.12;
    // heartbeat
    if (this.heart) {
      while (this.heart.next < ahead) {
        this.beat(this.heart.next);
        this.heart.next += 60 / this.heart.bpm;
      }
    }
    if (this.mode !== "play" && this.mode !== "title") {
      this.nextNote = Math.max(this.nextNote, ctx.currentTime);
      return;
    }
    const bpm = this.mode === "title" ? 84 : 78 + this.intensity * 34;
    const eighth = 60 / bpm / 2;
    if (this.nextNote < ctx.currentTime - 0.2) this.nextNote = ctx.currentTime + 0.05;
    while (this.nextNote < ahead) {
      const s = this.step % 8;
      const at = this.nextNote;
      // maqsum-like frame drum: D T . T D . T .
      if (this.mode === "play" || this.mode === "title") {
        if (s === 0 || s === 4) this.doum(at, this.mode === "title" ? 0.18 : 0.16 + this.intensity * 0.12);
        if (s === 1 || s === 3 || s === 6) this.tak(at, 0.05 + this.intensity * 0.06);
        if (this.intensity > 0.6 && (s === 7 || s === 5)) this.tak(at, 0.03);
      }
      // oud-like melody, random walk on Hijaz
      const p = this.mode === "title" ? 0.32 : 0.12 + this.intensity * 0.42;
      if (Math.random() < p && s !== 2) {
        this.melodyIdx = Math.max(0, Math.min(HIJAZ.length - 1, this.melodyIdx + Math.round(rnd(-2.4, 2.4))));
        this.pluck(at, hz(D2 * 4, HIJAZ[this.melodyIdx]), 0.07 + this.intensity * 0.03);
        if (this.intensity > 0.75 && Math.random() < 0.3) this.pluck(at + eighth / 2, hz(D2 * 4, HIJAZ[Math.min(HIJAZ.length - 1, this.melodyIdx + 1)]), 0.05);
      }
      this.nextNote += eighth;
      this.step++;
    }
  }

  private doum(at: number, v: number) {
    const ctx = this.ctx!;
    const o = ctx.createOscillator();
    const g = ctx.createGain();
    o.frequency.setValueAtTime(120, at);
    o.frequency.exponentialRampToValueAtTime(48, at + 0.18);
    this.env(g, at, 0.004, v, 0.32);
    o.connect(g).connect(this.music);
    o.start(at);
    o.stop(at + 0.4);
  }
  private tak(at: number, v: number) {
    const ctx = this.ctx!;
    const n = this.noise(0.08, at);
    const bp = ctx.createBiquadFilter();
    bp.type = "bandpass";
    bp.frequency.value = 2600 + Math.random() * 600;
    bp.Q.value = 2.5;
    const g = ctx.createGain();
    this.env(g, at, 0.002, v, 0.06);
    n.connect(bp).connect(g).connect(this.music);
  }
  private pluck(at: number, f: number, v: number) {
    const ctx = this.ctx!;
    const o = ctx.createOscillator();
    const o2 = ctx.createOscillator();
    const lp = ctx.createBiquadFilter();
    const g = ctx.createGain();
    o.type = "sawtooth";
    o2.type = "triangle";
    o.frequency.setValueAtTime(f * 1.012, at);
    o.frequency.exponentialRampToValueAtTime(f, at + 0.06);
    o2.frequency.value = f * 2;
    lp.type = "lowpass";
    lp.frequency.setValueAtTime(f * 6, at);
    lp.frequency.exponentialRampToValueAtTime(f * 1.4, at + 0.35);
    lp.Q.value = 4;
    this.env(g, at, 0.003, v, 0.55);
    const g2 = ctx.createGain();
    g2.gain.value = 0.25;
    o.connect(lp);
    o2.connect(g2).connect(lp);
    lp.connect(g).connect(this.music);
    o.start(at);
    o2.start(at);
    o.stop(at + 0.7);
    o2.stop(at + 0.7);
  }

  // ---------------------------------------------------------- heartbeat
  startHeartbeat(bpm = 72) {
    if (!this.ctx) return;
    if (this.heart) this.heart.bpm = bpm;
    else this.heart = { bpm, next: this.now() + 0.05 };
  }
  setHeartRate(bpm: number) {
    if (this.heart) this.heart.bpm = bpm;
  }
  stopHeartbeat() {
    this.heart = null;
  }
  private beat(at: number) {
    const ctx = this.ctx!;
    for (const [dt, f, v] of [[0, 62, 0.5], [0.16, 54, 0.32]] as const) {
      const o = ctx.createOscillator();
      const g = ctx.createGain();
      const lp = ctx.createBiquadFilter();
      lp.type = "lowpass";
      lp.frequency.value = 160;
      o.frequency.setValueAtTime(f * 1.6, at + dt);
      o.frequency.exponentialRampToValueAtTime(f, at + dt + 0.07);
      this.env(g, at + dt, 0.008, v, 0.2);
      o.connect(lp).connect(g).connect(this.sfx);
      o.start(at + dt);
      o.stop(at + dt + 0.3);
    }
  }

  // ---------------------------------------------------------- sfx
  /** The signature: two bright FM bell strikes. */
  ching(big = false) {
    if (!this.ctx) return;
    const ctx = this.ctx;
    const t0 = this.now() + 0.01;
    const strikes = big ? [[0, 1568, 0.32], [0.2, 2093, 0.36], [0.42, 2637, 0.3]] : [[0, 1760, 0.3], [0.19, 2349, 0.34]];
    for (const [dt, f, v] of strikes) {
      const at = t0 + dt;
      const car = ctx.createOscillator();
      const mod = ctx.createOscillator();
      const mg = ctx.createGain();
      const g = ctx.createGain();
      car.frequency.value = f;
      mod.frequency.value = f * 3.53;
      mg.gain.setValueAtTime(f * 2.2, at);
      mg.gain.exponentialRampToValueAtTime(f * 0.05, at + 0.9);
      mod.connect(mg).connect(car.frequency);
      this.env(g, at, 0.002, v, 1.6);
      car.connect(g).connect(this.sfx);
      car.start(at);
      mod.start(at);
      car.stop(at + 1.8);
      mod.stop(at + 1.8);
      // shimmer partials
      for (const r of [2.76, 5.4, 8.93]) this.osc("sine", f * r, at, 0.5 + Math.random() * 0.4, this.sfx, v * 0.06);
    }
  }

  coin(delay = 0) {
    if (!this.ctx) return;
    const at = this.now() + delay;
    const base = rnd(3200, 4600);
    for (const r of [1, 1.47, 2.09, 2.56]) this.osc("sine", base * r, at, rnd(0.08, 0.22), this.sfx, 0.035);
  }
  coinShower(n: number, over = 1.6) {
    for (let i = 0; i < n; i++) this.coin(Math.pow(Math.random(), 1.6) * over + 0.35);
  }

  /** Locking an answer: a deep vault latch. */
  lock() {
    if (!this.ctx) return;
    const ctx = this.ctx;
    const at = this.now();
    const o = ctx.createOscillator();
    const g = ctx.createGain();
    o.frequency.setValueAtTime(110, at);
    o.frequency.exponentialRampToValueAtTime(42, at + 0.25);
    this.env(g, at, 0.003, 0.5, 0.4);
    o.connect(g).connect(this.sfx);
    o.start(at);
    o.stop(at + 0.5);
    const n = this.noise(0.1, at + 0.05);
    const bp = ctx.createBiquadFilter();
    bp.type = "bandpass";
    bp.frequency.value = 1800;
    bp.Q.value = 6;
    const g2 = ctx.createGain();
    this.env(g2, at + 0.05, 0.002, 0.25, 0.08);
    n.connect(bp).connect(g2).connect(this.sfx);
    this.osc("square", 940, at + 0.07, 0.05, this.sfx, 0.03);
  }

  select() {
    if (!this.ctx) return;
    const at = this.now();
    this.osc("triangle", 660, at, 0.09, this.sfx, 0.08);
    this.osc("sine", 1320, at + 0.01, 0.12, this.sfx, 0.04);
  }
  hover() {
    if (!this.ctx) return;
    this.osc("sine", rnd(1900, 2300), this.now(), 0.04, this.sfx, 0.012);
  }
  tick(urgent = false) {
    if (!this.ctx) return;
    this.osc("square", urgent ? 1250 : 980, this.now(), 0.03, this.sfx, urgent ? 0.045 : 0.025);
  }

  /** A question reveal stinger: rising Hijaz arpeggio. */
  sting(level: number) {
    if (!this.ctx) return;
    const at = this.now();
    const base = D2 * 4 * Math.pow(2, Math.floor(level / 6) / 12);
    [0, 4, 7, 12].forEach((s, i) => this.osc("triangle", hz(base, s), at + i * 0.07, 0.5, this.sfx, 0.07));
    this.osc("sine", hz(base / 4, 0), at, 1.2, this.sfx, 0.18, 0.02);
  }

  whoosh(up = true) {
    if (!this.ctx) return;
    const ctx = this.ctx;
    const at = this.now();
    const n = this.noise(0.9, at);
    const bp = ctx.createBiquadFilter();
    bp.type = "bandpass";
    bp.Q.value = 1.2;
    bp.frequency.setValueAtTime(up ? 300 : 2400, at);
    bp.frequency.exponentialRampToValueAtTime(up ? 2400 : 260, at + 0.8);
    const g = ctx.createGain();
    this.env(g, at, 0.3, 0.12, 0.5);
    n.connect(bp).connect(g).connect(this.sfx);
  }

  lifeline() {
    if (!this.ctx) return;
    const at = this.now();
    [0, 7, 12, 16, 19].forEach((s, i) => this.osc("sine", hz(D2 * 8, s), at + i * 0.04, 0.4, this.sfx, 0.05));
    this.whoosh(true);
  }

  /** Wrong answer: glass bursting into tinkles. */
  shatter() {
    if (!this.ctx) return;
    const ctx = this.ctx;
    const at = this.now();
    const n = this.noise(0.5, at);
    const hp = ctx.createBiquadFilter();
    hp.type = "highpass";
    hp.frequency.value = 2500;
    const g = ctx.createGain();
    this.env(g, at, 0.002, 0.55, 0.35);
    n.connect(hp).connect(g).connect(this.sfx);
    const thud = ctx.createOscillator();
    const tg = ctx.createGain();
    thud.frequency.setValueAtTime(90, at);
    thud.frequency.exponentialRampToValueAtTime(30, at + 0.3);
    this.env(tg, at, 0.002, 0.5, 0.35);
    thud.connect(tg).connect(this.sfx);
    thud.start(at);
    thud.stop(at + 0.5);
    for (let i = 0; i < 26; i++) this.osc("sine", rnd(3000, 9000), at + Math.pow(Math.random(), 2) * 0.9, rnd(0.04, 0.16), this.sfx, rnd(0.01, 0.04));
  }

  /** Lights dropping: a descending electrical power-down. */
  powerDown() {
    if (!this.ctx) return;
    const ctx = this.ctx;
    const at = this.now() + 0.15;
    const o = ctx.createOscillator();
    const lp = ctx.createBiquadFilter();
    const g = ctx.createGain();
    o.type = "sawtooth";
    o.frequency.setValueAtTime(220, at);
    o.frequency.exponentialRampToValueAtTime(28, at + 1.4);
    lp.type = "lowpass";
    lp.frequency.setValueAtTime(2400, at);
    lp.frequency.exponentialRampToValueAtTime(80, at + 1.4);
    this.env(g, at, 0.01, 0.18, 1.4);
    o.connect(lp).connect(g).connect(this.sfx);
    o.start(at);
    o.stop(at + 1.6);
  }

  boom(size = 1) {
    if (!this.ctx) return;
    const ctx = this.ctx;
    const at = this.now() + 0.25; // sound travels
    const n = this.noise(1.2, at);
    const lp = ctx.createBiquadFilter();
    lp.type = "lowpass";
    lp.frequency.setValueAtTime(900, at);
    lp.frequency.exponentialRampToValueAtTime(90, at + 0.9);
    const g = ctx.createGain();
    this.env(g, at, 0.005, 0.22 * size, 1.0);
    n.connect(lp).connect(g).connect(this.sfx);
    for (let i = 0; i < 18; i++) {
      const c = this.noise(0.02, at + 0.5 + Math.random() * 1.2);
      const hp = ctx.createBiquadFilter();
      hp.type = "highpass";
      hp.frequency.value = 4000;
      const cg = ctx.createGain();
      cg.gain.value = 0.05;
      c.connect(hp).connect(cg).connect(this.sfx);
    }
  }

  /** Crowd gasp: a formant swell of noise. */
  gasp() {
    if (!this.ctx) return;
    const ctx = this.ctx;
    const at = this.now();
    for (const f of [700, 1150, 2400]) {
      const n = this.noise(1.2, at);
      const bp = ctx.createBiquadFilter();
      bp.type = "bandpass";
      bp.frequency.value = f;
      bp.Q.value = 5;
      const g = ctx.createGain();
      this.env(g, at, 0.12, 0.09, 0.9);
      n.connect(bp).connect(g).connect(this.sfx);
    }
  }

  applause(seconds = 3, density = 30) {
    if (!this.ctx) return;
    const ctx = this.ctx;
    const at = this.now();
    const total = Math.round(seconds * density);
    for (let i = 0; i < total; i++) {
      const t = at + Math.random() * seconds;
      const fade = 1 - (t - at) / seconds;
      const n = this.noise(0.03, t);
      const bp = ctx.createBiquadFilter();
      bp.type = "bandpass";
      bp.frequency.value = rnd(900, 2600);
      bp.Q.value = 1.4;
      const g = ctx.createGain();
      this.env(g, t, 0.002, 0.05 * (0.3 + fade), 0.04);
      n.connect(bp).connect(g).connect(this.sfx);
    }
  }

  /** Phone ring: two-tone trill. */
  ring() {
    if (!this.ctx) return;
    const at = this.now();
    for (let k = 0; k < 2; k++)
      for (let i = 0; i < 14; i++) {
        const t = at + k * 0.9 + i * 0.03;
        this.osc("sine", i % 2 ? 480 : 440, t, 0.03, this.sfx, 0.05, 0.002);
      }
  }
}

export const sound = new Sound();

export function haptic(pattern: number | number[]) {
  try {
    if (typeof navigator !== "undefined" && "vibrate" in navigator) navigator.vibrate(pattern);
  } catch {}
}
