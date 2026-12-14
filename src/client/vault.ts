// The gold vault: a night-time Abu Dhabi tower room with a 15-layer gold-bar stack,
// the automaton host DAHAB, coin rain, sparks and fireworks. Vanilla Three.js.
import * as THREE from "three";
import { EffectComposer } from "three/addons/postprocessing/EffectComposer.js";
import { RenderPass } from "three/addons/postprocessing/RenderPass.js";
import { UnrealBloomPass } from "three/addons/postprocessing/UnrealBloomPass.js";
import { OutputPass } from "three/addons/postprocessing/OutputPass.js";
import { ShaderPass } from "three/addons/postprocessing/ShaderPass.js";
import { Reflector } from "three/addons/objects/Reflector.js";
import { latticeTexture, floorTextures, brushedTexture, dotTexture, moonTexture } from "./textures";

export type Tier = "high" | "medium" | "low";
export type Mood = "idle" | "tease" | "suspense" | "joy" | "sad" | "shock";
export type VaultMode = "title" | "play" | "end";

const PLINTH_TOP = 0.52;
const LAYER_H = 0.168;
const BAR_H = 0.15;
const BAR_L = 1.2;
const PITCH = 0.405;
const PLINTH_R = 1.32;

export function layerY(level: number) {
  if (level >= 15) return PLINTH_TOP + 14 * LAYER_H + 0.12;
  return PLINTH_TOP + (Math.max(1, level) - 1) * LAYER_H + BAR_H / 2;
}

const damp = (a: number, b: number, k: number, dt: number) => a + (b - a) * (1 - Math.exp(-k * dt));
const rand = (a: number, b: number) => a + Math.random() * (b - a);

// ---------------------------------------------------------------- particles
const PARTICLE_VS = /* glsl */ `
attribute vec4 aStart; attribute vec4 aVel; attribute vec4 aMisc; attribute vec3 aColor;
uniform float uTime; uniform float uScale;
varying vec3 vColor; varying float vAlpha;
void main(){
  float t = uTime - aStart.w;
  float life = aVel.w;
  float alive = step(0.0, t) * step(t, life);
  float k = max(aMisc.y, 0.0001);
  vec3 p = aStart.xyz + aVel.xyz * (1.0 - exp(-k * t)) / k;
  p.y -= 0.5 * aMisc.z * t * t;
  vec4 mv = modelViewMatrix * vec4(p, 1.0);
  gl_Position = projectionMatrix * mv;
  float u = clamp(t / life, 0.0, 1.0);
  float tw = aMisc.w > 0.0 ? 0.55 + 0.45 * sin(t * 38.0 + aStart.x * 13.0) : 1.0;
  vAlpha = alive * pow(1.0 - u, 1.4) * tw;
  vColor = aColor * (1.0 + 1.6 * (1.0 - u));
  gl_PointSize = alive * aMisc.x * uScale / max(0.001, -mv.z) * (1.0 - 0.4 * u);
}`;
const PARTICLE_FS = /* glsl */ `
uniform sampler2D uTex; varying vec3 vColor; varying float vAlpha;
void main(){ vec4 c = texture2D(uTex, gl_PointCoord); gl_FragColor = vec4(vColor * c.a * vAlpha, c.a * vAlpha); }`;

class Particles {
  points: THREE.Points;
  geo: THREE.BufferGeometry;
  mat: THREE.ShaderMaterial;
  n: number;
  head = 0;
  start: Float32Array;
  vel: Float32Array;
  misc: Float32Array;
  col: Float32Array;
  constructor(n: number, tex: THREE.Texture) {
    this.n = n;
    this.geo = new THREE.BufferGeometry();
    this.start = new Float32Array(n * 4).fill(-999);
    this.vel = new Float32Array(n * 4);
    this.misc = new Float32Array(n * 4);
    this.col = new Float32Array(n * 3);
    for (let i = 0; i < n; i++) this.start[i * 4 + 3] = -999;
    this.geo.setAttribute("position", new THREE.BufferAttribute(new Float32Array(n * 3), 3));
    this.geo.setAttribute("aStart", new THREE.BufferAttribute(this.start, 4).setUsage(THREE.DynamicDrawUsage));
    this.geo.setAttribute("aVel", new THREE.BufferAttribute(this.vel, 4).setUsage(THREE.DynamicDrawUsage));
    this.geo.setAttribute("aMisc", new THREE.BufferAttribute(this.misc, 4).setUsage(THREE.DynamicDrawUsage));
    this.geo.setAttribute("aColor", new THREE.BufferAttribute(this.col, 3).setUsage(THREE.DynamicDrawUsage));
    this.mat = new THREE.ShaderMaterial({
      uniforms: { uTime: { value: 0 }, uScale: { value: 500 }, uTex: { value: tex } },
      vertexShader: PARTICLE_VS,
      fragmentShader: PARTICLE_FS,
      transparent: true,
      depthWrite: false,
      blending: THREE.AdditiveBlending,
    });
    this.points = new THREE.Points(this.geo, this.mat);
    this.points.frustumCulled = false;
    this.points.renderOrder = 10;
  }
  emit(x: number, y: number, z: number, vx: number, vy: number, vz: number, life: number, size: number, drag: number, grav: number, c: THREE.Color, delay = 0, twinkle = false) {
    const i = this.head;
    this.head = (this.head + 1) % this.n;
    const t = this.mat.uniforms.uTime.value + delay;
    this.start.set([x, y, z, t], i * 4);
    this.vel.set([vx, vy, vz, life], i * 4);
    this.misc.set([size, drag, grav, twinkle ? 1 : 0], i * 4);
    this.col.set([c.r, c.g, c.b], i * 3);
  }
  flush() {
    for (const k of ["aStart", "aVel", "aMisc", "aColor"]) (this.geo.getAttribute(k) as THREE.BufferAttribute).needsUpdate = true;
  }
}

// ---------------------------------------------------------------- skyline
const TOWER_VS = /* glsl */ `
varying vec3 vW; varying vec3 vN; varying float vSeed; varying float vTop;
void main(){
  vec4 w = modelMatrix * instanceMatrix * vec4(position, 1.0);
  vW = w.xyz;
  vN = normalize(mat3(modelMatrix * instanceMatrix) * normal);
  vec3 o = (instanceMatrix * vec4(0.0,0.0,0.0,1.0)).xyz;
  vSeed = fract(sin(dot(o.xz, vec2(12.9898, 78.233))) * 43758.5453);
  vTop = position.y + 0.5;
  gl_Position = projectionMatrix * viewMatrix * w;
}`;
const TOWER_FS = /* glsl */ `
uniform float uTime; uniform float uBright; uniform vec3 uHaze; uniform vec3 uCam;
varying vec3 vW; varying vec3 vN; varying float vSeed; varying float vTop;
float h(vec2 p){ return fract(sin(dot(p, vec2(127.1, 311.7))) * 43758.5453); }
void main(){
  vec3 base = mix(vec3(0.010,0.014,0.024), vec3(0.03,0.035,0.05), vTop);
  float side = abs(vN.y) > 0.5 ? 0.0 : 1.0;
  float u = abs(vN.z) > 0.5 ? vW.x : vW.z;
  vec2 cell = vec2(u / 1.5, vW.y / 2.1);
  vec2 f = fract(cell);
  vec2 id = floor(cell) + vSeed * 91.0;
  float win = step(0.22, f.x) * step(f.x, 0.8) * step(0.28, f.y) * step(f.y, 0.78);
  float lit = step(0.52 - 0.2 * vSeed, h(id));
  float r = h(id + 3.1);
  vec3 wc = r < 0.72 ? vec3(1.0, 0.72, 0.38) : (r < 0.93 ? vec3(1.0, 0.9, 0.72) : vec3(0.62, 0.78, 1.0));
  float flick = 0.85 + 0.15 * sin(uTime * (0.5 + r * 2.0) + r * 40.0);
  vec3 col = base + side * win * lit * wc * (0.9 + 1.6 * h(id + 7.0)) * flick * uBright;
  // crown lighting strip on some towers
  float crown = step(0.66, vSeed) * smoothstep(0.985, 1.0, vTop) * side;
  col += crown * vec3(1.0, 0.82, 0.5) * 2.4 * uBright;
  float d = length(vW - uCam);
  float fog = 1.0 - exp(-d * 0.0085);
  col = mix(col, uHaze, fog * 0.85);
  gl_FragColor = vec4(col, 1.0);
}`;
const SKY_VS = /* glsl */ `varying vec3 vD; void main(){ vD = normalize(position); gl_Position = projectionMatrix * modelViewMatrix * vec4(position,1.0); }`;
const SKY_FS = /* glsl */ `
uniform vec3 uZen; uniform vec3 uMid; uniform vec3 uHor; varying vec3 vD;
void main(){
  float y = vD.y;
  vec3 c = mix(uHor, uMid, smoothstep(-0.05, 0.12, y));
  c = mix(c, uZen, smoothstep(0.12, 0.6, y));
  c += uHor * 0.5 * exp(-abs(y) * 22.0);
  gl_FragColor = vec4(c, 1.0);
}`;
const SHAFT_VS = /* glsl */ `varying vec3 vN; varying vec3 vV; varying float vY;
void main(){ vec4 w = modelMatrix * vec4(position,1.0); vN = normalize(mat3(modelMatrix) * normal); vV = normalize(cameraPosition - w.xyz); vY = uv.y; gl_Position = projectionMatrix * viewMatrix * w; }`;
const SHAFT_FS = /* glsl */ `uniform vec3 uColor; uniform float uI; varying vec3 vN; varying vec3 vV; varying float vY;
void main(){ float f = pow(abs(dot(vN, vV)), 2.2); float a = f * smoothstep(0.0, 0.5, vY) * (0.35 + 0.65 * vY) * uI; gl_FragColor = vec4(uColor * a, a); }`;
const DUST_VS = /* glsl */ `
attribute vec4 aSeed; uniform float uTime; uniform float uScale; uniform float uI; varying float vA;
void main(){
  vec3 p = position;
  float t = uTime * (0.05 + aSeed.w * 0.06);
  p.x += sin(t * 2.0 + aSeed.x * 6.28) * 0.35;
  p.z += cos(t * 1.7 + aSeed.y * 6.28) * 0.35;
  p.y = mod(p.y + uTime * 0.035 * (0.5 + aSeed.z), 6.5);
  vec4 mv = modelViewMatrix * vec4(p, 1.0);
  gl_Position = projectionMatrix * mv;
  float r = length(p.xz);
  vA = (0.25 + 0.75 * smoothstep(2.2, 0.4, r)) * (0.5 + 0.5 * sin(uTime * (1.0 + aSeed.w * 3.0) + aSeed.x * 20.0)) * uI;
  gl_PointSize = (0.012 + 0.018 * aSeed.z) * uScale / max(0.001, -mv.z);
}`;
const DUST_FS = /* glsl */ `uniform sampler2D uTex; varying float vA; void main(){ vec4 c = texture2D(uTex, gl_PointCoord); gl_FragColor = vec4(vec3(1.0, 0.82, 0.48) * c.a * vA * 1.6, c.a * vA); }`;
const GRADE_FS = /* glsl */ `
uniform sampler2D tDiffuse; uniform float uDim; uniform float uDesat; uniform float uTime; uniform vec2 uRes; varying vec2 vUv;
void main(){
  vec4 c = texture2D(tDiffuse, vUv);
  float l = dot(c.rgb, vec3(0.2126, 0.7152, 0.0722));
  c.rgb = mix(c.rgb, vec3(l) * vec3(1.05, 0.95, 0.9), uDesat);
  vec2 q = vUv - 0.5;
  float v = 1.0 - dot(q, q) * (1.1 + uDim * 1.8);
  c.rgb *= clamp(v, 0.0, 1.0) * (1.0 - uDim * 0.35);
  float n = fract(sin(dot(vUv * uRes + uTime * 61.0, vec2(12.9898, 78.233))) * 43758.5453);
  c.rgb += (n - 0.5) * 0.018;
  gl_FragColor = c;
}`;

