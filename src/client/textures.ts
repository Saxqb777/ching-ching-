// Procedural canvas textures: no image assets to download.
import * as THREE from "three";

function canvas(w: number, h: number) {
  const c = document.createElement("canvas");
  c.width = w;
  c.height = h;
  return [c, c.getContext("2d")!] as const;
}

/** Eight-point star (Rub el Hizb style: two squares) path. */
function star8(g: CanvasRenderingContext2D, cx: number, cy: number, r: number) {
  for (let k = 0; k < 2; k++) {
    const a0 = (k * Math.PI) / 4;
    g.moveTo(cx + r * Math.cos(a0 + Math.PI / 4), cy + r * Math.sin(a0 + Math.PI / 4));
    for (let i = 1; i <= 4; i++) {
      const a = a0 + Math.PI / 4 + (i * Math.PI) / 2;
      g.lineTo(cx + r * Math.cos(a), cy + r * Math.sin(a));
    }
  }
}

/** Mashrabiya lattice: white = light passes through. */
export function latticeTexture(): THREE.CanvasTexture {
  const S = 512;
  const [c, g] = canvas(S, S);
  g.fillStyle = "#fff";
  g.fillRect(0, 0, S, S);
  g.strokeStyle = "#000";
  g.lineJoin = "miter";
  const cell = S / 4;
  for (let y = 0; y <= 4; y++)
    for (let x = 0; x <= 4; x++) {
      const cx = x * cell, cy = y * cell;
      g.lineWidth = 10;
      g.beginPath();
      star8(g, cx, cy, cell * 0.36);
      g.stroke();
      g.lineWidth = 7;
      g.beginPath();
      star8(g, cx + cell / 2, cy + cell / 2, cell * 0.2);
      g.stroke();
      g.lineWidth = 6;
      g.beginPath();
      g.moveTo(cx, cy + cell * 0.36);
      g.lineTo(cx, cy + cell - cell * 0.36);
      g.moveTo(cx + cell * 0.36, cy);
      g.lineTo(cx + cell - cell * 0.36, cy);
      g.stroke();
    }
  // soften: a slight warm falloff toward the centre of each hole
  const t = new THREE.CanvasTexture(c);
  t.wrapS = t.wrapT = THREE.RepeatWrapping;
  t.colorSpace = THREE.SRGBColorSpace;
  t.anisotropy = 4;
  return t;
}

