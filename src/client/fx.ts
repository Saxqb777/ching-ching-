// 2D effects drawn above the interface: glass shatter, spark bursts,
// gold streaming from an answer into the stack, foil confetti.

type Rect = { x: number; y: number; w: number; h: number };
type Pt = { x: number; y: number };
type Spark = { x: number; y: number; vx: number; vy: number; life: number; max: number; size: number; color: string; g: number };
type Shard = { pts: Pt[]; x: number; y: number; vx: number; vy: number; a: number; va: number; life: number; delay: number };
type Streak = { from: Pt; c1: Pt; to: Pt; t: number; dur: number; delay: number; size: number; trail: Pt[]; onArrive?: () => void };
type Foil = { x: number; y: number; vx: number; vy: number; a: number; va: number; flip: number; vf: number; w: number; h: number; color: string; life: number };
type Crack = { lines: Pt[][]; life: number };

const GOLD = ["#f6c35c", "#ffd98a", "#d9a93e", "#fff0c8"];

export class Fx {
  private c: HTMLCanvasElement;
  private g: CanvasRenderingContext2D;
  private sparks: Spark[] = [];
  private shards: Shard[] = [];
  private streaks: Streak[] = [];
  private foils: Foil[] = [];
  private cracks: Crack[] = [];
  private flashA = 0;
  private flashC = "255,230,170";
  private raf = 0;
  private last = 0;
  private dpr = 1;
  reduced = false;

  constructor(canvas: HTMLCanvasElement) {
    this.c = canvas;
    this.g = canvas.getContext("2d")!;
    this.resize();
    window.addEventListener("resize", this.resize);
    this.reduced = window.matchMedia?.("(prefers-reduced-motion: reduce)").matches ?? false;
  }
  dispose() {
    window.removeEventListener("resize", this.resize);
    cancelAnimationFrame(this.raf);
  }
  private resize = () => {
    this.dpr = Math.min(2, window.devicePixelRatio || 1);
    this.c.width = Math.round(window.innerWidth * this.dpr);
    this.c.height = Math.round(window.innerHeight * this.dpr);
  };
  private kick() {
    if (this.raf) return;
    this.last = performance.now();
    const loop = (now: number) => {
      const dt = Math.min(0.05, (now - this.last) / 1000);
      this.last = now;
      const alive = this.step(dt);
      this.draw();
      this.raf = alive ? requestAnimationFrame(loop) : 0;
      if (!alive) this.g.clearRect(0, 0, this.c.width, this.c.height);
    };
    this.raf = requestAnimationFrame(loop);
  }

  sparksAt(p: Pt, n = 40, colors = GOLD, speed = 380) {
    if (this.reduced) n = Math.round(n / 3);
    for (let i = 0; i < n; i++) {
      const a = Math.random() * Math.PI * 2;
      const s = speed * (0.3 + Math.random());
      this.sparks.push({ x: p.x, y: p.y, vx: Math.cos(a) * s, vy: Math.sin(a) * s - 120, life: 0, max: 0.5 + Math.random() * 0.7, size: 1 + Math.random() * 2.2, color: colors[i % colors.length], g: 900 });
    }
    this.kick();
  }

  /** Sparks along the edges of a rectangle (answer plate turning gold). */
  edgeSparks(r: Rect, n = 50) {
    if (this.reduced) n = 12;
    for (let i = 0; i < n; i++) {
      const t = Math.random();
      const side = Math.floor(Math.random() * 4);
      const x = side < 2 ? r.x + t * r.w : side === 2 ? r.x : r.x + r.w;
      const y = side >= 2 ? r.y + t * r.h : side === 0 ? r.y : r.y + r.h;
      const a = Math.random() * Math.PI * 2;
      const s = 80 + Math.random() * 260;
      this.sparks.push({ x, y, vx: Math.cos(a) * s, vy: Math.sin(a) * s - 80, life: 0, max: 0.4 + Math.random() * 0.6, size: 1 + Math.random() * 1.8, color: GOLD[i % 4], g: 600 });
    }
    this.kick();
  }

  /** Gold streams from an answer plate up into the stack. */
  deposit(from: Rect, to: Pt, n = 26, onArrive?: () => void) {
    if (this.reduced) n = 6;
    for (let i = 0; i < n; i++) {
      const f = { x: from.x + from.w * (0.1 + Math.random() * 0.8), y: from.y + from.h * Math.random() };
      const mid = { x: (f.x + to.x) / 2 + (Math.random() - 0.5) * 260, y: Math.min(f.y, to.y) - 60 - Math.random() * 160 };
      this.streaks.push({ from: f, c1: mid, to: { x: to.x + (Math.random() - 0.5) * 30, y: to.y + (Math.random() - 0.5) * 12 }, t: 0, dur: 0.55 + Math.random() * 0.35, delay: i * 0.018, size: 1.5 + Math.random() * 2, trail: [], onArrive: i === n - 1 ? onArrive : undefined });
    }
    this.kick();
  }