// ---------------------------------------------------------------- host
type Host = {
  root: THREE.Group;
  head: THREE.Group;
  eyes: THREE.Mesh[];
  eyeMat: THREE.MeshStandardMaterial;
  brows: THREE.Mesh[];
  mouth: THREE.Mesh[];
  cavity: THREE.Mesh;
  cavityMat: THREE.MeshStandardMaterial;
  star: THREE.Mesh;
  light: THREE.PointLight;
};

function starShape(r: number, inner: number) {
  const s = new THREE.Shape();
  for (let i = 0; i < 16; i++) {
    const a = (i / 16) * Math.PI * 2 + Math.PI / 2;
    const rr = i % 2 ? inner : r;
    const x = Math.cos(a) * rr, y = Math.sin(a) * rr;
    i ? s.lineTo(x, y) : s.moveTo(x, y);
  }
  s.closePath();
  return s;
}

function buildHost(): Host {
  const gold = new THREE.MeshStandardMaterial({ color: 0xf0c15a, metalness: 1, roughness: 0.26, flatShading: true });
  const goldBright = new THREE.MeshStandardMaterial({ color: 0xffd98a, metalness: 1, roughness: 0.18 });
  const dark = new THREE.MeshStandardMaterial({ color: 0x07080c, metalness: 0.4, roughness: 0.5 });
  const lacquer = new THREE.MeshStandardMaterial({ color: 0x8e1f1a, metalness: 0.25, roughness: 0.3 });
  const cloth = new THREE.MeshStandardMaterial({ color: 0x0d1526, metalness: 0.1, roughness: 0.85 });
  const eyeMat = new THREE.MeshStandardMaterial({ color: 0x000000, emissive: 0xffe2a0, emissiveIntensity: 2.2 });
  const cavityMat = new THREE.MeshStandardMaterial({ color: 0x050505, emissive: 0xff9a40, emissiveIntensity: 0.2 });

  const root = new THREE.Group();
  const head = new THREE.Group();
  root.add(head);

  const prof = [[0.001, -0.5], [0.19, -0.48], [0.3, -0.36], [0.36, -0.15], [0.38, 0.05], [0.36, 0.24], [0.3, 0.4], [0.18, 0.5], [0.001, 0.545]].map(([x, y]) => new THREE.Vector2(x, y));
  const skull = new THREE.Mesh(new THREE.LatheGeometry(prof, 12), gold);
  skull.rotation.y = Math.PI / 12;
  head.add(skull);

  const seam = new THREE.Mesh(new THREE.BoxGeometry(0.008, 0.28, 0.02), dark);
  seam.position.set(0, 0.36, 0.25);
  seam.rotation.x = -0.6;
  head.add(seam);

  const eyes: THREE.Mesh[] = [];
  const brows: THREE.Mesh[] = [];
  for (const sx of [-1, 1]) {
    const socket = new THREE.Mesh(new THREE.BoxGeometry(0.17, 0.07, 0.08), dark);
    socket.position.set(sx * 0.13, 0.08, 0.31);
    socket.rotation.y = sx * 0.32;
    head.add(socket);
    const eye = new THREE.Mesh(new THREE.CapsuleGeometry(0.02, 0.09, 4, 8), eyeMat);
    eye.rotation.z = Math.PI / 2;
    eye.position.set(sx * 0.13, 0.08, 0.356);
    eye.rotation.y = sx * 0.32;
    head.add(eye);
    eyes.push(eye);
    const brow = new THREE.Mesh(new THREE.BoxGeometry(0.16, 0.026, 0.04), goldBright);
    brow.position.set(sx * 0.13, 0.17, 0.34);
    brow.rotation.y = sx * 0.3;
    head.add(brow);
    brows.push(brow);
    const bolt = new THREE.Mesh(new THREE.CylinderGeometry(0.065, 0.065, 0.06, 8), goldBright);
    bolt.rotation.z = Math.PI / 2;
    bolt.position.set(sx * 0.375, 0.02, 0);
    head.add(bolt);
  }

  const cavity = new THREE.Mesh(new THREE.BoxGeometry(0.22, 0.12, 0.06), cavityMat);
  cavity.position.set(0, -0.2, 0.29);
  head.add(cavity);
  const mouth: THREE.Mesh[] = [];
  for (const y of [-0.155, -0.2, -0.245]) {
    const m = new THREE.Mesh(new THREE.BoxGeometry(0.24, 0.018, 0.035), goldBright);
    m.position.set(0, y, 0.322);
    head.add(m);
    mouth.push(m);
  }

  // monocle + chain
  const ring = new THREE.Mesh(new THREE.TorusGeometry(0.075, 0.011, 8, 28), goldBright);
  ring.position.set(0.135, 0.08, 0.378);
  ring.rotation.y = 0.3;
  head.add(ring);
  const glass = new THREE.Mesh(new THREE.CircleGeometry(0.07, 24), new THREE.MeshStandardMaterial({ color: 0xfff1c8, metalness: 0, roughness: 0.05, transparent: true, opacity: 0.12 }));
  glass.position.copy(ring.position);
  glass.rotation.y = 0.3;
  head.add(glass);
  const chainCurve = new THREE.CatmullRomCurve3([new THREE.Vector3(0.2, 0.03, 0.36), new THREE.Vector3(0.33, -0.18, 0.26), new THREE.Vector3(0.3, -0.42, 0.14), new THREE.Vector3(0.22, -0.62, 0.12)]);
  head.add(new THREE.Mesh(new THREE.TubeGeometry(chainCurve, 24, 0.005, 5), goldBright));

  const star = new THREE.Mesh(new THREE.ExtrudeGeometry(starShape(1, 0.72), { depth: 0.12, bevelEnabled: false }), new THREE.MeshStandardMaterial({ color: 0x000000, emissive: 0xffe1a0, emissiveIntensity: 1.4 }));
  star.scale.setScalar(0.055);
  star.position.set(0, 0.34, 0.285);
  star.rotation.x = -0.62;
  head.add(star);

  const neck = new THREE.Mesh(new THREE.CylinderGeometry(0.12, 0.15, 0.2, 10), gold);
  neck.position.y = -0.58;
  root.add(neck);
  const collar = new THREE.Mesh(new THREE.TorusGeometry(0.16, 0.028, 6, 18), goldBright);
  collar.rotation.x = Math.PI / 2;
  collar.position.y = -0.64;
  root.add(collar);
  const shoulders = new THREE.Mesh(new THREE.SphereGeometry(0.6, 18, 10, 0, Math.PI * 2, 0, Math.PI / 2), cloth);
  shoulders.scale.set(1.25, 0.5, 0.72);
  shoulders.position.y = -0.98;
  root.add(shoulders);
  for (const sx of [-1, 1]) {
    const lapel = new THREE.Mesh(new THREE.BoxGeometry(0.025, 0.34, 0.02), goldBright);
    lapel.position.set(sx * 0.13, -0.8, 0.33);
    lapel.rotation.z = sx * 0.42;
    lapel.rotation.x = -0.35;
    root.add(lapel);
    const wing = new THREE.Mesh(new THREE.ConeGeometry(0.075, 0.13, 4), lacquer);
    wing.rotation.z = (sx * Math.PI) / 2;
    wing.position.set(sx * 0.075, -0.71, 0.2);
    root.add(wing);
  }
  const knot = new THREE.Mesh(new THREE.BoxGeometry(0.045, 0.05, 0.05), lacquer);
  knot.position.set(0, -0.71, 0.21);
  root.add(knot);

  const light = new THREE.PointLight(0xffe0b0, 1.5, 1, 0);
  light.position.set(-0.7, 0.6, 1.4);
  root.add(light);
  const rim = new THREE.PointLight(0x7f9fe0, 1.4, 1, 0);
  rim.position.set(0.9, 0.4, -0.6);
  root.add(rim);
  root.traverse((o) => ((o as THREE.Mesh).castShadow = false));
  return { root, head, eyes, eyeMat, brows, mouth, cavity, cavityMat, star, light };
}