/** Polished dark stone floor with a gold girih rosette inlay at the centre. */
export function floorTextures(): { map: THREE.CanvasTexture; rough: THREE.CanvasTexture } {
  const S = 2048;
  const [c, g] = canvas(S, S);
  // stone base with faint veins
  g.fillStyle = "#0c0d10";
  g.fillRect(0, 0, S, S);
  for (let i = 0; i < 70; i++) {
    g.strokeStyle = `rgba(${120 + Math.random() * 40},${110 + Math.random() * 30},${100},${0.025 + Math.random() * 0.03})`;
    g.lineWidth = 1 + Math.random() * 3;
    g.beginPath();
    let x = Math.random() * S, y = Math.random() * S;
    g.moveTo(x, y);
    for (let k = 0; k < 8; k++) {
      x += (Math.random() - 0.3) * 260;
      y += (Math.random() - 0.5) * 160;
      g.lineTo(x, y);
    }
    g.stroke();
  }
  // tile seams
  g.strokeStyle = "rgba(0,0,0,0.6)";
  g.lineWidth = 3;
  for (let i = 0; i <= 8; i++) {
    g.beginPath();
    g.moveTo((i * S) / 8, 0);
    g.lineTo((i * S) / 8, S);
    g.moveTo(0, (i * S) / 8);
    g.lineTo(S, (i * S) / 8);
    g.stroke();
  }
  // gold rosette inlay
  const cx = S / 2, cy = S / 2;
  g.save();
  g.strokeStyle = "#caa046";
  g.shadowColor = "rgba(230,180,80,0.35)";
  g.shadowBlur = 6;
  for (const [r, w] of [[560, 6], [520, 2], [300, 4]] as const) {
    g.lineWidth = w;
    g.beginPath();
    for (let i = 0; i <= 16; i++) {
      const a = (i / 16) * Math.PI * 2 + Math.PI / 16;
      const rr = i % 2 ? r : r * 0.94;
      const px = cx + Math.cos(a) * rr, py = cy + Math.sin(a) * rr;
      i ? g.lineTo(px, py) : g.moveTo(px, py);
    }
    g.stroke();
  }
  g.lineWidth = 5;
  g.beginPath();
  star8(g, cx, cy, 500);
  g.stroke();
  g.lineWidth = 3;
  for (let i = 0; i < 16; i++) {
    const a = (i / 16) * Math.PI * 2;
    g.beginPath();
    g.moveTo(cx + Math.cos(a) * 300, cy + Math.sin(a) * 300);
    g.lineTo(cx + Math.cos(a + Math.PI / 8) * 520, cy + Math.sin(a + Math.PI / 8) * 520);
    g.moveTo(cx + Math.cos(a) * 300, cy + Math.sin(a) * 300);
    g.lineTo(cx + Math.cos(a - Math.PI / 8) * 520, cy + Math.sin(a - Math.PI / 8) * 520);
    g.stroke();
  }
  g.restore();
  const map = new THREE.CanvasTexture(c);
  map.colorSpace = THREE.SRGBColorSpace;
  map.anisotropy = 8;

  const [c2, g2] = canvas(512, 512);
  g2.fillStyle = "#3a3a3a";
  g2.fillRect(0, 0, 512, 512);
  for (let i = 0; i < 2600; i++) {
    const v = 40 + Math.random() * 50;
    g2.fillStyle = `rgb(${v},${v},${v})`;
    g2.fillRect(Math.random() * 512, Math.random() * 512, 2 + Math.random() * 10, 1 + Math.random() * 2);
  }
  const rough = new THREE.CanvasTexture(c2);
  rough.wrapS = rough.wrapT = THREE.RepeatWrapping;
  rough.repeat.set(6, 6);
  return { map, rough };
}

/** Brushed-metal roughness streaks for the gold bars. */
export function brushedTexture(): THREE.CanvasTexture {
  const [c, g] = canvas(256, 256);
  g.fillStyle = "#4a4a4a";
  g.fillRect(0, 0, 256, 256);
  for (let i = 0; i < 900; i++) {
    const v = 50 + Math.random() * 60;
    g.fillStyle = `rgba(${v},${v},${v},0.6)`;
    g.fillRect(Math.random() * 256, Math.random() * 256, 30 + Math.random() * 120, 1);
  }
  const t = new THREE.CanvasTexture(c);
  t.wrapS = t.wrapT = THREE.RepeatWrapping;
  return t;
}

/** Soft round sprite for points. */
export function dotTexture(): THREE.CanvasTexture {
  const [c, g] = canvas(64, 64);
  const gr = g.createRadialGradient(32, 32, 0, 32, 32, 32);
  gr.addColorStop(0, "rgba(255,255,255,1)");
  gr.addColorStop(0.25, "rgba(255,255,255,0.7)");
  gr.addColorStop(1, "rgba(255,255,255,0)");
  g.fillStyle = gr;
  g.fillRect(0, 0, 64, 64);
  return new THREE.CanvasTexture(c);
}

/** Crescent moon with halo. */
export function moonTexture(): THREE.CanvasTexture {
  const [c, g] = canvas(256, 256);
  const halo = g.createRadialGradient(128, 128, 20, 128, 128, 128);
  halo.addColorStop(0, "rgba(255,240,210,0.35)");
  halo.addColorStop(1, "rgba(255,240,210,0)");
  g.fillStyle = halo;
  g.fillRect(0, 0, 256, 256);
  g.fillStyle = "#fff4dc";
  g.beginPath();
  g.arc(128, 128, 46, 0, Math.PI * 2);
  g.fill();
  g.globalCompositeOperation = "destination-out";
  g.beginPath();
  g.arc(148, 116, 42, 0, Math.PI * 2);
  g.fill();
  const t = new THREE.CanvasTexture(c);
  t.colorSpace = THREE.SRGBColorSpace;
  return t;
}