  /** The answer plate bursts like glass. */
  shatter(r: Rect, tint = "179,50,42") {
    const cx = r.x + r.w * (0.35 + Math.random() * 0.3), cy = r.y + r.h * (0.3 + Math.random() * 0.4);
    const K = this.reduced ? 7 : 13;
    const angles = Array.from({ length: K }, (_, i) => ((i + Math.random() * 0.6) / K) * Math.PI * 2).sort((a, b) => a - b);
    const corners = [{ x: r.x, y: r.y }, { x: r.x + r.w, y: r.y }, { x: r.x + r.w, y: r.y + r.h }, { x: r.x, y: r.y + r.h }].map((p) => ({ ...p, a: (Math.atan2(p.y - cy, p.x - cx) + Math.PI * 2) % (Math.PI * 2) }));
    const hit = (a: number): Pt => {
      const dx = Math.cos(a), dy = Math.sin(a);
      let t = Infinity;
      if (dx > 0) t = Math.min(t, (r.x + r.w - cx) / dx);
      if (dx < 0) t = Math.min(t, (r.x - cx) / dx);
      if (dy > 0) t = Math.min(t, (r.y + r.h - cy) / dy);
      if (dy < 0) t = Math.min(t, (r.y - cy) / dy);
      return { x: cx + dx * t, y: cy + dy * t };
    };
    const crackLines: Pt[][] = [];
    for (let i = 0; i < K; i++) {
      const a0 = angles[i], a1 = i === K - 1 ? angles[0] + Math.PI * 2 : angles[i + 1];
      const b0 = hit(a0), b1 = hit(a1);
      crackLines.push([{ x: cx, y: cy }, b0]);
      const mid = corners.filter((c) => {
        const ca = c.a < a0 ? c.a + Math.PI * 2 : c.a;
        return ca > a0 && ca < a1;
      }).sort((p, q) => (p.a < a0 ? p.a + 7 : p.a) - (q.a < a0 ? q.a + 7 : q.a));
      const f = 0.3 + Math.random() * 0.3;
      const i0 = { x: cx + (b0.x - cx) * f, y: cy + (b0.y - cy) * f }, i1 = { x: cx + (b1.x - cx) * f, y: cy + (b1.y - cy) * f };
      crackLines.push([i0, i1]);
      this.addShard([{ x: cx, y: cy }, i0, i1], cx, cy, 0.12);
      this.addShard([i0, b0, ...mid, b1, i1], cx, cy, 0.12);
    }
    this.cracks.push({ lines: crackLines, life: 0.6 });
    this.shardTint = tint;
    this.sparksAt({ x: cx, y: cy }, 30, ["#fff3e6", "#ffb3a6", "#f6c35c"], 300);
    this.flash("255,120,100", 0.18);
    this.kick();
  }
  private shardTint = "179,50,42";
  private addShard(pts: Pt[], cx: number, cy: number, delay: number) {
    const mx = pts.reduce((a, p) => a + p.x, 0) / pts.length, my = pts.reduce((a, p) => a + p.y, 0) / pts.length;
    const dx = mx - cx, dy = my - cy, d = Math.hypot(dx, dy) || 1;
    const s = 140 + Math.random() * 380;
    this.shards.push({ pts: pts.map((p) => ({ x: p.x - mx, y: p.y - my })), x: mx, y: my, vx: (dx / d) * s, vy: (dy / d) * s - 220 - Math.random() * 200, a: 0, va: (Math.random() - 0.5) * 9, life: 1.7, delay });
  }

  flash(rgb = "255,230,170", a = 0.35) {
    this.flashC = rgb;
    this.flashA = Math.max(this.flashA, a);
    this.kick();
  }

  confetti(n = 140) {
    if (this.reduced) n = 30;
    const W = window.innerWidth;
    for (let i = 0; i < n; i++) {
      this.foils.push({ x: Math.random() * W, y: -20 - Math.random() * 300, vx: (Math.random() - 0.5) * 80, vy: 80 + Math.random() * 160, a: Math.random() * 6, va: (Math.random() - 0.5) * 6, flip: Math.random() * 6, vf: 4 + Math.random() * 8, w: 6 + Math.random() * 8, h: 10 + Math.random() * 10, color: GOLD[i % 4], life: 5 + Math.random() * 2 });
    }
    this.kick();
  }