// ---------------------------------------------------------------- vault
type Coin = { p: THREE.Vector3; v: THREE.Vector3; q: THREE.Quaternion; w: THREE.Vector3; life: number; on: boolean; rest: boolean };

export class Vault {
  private renderer: THREE.WebGLRenderer;
  private scene = new THREE.Scene();
  private camera: THREE.PerspectiveCamera;
  private composer: EffectComposer | null = null;
  private bloom: UnrealBloomPass | null = null;
  private grade: ShaderPass | null = null;
  private reflector: Reflector | null = null;
  private floor!: THREE.Mesh;
  private clock = new THREE.Clock();
  private raf = 0;
  private container: HTMLElement;
  private ro: ResizeObserver;
  private w = 1;
  private h = 1;
  tier: Tier;
  private counts: { towers: number; dust: number; particles: number; coins: number };
  onTier?: (t: Tier) => void;
  private fpsSamples: number[] = [];
  private autoTier = true;

  // scene parts
  private bars: THREE.Mesh[][] = [];
  private crown!: THREE.Group;
  private crownStar!: THREE.Mesh;
  private matLit!: THREE.MeshStandardMaterial;
  private matDim!: THREE.MeshStandardMaterial;
  private matCur!: THREE.MeshStandardMaterial;
  private halos: THREE.Mesh[] = [];
  private ring!: THREE.Mesh;
  private ringMat!: THREE.MeshStandardMaterial;
  private ghost: THREE.LineSegments | null = null;
  private stackLight!: THREE.PointLight;
  private hemi!: THREE.HemisphereLight;
  private key!: THREE.SpotLight;
  private rimL!: THREE.DirectionalLight;
  private fills: THREE.PointLight[] = [];
  private latticeMats: THREE.MeshStandardMaterial[] = [];
  private shafts: THREE.ShaderMaterial[] = [];
  private towersMat!: THREE.ShaderMaterial;
  private beacons: THREE.Mesh[] = [];
  private dustMat!: THREE.ShaderMaterial;
  private sparks!: Particles;
  private fire!: Particles;
  private coinMesh!: THREE.InstancedMesh;
  private coins: Coin[] = [];
  private host!: Host;

  // state
  mode: VaultMode = "title";
  private lit = 15;
  private current: number | null = null;
  private camY = 2.2;
  private camR = 6.5;
  private camA = 0;
  private fov = 40;
  private ringY = layerY(1);
  private ringTarget = layerY(1);
  private ringColor = new THREE.Color(0xf2dfa7);
  private dim = 0;
  private dimTarget = 0;
  private drop = 0;
  private dropTarget = 0;
  private desat = 0;
  private shake = 0;
  private pushIn = 0;
  private pushTarget = 0;
  private orbitBoost = 0;
  private focus = { x: 0.5, y: 0.5 };
  private hostSlot: { x: number; y: number; w: number; h: number } | null = null;
  private hostOn = false;
  private hostAmp = 0;
  private hostAmpTarget = 0;
  private hostLookT = new THREE.Vector2();
  private hostLook = new THREE.Vector2();
  private mood: Mood = "idle";
  private blinkAt = 2;
  private nodT = 0;
  private flashT = 0;
  private pressLevel = 0;
  private pressT = 0;
  private time = 0;
  private hidden = false;
  private fwQueue: { at: number; fn: () => void }[] = [];

  constructor(container: HTMLElement, opts: { tier: Tier; auto?: boolean }) {
    this.container = container;
    this.tier = opts.tier;
    this.autoTier = opts.auto ?? true;
    const t = this.tier;
    this.counts = {
      towers: t === "high" ? 170 : t === "medium" ? 120 : 70,
      dust: t === "high" ? 700 : t === "medium" ? 420 : 180,
      particles: t === "high" ? 9000 : t === "medium" ? 6000 : 3000,
      coins: t === "high" ? 110 : t === "medium" ? 70 : 40,
    };
    this.renderer = new THREE.WebGLRenderer({ antialias: t !== "low", powerPreference: "high-performance", alpha: false });
    this.renderer.toneMapping = THREE.ACESFilmicToneMapping;
    this.renderer.toneMappingExposure = 1.05;
    this.renderer.shadowMap.enabled = t === "high";
    this.renderer.shadowMap.type = THREE.PCFSoftShadowMap;
    this.renderer.domElement.style.cssText = "position:absolute;inset:0;width:100%;height:100%;display:block";
    container.appendChild(this.renderer.domElement);
    this.camera = new THREE.PerspectiveCamera(this.fov, 1, 0.05, 900);
    this.scene.add(this.camera);
    this.scene.background = new THREE.Color(0x05070c);

    this.buildEnvironment();
    this.buildRoom();
    this.buildSkyline();
    this.buildStack();
    this.buildFx();
    this.host = buildHost();
    this.host.root.visible = false;
    this.camera.add(this.host.root);
    this.buildPost();

    this.ro = new ResizeObserver(() => this.resize());
    this.ro.observe(container);
    this.resize();
    document.addEventListener("visibilitychange", this.onVis);
    this.loop();
  }

  // ------------------------------------------------------------ build
  private buildEnvironment() {
    const env = new THREE.Scene();
    const box = new THREE.Mesh(new THREE.BoxGeometry(20, 12, 20), new THREE.MeshBasicMaterial({ color: 0x0a0806, side: THREE.BackSide }));
    env.add(box);
    const panel = (w: number, h: number, c: number, i: number, p: [number, number, number], r: [number, number, number]) => {
      const m = new THREE.Mesh(new THREE.PlaneGeometry(w, h), new THREE.MeshBasicMaterial({ color: new THREE.Color(c).multiplyScalar(i), side: THREE.DoubleSide }));
      m.position.set(...p);
      m.rotation.set(...r);
      env.add(m);
    };
    panel(9, 9, 0xffc77a, 2.6, [0, 5.9, 0], [Math.PI / 2, 0, 0]);
    panel(2, 8, 0xff9e4a, 2.2, [-9.8, 1, 0], [0, Math.PI / 2, 0]);
    panel(2, 8, 0xffb060, 1.8, [9.8, 1, 2], [0, -Math.PI / 2, 0]);
    panel(16, 6, 0x2c4a8a, 1.1, [0, 1, -9.8], [0, 0, 0]);
    panel(3, 3, 0xffffff, 5, [3, 4, 8], [0, Math.PI, 0]);
    panel(12, 1.2, 0xffd9a0, 1.4, [0, -2, 6], [0, Math.PI, 0]);
    const pm = new THREE.PMREMGenerator(this.renderer);
    const rt = pm.fromScene(env, 0.035);
    this.scene.environment = rt.texture;
    this.scene.environmentIntensity = 0.9;
    pm.dispose();
  }

  private buildRoom() {
    const s = this.scene;
    // floor
    const { map, rough } = floorTextures();
    const floorMat = new THREE.MeshStandardMaterial({ map, roughnessMap: rough, roughness: 0.32, metalness: 0.35, envMapIntensity: 0.6 });
    if (this.tier === "high") {
      this.reflector = new Reflector(new THREE.PlaneGeometry(26, 26), { textureWidth: 1024, textureHeight: 1024, color: 0x6a6a6a, clipBias: 0.003 });
      this.reflector.rotation.x = -Math.PI / 2;
      this.reflector.position.y = -0.002;
      s.add(this.reflector);
      floorMat.transparent = true;
      floorMat.opacity = 0.86;
      const orig = this.reflector.onBeforeRender.bind(this.reflector);
      this.reflector.onBeforeRender = (...args: Parameters<typeof orig>) => {
        const hv = this.host?.root.visible;
        if (this.host) this.host.root.visible = false;
        orig(...args);
        if (this.host) this.host.root.visible = !!hv;
      };
    }
    this.floor = new THREE.Mesh(new THREE.PlaneGeometry(26, 26), floorMat);
    this.floor.rotation.x = -Math.PI / 2;
    this.floor.receiveShadow = true;
    s.add(this.floor);

    // plinth: two octagonal tiers of black stone with gold trims
    const stone = new THREE.MeshStandardMaterial({ color: 0x0b0b0d, roughness: 0.22, metalness: 0.3 });
    const trim = new THREE.MeshStandardMaterial({ color: 0xe5b553, metalness: 1, roughness: 0.25 });
    const p1 = new THREE.Mesh(new THREE.CylinderGeometry(PLINTH_R + 0.25, PLINTH_R + 0.32, 0.22, 8), stone);
    p1.position.y = 0.11;
    p1.rotation.y = Math.PI / 8;
    const p2 = new THREE.Mesh(new THREE.CylinderGeometry(PLINTH_R, PLINTH_R + 0.02, 0.3, 8), stone);
    p2.position.y = 0.37;
    p2.rotation.y = Math.PI / 8;
    for (const [y, r] of [[0.225, PLINTH_R + 0.26], [PLINTH_TOP - 0.005, PLINTH_R + 0.005]] as const) {
      const t = new THREE.Mesh(new THREE.CylinderGeometry(r, r, 0.018, 8, 1, true), trim);
      t.position.y = y;
      t.rotation.y = Math.PI / 8;
      s.add(t);
    }
    p1.receiveShadow = p2.receiveShadow = true;
    p1.castShadow = p2.castShadow = this.tier === "high";
    s.add(p1, p2);

    // window wall
    const metal = new THREE.MeshStandardMaterial({ color: 0x15161a, metalness: 0.8, roughness: 0.4 });
    for (let x = -12; x <= 12; x += 2.4) {
      const m = new THREE.Mesh(new THREE.BoxGeometry(0.09, 8.6, 0.14), metal);
      m.position.set(x, 4.3, -7);
      s.add(m);
    }
    for (const y of [0.04, 4.3, 8.55]) {
      const m = new THREE.Mesh(new THREE.BoxGeometry(24.4, y < 0.1 ? 0.12 : 0.08, 0.16), metal);
      m.position.set(0, y, -7);
      s.add(m);
    }
    const glass = new THREE.Mesh(new THREE.PlaneGeometry(24, 8.6), new THREE.MeshBasicMaterial({ color: 0x1a2a4a, transparent: true, opacity: 0.07, depthWrite: false }));
    glass.position.set(0, 4.3, -6.96);
    s.add(glass);

    // side walls with backlit mashrabiya
    const lat = latticeTexture();
    for (const sx of [-1, 1]) {
      const wall = new THREE.Mesh(new THREE.PlaneGeometry(14, 8.6), new THREE.MeshStandardMaterial({ color: 0x0b0907, roughness: 0.9 }));
      wall.position.set(sx * 9.2, 4.3, 0);
      wall.rotation.y = -sx * (Math.PI / 2);
      s.add(wall);
      for (let k = 0; k < 3; k++) {
        const tex = lat.clone();
        tex.repeat.set(2, 5);
        tex.needsUpdate = true;
        const mm = new THREE.MeshStandardMaterial({ color: 0x120c07, roughness: 0.7, metalness: 0.2, emissive: 0xff9a40, emissiveMap: tex, emissiveIntensity: 1.1 });
        this.latticeMats.push(mm);
        const panel = new THREE.Mesh(new THREE.PlaneGeometry(2.6, 6.5), mm);
        panel.position.set(sx * 9.15, 3.6, -4.5 + k * 3.6);
        panel.rotation.y = -sx * (Math.PI / 2);
        s.add(panel);
        const frame = new THREE.Mesh(new THREE.BoxGeometry(0.06, 6.7, 2.8), trim);
        frame.position.set(sx * 9.18, 3.6, -4.5 + k * 3.6);
        s.add(frame);
        frame.renderOrder = -1;
        frame.position.x = sx * 9.21;
      }
      const pl = new THREE.PointLight(0xff9440, 14, 9, 1.6);
      pl.position.set(sx * 7.6, 3.4, -1);
      this.fills.push(pl);
      s.add(pl);
    }
    // ceiling with downlights
    const ceil = new THREE.Mesh(new THREE.PlaneGeometry(26, 20), new THREE.MeshStandardMaterial({ color: 0x07070a, roughness: 1 }));
    ceil.rotation.x = Math.PI / 2;
    ceil.position.y = 8.6;
    s.add(ceil);
    const dl = new THREE.MeshBasicMaterial({ color: new THREE.Color(0xffe0b0).multiplyScalar(3) });
    for (let i = 0; i < 8; i++) {
      const a = (i / 8) * Math.PI * 2;
      const d = new THREE.Mesh(new THREE.CircleGeometry(0.12, 16), dl);
      d.rotation.x = Math.PI / 2;
      d.position.set(Math.cos(a) * 3.2, 8.58, Math.sin(a) * 3.2);
      s.add(d);
    }
    // columns with gold inlay
    for (const sx of [-1, 1]) {
      const col = new THREE.Mesh(new THREE.CylinderGeometry(0.38, 0.38, 8.6, 8), stone);
      col.position.set(sx * 5.2, 4.3, -5.6);
      s.add(col);
      for (const dz of [-1, 1]) {
        const strip = new THREE.Mesh(new THREE.BoxGeometry(0.03, 8.4, 0.03), new THREE.MeshBasicMaterial({ color: new THREE.Color(0xffc870).multiplyScalar(1.8) }));
        strip.position.set(sx * 5.2 + dz * 0.2, 4.3, -5.6 + 0.33);
        s.add(strip);
      }
    }

    // lights
    this.hemi = new THREE.HemisphereLight(0x2b3a5c, 0x1a120a, 1.6);
    s.add(this.hemi);
    this.key = new THREE.SpotLight(0xffd8a0, 60, 0, 0.42, 0.65, 1.2);
    this.key.position.set(0.6, 8.4, 1.8);
    this.key.target.position.set(0, 1.6, 0);
    this.key.castShadow = this.tier === "high";
    this.key.shadow.mapSize.set(1024, 1024);
    this.key.shadow.bias = -0.0004;
    s.add(this.key, this.key.target);
    this.rimL = new THREE.DirectionalLight(0x7d9be0, 1.4);
    this.rimL.position.set(-2, 5, -9);
    s.add(this.rimL);
    this.stackLight = new THREE.PointLight(0xffc060, 3, 3.2, 1.5);
    s.add(this.stackLight);

    // light shafts
    for (const [x, z, r, i] of [[0, 0, 1.7, 1], [3.2, -1.2, 0.8, 0.5], [-3.4, 1.0, 0.8, 0.45]] as const) {
      const g = new THREE.CylinderGeometry(0.18, r, 8.4, 24, 1, true);
      const m = new THREE.ShaderMaterial({ uniforms: { uColor: { value: new THREE.Color(0xffd29a) }, uI: { value: 0.11 * i } }, vertexShader: SHAFT_VS, fragmentShader: SHAFT_FS, transparent: true, depthWrite: false, blending: THREE.AdditiveBlending, side: THREE.DoubleSide });
      const mesh = new THREE.Mesh(g, m);
      mesh.position.set(x, 4.2, z);
      this.shafts.push(m);
      s.add(mesh);
    }
  }