  private step(dt: number) {
    for (const s of this.sparks) {
      s.life += dt;
      s.vx *= 0.985;
      s.vy = s.vy * 0.985 + s.g * dt;
      s.x += s.vx * dt;
      s.y += s.vy * dt;
    }
    this.sparks = this.sparks.filter((s) => s.life < s.max);
    for (const s of this.shards) {
      if (s.delay > 0) {
        s.delay -= dt;
        continue;
      }
      s.life -= dt;
      s.vy += 1500 * dt;
      s.x += s.vx * dt;
      s.y += s.vy * dt;
      s.a += s.va * dt;
    }
    this.shards = this.shards.filter((s) => s.life > 0 && s.y < window.innerHeight + 200);
    for (const k of this.streaks) {
      if (k.delay > 0) {
        k.delay -= dt;
        continue;
      }
      k.t += dt / k.dur;
      const t = Math.min(1, k.t);
      const p = this.bez(k, t);
      k.trail.push(p);
      if (k.trail.length > 9) k.trail.shift();
      if (k.t >= 1 && k.onArrive) {
        k.onArrive();
        k.onArrive = undefined;
        this.sparksAt(k.to, 24, GOLD, 220);
      }
    }
    this.streaks = this.streaks.filter((k) => k.t < 1.15);
    for (const f of this.foils) {
      f.life -= dt;
      f.x += (f.vx + Math.sin(f.a) * 30) * dt;
      f.y += f.vy * dt;
      f.a += f.va * dt;
      f.flip += f.vf * dt;
    }
    this.foils = this.foils.filter((f) => f.life > 0 && f.y < window.innerHeight + 40);
    for (const c of this.cracks) c.life -= dt;
    this.cracks = this.cracks.filter((c) => c.life > 0);
    this.flashA = Math.max(0, this.flashA - dt * 1.8);
    return this.sparks.length + this.shards.length + this.streaks.length + this.foils.length + this.cracks.length > 0 || this.flashA > 0;
  }

  private bez(k: Streak, t: number): Pt {
    const u = 1 - t;
    const e = t * t * (3 - 2 * t);
    const v = 1 - e;
    return { x: v * v * k.from.x + 2 * v * e * k.c1.x + e * e * k.to.x, y: u * u * k.from.y + 2 * u * t * k.c1.y + t * t * k.to.y };
  }

  private draw() {
    const g = this.g;
    const d = this.dpr;
    g.setTransform(1, 0, 0, 1, 0, 0);
    g.clearRect(0, 0, this.c.width, this.c.height);
    g.setTransform(d, 0, 0, d, 0, 0);
    if (this.flashA > 0) {
      g.fillStyle = `rgba(${this.flashC},${this.flashA})`;
      g.fillRect(0, 0, window.innerWidth, window.innerHeight);
    }
    // cracks before shards fly
    for (const c of this.cracks) {
      g.strokeStyle = `rgba(255,240,230,${Math.min(1, c.life * 2)})`;
      g.lineWidth = 1.2;
      g.beginPath();
      for (const l of c.lines) {
        g.moveTo(l[0].x, l[0].y);
        g.lineTo(l[1].x, l[1].y);
      }
      g.stroke();
    }
    for (const s of this.shards) {
      const a = Math.min(1, s.life);
      g.save();
      g.translate(s.x, s.y);
      g.rotate(s.a);
      g.beginPath();
      s.pts.forEach((p, i) => (i ? g.lineTo(p.x, p.y) : g.moveTo(p.x, p.y)));
      g.closePath();
      g.fillStyle = `rgba(${this.shardTint},${0.55 * a})`;
      g.fill();
      g.strokeStyle = `rgba(255,225,210,${0.85 * a})`;
      g.lineWidth = 1;
      g.stroke();
      g.restore();
    }
    g.globalCompositeOperation = "lighter";
    for (const k of this.streaks) {
      if (k.trail.length < 2) continue;
      for (let i = 1; i < k.trail.length; i++) {
        const a = i / k.trail.length;
        g.strokeStyle = `rgba(255,${200 + a * 40},${110 + a * 60},${a * 0.9})`;
        g.lineWidth = k.size * a * 1.6;
        g.beginPath();
        g.moveTo(k.trail[i - 1].x, k.trail[i - 1].y);
        g.lineTo(k.trail[i].x, k.trail[i].y);
        g.stroke();
      }
    }
    for (const s of this.sparks) {
      const a = 1 - s.life / s.max;
      g.fillStyle = s.color;
      g.globalAlpha = a;
      g.beginPath();
      g.arc(s.x, s.y, s.size * (0.6 + a * 0.6), 0, Math.PI * 2);
      g.fill();
    }
    g.globalAlpha = 1;
    g.globalCompositeOperation = "source-over";
    for (const f of this.foils) {
      g.save();
      g.translate(f.x, f.y);
      g.rotate(f.a);
      g.scale(1, Math.cos(f.flip));
      g.fillStyle = f.color;
      g.globalAlpha = Math.min(1, f.life);
      g.fillRect(-f.w / 2, -f.h / 2, f.w, f.h);
      g.restore();
    }
    g.globalAlpha = 1;
  }
}