  private buildSkyline() {
    const s = this.scene;
    const sky = new THREE.Mesh(
      new THREE.SphereGeometry(600, 32, 16),
      new THREE.ShaderMaterial({ uniforms: { uZen: { value: new THREE.Color(0x03050b) }, uMid: { value: new THREE.Color(0x0a1530) }, uHor: { value: new THREE.Color(0x3a2618) } }, vertexShader: SKY_VS, fragmentShader: SKY_FS, side: THREE.BackSide, depthWrite: false })
    );
    s.add(sky);
    // stars
    const sg = new THREE.BufferGeometry();
    const sp: number[] = [];
    for (let i = 0; i < 500; i++) {
      const a = rand(-Math.PI * 0.85, -Math.PI * 0.15);
      const e = rand(0.12, 1.2);
      sp.push(Math.cos(a) * Math.cos(e) * 550, Math.sin(e) * 550, Math.sin(a) * Math.cos(e) * 550);
    }
    sg.setAttribute("position", new THREE.Float32BufferAttribute(sp, 3));
    s.add(new THREE.Points(sg, new THREE.PointsMaterial({ color: 0xfff1d8, size: 1.3, sizeAttenuation: false, transparent: true, opacity: 0.7, depthWrite: false })));
    // moon
    const moon = new THREE.Sprite(new THREE.SpriteMaterial({ map: moonTexture(), depthWrite: false, color: 0xffffff }));
    moon.scale.setScalar(60);
    moon.position.set(-170, 190, -420);
    s.add(moon);

    // towers
    const n = this.counts.towers;
    this.towersMat = new THREE.ShaderMaterial({ uniforms: { uTime: { value: 0 }, uBright: { value: 0.62 }, uHaze: { value: new THREE.Color(0x24190f) }, uCam: { value: new THREE.Vector3() } }, vertexShader: TOWER_VS, fragmentShader: TOWER_FS });
    const towers = new THREE.InstancedMesh(new THREE.BoxGeometry(1, 1, 1), this.towersMat, n + 6);
    const m4 = new THREE.Matrix4();
    const GROUND = -32;
    const tops: THREE.Vector3[] = [];
    for (let i = 0; i < n; i++) {
      const z = -rand(70, 300);
      const spread = 60 + (-z) * 0.9;
      const x = rand(-spread, spread);
      const near = Math.abs(x) < 40 && z > -110;
      const hgt = rand(14, 52) + (Math.random() < 0.18 ? rand(25, 60) : 0) - (near ? 6 : 0);
      const w = rand(5, 12), d = rand(5, 12);
      m4.compose(new THREE.Vector3(x, GROUND + hgt / 2, z), new THREE.Quaternion().setFromAxisAngle(new THREE.Vector3(0, 1, 0), Math.random() < 0.3 ? rand(-0.4, 0.4) : 0), new THREE.Vector3(w, hgt, d));
      towers.setMatrixAt(i, m4);
      if (hgt > 70) tops.push(new THREE.Vector3(x, GROUND + hgt + 0.8, z));
    }
    // a handful of landmark-scale spires
    const spires: [number, number, number, number][] = [[-38, -150, 128, 9], [44, -170, 104, 11], [52, -168, 104, 11], [10, -230, 92, 14], [-90, -210, 86, 12], [96, -120, 76, 10]];
    spires.forEach(([x, z, hgt, w], k) => {
      m4.compose(new THREE.Vector3(x, GROUND + hgt / 2, z), new THREE.Quaternion(), new THREE.Vector3(w, hgt, w));
      towers.setMatrixAt(n + k, m4);
      tops.push(new THREE.Vector3(x, GROUND + hgt + 1, z));
    });
    s.add(towers);
    // needle on the tallest + aviation beacons
    const needle = new THREE.Mesh(new THREE.ConeGeometry(1.6, 34, 6), new THREE.MeshBasicMaterial({ color: 0x0a0c12 }));
    needle.position.set(-38, GROUND + 128 + 17, -150);
    s.add(needle);
    tops.push(new THREE.Vector3(-38, GROUND + 128 + 34, -150));
    const bm = new THREE.MeshBasicMaterial({ color: new THREE.Color(0xff2a1a).multiplyScalar(4) });
    for (const t of tops.slice(0, 10)) {
      const b = new THREE.Mesh(new THREE.SphereGeometry(0.55, 8, 6), bm);
      b.position.copy(t);
      this.beacons.push(b);
      s.add(b);
    }
    // distant mosque silhouette, floodlit
    const mosque = new THREE.Group();
    const lit = new THREE.MeshBasicMaterial({ color: new THREE.Color(0xf4ead2).multiplyScalar(0.62) });
    const base = new THREE.Mesh(new THREE.BoxGeometry(46, 6, 26), lit);
    base.position.y = 3;
    mosque.add(base);
    const dome = (r: number, x: number, z: number, y: number) => {
      const d = new THREE.Mesh(new THREE.SphereGeometry(r, 20, 12, 0, Math.PI * 2, 0, Math.PI / 2), lit);
      d.position.set(x, y, z);
      d.scale.y = 1.18;
      mosque.add(d);
      const fin = new THREE.Mesh(new THREE.ConeGeometry(r * 0.08, r * 0.6, 6), lit);
      fin.position.set(x, y + r * 1.18 + r * 0.28, z);
      mosque.add(fin);
    };
    dome(8, 0, 0, 6);
    for (const [x, z] of [[-14, -6], [14, -6], [-14, 6], [14, 6]]) dome(3.2, x, z, 6);
    for (const [x, z] of [[-23, -13], [23, -13], [-23, 13], [23, 13]]) {
      const m = new THREE.Mesh(new THREE.CylinderGeometry(0.9, 1.2, 34, 8), lit);
      m.position.set(x, 17, z);
      mosque.add(m);
      const c = new THREE.Mesh(new THREE.ConeGeometry(1.2, 4, 8), lit);
      c.position.set(x, 36, z);
      mosque.add(c);
    }
    mosque.position.set(-120, GROUND, -235);
    mosque.rotation.y = 0.5;
    s.add(mosque);
    const glow = new THREE.Sprite(new THREE.SpriteMaterial({ map: dotTexture(), color: 0xffd9a0, transparent: true, opacity: 0.35, depthWrite: false, blending: THREE.AdditiveBlending }));
    glow.scale.set(140, 60, 1);
    glow.position.set(-120, GROUND + 18, -240);
    s.add(glow);
    // horizon city glow band
    const band = new THREE.Sprite(new THREE.SpriteMaterial({ map: dotTexture(), color: 0xff9a50, transparent: true, opacity: 0.22, depthWrite: false, blending: THREE.AdditiveBlending }));
    band.scale.set(900, 70, 1);
    band.position.set(0, GROUND + 4, -300);
    s.add(band);
  }

  private buildStack() {
    const s = this.scene;
    const brushed = brushedTexture();
    this.matLit = new THREE.MeshStandardMaterial({ color: 0xf6c35c, metalness: 1, roughness: 0.2, roughnessMap: brushed, envMapIntensity: 1.25 });
    this.matDim = new THREE.MeshStandardMaterial({ color: 0x3e2f19, metalness: 0.9, roughness: 0.66, envMapIntensity: 0.22 });
    this.matCur = new THREE.MeshStandardMaterial({ color: 0xf6c35c, metalness: 1, roughness: 0.22, roughnessMap: brushed, emissive: 0x6a4410, emissiveIntensity: 0.4, envMapIntensity: 1.3 });
    const wB = 0.37, wT = 0.29;
    const shape = new THREE.Shape([new THREE.Vector2(-wB / 2, 0), new THREE.Vector2(wB / 2, 0), new THREE.Vector2(wT / 2, BAR_H - 0.02), new THREE.Vector2(-wT / 2, BAR_H - 0.02)]);
    const geo = new THREE.ExtrudeGeometry(shape, { depth: BAR_L - 0.04, bevelEnabled: true, bevelThickness: 0.018, bevelSize: 0.012, bevelSegments: 2, curveSegments: 1 });
    geo.center();
    for (let L = 1; L <= 14; L++) {
      const row: THREE.Mesh[] = [];
      for (let k = -1; k <= 1; k++) {
        const m = new THREE.Mesh(geo, this.matDim);
        m.castShadow = m.receiveShadow = this.tier === "high";
        const y = layerY(L);
        if (L % 2) m.position.set(k * PITCH, y, 0);
        else {
          m.position.set(0, y, k * PITCH);
          m.rotation.y = Math.PI / 2;
        }
        m.rotation.y += (Math.random() - 0.5) * 0.02;
        row.push(m);
        s.add(m);
      }
      this.bars[L] = row;
    }
    // crown: one large bar rotated 45 degrees + floating star
    this.crown = new THREE.Group();
    const cShape = new THREE.Shape([new THREE.Vector2(-0.3, 0), new THREE.Vector2(0.3, 0), new THREE.Vector2(0.23, 0.2), new THREE.Vector2(-0.23, 0.2)]);
    const cGeo = new THREE.ExtrudeGeometry(cShape, { depth: 0.9, bevelEnabled: true, bevelThickness: 0.02, bevelSize: 0.015, bevelSegments: 2 });
    cGeo.center();
    const cBar = new THREE.Mesh(cGeo, this.matDim);
    cBar.castShadow = this.tier === "high";
    this.crown.add(cBar);
    this.crown.position.set(0, layerY(15), 0);
    this.crown.rotation.y = Math.PI / 4;
    this.bars[15] = [cBar];
    s.add(this.crown);
    this.crownStar = new THREE.Mesh(new THREE.ExtrudeGeometry(starShape(0.2, 0.145), { depth: 0.03, bevelEnabled: true, bevelThickness: 0.01, bevelSize: 0.008, bevelSegments: 1 }), new THREE.MeshStandardMaterial({ color: 0xf6c35c, metalness: 1, roughness: 0.15, emissive: 0xffc060, emissiveIntensity: 0.15 }));
    this.crownStar.position.set(0, layerY(15) + 0.62, 0);
    s.add(this.crownStar);

    // safe-haven halos: square frames
    const haloMat = () => new THREE.MeshStandardMaterial({ color: 0x000000, emissive: 0xf2dfa7, emissiveIntensity: 0.25 });
    for (const L of [5, 10]) {
      const g = new THREE.Group();
      const mat = haloMat();
      const side = 1.42;
      for (let i = 0; i < 4; i++) {
        const b = new THREE.Mesh(new THREE.BoxGeometry(side, 0.012, 0.012), mat);
        const a = (i * Math.PI) / 2;
        b.position.set(Math.sin(a) * side / 2, 0, Math.cos(a) * side / 2);
        b.rotation.y = a;
        g.add(b);
      }
      g.position.y = layerY(L) + BAR_H / 2 + 0.01;
      s.add(g);
      this.halos.push(g.children[0] as THREE.Mesh);
    }
    // current-level ring
    this.ringMat = new THREE.MeshStandardMaterial({ color: 0x000000, emissive: 0xf2dfa7, emissiveIntensity: 2.2, transparent: true, opacity: 0.95 });
    const rg = new THREE.Group();
    const side = 1.6;
    for (let i = 0; i < 4; i++) {
      const b = new THREE.Mesh(new THREE.BoxGeometry(side, 0.008, 0.008), this.ringMat);
      const a = (i * Math.PI) / 2;
      b.position.set(Math.sin(a) * side / 2, 0, Math.cos(a) * side / 2);
      b.rotation.y = a;
      rg.add(b);
    }
    this.ring = rg as unknown as THREE.Mesh;
    s.add(rg);
  }

  private buildFx() {
    const dot = dotTexture();
    this.sparks = new Particles(this.counts.particles, dot);
    this.scene.add(this.sparks.points);
    this.fire = new Particles(Math.round(this.counts.particles * 0.8), dot);
    this.scene.add(this.fire.points);

    const n = this.counts.dust;
    const g = new THREE.BufferGeometry();
    const pos = new Float32Array(n * 3);
    const seed = new Float32Array(n * 4);
    for (let i = 0; i < n; i++) {
      const r = Math.sqrt(Math.random()) * 4.5, a = Math.random() * Math.PI * 2;
      pos.set([Math.cos(a) * r, Math.random() * 6.5, Math.sin(a) * r], i * 3);
      seed.set([Math.random(), Math.random(), Math.random(), Math.random()], i * 4);
    }
    g.setAttribute("position", new THREE.BufferAttribute(pos, 3));
    g.setAttribute("aSeed", new THREE.BufferAttribute(seed, 4));
    this.dustMat = new THREE.ShaderMaterial({ uniforms: { uTime: { value: 0 }, uScale: { value: 500 }, uTex: { value: dot }, uI: { value: 1 } }, vertexShader: DUST_VS, fragmentShader: DUST_FS, transparent: true, depthWrite: false, blending: THREE.AdditiveBlending });
    const dust = new THREE.Points(g, this.dustMat);
    dust.frustumCulled = false;
    this.scene.add(dust);

    const cg = new THREE.CylinderGeometry(0.075, 0.075, 0.012, 22);
    const cm = new THREE.MeshStandardMaterial({ color: 0xf6c35c, metalness: 1, roughness: 0.25 });
    this.coinMesh = new THREE.InstancedMesh(cg, cm, this.counts.coins);
    this.coinMesh.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
    this.coinMesh.frustumCulled = false;
    const zero = new THREE.Matrix4().makeScale(0, 0, 0);
    for (let i = 0; i < this.counts.coins; i++) {
      this.coins.push({ p: new THREE.Vector3(), v: new THREE.Vector3(), q: new THREE.Quaternion(), w: new THREE.Vector3(), life: 0, on: false, rest: false });
      this.coinMesh.setMatrixAt(i, zero);
    }
    this.scene.add(this.coinMesh);
  }

  private buildPost() {
    if (this.tier === "low") {
      this.composer = null;
      return;
    }
    const c = new EffectComposer(this.renderer);
    c.addPass(new RenderPass(this.scene, this.camera));
    this.bloom = new UnrealBloomPass(new THREE.Vector2(256, 256), 0.62, 0.55, 0.86);
    c.addPass(this.bloom);
    this.grade = new ShaderPass({ uniforms: { tDiffuse: { value: null }, uDim: { value: 0 }, uDesat: { value: 0 }, uTime: { value: 0 }, uRes: { value: new THREE.Vector2(1, 1) } }, vertexShader: "varying vec2 vUv; void main(){ vUv = uv; gl_Position = projectionMatrix * modelViewMatrix * vec4(position,1.0); }", fragmentShader: GRADE_FS });
    c.addPass(this.grade);
    c.addPass(new OutputPass());
    this.composer = c;
  }

  // ------------------------------------------------------------ sizing
  private dpr() {
    const d = window.devicePixelRatio || 1;
    return this.tier === "high" ? Math.min(d, 2) : this.tier === "medium" ? Math.min(d, 1.5) : 1;
  }

  private resize() {
    const r = this.container.getBoundingClientRect();
    this.w = Math.max(1, Math.round(r.width));
    this.h = Math.max(1, Math.round(r.height));
    const d = this.dpr();
    this.renderer.setPixelRatio(d);
    this.renderer.setSize(this.w, this.h, false);
    this.camera.aspect = this.w / this.h;
    this.applyViewOffset();
    if (this.composer) {
      this.composer.setPixelRatio(d);
      this.composer.setSize(this.w, this.h);
      this.bloom?.setSize((this.w * d) / 2, (this.h * d) / 2);
      if (this.grade) (this.grade.uniforms.uRes.value as THREE.Vector2).set(this.w * d, this.h * d);
    }
  }

  private applyViewOffset() {
    const dx = (0.5 - this.focus.x) * this.w;
    const dy = (0.5 - this.focus.y) * this.h;
    this.camera.setViewOffset(this.w, this.h, dx, dy, this.w, this.h);
    this.camera.updateProjectionMatrix();
  }

  private setTier(t: Tier) {
    if (t === this.tier) return;
    this.tier = t;
    this.renderer.shadowMap.enabled = t === "high";
    if (this.reflector) this.reflector.visible = t === "high";
    (this.floor.material as THREE.MeshStandardMaterial).opacity = t === "high" && this.reflector ? 0.86 : 1;
    (this.floor.material as THREE.MeshStandardMaterial).transparent = t === "high" && !!this.reflector;
    if (t === "low" && this.composer) {
      this.composer.dispose();
      this.composer = null;
    }
    this.resize();
    this.onTier?.(t);
  }

  private onVis = () => {
    this.hidden = document.hidden;
    if (!this.hidden) {
      this.clock.getDelta();
      this.fpsSamples = [];
    }
  };

  // ------------------------------------------------------------ public API
  setMode(m: VaultMode) {
    this.mode = m;
    if (m === "title") {
      this.setStack(15, null);
      this.hostOn = false;
      this.dimTarget = 0;
      this.dropTarget = 0;
    }
  }

  /** lit = number of passed layers (bright), current = layer in play (pulsing). */
  setStack(lit: number, current: number | null) {
    this.lit = lit;
    this.current = current;
    for (let L = 1; L <= 15; L++) for (const b of this.bars[L]) b.material = L === current ? this.matCur : L <= lit ? this.matLit : this.matDim;
    (this.crownStar.material as THREE.MeshStandardMaterial).emissiveIntensity = lit >= 15 ? 2.4 : 0.12;
    this.halos.forEach((h, i) => {
      const L = i === 0 ? 5 : 10;
      (h.material as THREE.MeshStandardMaterial).emissiveIntensity = lit >= L ? 2.4 : 0.22;
    });
    if (current) this.ringTarget = layerY(current) + (current >= 15 ? 0.13 : BAR_H / 2 + 0.012);
    else this.ringTarget = layerY(Math.max(1, lit)) + BAR_H / 2 + 0.012;
  }

  setGhost(level: number | null) {
    if (this.ghost) {
      this.scene.remove(this.ghost);
      this.ghost.geometry.dispose();
      this.ghost = null;
    }
    if (!level || level < 1 || level > 15) return;
    const geos: THREE.BufferGeometry[] = [];
    const box = new THREE.EdgesGeometry(new THREE.BoxGeometry(level >= 15 ? 0.95 : 1.26, BAR_H * 1.15, level >= 15 ? 0.95 : 1.26));
    geos.push(box);
    const mat = new THREE.LineBasicMaterial({ color: new THREE.Color(0xff4a3a).multiplyScalar(2), transparent: true, opacity: 0.6 });
    this.ghost = new THREE.LineSegments(box, mat);
    this.ghost.position.set(0, layerY(level), 0);
    if (level >= 15) this.ghost.rotation.y = Math.PI / 4;
    this.scene.add(this.ghost);
  }

  /** Where the stack should sit on screen (0..1). */
  setFocus(x: number, y: number) {
    this.focus = { x, y };
    this.applyViewOffset();
  }

  setHostSlot(r: { x: number; y: number; w: number; h: number } | null) {
    this.hostSlot = r;
    this.hostOn = !!r;
  }
  hostMouth(a: number) {
    this.hostAmpTarget = Math.max(0, Math.min(1, a));
  }
  hostMood(m: Mood) {
    this.mood = m;
  }
  hostLookAt(x: number, y: number) {
    this.hostLookT.set(Math.max(-1, Math.min(1, x)), Math.max(-1, Math.min(1, y)));
  }
  hostNod() {
    this.nodT = 1;
  }

  /** Ambient light level: 0 normal, 1 lights out. */
  setDim(d: number) {
    this.dimTarget = Math.max(0, Math.min(1, d));
  }

  /** Lights down, push in. */
  lockIn() {
    this.dimTarget = 1;
    this.pushTarget = 1;
  }
  release() {
    this.dimTarget = 0;
    this.pushTarget = 0;
  }

  revealCorrect(level: number) {
    this.dimTarget = 0;
    this.pushTarget = 0;
    this.flashT = 1;
    this.shake = Math.min(1, 0.15 + level * 0.06);
    this.pressLevel = level;
    this.pressT = 1;
    const y = layerY(level);
    const gold = new THREE.Color(0xffc45a), cham = new THREE.Color(0xfff0c8);
    const n = Math.min(900, 160 + level * 50);
    for (let i = 0; i < n; i++) {
      const a = Math.random() * Math.PI * 2;
      const sp = rand(1.2, 4.6);
      const up = rand(0.6, 3.4);
      this.sparks.emit(Math.cos(a) * 0.7, y, Math.sin(a) * 0.7, Math.cos(a) * sp, up, Math.sin(a) * sp, rand(0.7, 1.8), rand(0.02, 0.05), 1.4, 3.2, Math.random() < 0.7 ? gold : cham, 0, Math.random() < 0.4);
    }
    this.sparks.flush();
    this.rainCoins(Math.min(this.counts.coins, 8 + level * 6));
    this.hostMood("joy");
    this.hostNod();
  }

  revealWrong(fallTo: number) {
    this.dimTarget = 0;
    this.pushTarget = 0;
    this.dropTarget = 1;
    this.shake = 0.35;
    this.desat = 1;
    this.ringColor.set(0xff5040);
    this.setStack(fallTo, null);
    this.ringTarget = layerY(Math.max(1, fallTo)) + BAR_H / 2 + 0.012;
    this.hostMood("sad");
    const y = this.ringY;
    const red = new THREE.Color(0xff3020);
    for (let i = 0; i < 260; i++) {
      const a = Math.random() * Math.PI * 2;
      this.sparks.emit(Math.cos(a) * 0.8, y, Math.sin(a) * 0.8, Math.cos(a) * rand(0.2, 1.4), rand(-0.5, 0.8), Math.sin(a) * rand(0.2, 1.4), rand(0.6, 1.3), rand(0.015, 0.03), 1, 4, red);
    }
    this.sparks.flush();
  }

  /** Back to normal lighting after a loss. */
  restoreLights() {
    this.dropTarget = 0;
    this.ringColor.set(0xf2dfa7);
  }

  rainCoins(count: number) {
    let spawned = 0;
    for (const c of this.coins) {
      if (spawned >= count) break;
      if (c.on) continue;
      let x = 0, z = 0;
      for (let k = 0; k < 8; k++) {
        x = rand(-3.2, 3.2);
        z = rand(-2.2, 3.4);
        if (Math.hypot(x, z) > 1.0) break;
      }
      c.p.set(x, rand(4.2, 7.5) + this.camY * 0.6, z);
      c.v.set(rand(-0.3, 0.3), rand(-2.5, -0.5), rand(-0.3, 0.3));
      c.q.setFromEuler(new THREE.Euler(rand(0, 6), rand(0, 6), rand(0, 6)));
      c.w.set(rand(-14, 14), rand(-6, 6), rand(-14, 14));
      c.life = rand(4.5, 6.5);
      c.on = true;
      c.rest = false;
      spawned++;
    }
  }

  /** One firework outside the window. */
  firework(opts: { x?: number; y?: number; color?: number; size?: number; delay?: number } = {}) {
    const palette = [0xe4322b, 0x1fae5a, 0xfff2dc, 0xf6c35c];
    const x = opts.x ?? rand(-55, 55), y = opts.y ?? rand(18, 48), z = -rand(85, 110);
    const col = new THREE.Color(opts.color ?? palette[Math.floor(Math.random() * palette.length)]).multiplyScalar(1.4);
    const col2 = new THREE.Color(palette[Math.floor(Math.random() * palette.length)]).multiplyScalar(1.4);
    const delay = opts.delay ?? 0;
    const size = opts.size ?? 1;
    const rise = 1.1;
    // rocket trail
    for (let i = 0; i < 26; i++) {
      const u = i / 26;
      this.fire.emit(x + rand(-0.2, 0.2), y - 40 * (1 - u), z, rand(-0.2, 0.2), rand(-1, 0), 0, 0.5, 0.55, 1, 2, new THREE.Color(0xffc890), delay + u * rise);
    }
    const n = Math.round(140 * size);
    for (let i = 0; i < n; i++) {
      const th = Math.random() * Math.PI * 2, ph = Math.acos(rand(-1, 1));
      const sp = rand(14, 19) * size;
      this.fire.emit(x, y, z, Math.sin(ph) * Math.cos(th) * sp, Math.cos(ph) * sp, Math.sin(ph) * Math.sin(th) * sp * 0.5, rand(1.5, 2.6), rand(0.7, 1.1), 1.5, 4.5, i % 3 === 0 ? col2 : col, delay + rise, Math.random() < 0.5);
    }
    this.fire.flush();
    this.fwQueue.push({ at: this.time + delay + rise, fn: () => this.onBoom?.(size) });
  }
  onBoom?: (size: number) => void;

  safeHaven() {
    for (let i = 0; i < 5; i++) this.firework({ delay: i * 0.55, size: 0.9 });
  }

  /** The million: a fireworks show and an orbit. */
  million() {
    this.orbitBoost = 1;
    this.setStack(15, null);
    this.rainCoins(this.counts.coins);
    for (let i = 0; i < 42; i++) this.firework({ delay: i * 0.33 + (i % 5) * 0.08, size: i % 9 === 8 ? 1.6 : rand(0.8, 1.25) });
    setTimeout(() => this.rainCoins(this.counts.coins), 2600);
    setTimeout(() => this.rainCoins(this.counts.coins), 5600);
  }

  /** Screen position (CSS px) of a layer, for 2D effects. */
  projectLayer(level: number) {
    const v = new THREE.Vector3(0, layerY(level), 0).project(this.camera);
    return { x: ((v.x + 1) / 2) * this.w, y: ((1 - v.y) / 2) * this.h };
  }

  setQuality(t: Tier, auto: boolean) {
    this.autoTier = auto;
    this.setTier(t);
  }

  dispose() {
    cancelAnimationFrame(this.raf);
    this.ro.disconnect();
    document.removeEventListener("visibilitychange", this.onVis);
    this.renderer.dispose();
    this.composer?.dispose();
    this.renderer.domElement.remove();
  }

  // ------------------------------------------------------------ loop
  private loop = () => {
    this.raf = requestAnimationFrame(this.loop);
    if (this.hidden) return;
    const dt = Math.min(0.05, this.clock.getDelta());
    this.time += dt;
    this.update(dt);
    if (this.composer) this.composer.render(dt);
    else this.renderer.render(this.scene, this.camera);
    this.measure(dt);
  };

  private measure(dt: number) {
    if (!this.autoTier || this.time < 1.5) return;
    this.fpsSamples.push(dt);
    if (this.fpsSamples.length < 90) return;
    const avg = this.fpsSamples.reduce((a, b) => a + b, 0) / this.fpsSamples.length;
    this.fpsSamples = [];
    const fps = 1 / avg;
    if (fps < 42 && this.tier === "high") this.setTier("medium");
    else if (fps < 30 && this.tier === "medium") this.setTier("low");
  }

  private update(dt: number) {
    const t = this.time;
    // queued firework booms
    for (let i = this.fwQueue.length - 1; i >= 0; i--)
      if (this.fwQueue[i].at <= t) {
        this.fwQueue[i].fn();
        this.fwQueue.splice(i, 1);
      }

    // lighting moods
    this.dim = damp(this.dim, this.dimTarget, this.dimTarget > this.dim ? 1.6 : 3, dt);
    this.drop = damp(this.drop, this.dropTarget, this.dropTarget > this.drop ? 7 : 0.8, dt);
    this.desat = damp(this.desat, this.dropTarget * 0.55, 2, dt);
    this.flashT = Math.max(0, this.flashT - dt * 1.6);
    const flick = this.drop > 0.05 ? (Math.random() < 0.06 ? 0.3 : 1) : 1;
    const live = (1 - this.dim * 0.78) * (1 - this.drop * 0.8) * flick;
    this.hemi.intensity = 1.6 * live + this.flashT * 1.2;
    this.rimL.intensity = 1.4 * (1 - this.drop * 0.7);
    this.fills.forEach((f) => (f.intensity = 14 * live));
    this.latticeMats.forEach((m) => (m.emissiveIntensity = 1.1 * live + 0.05));
    this.key.intensity = 60 * (1 - this.drop * 0.75) * (1 + this.dim * 0.15) + this.flashT * 40;
    this.key.angle = 0.42 - this.dim * 0.16;
    this.shafts.forEach((m, i) => (m.uniforms.uI.value = (i === 0 ? 0.11 + this.dim * 0.12 : 0.05 * (1 - this.dim)) * (1 - this.drop * 0.8) + (i === 0 ? this.flashT * 0.15 : 0)));
    this.dustMat.uniforms.uI.value = 1 + this.dim * 0.6 + this.flashT;
    this.towersMat.uniforms.uBright.value = 0.62 * (1 - this.drop * 0.55);
    this.scene.environmentIntensity = 0.9 * (1 - this.dim * 0.35) * (1 - this.drop * 0.6) + this.flashT * 0.5;
    if (this.grade) {
      this.grade.uniforms.uDim.value = this.dim;
      this.grade.uniforms.uDesat.value = this.desat;
      this.grade.uniforms.uTime.value = t;
    }
    if (this.bloom) this.bloom.strength = 0.62 + this.flashT * 0.6 + this.dim * 0.15;

    // current layer pulse, ring
    const pulse = 0.35 + 0.35 * (0.5 + 0.5 * Math.sin(t * (2.2 + this.dim * 4)));
    this.matCur.emissiveIntensity = pulse + this.dim * 0.4;
    this.ringY = damp(this.ringY, this.ringTarget, this.dropTarget > 0.5 ? 3.5 : 4, dt);
    const ring = this.ring as unknown as THREE.Group;
    ring.position.y = this.ringY;
    ring.rotation.y = t * 0.15;
    this.ringMat.emissive.lerp(this.ringColor, 1 - Math.exp(-4 * dt));
    this.ringMat.emissiveIntensity = 1.6 + 0.8 * Math.sin(t * 3) + this.flashT * 3;
    this.stackLight.position.set(0.9, this.ringY + 0.4, 1.1);
    this.stackLight.intensity = (3 + this.flashT * 10) * (1 - this.drop * 0.5);
    this.stackLight.color.set(this.drop > 0.3 ? 0xff5a40 : 0xffc060);
    if (this.ghost) (this.ghost.material as THREE.LineBasicMaterial).opacity = 0.25 + 0.35 * Math.abs(Math.sin(t * 2.3)) * (Math.random() < 0.97 ? 1 : 0.2);
    this.crownStar.rotation.y = t * 0.6;
    this.crownStar.position.y = layerY(15) + 0.6 + Math.sin(t * 1.3) * 0.04;
    // press animation of a freshly won layer
    if (this.pressT > 0) {
      this.pressT = Math.max(0, this.pressT - dt * 2.2);
      const k = Math.sin(this.pressT * Math.PI) * 0.12;
      for (const b of this.bars[this.pressLevel] ?? []) b.scale.set(1 + k * 0.3, 1 + k, 1 + k * 0.3);
    }
    // beacons blink
    const on = Math.sin(t * 2.4) > 0.6;
    this.beacons.forEach((b, i) => (b.visible = i % 2 ? on : !on));
    this.towersMat.uniforms.uTime.value = t;
    (this.towersMat.uniforms.uCam.value as THREE.Vector3).copy(this.camera.position);
    this.sparks.mat.uniforms.uTime.value = t;
    this.fire.mat.uniforms.uTime.value = t;
    this.dustMat.uniforms.uTime.value = t;

    // camera
    const lvl = this.current ?? Math.max(1, this.lit);
    let tY: number, tR: number, look: number;
    this.orbitBoost = Math.max(0, this.orbitBoost - dt * 0.07);
    if (this.mode === "title") {
      this.camA += dt * 0.06;
      tY = 2.0 + Math.sin(t * 0.13) * 0.35;
      tR = 6.8;
      look = 1.7;
    } else {
      const base = layerY(Math.min(15, lvl));
      const narrow = this.w / this.h < 0.8;
      tR = (narrow ? 6.2 : 5.4) - this.pushIn * 1.4 + (this.mode === "end" ? 1.4 : 0) + this.orbitBoost * 2.5;
      tY = base + 0.95 - this.pushIn * 0.25 - this.drop * 0.25 + this.orbitBoost * 1.2;
      look = base - 0.05;
      const targetA = 0.42 + Math.sin(t * 0.11) * 0.1 + (this.mode === "end" ? t * 0.03 : 0);
      this.camA = this.orbitBoost > 0.02 ? this.camA + dt * (0.15 + this.orbitBoost * 0.9) : damp(this.camA, targetA, 0.8, dt);
    }
    this.pushIn = damp(this.pushIn, this.pushTarget, this.pushTarget > this.pushIn ? 0.7 : 3, dt);
    this.camY = damp(this.camY, tY, 1.6, dt);
    this.camR = damp(this.camR, tR, 1.5, dt);
    this.shake = Math.max(0, this.shake - dt * 1.4);
    const sh = this.shake * this.shake * 0.12;
    this.camera.position.set(Math.sin(this.camA) * this.camR + (Math.random() - 0.5) * sh, this.camY + (Math.random() - 0.5) * sh, Math.cos(this.camA) * this.camR + (Math.random() - 0.5) * sh);
    this.camera.lookAt(0, look, 0);
    this.camera.rotation.z += this.drop * 0.025 * Math.sin(t * 0.7);
    const fov = 40 - this.pushIn * 8;
    if (Math.abs(fov - this.camera.fov) > 0.01) {
      this.camera.fov = fov;
      this.camera.updateProjectionMatrix();
    }
    const scale = (this.h * this.dpr()) / (2 * Math.tan(THREE.MathUtils.degToRad(this.camera.fov) / 2));
    this.sparks.mat.uniforms.uScale.value = scale;
    this.fire.mat.uniforms.uScale.value = scale;
    this.dustMat.uniforms.uScale.value = scale;

    this.updateCoins(dt);
    this.updateHost(dt);
  }

  private updateCoins(dt: number) {
    const m = new THREE.Matrix4();
    const s = new THREE.Vector3();
    const dq = new THREE.Quaternion();
    const flat = new THREE.Quaternion();
    let any = false;
    this.coins.forEach((c, i) => {
      if (!c.on) return;
      any = true;
      c.life -= dt;
      if (c.life <= 0) {
        c.on = false;
        this.coinMesh.setMatrixAt(i, m.makeScale(0, 0, 0));
        return;
      }
      if (!c.rest) {
        c.v.y -= 9.8 * dt;
        c.p.addScaledVector(c.v, dt);
        const r = Math.hypot(c.p.x, c.p.z);
        const floorY = r < PLINTH_R ? PLINTH_TOP : r < PLINTH_R + 0.3 ? 0.23 : 0;
        if (c.p.y < floorY + 0.008) {
          c.p.y = floorY + 0.008;
          if (Math.abs(c.v.y) < 0.6) {
            c.rest = true;
          } else {
            c.v.y *= -0.32;
            c.v.x *= 0.6;
            c.v.z *= 0.6;
            c.w.multiplyScalar(0.55);
          }
        }
        dq.setFromEuler(new THREE.Euler(c.w.x * dt, c.w.y * dt, c.w.z * dt));
        c.q.multiply(dq);
      } else {
        flat.setFromAxisAngle(new THREE.Vector3(0, 1, 0), i);
        c.q.slerp(flat, 1 - Math.exp(-10 * dt));
      }
      const k = c.life < 0.6 ? c.life / 0.6 : 1;
      s.setScalar(k);
      m.compose(c.p, c.q, s);
      this.coinMesh.setMatrixAt(i, m);
    });
    if (any) this.coinMesh.instanceMatrix.needsUpdate = true;
  }

  private updateHost(dt: number) {
    const h = this.host;
    h.root.visible = this.hostOn && !!this.hostSlot;
    if (!h.root.visible || !this.hostSlot) return;
    const t = this.time;
    // anchor the bust inside its DOM slot
    const d = 1.4;
    const r = this.hostSlot;
    const ndc = new THREE.Vector3(((r.x + r.w / 2) / this.w) * 2 - 1, -(((r.y + r.h * 0.56) / this.h) * 2 - 1), 0.5);
    ndc.applyMatrix4(this.camera.projectionMatrixInverse);
    ndc.multiplyScalar(d / -ndc.z);
    h.root.position.copy(ndc);
    const worldH = 2 * d * Math.tan(THREE.MathUtils.degToRad(this.camera.fov) / 2);
    const sc = ((r.h / this.h) * worldH) / 1.62;
    h.root.scale.setScalar(sc);
    h.light.distance = 0;
    // face the camera, with a slight three-quarter turn toward the stage
    this.hostLook.lerp(this.hostLookT, 1 - Math.exp(-5 * dt));
    this.hostAmp = damp(this.hostAmp, this.hostAmpTarget, 18, dt);
    const a = this.hostAmp;
    this.nodT = Math.max(0, this.nodT - dt * 2);
    const nod = Math.sin(this.nodT * Math.PI * 2) * 0.12 * this.nodT;
    const mood = this.mood;
    const tilt = mood === "sad" ? 0.22 : mood === "suspense" ? 0.08 : mood === "tease" ? -0.04 : 0;
    h.head.rotation.y = damp(h.head.rotation.y, this.hostLook.x * 0.5 + Math.sin(t * 0.5) * 0.06, 6, dt);
    h.head.rotation.x = damp(h.head.rotation.x, -this.hostLook.y * 0.28 + tilt + nod + Math.sin(t * 0.8) * 0.02, 6, dt);
    h.head.rotation.z = damp(h.head.rotation.z, mood === "tease" ? 0.12 : mood === "shock" ? -0.05 : Math.sin(t * 0.4) * 0.03, 4, dt);
    h.head.position.y = Math.sin(t * 1.3) * 0.012 + a * 0.01;
    h.root.rotation.y = -0.18;

    // brows
    const B: Record<Mood, [number, number, number, number]> = {
      // [leftY, leftRot, rightY, rightRot]
      idle: [0.17, 0, 0.17, 0],
      tease: [0.205, -0.22, 0.165, 0.05],
      suspense: [0.155, -0.28, 0.155, 0.28],
      joy: [0.2, 0.08, 0.2, -0.08],
      sad: [0.19, 0.3, 0.19, -0.3],
      shock: [0.23, 0, 0.23, 0],
    };
    const [ly, lr, ry, rr] = B[mood];
    h.brows[0].position.y = damp(h.brows[0].position.y, ly + a * 0.012, 10, dt);
    h.brows[1].position.y = damp(h.brows[1].position.y, ry + a * 0.012, 10, dt);
    h.brows[0].rotation.z = damp(h.brows[0].rotation.z, lr, 10, dt);
    h.brows[1].rotation.z = damp(h.brows[1].rotation.z, rr, 10, dt);
    // eyes + blink
    let eyeY = mood === "suspense" ? 0.55 : mood === "shock" ? 1.5 : mood === "joy" ? 0.8 : 1;
    if (t > this.blinkAt) {
      if (t > this.blinkAt + 0.12) this.blinkAt = t + rand(2.2, 5.5);
      else eyeY = 0.08;
    }
    for (const e of h.eyes) e.scale.x = damp(e.scale.x, eyeY, 22, dt);
    const eyeC = mood === "sad" ? 0xff8a6a : mood === "suspense" ? 0xffc46a : 0xffe2a0;
    h.eyeMat.emissive.lerp(new THREE.Color(eyeC), 1 - Math.exp(-6 * dt));
    h.eyeMat.emissiveIntensity = (mood === "sad" ? 1.6 : 3.2) + a * 1.5;
    // mouth
    h.mouth[0].position.y = -0.155 + a * 0.028;
    h.mouth[2].position.y = -0.245 - a * 0.04;
    h.mouth[1].scale.x = 1 - a * 0.35;
    h.mouth[1].position.y = -0.2 - a * 0.006;
    h.cavity.scale.y = 1 + a * 0.75;
    h.cavity.position.y = -0.2 - a * 0.008;
    h.cavityMat.emissiveIntensity = 0.15 + a * 2.2;
    (h.star.material as THREE.MeshStandardMaterial).emissiveIntensity = 1.2 + Math.sin(t * 2) * 0.3 + this.flashT * 2;
  }
}
