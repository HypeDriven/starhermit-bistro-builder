// The bistro diorama on starhermit:scene, ported from the browser build's
// three.js layer (js/render.js before the port): the instanced checkerboard
// floor, walls with cap rails, the kitchen counter and stone slab, tables
// with cloth, candle and patience ring, stoves with burner, pan and steam,
// capsule waiters (the player's pulsing ring, tray pucks per carried dish)
// and guests, the glowing door, the festoon of bulbs, the street pool of
// light, seeded props, the walled-off tables behind their barriers, the
// framed camera with its event impulses, and the look per graphics level
// from quality.ts. It consumes rules snapshots and never mutates rules state.
//
// What changed from three.js, and why:
// - The camera frames the room inside the playfield rectangle the HUD
//   leaves (screens.ts passes it) with a view offset (frameRoom).
// - Picking: the engine's raycaster hits only visible meshes, so the
//   invisible pick proxies are a ray cast onto the table-top and floor
//   planes, mapped to the grid (tables and stoves sit on their tiles).
// - The EffectComposer chain (GTAO, UnrealBloom, OutputPass, the grade
//   ShaderPass, SMAA / FXAA / MSAA) is renderer.ao / bloom / grade /
//   antialias; the grade's GLSL is the built-in display-space grade with the
//   same curve, tints and vignette.
// - MeshPhongMaterial (Low's gloss) is Lambert; the festoon's Line cord is
//   thin cylinders; material.clone() (not available) is a new material.
// - The key light's shadow box is fitted to the room (fitShadow) as the
//   browser build's was.
// - Light intensities, shadow values and the PMREM RoomEnvironment(renderer)
//   are three.js r160's as the page had them (engine minor 28). Standard
//   materials get the room as their own envMap so their envMapIntensity
//   applies as r160 did with scene.environment. The canvas textures are CanvasTextures of starhermit:canvas
//   (sRGB, as the browser build's SRGBColorSpace CanvasTextures were).
import {
  ACESFilmicToneMapping, BoxGeometry, CanvasTexture, CapsuleGeometry, Color, CylinderGeometry, DirectionalLight,
  DoubleSide, Group, HemisphereLight, InstancedMesh, Matrix4, Mesh, MeshBasicMaterial, MeshLambertMaterial,
  MeshPhysicalMaterial, MeshStandardMaterial, OrthographicCamera, PCFSoftShadowMap, PMREMGenerator, PerspectiveCamera, PlaneGeometry, Raycaster, RoomEnvironment,
  RingGeometry, SRGBColorSpace, SphereGeometry, TorusGeometry, Vector3, pointerToNdc, renderer, scene,
} from "starhermit:scene";
import type { Material, Object3D, Texture } from "starhermit:scene";
import { OffscreenCanvas, type OffscreenCanvasRenderingContext2D } from "starhermit:canvas";
import { RNG, type Cfg, type Dish, type State, type Theme } from "./classic.ts";
import type { Budget, Look } from "./quality.ts";

const TILE = 1.0;
const CAM_ELEV = 11, CAM_BACK = 8.5, CAM_FOV = 38;
const BG = 0x14100d;
const PI = Math.PI;

const camera = new PerspectiveCamera(CAM_FOV, 16 / 9, 0.1, 100);
let look: Look | null = null;
let BUD: Budget = { material: "physical", segments: 1, texture: 1, steam: 6 };
let reducedMotion = false;
let built = false;
const _m = new Matrix4();
const seg = (n: number): number => Math.max(3, Math.round(n * BUD.segments));

// --- lights -------------------------------------------------------------------------
const KEY_DIR = new Vector3(6, 12, 4).normalize();
const keyLight = new DirectionalLight(0xffeedd, 2.2);
keyLight.position.copy(KEY_DIR).multiplyScalar(20);
keyLight.shadow.bias = -0.0004;
keyLight.shadow.normalBias = 0.02;
const fill = new HemisphereLight(0xd8ccbc, 0x30231a, 0.9);
/** The key light's orthographic shadow box fitted to the room (the browser build's fitShadow). */
function fitShadow(): void {
  if (!cfg) return;
  const c = gridToWorld((cfg.grid.w - 1) / 2, (cfg.grid.h - 1) / 2);
  const hw = (cfg.grid.w / 2) * TILE + 1.0, hd = (cfg.grid.h / 2) * TILE + 1.0;
  const r = Math.hypot(hw, hd) + 0.3;
  keyLight.target.position.copy(c);
  keyLight.position.copy(c).addScaledVector(KEY_DIR, 20);
  const cam = keyLight.shadow.camera as OrthographicCamera;
  cam.left = -r; cam.right = r; cam.top = r; cam.bottom = -r; cam.near = 20 - r - 2; cam.far = 20 + r + 2;
  cam.updateProjectionMatrix();
}

// --- procedural textures (cached per size; shared across rebuilds) ---------------------
const texCache = new Map<string, Texture>();
function canvasTex(key: string, size: number, paint: (g: OffscreenCanvasRenderingContext2D, n: number) => void): Texture {
  const px = Math.max(16, Math.round(size * BUD.texture));
  const id = `${key}:${px}`;
  const hit = texCache.get(id);
  if (hit) return hit;
  const c = new OffscreenCanvas(px, px);
  const g = c.getContext("2d");
  g.scale(px / size, px / size); // patterns are authored at `size`, drawn at the budget's resolution
  paint(g, size);
  const t = new CanvasTexture(c);
  t.colorSpace = SRGBColorSpace;
  t.anisotropy = 4;
  texCache.set(id, t);
  return t;
}
function seededNoise(seed: number): () => number {
  let s = seed >>> 0;
  return () => {
    s = (s + 0x6d2b79f5) >>> 0;
    let t = s;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}
/** Floor tile: fine speckle grain plus darkened bevel edges (multiplies the instance colour). */
function tileTexture(): Texture {
  return canvasTex("tile", 128, (g, n) => {
    const rnd = seededNoise(7);
    g.fillStyle = "#ffffff"; g.fillRect(0, 0, n, n);
    for (let i = 0; i < 1400; i++) {
      const v = 200 + Math.floor(rnd() * 55);
      g.fillStyle = `rgba(${v},${v - 6},${v - 12},0.5)`;
      g.fillRect(rnd() * n, rnd() * n, 1 + rnd() * 2, 1 + rnd() * 2);
    }
    const grd = g.createLinearGradient(0, 0, n, n);
    grd.addColorStop(0, "rgba(255,245,230,0.10)"); grd.addColorStop(1, "rgba(0,0,0,0.10)");
    g.fillStyle = grd; g.fillRect(0, 0, n, n);
    g.strokeStyle = "rgba(40,25,15,0.45)"; g.lineWidth = 5; g.strokeRect(0, 0, n, n);
  });
}
/** Wood grain streaks. */
function woodTexture(): Texture {
  return canvasTex("wood", 256, (g, n) => {
    const rnd = seededNoise(11);
    g.fillStyle = "#ffffff"; g.fillRect(0, 0, n, n);
    for (let i = 0; i < 90; i++) {
      const y = rnd() * n, a = 0.05 + rnd() * 0.12, v = 120 + Math.floor(rnd() * 60);
      g.strokeStyle = `rgba(${v},${Math.floor(v * 0.75)},${Math.floor(v * 0.5)},${a})`;
      g.lineWidth = 1 + rnd() * 3;
      g.beginPath(); g.moveTo(0, y);
      for (let x = 0; x <= n; x += 16) g.lineTo(x, y + Math.sin(x * 0.03 + i) * 3);
      g.stroke();
    }
  });
}
/** Plaster: soft mottling. */
function plasterTexture(): Texture {
  return canvasTex("plaster", 128, (g, n) => {
    const rnd = seededNoise(23);
    g.fillStyle = "#ffffff"; g.fillRect(0, 0, n, n);
    for (let i = 0; i < 220; i++) {
      const r = 4 + rnd() * 14, v = 215 + Math.floor(rnd() * 40);
      g.fillStyle = `rgba(${v},${v - 8},${v - 16},0.18)`;
      g.beginPath(); g.arc(rnd() * n, rnd() * n, r, 0, PI * 2); g.fill();
    }
  });
}
/** Street outside: a warm evening lamplight pool that frames the diorama cleanly on every tier. */
function streetTexture(): Texture {
  return canvasTex("street", 256, (g, n) => {
    const grd = g.createRadialGradient(n / 2, n / 2, n * 0.08, n / 2, n / 2, n * 0.5);
    grd.addColorStop(0, "#5c402c");
    grd.addColorStop(0.42, "#352419");
    grd.addColorStop(0.76, "#1d140f");
    grd.addColorStop(1, "#14100d");
    g.fillStyle = grd; g.fillRect(0, 0, n, n);
  });
}
/** Table number plaque: crisp warm numeral on dark circular disc. */
function tableNumberTexture(num: number): Texture {
  return canvasTex(`tnum-${num}`, 64, (g, n) => {
    g.clearRect(0, 0, n, n);
    g.fillStyle = "rgba(22,16,12,0.92)";
    g.beginPath(); g.arc(n / 2, n / 2, n * 0.46, 0, PI * 2); g.fill();
    g.strokeStyle = "rgba(242,178,86,0.95)";
    g.lineWidth = 5;
    g.beginPath(); g.arc(n / 2, n / 2, n * 0.43, 0, PI * 2); g.stroke();
    g.fillStyle = "#fff6ea";
    g.font = "bold 42px sans-serif";
    g.textAlign = "center";
    g.textBaseline = "middle";
    g.fillText(String(num), n / 2, n / 2 + 2);
  });
}
/** Soft warm radial pool of doorway light spilling onto the bistro floor. */
function doorGlowTexture(): Texture {
  return canvasTex("doorglow", 128, (g, n) => {
    const grd = g.createRadialGradient(n * 0.72, n * 0.5, n * 0.04, n * 0.65, n * 0.5, n * 0.52);
    grd.addColorStop(0, "rgba(255,212,138,0.62)");
    grd.addColorStop(0.5, "rgba(255,184,96,0.24)");
    grd.addColorStop(1, "rgba(255,165,75,0)");
    g.fillStyle = grd;
    g.fillRect(0, 0, n, n);
  });
}

// --- materials -------------------------------------------------------------------------
interface MatOpts { map?: Texture | null; roughness?: number; metalness?: number; emissive?: number; emissiveIntensity?: number; envMapIntensity?: number; clearcoat?: number; clearcoatRoughness?: number; opacity?: number }
/** Opacity of a walled-off table's pieces (0 = opaque). */
let ghost = 0;
function finish<M extends Material>(m: M): M {
  if (ghost) { m.transparent = true; m.opacity = ghost; }
  return m;
}
function mat(color: number | Color, o: MatOpts = {}): Material {
  if (BUD.material === "lambert") { // Low: Lambert, keeping colour, texture and glow
    return finish(new MeshLambertMaterial({ color, map: o.map ?? null, emissive: o.emissive ?? 0x000000, emissiveIntensity: o.emissiveIntensity ?? 1 }));
  }
  return finish(new MeshStandardMaterial({
    color, map: o.map ?? null, roughness: o.roughness ?? 0.85, metalness: o.metalness ?? 0.05,
    emissive: o.emissive ?? 0x000000, emissiveIntensity: o.emissiveIntensity ?? 1, envMapIntensity: o.envMapIntensity ?? 0.35,
  }));
}
/** Glossy pieces (table tops, plates, ceramic): clearcoat over a satin base. */
function gloss(color: number | Color, o: MatOpts = {}): Material {
  if (BUD.material === "lambert") return finish(new MeshLambertMaterial({ color, map: o.map ?? null }));
  const base = { color, map: o.map ?? null, roughness: o.roughness ?? (BUD.material === "standard" ? 0.4 : 0.45), metalness: o.metalness ?? 0, envMapIntensity: o.envMapIntensity ?? 0.5 };
  if (BUD.material === "standard") return finish(new MeshStandardMaterial(base));
  return finish(new MeshPhysicalMaterial({ ...base, clearcoat: o.clearcoat ?? 0.7, clearcoatRoughness: o.clearcoatRoughness ?? 0.25 }));
}
function glow(color: number, intensity: number): Material {
  if (BUD.material === "lambert") return new MeshLambertMaterial({ color: 0x000000, emissive: color, emissiveIntensity: intensity });
  return new MeshStandardMaterial({ color: 0x000000, emissive: color, emissiveIntensity: intensity, roughness: 1 });
}
type Emissive = MeshStandardMaterial | MeshLambertMaterial;
const em = (m: Mesh): Emissive => m.material as Emissive;

// --- figures and stations -------------------------------------------------------------------
function buildGuest(color: number): Group {
  const g = new Group();
  const body = new Mesh(new CapsuleGeometry(0.16, 0.22, seg(4), seg(12)), mat(color, { roughness: 0.6 }));
  body.position.y = 0.28;
  const head = new Mesh(new SphereGeometry(0.11, seg(14), seg(10)), mat(0xf0d8b8, { roughness: 0.55 }));
  head.position.y = 0.56;
  g.add(body, head);
  g.userData.phase = Math.random() * PI * 2; // cosmetic only
  return g;
}
function buildWaiter(color: number, isPlayer: boolean): Group {
  const g = new Group();
  const body = new Mesh(new CapsuleGeometry(0.17, 0.3, seg(4), seg(12)), mat(color, { roughness: 0.55 }));
  body.position.y = 0.34;
  const head = new Mesh(new SphereGeometry(0.12, seg(14), seg(10)), mat(0xf0d8b8, { roughness: 0.55 }));
  head.position.y = 0.66;
  const apron = new Mesh(new BoxGeometry(0.26, 0.24, 0.05), mat(0xf4efe6, { roughness: 0.7 }));
  apron.position.set(0, 0.34, 0.15);
  g.add(body, head, apron);
  if (isPlayer) { // grounded selection marker ring under the player
    const ring = new Mesh(new RingGeometry(0.24, 0.3, seg(32)),
      new MeshBasicMaterial({ color: 0xffd27a, transparent: true, opacity: 0.9, side: DoubleSide }));
    ring.rotation.x = -PI / 2; ring.position.y = 0.02;
    ring.noAO = true;
    g.add(ring);
    g.userData.marker = ring;
  }
  // tray (a puck per carried dish is added in sync)
  const tray = new Group();
  tray.position.set(0, 0.55, 0.2);
  tray.add(new Mesh(new CylinderGeometry(0.16, 0.16, 0.02, seg(20)), mat(0xc9c2b4, { roughness: 0.3, metalness: 0.6 })));
  g.add(tray);
  g.userData.tray = tray;
  g.traverse((o) => { if (o instanceof Mesh) o.castShadow = true; });
  return g;
}
function buildTable(theme: Theme, detailed: boolean, tableNum: number): Group {
  const g = new Group();
  const body = new Group();
  const top = new Mesh(new CylinderGeometry(0.34, 0.36, 0.06, seg(24)), gloss(theme.table, detailed ? { map: woodTexture() } : {}));
  top.position.y = 0.42;
  const cloth = new Mesh(new CylinderGeometry(0.3, 0.3, 0.02, seg(24)), mat(theme.cloth, { roughness: 0.95 }));
  cloth.position.y = 0.46;
  const leg = new Mesh(new CylinderGeometry(0.05, 0.07, 0.42, seg(10)), mat(theme.wood, detailed ? { map: woodTexture() } : {}));
  leg.position.y = 0.21;
  body.add(top, cloth, leg);
  // Two miniature wooden dining chairs flanking the table (makes every tier read as a cozy bistro)
  const chairMat = mat(theme.wood, detailed ? { map: woodTexture() } : {});
  for (const side of [-1, 1]) {
    const seat = new Mesh(new BoxGeometry(0.18, 0.04, 0.18), chairMat);
    seat.position.set(side * 0.46, 0.22, 0);
    const back = new Mesh(new BoxGeometry(0.04, 0.24, 0.18), chairMat);
    back.position.set(side * 0.53, 0.34, 0);
    body.add(seat, back);
  }
  // Warm candle on every table (blooms on higher tiers, warm focal point on low/mobile too)
  const wax = new Mesh(new CylinderGeometry(0.035, 0.035, 0.08, seg(10)), mat(0xf3ead8, { roughness: 0.6 }));
  wax.position.y = 0.51;
  const flame = new Mesh(new SphereGeometry(0.024, seg(8), seg(6)), finish(glow(0xffb45a, 3.2)));
  flame.scale.set(1, 1.6, 1);
  flame.position.y = 0.58;
  body.add(wax, flame);
  g.add(body);
  g.userData.body = body;
  g.userData.flame = flame;
  // Served dinner plate (visible while a guest is eating)
  const plate = new Group();
  const dishBase = new Mesh(new CylinderGeometry(0.12, 0.1, 0.024, seg(16)), gloss(0xf7f1e3, { roughness: 0.25, clearcoat: 0.8 }));
  const food = new Mesh(new SphereGeometry(0.065, seg(10), seg(8)), mat(0xd88b42, { roughness: 0.5 }));
  food.scale.set(1, 0.55, 1); food.position.y = 0.02;
  plate.add(dishBase, food);
  plate.position.set(0.16, 0.485, 0.02);
  plate.visible = false;
  g.add(plate);
  g.userData.plate = plate;
  g.traverse((o) => { if (o instanceof Mesh) o.castShadow = true; });
  flame.castShadow = false;
  // patience ring (hidden until a guest waits)
  const ring = new Mesh(new RingGeometry(0.39, 0.46, seg(36)),
    new MeshBasicMaterial({ color: 0xffb35c, transparent: true, opacity: 0.95, side: DoubleSide }));
  ring.rotation.x = -PI / 2; ring.position.y = 0.03; ring.visible = false;
  ring.noAO = true;
  g.add(ring);
  g.userData.ring = ring;
  // eating progress ring (soft sky-mint ring that shrinks as the guest finishes eating)
  const eatRing = new Mesh(new RingGeometry(0.35, 0.4, seg(28)),
    new MeshBasicMaterial({ color: 0x7fd0b8, transparent: true, opacity: 0.8, side: DoubleSide }));
  eatRing.rotation.x = -PI / 2; eatRing.position.y = 0.028; eatRing.visible = false;
  eatRing.noAO = true;
  g.add(eatRing);
  g.userData.eatRing = eatRing;
  // golden serve-celebration burst ring
  const burst = new Mesh(new RingGeometry(0.36, 0.48, seg(28)),
    new MeshBasicMaterial({ color: 0xffd27a, transparent: true, opacity: 0, side: DoubleSide }));
  burst.rotation.x = -PI / 2; burst.position.y = 0.045; burst.visible = false;
  burst.noAO = true;
  g.add(burst);
  g.userData.burst = burst;
  g.userData.burstT = 0;
  // table number plaque on the front floor edge (matches keys 1-9 and Stations list)
  const badge = new Mesh(new PlaneGeometry(0.42, 0.42),
    new MeshBasicMaterial({ map: tableNumberTexture(tableNum), transparent: true, depthWrite: false }));
  badge.rotation.x = -PI / 2;
  badge.position.set(0, 0.036, 0.48);
  badge.noAO = true;
  g.add(badge);
  g.userData.badge = badge;
  return g;
}
function buildStove(theme: Theme, particlesHigh: boolean, serviceIndicator = false): Group {
  const g = new Group();
  const base = new Mesh(new BoxGeometry(0.8, 0.5, 0.7), mat(theme.metal, { metalness: 0.75, roughness: 0.32 }));
  base.position.y = 0.25;
  const burner = new Mesh(new TorusGeometry(0.2, 0.028, seg(6), seg(24)), glow(0xff6a2a, 0.15));
  burner.rotation.x = PI / 2; burner.position.y = 0.505;
  const pan = new Mesh(new CylinderGeometry(0.22, 0.24, 0.1, seg(20)), mat(0x2c2c30, { metalness: 0.8, roughness: 0.3 }));
  pan.position.y = 0.56;
  base.castShadow = pan.castShadow = true;
  g.add(base, burner, pan);
  // Unmistakable top-facing 3D cooking progress bar on the stove front deck
  const progBg = new Mesh(new BoxGeometry(0.76, 0.036, 0.16), new MeshBasicMaterial({ color: 0x16110e }));
  progBg.position.set(0, 0.525, 0.27);
  progBg.noAO = true;
  const progFill = new Mesh(new BoxGeometry(0.7, 0.044, 0.12), new MeshBasicMaterial({ color: 0xe8a54b }));
  progFill.position.set(0, 0.535, 0.27);
  progFill.visible = false;
  progFill.noAO = true;
  g.add(progBg, progFill);
  g.userData.progBg = progBg;
  g.userData.progFill = progFill;
  const puffs: Mesh[] = [];
  const n = particlesHigh ? BUD.steam : 1;
  for (let i = 0; i < n; i++) {
    const steam = new Mesh(new SphereGeometry(0.085, seg(10), seg(8)),
      new MeshBasicMaterial({ color: 0xfff5e8, transparent: true, opacity: 0.38, depthWrite: false }));
    steam.position.y = 0.75;
    steam.userData.offset = i / n;
    steam.noAO = true;
    g.add(steam);
    puffs.push(steam);
  }
  g.userData.steam = puffs;
  g.userData.burner = burner;
  if (serviceIndicator) {
    const warning = new Mesh(new CylinderGeometry(0.12, 0.12, 0.045, 3), glow(0xffac5c, 2.0));
    warning.rotation.x = PI / 2;
    warning.position.set(0, 0.32, 0.375);
    warning.visible = false;
    g.add(warning);
    g.userData.serviceIndicator = warning;
  }
  return g;
}

type EquipmentAppliance = "prep" | "oven" | "conveyor";
type EquipmentViewState = {
  belt: { table: number; dish: string; elapsed: number; duration: number } | null;
  linked: Record<EquipmentAppliance, boolean>;
  passDirt: number;
  stoves: ({ due: boolean; stalled: boolean } | null)[];
};
type ExtendedRoom = {
  equipment?: { belt?: boolean; chain?: boolean; chores?: boolean };
  roomLayout?: { id: string; entrance: [number, number] };
  houseStyle?: string;
};
const storedEquipment = (state: State): EquipmentViewState | undefined => (state as State & { equipment?: EquipmentViewState }).equipment;
const extendedRoom = (state: State): ExtendedRoom => state.cfg as Cfg & ExtendedRoom;
type EquipmentViews = {
  rail: Group;
  appliances: Record<EquipmentAppliance, Group>;
  plate: Group;
  stain: Group;
  spill: Group;
};
const menuColors: Record<string, number> = { soup: 0xda922c, grill: 0xa75143, bake: 0xeac26c, side: 0x7faa67 };
const dishKeys: Dish[] = ["soup", "grill", "bake", "side"];
const prepPans = ["cold", "hot"] as const;

function buildOrderPlaque(table: Group): void {
  const plaque = new Group();
  plaque.position.set(0, 0.64, 0.25);
  const base = new Mesh(new BoxGeometry(0.69, 0.044, 0.27), new MeshBasicMaterial({ color: 0x211c22 }));
  const glyphs: Partial<Record<Dish, Object3D[]>> = {};
  plaque.add(base);
  for (const dish of dishKeys) {
    const copies = dish === "side" ? [buildOrderGlyph(dish)] : [buildOrderGlyph(dish), buildOrderGlyph(dish)];
    for (const shape of copies) {
      shape.position.y = 0.05;
      plaque.add(shape);
    }
    glyphs[dish] = copies;
  }
  plaque.userData.glyphs = glyphs;
  plaque.visible = false;
  table.add(plaque);
  table.userData.orderPlaque = plaque;
}

function buildOrderGlyph(dish: Dish): Object3D {
  // Round bowl, rectangular grill mark, pastry wedge and paired side
  // portions remain distinguishable without their category colors.
  const color = new MeshBasicMaterial({ color: menuColors[dish] ?? 0xffe6b7 });
  if (dish === "soup") {
    const bowl = new Mesh(new RingGeometry(0.046, 0.102, seg(14)), color);
    bowl.rotation.x = -PI / 2;
    return bowl;
  }
  if (dish === "grill") return new Mesh(new BoxGeometry(0.15, 0.04, 0.15), color);
  if (dish === "bake") {
    const wedge = new Mesh(new CylinderGeometry(0.11, 0.10, 0.044, 3), color);
    wedge.rotation.y = PI / 2;
    return wedge;
  }
  const pair = new Group();
  for (const x of [-0.052, 0.052]) {
    const dot = new Mesh(new CylinderGeometry(0.046, 0.045, 0.044, seg(10)), color);
    dot.position.x = x;
    pair.add(dot);
  }
  return pair;
}

function syncOrderPlaque(table: Group, order?: Dish[], delivered?: Dish[]): void {
  const plaque = table.userData.orderPlaque as Group | undefined;
  if (!plaque) return;
  const servedCount = delivered?.length ?? 0;
  if (plaque.userData.previousOrder === order && plaque.userData.servedCount === servedCount) return;
  plaque.userData.previousOrder = order;
  plaque.userData.servedCount = servedCount;
  const pending = order?.slice() ?? [];
  for (const served of delivered ?? []) {
    const index = pending.indexOf(served);
    if (index >= 0) pending.splice(index, 1);
  }
  plaque.visible = pending.length > 0;
  if (!plaque.visible) return;
  const glyphs = plaque.userData.glyphs as Record<Dish, Object3D[]>;
  for (const dish of dishKeys) {
    const positions = pending.flatMap((plate, index) => plate === dish ? [index] : []);
    glyphs[dish].forEach((shape, i) => {
      const index = positions[i];
      shape.visible = index != null;
      if (index != null) shape.position.x = (index - (pending.length - 1) / 2) * 0.205;
    });
  }
}

function counterProp(group: Group, size: [number, number, number], at: [number, number, number], color: number): Mesh {
  const item = new Mesh(new BoxGeometry(...size), mat(color, { metalness: 0.35, roughness: 0.46 }));
  item.position.set(...at);
  group.add(item);
  return item;
}

function addPrepStation(room: Group, pan: typeof prepPans[number], tile: { x: number; y: number }): void {
  const station = new Group();
  station.position.copy(gridToWorld(tile.x, tile.y));
  counterProp(station, [0.68, 0.47, 0.58], [0, 0.235, 0], 0x6b5948);
  counterProp(station, [0.73, 0.075, 0.64], [0, 0.51, 0], pan === "cold" ? 0xa9b8bd : 0x78544c);
  if (pan === "cold") {
    counterProp(station, [0.36, 0.035, 0.31], [0, 0.57, 0], 0xc9a374);
    counterProp(station, [0.23, 0.045, 0.052], [0.05, 0.594, 0.02], 0xe1d8b9).rotation.y = 0.7;
  } else {
    const bowl = new Mesh(new CylinderGeometry(0.20, 0.13, 0.10, seg(15)), mat(0x9aa2a1, { metalness: 0.65, roughness: 0.31 }));
    bowl.position.y = 0.59;
    station.add(bowl);
    counterProp(station, [0.26, 0.04, 0.04], [0.06, 0.65, 0], 0xd2aa7b).rotation.y = 0.52;
  }
  room.add(station);
}

function buildEquipment(state: State, room: Group): EquipmentViews {
  const hub = gridToWorld((state.cfg.grid.w - 1) / 2, 0);
  const rail = new Group();
  rail.position.set(hub.x, 0.49, hub.z + 0.51);
  counterProp(rail, [1.52, 0.06, 0.38], [0, 0, 0], 0x43444a);
  for (let i = -3; i <= 3; i++) counterProp(rail, [0.07, 0.035, 0.35], [i * 0.2, 0.04, 0], 0xb2a18f);
  room.add(rail);

  const appliances: Record<EquipmentAppliance, Group> = { prep: new Group(), oven: new Group(), conveyor: new Group() };
  appliances.prep.position.set(hub.x - 1.04, 0.49, hub.z + 0.55);
  counterProp(appliances.prep, [0.44, 0.17, 0.32], [0, 0, 0], 0x678376);
  counterProp(appliances.prep, [0.10, 0.25, 0.25], [-0.13, 0.14, 0], 0xb4b8ad);
  appliances.oven.position.set(hub.x + 1.04, 0.53, hub.z + 0.54);
  counterProp(appliances.oven, [0.46, 0.39, 0.33], [0, 0.12, 0], 0x694845);
  counterProp(appliances.oven, [0.29, 0.15, 0.03], [0, 0.09, 0.17], 0xdb9370);
  appliances.conveyor.position.set(hub.x, 0.51, hub.z + 0.74);
  counterProp(appliances.conveyor, [0.43, 0.13, 0.054], [0, 0.02, 0], 0x9a7652);
  for (const station of Object.values(appliances)) room.add(station);

  const plate = new Group();
  const rim = new Mesh(new CylinderGeometry(0.165, 0.15, 0.042, seg(16)), gloss(0xf0e6d2));
  const meal = new Mesh(new CylinderGeometry(0.103, 0.113, 0.052, seg(12)), mat(menuColors.soup!));
  meal.position.y = 0.045;
  plate.add(rim, meal);
  plate.userData.meal = meal;
  room.add(plate);

  const stain = new Group();
  stain.position.set(hub.x + 0.67, 0.52, hub.z + 0.63);
  const smudge = new Mesh(new CylinderGeometry(0.18, 0.17, 0.012, seg(9)), mat(0x80633f));
  smudge.scale.z = 0.65;
  stain.add(smudge);
  room.add(stain);
  const spill = new Group();
  spill.position.set(hub.x + 0.78, 0.014, hub.z + 0.96);
  for (const [x, z, radius] of [[0, 0, 0.23], [0.14, 0.08, 0.13], [-0.12, -0.07, 0.12]]) {
    const splash = new Mesh(new CylinderGeometry(radius!, radius!, 0.014, seg(12)), gloss(0x6d928f, { roughness: 0.18 }));
    splash.position.set(x!, 0, z!);
    splash.scale.z = 0.69;
    spill.add(splash);
  }
  room.add(spill);
  return { rail, appliances, plate, stain, spill };
}

function syncEquipment(state: State, views: EquipmentViews, alpha: number): void {
  const equipment = storedEquipment(state);
  if (!equipment) return;
  views.rail.visible = !!(extendedRoom(state).equipment?.belt || equipment.linked.conveyor);
  const keys: EquipmentAppliance[] = ["prep", "oven", "conveyor"];
  for (const key of keys) views.appliances[key].visible = equipment.linked[key];
  views.stain.visible = equipment.passDirt >= 2;
  views.spill.visible = equipment.passDirt >= 4;

  const load = equipment.belt;
  const table = load && state.tables.find((candidate) => candidate.id === load.table);
  views.plate.visible = !!table;
  if (!load || !table) return;
  const from = gridToWorld((state.cfg.grid.w - 1) / 2, 0.52, _a);
  const to = gridToWorld(table.x, table.y, _b);
  const progress = reducedMotion ? (load.elapsed * 2 < load.duration ? 0 : 1)
    : Math.min(1, (load.elapsed + alpha) / load.duration);
  views.plate.position.set(from.x + (to.x - from.x) * progress,
    0.55 + (reducedMotion ? 0 : Math.sin(progress * PI) * 0.16), from.z + (to.z - from.z) * progress);
  (views.plate.userData.meal as Mesh).material.color.setHex(menuColors[load.dish] ?? 0xe3ac66);
}

function addHouseStyle(room: Group, layout: ExtendedRoom, door: Vector3, backZ: number): void {
  const style = new Group();
  if (layout.houseStyle === "art") {
    const frame = counterProp(style, [0.93, 0.64, 0.075], [0, 0.68, 0], 0x765538);
    frame.castShadow = true;
    counterProp(style, [0.79, 0.50, 0.022], [0, 0.68, 0.047], 0xe1bd86);
    counterProp(style, [0.42, 0.34, 0.026], [-0.12, 0.64, 0.061], 0x627870).rotation.z = 0.27;
    counterProp(style, [0.19, 0.19, 0.029], [0.20, 0.78, 0.065], 0xad6257).rotation.z = -0.32;
    style.position.z = backZ + 0.15;
  } else if (layout.houseStyle === "wallpaper") {
    for (let i = -3; i <= 3; i++) {
      counterProp(style, [0.48, 0.54, 0.025], [i * 0.48, 0.6, 0], i % 2 ? 0x88564a : 0xa87963);
    }
    style.position.z = backZ + 0.11;
  } else if (layout.houseStyle === "host") {
    style.add(buildWaiter(0x9f70b1, false));
    style.position.set(door.x + 0.7, 0, door.z - 0.1);
  } else return;
  room.add(style);
}

function addServiceRoomDetails(room: Group, layout: ExtendedRoom, w: number, backZ: number): void {
  if (layout.roomLayout?.id === "terrace") {
    for (const x of [-w * 0.31, w * 0.31]) {
      counterProp(room, [0.93, 0.28, 0.48], [x, 0.14, backZ + 0.48], 0x70604b);
      for (let i = -1; i <= 1; i++) {
        const plant = new Mesh(new SphereGeometry(0.17, seg(12), seg(8)), mat(i % 2 ? 0x648852 : 0x719961));
        plant.position.set(x + i * 0.23, 0.36, backZ + 0.47);
        plant.scale.y = 1.3;
        room.add(plant);
      }
    }
  } else if (layout.roomLayout?.id === "banquet") {
    const runner = new Mesh(new BoxGeometry(1.54, 0.018, 5.25), mat(0x794650, { roughness: 0.95 }));
    runner.position.set(0, 0.014, 0.58);
    room.add(runner);
  }
}

// --- the board ------------------------------------------------------------------------------
let world: Group | null = null;
let cfg: Cfg | null = null;
let theme: Theme | null = null;
let tableViews: Group[] = [];
let stoveViews: Group[] = [];
let waiterViews: Group[] = [];
let passPlates: Group[] = [];
let equipmentViews: EquipmentViews | null = null;
const guestViews = new Map<number, Group>();
let queueSpots: Vector3[] = [];
let doorPos = new Vector3();
let flickers: Mesh[] = [];
let highlightSet = new Set<string>();
let builtKey = "";
let shakeAmp = 0, shakeT = 0;
let time = 0;
let lastFrameW = 1, lastFrameH = 1;

function gridToWorld(x: number, y: number, out = new Vector3()): Vector3 {
  return out.set((x - (cfg!.grid.w - 1) / 2) * TILE, 0, (y - (cfg!.grid.h - 1) / 2) * TILE);
}
function disposeGroup(g: Object3D): void {
  g.traverse((o) => {
    if (o instanceof Mesh) { o.geometry.dispose(); o.material.dispose(); }
  });
}
function lookKey(): string { return look ? [look.detailed, look.particles, BUD.material, BUD.segments, BUD.texture, BUD.steam].join("|") : ""; }

function setup(): void {
  built = true;
  scene.add(keyLight, keyLight.target, fill);
  scene.background = new Color(BG);
  renderer.camera = camera;
  renderer.toneMapping = ACESFilmicToneMapping;
  renderer.toneMappingExposure = 1.05;
}

let lastSeed = 0;
let lastState: State | null = null;
/** Builds the room for a state (a new round, an undo, a theme or budget change). */
export function build(state: State, themeIn: Theme, seed: number): void {
  if (!built) setup();
  cfg = state.cfg;
  theme = themeIn;
  lastSeed = seed;
  lastState = state;
  builtKey = lookKey();
  const detailed = !!look?.detailed;
  if (world) { scene.remove(world); disposeGroup(world); }
  tableViews = []; stoveViews = []; waiterViews = []; passPlates = []; flickers = [];
  equipmentViews = null;
  guestViews.clear();
  world = new Group();
  scene.add(world);
  const decor = RNG.derive(seed >>> 0, RNG.STREAM_DECOR);
  const { w, h } = cfg.grid;
  const layout = extendedRoom(state);

  // miniature diorama tabletop plinth under the room
  const c0 = gridToWorld(0, 0), c1 = gridToWorld(w - 1, h - 1);
  const cx = (c0.x + c1.x) / 2, cz = (c0.z + c1.z) / 2;
  const plinth = new Mesh(new BoxGeometry(w * TILE + 0.85, 0.14, h * TILE + 0.85), mat(0x211813, { roughness: 0.92 }));
  plinth.position.set(cx, -0.15, cz);
  plinth.receiveShadow = true;
  world.add(plinth);

  // floor tiles (checkerboard, instanced)
  const floor = new InstancedMesh(new BoxGeometry(TILE * 0.98, 0.08, TILE * 0.98),
    detailed ? gloss(0xffffff, { map: tileTexture(), roughness: 0.6, clearcoat: 0.35, clearcoatRoughness: 0.4, envMapIntensity: 0.45 }) : mat(0xffffff), w * h);
  const col = new Color();
  let fi = 0;
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
    const p = gridToWorld(x, y);
    _m.makeTranslation(p.x, -0.04, p.z);
    floor.setMatrixAt(fi, _m);
    col.setHex((x + y) % 2 ? theme.floorAlt : theme.floor);
    floor.setColorAt(fi, col);
    fi++;
  }
  floor.instanceMatrix.needsUpdate = true;
  floor.receiveShadow = true;
  world.add(floor);

  // walls around the room — cutaway low front rim, and a true open doorway cut into the right wall!
  const wallMat = mat(theme.wall, detailed ? { map: plasterTexture(), roughness: 0.92 } : {});
  const wallHeight = layout.roomLayout?.id === "terrace" ? 0.34 : 0.9;
  const frontHeight = 0.18;
  const entrance = layout.roomLayout?.entrance ?? [w - 1, Math.floor(h / 2)];
  const doorP = gridToWorld(entrance[0]!, entrance[1]!);
  const front = !!(layout.roomLayout && entrance[1] === h - 1);
  const walls: { x: number; z: number; sx: number; sz: number; h: number }[] = [
    { x: cx, z: c0.z - TILE / 2 - 0.15, sx: w * TILE + 0.4, sz: 0.3, h: wallHeight },
    { x: cx, z: c1.z + TILE / 2 + 0.15, sx: w * TILE + 0.4, sz: 0.3, h: frontHeight },
    { x: c0.x - TILE / 2 - 0.15, z: cz, sx: 0.3, sz: h * TILE + 0.4, h: wallHeight },
  ];
  if (front) {
    walls.push({ x: c1.x + TILE / 2 + 0.15, z: cz, sx: 0.3, sz: h * TILE + 0.4, h: wallHeight });
  } else {
    // Split the right wall above and below the 1.24-wide glowing doorway cut-out
    const zMin = c0.z - TILE / 2 - 0.2, zMax = c1.z + TILE / 2 + 0.2;
    const gapLo = doorP.z - 0.62, gapHi = doorP.z + 0.62;
    if (gapLo > zMin + 0.05) walls.push({ x: c1.x + TILE / 2 + 0.15, z: (zMin + gapLo) / 2, sx: 0.3, sz: gapLo - zMin, h: wallHeight });
    if (zMax > gapHi + 0.05) walls.push({ x: c1.x + TILE / 2 + 0.15, z: (gapHi + zMax) / 2, sx: 0.3, sz: zMax - gapHi, h: wallHeight });
  }
  for (const wl of walls) {
    const m = new Mesh(new BoxGeometry(wl.sx, wl.h, wl.sz), wallMat);
    m.position.set(wl.x, wl.h / 2, wl.z);
    m.castShadow = m.receiveShadow = true;
    world.add(m);
  }
  // wooden cap rail along every wall top (gives crisp diorama edge on every tier)
  const railMat = mat(new Color(theme.wood).multiplyScalar(0.65), detailed ? { map: woodTexture(), roughness: 0.6 } : {});
  for (const wl of walls) {
    const rail = new Mesh(new BoxGeometry(wl.sx + 0.04, 0.055, wl.sz + 0.04), railMat);
    rail.position.set(wl.x, wl.h + 0.028, wl.z);
    rail.castShadow = true;
    world.add(rail);
  }
  // kitchen counter along row 0 with warm stone pass top
  const counter = new Mesh(new BoxGeometry(w * TILE * 0.9, 0.45, 0.5), mat(theme.wood, detailed ? { map: woodTexture() } : {}));
  counter.position.set(cx, 0.22, c0.z);
  counter.castShadow = counter.receiveShadow = true;
  world.add(counter);
  const slab = new Mesh(new BoxGeometry(w * TILE * 0.9 + 0.06, 0.04, 0.56),
    gloss(0x8c7f70, { roughness: 0.42, clearcoat: 0.55, clearcoatRoughness: 0.22, envMapIntensity: 0.4 }));
  slab.position.set(cx, 0.465, c0.z);
  slab.castShadow = slab.receiveShadow = true;
  world.add(slab);
  // Cozy kitchen counter accents (brass urn & wooden cutting board on the far right end)
  const board = new Mesh(new BoxGeometry(0.42, 0.035, 0.28), mat(0x9a6b3e, { roughness: 0.7 }));
  board.position.set(c1.x - 0.72, 0.502, c0.z);
  const urn = new Mesh(new CylinderGeometry(0.11, 0.13, 0.28, seg(12)), mat(0xc9964a, { metalness: 0.65, roughness: 0.35 }));
  urn.position.set(c1.x - 0.24, 0.62, c0.z - 0.04);
  const urnLid = new Mesh(new SphereGeometry(0.09, seg(10), seg(8)), mat(0xe6b968, { metalness: 0.7, roughness: 0.3 }));
  urnLid.position.set(c1.x - 0.24, 0.77, c0.z - 0.04);
  world.add(board, urn, urnLid);

  // Visible cooked-plate pass along the kitchen counter (shows ready stock directly on the 3D counter)
  const maxPassPlates = 12;
  const passStartX = cx - (w * TILE * 0.34);
  const passEndX = cx + (w * TILE * 0.4);
  for (let i = 0; i < maxPassPlates; i++) {
    const pg = new Group();
    const pBase = new Mesh(new CylinderGeometry(0.14, 0.12, 0.03, seg(16)), gloss(0xf7f1e3, { roughness: 0.25, clearcoat: 0.85 }));
    const pFood = new Mesh(new SphereGeometry(0.08, seg(10), seg(8)), mat(0xe89b44, { roughness: 0.45, emissive: 0x6b3c10, emissiveIntensity: 0.35 }));
    pFood.scale.set(1, 0.58, 1); pFood.position.y = 0.026;
    pg.add(pBase, pFood);
    const colIdx = i % 6, stackIdx = Math.floor(i / 6);
    const px = passStartX + ((passEndX - passStartX) * (colIdx + 0.5)) / 6;
    pg.position.set(px, 0.505 + stackIdx * 0.055, c0.z + 0.06);
    pg.visible = false;
    world.add(pg);
    passPlates.push(pg);
  }

  // festoon of warm bulbs strung above the back wall (warm bistro ambiance on every tier)
  const backZ = walls[0]!.z;
  const span = w * TILE + 0.2, nBulbs = detailed ? Math.max(6, Math.round(w * 1.4)) : Math.max(5, Math.round(w * 0.85));
  const pts: Vector3[] = [];
  for (let i = 0; i <= nBulbs; i++) {
    const t = i / nBulbs;
    const x = cx - span / 2 + t * span;
    const y = 1.32 - Math.sin(t * PI * 3) ** 2 * 0.14;
    pts.push(new Vector3(x, y + 0.04, backZ));
    if (i > 0 && i < nBulbs) {
      const bulb = new Mesh(new SphereGeometry(0.065, seg(10), seg(8)), glow(0xffc982, 2.0));
      bulb.position.set(x, y, backZ);
      bulb.userData.base = 2.0; bulb.userData.phase = i * 1.7;
      bulb.noAO = true;
      world.add(bulb);
      flickers.push(bulb);
    }
  }
  const cordMat = new MeshBasicMaterial({ color: 0x1a120c });
  for (let i = 0; i < pts.length - 1; i++) {
    const a = pts[i]!, b = pts[i + 1]!;
    const len = a.distanceTo(b);
    const cord = new Mesh(new CylinderGeometry(0.008, 0.008, len, 4), cordMat);
    cord.position.set((a.x + b.x) / 2, (a.y + b.y) / 2, a.z);
    cord.rotation.z = Math.atan2(b.y - a.y, b.x - a.x) - PI / 2;
    cord.noAO = true;
    world.add(cord);
  }
  for (const p of [pts[0]!, pts[pts.length - 1]!]) {
    const post = new Mesh(new CylinderGeometry(0.03, 0.03, 0.48, seg(8)), mat(0x2a2320, { metalness: 0.6, roughness: 0.4 }));
    post.position.set(p.x, 1.12, p.z);
    world.add(post);
  }

  // street outside: warm evening tabletop/lamplight surround on every tier (eliminates flat black void)
  const street = new Mesh(new PlaneGeometry(28, 28), new MeshBasicMaterial({ map: streetTexture() }));
  street.rotation.x = -PI / 2;
  street.position.set(cx, -0.22, cz);
  street.noAO = true;
  world.add(street);
  if (detailed) {
    // decorative exterior bollards (only when detailed is on, neatly grounded on the street)
    const props = new InstancedMesh(new CylinderGeometry(0.09, 0.11, 0.48, seg(10)), mat(theme.wood, { map: woodTexture() }), 6);
    for (let i = 0; i < 6; i++) {
      const px = c0.x - TILE * (0.9 + decor.next() * 0.55);
      const pz = c0.z + decor.next() * (c1.z - c0.z);
      _m.makeTranslation(px, 0.02, pz);
      props.setMatrixAt(i, _m);
    }
    props.instanceMatrix.needsUpdate = true;
    props.castShadow = true;
    world.add(props);
  }

  // tables (walled-off spots: solid wooden expansion crate; table + candle reveal cleanly on Expand floor!)
  for (const t of state.tables) {
    const v = buildTable(theme, detailed, t.id + 1);
    v.position.copy(gridToWorld(t.x, t.y));
    const body = v.userData.body as Group | undefined;
    if (body) body.visible = t.open;
    const badge = v.userData.badge as Mesh | undefined;
    if (badge) badge.visible = t.open;
    const flame = v.userData.flame as Mesh | undefined;
    if (flame) {
      flame.userData.base = 3.2; flame.userData.phase = t.id * 2.3; flickers.push(flame);
    }
    if (!t.open) {
      const crate = new Group();
      const box = new Mesh(new BoxGeometry(0.72, 0.48, 0.72), mat(0x765538, { roughness: 0.88 }));
      box.position.y = 0.24; box.castShadow = true;
      const lid = new Mesh(new BoxGeometry(0.76, 0.06, 0.76), mat(0x8c6745, { roughness: 0.8 }));
      lid.position.y = 0.49;
      const band = new Mesh(new BoxGeometry(0.74, 0.09, 0.74), mat(0xe8a54b, { roughness: 0.55 }));
      band.position.y = 0.25;
      crate.add(box, lid, band);
      crate.rotation.y = 0.14;
      v.add(crate);
      v.userData.barrier = crate;
    }
    if (state.kitchen) buildOrderPlaque(v);
    world.add(v);
    tableViews[t.id] = v;
  }
  // stoves
  for (const s of state.stoves) {
    const v = buildStove(theme, look?.particles === "high", !!layout.equipment?.chores);
    v.position.copy(gridToWorld(s.x, s.y));
    world.add(v);
    stoveViews[s.id] = v;
  }
  const prepStations = state.cfg.kitchen?.prep ? state.kitchen?.prepStations : undefined;
  if (prepStations) {
    for (const pan of prepPans) addPrepStation(world, pan, prepStations[pan]);
  }
  if (storedEquipment(state)) {
    equipmentViews = buildEquipment(state, world);
    syncEquipment(state, equipmentViews, 0);
  }
  // Luminous open doorway portal inside the cut-out wall, framed by warm wooden jambs + lintel.
  doorPos.copy(doorP);
  const doorGroup = new Group();
  const door = new Mesh(new BoxGeometry(0.14, 0.96, 1.18), new MeshBasicMaterial({ color: 0xffd27a }));
  door.position.set(0.06, 0.48, 0);
  door.noAO = true;
  const frameMat = mat(new Color(theme.wood).multiplyScalar(0.62), { roughness: 0.65 });
  const jambL = new Mesh(new BoxGeometry(0.32, 1.0, 0.08), frameMat); jambL.position.set(0, 0.5, -0.62);
  const jambR = new Mesh(new BoxGeometry(0.32, 1.0, 0.08), frameMat); jambR.position.set(0, 0.5, 0.62);
  const lintel = new Mesh(new BoxGeometry(0.32, 0.08, 1.32), frameMat); lintel.position.set(0, 0.98, 0);
  doorGroup.add(door, jambL, jambR, lintel);
  if (front) {
    doorGroup.rotation.y = PI / 2;
    doorGroup.position.set(doorP.x, 0, doorP.z + TILE / 2 + 0.15);
  } else doorGroup.position.set(doorP.x + TILE / 2 + 0.15, 0, doorP.z);
  world.add(doorGroup);
  // Soft radial welcome light pool on the floor inside the glowing entrance
  const matPool = new Mesh(new PlaneGeometry(1.5, 1.5),
    new MeshBasicMaterial({ map: doorGlowTexture(), transparent: true, depthWrite: false }));
  matPool.rotation.x = -PI / 2;
  if (front) matPool.rotation.z = -PI / 2;
  matPool.position.set(doorP.x - (front ? 0 : 0.15), 0.018, doorP.z - (front ? 0.15 : 0));
  matPool.noAO = true;
  world.add(matPool);
  queueSpots = [];
  const lineSide = doorP.x > 0 ? -1 : 1;
  for (let i = 0; i < 8; i++) queueSpots.push(front
    ? new Vector3(doorP.x + lineSide * (i + 0.2) * 0.7, 0, doorP.z + 0.86)
    : new Vector3(doorP.x, 0, doorP.z + (i + 0.6) * 0.7));
  addServiceRoomDetails(world, layout, w, walls[0]!.z);
  addHouseStyle(world, layout, doorP, walls[0]!.z);
  // waiters
  for (const wt of state.waiters) {
    const v = buildWaiter(wt.kind === "player" ? 0xe8a54b : 0x7ec8e8, wt.kind === "player");
    v.position.copy(gridToWorld(wt.x, wt.y));
    world.add(v);
    waiterViews[wt.id] = v;
  }
  fitKey = "";
  fitShadow();
  applyEnvMaps();
}

/** No round: the room stays as it was (the menus draw over it). */
export function hasRoom(): boolean { return !!world; }

// --- camera ------------------------------------------------------------------------------
/** The playfield rectangle the HUD leaves (window pixels). */
export interface Rect { x: number; y: number; w: number; h: number }
let fitKey = "";
let camBase = { pos: new Vector3(0, 10, 10), target: new Vector3() };
/** Frames the whole room (plus the door queue and a margin) inside `rect`
 * on both axes: the camera's aspect is the rectangle's and a view offset
 * paints the window around it (setViewOffset); the authored elevation/back
 * ratio is kept, the distance is the nearest that keeps every corner inside,
 * and the view is shifted so the room's projected box sits in the
 * rectangle's centre. */
export function frameRoom(rect: Rect, fw: number, fh: number): void {
  if (!cfg) return;
  lastFrameW = Math.max(1, fw);
  lastFrameH = Math.max(1, fh);
  const key = [rect.x, rect.y, rect.w, rect.h, fw, fh].map((n) => Math.round(n)).join(",") + cfg.id;
  if (key === fitKey) return;
  fitKey = key;
  const aspect = rect.w / rect.h;
  const { w, h } = cfg.grid;
  const c = gridToWorld((w - 1) / 2, (h - 1) / 2);
  const portrait = aspect < 0.85;
  const hw = (w / 2) * TILE + (portrait ? 0.34 : 0.44), hd = (h / 2) * TILE + (portrait ? 0.34 : 0.44);
  const dir = new Vector3(0, portrait ? CAM_ELEV * 0.84 : CAM_ELEV * 0.94, portrait ? CAM_BACK * 1.08 : CAM_BACK).normalize();
  const up = new Vector3(0, dir.z, -dir.y); // the view's up, perpendicular to its axis
  const tanHalf = Math.tan((CAM_FOV * PI) / 180 / 2);
  const margin = portrait ? 0.98 : 0.96;
  // Corners in view space about the target (x right, y up, z toward the camera).
  const pts: [number, number, number][] = [];
  for (const x of [-hw, hw]) for (const z of [-hd, hd]) for (const y of [0, 1.6]) {
    const p = new Vector3(x, y - c.y, z);
    pts.push([p.x, p.dot(up), p.dot(dir)]);
  }
  // The nearest distance that holds every corner within the margin about the target.
  let d = 0;
  for (const [x, y, z] of pts) d = Math.max(d, z + Math.abs(x) / (margin * tanHalf * aspect), z + Math.abs(y) / (margin * tanHalf));
  // Centre the projected box: shift the view window by the box's centre.
  let minX = Infinity, maxX = -Infinity, minY = Infinity, maxY = -Infinity;
  for (const [x, y, z] of pts) {
    const px = x / ((d - z) * tanHalf * aspect), py = y / ((d - z) * tanHalf);
    minX = Math.min(minX, px); maxX = Math.max(maxX, px); minY = Math.min(minY, py); maxY = Math.max(maxY, py);
  }
  const sx = ((minX + maxX) / 2) * (rect.w / 2), sy = -((minY + maxY) / 2) * (rect.h / 2);
  camera.setViewOffset(rect.w, rect.h, -rect.x + sx, -rect.y + sy, fw, fh);
  camera.aspect = aspect;
  camera.updateProjectionMatrix();
  camera.far = Math.max(100, d * 4);
  camBase = { pos: c.clone().addScaledVector(dir, d), target: c.clone() };
}
/** The C key: frame the room again (and stop an impulse). */
export function reframe(): void { fitKey = ""; shakeT = 0; }

// --- picking -------------------------------------------------------------------------------
const _ray = new Raycaster();
export type Pick = { kind: "table"; id: number } | { kind: "stove" } | { kind: "prep"; pan: typeof prepPans[number] } |
  { kind: "tile"; x: number; y: number };
/** The tile under the ray on the plane y = `height`, or null. */
function tileAt(height: number): { x: number; y: number; fx: number; fy: number } | null {
  const o = _ray.ray.origin, dir = _ray.ray.direction;
  if (Math.abs(dir.y) < 1e-6) return null;
  const t = (height - o.y) / dir.y;
  if (t <= 0) return null;
  const fx = (o.x + dir.x * t) / TILE + (cfg!.grid.w - 1) / 2;
  const fy = (o.z + dir.z * t) / TILE + (cfg!.grid.h - 1) / 2;
  return { x: Math.round(fx), y: Math.round(fy), fx, fy };
}
/** What a window pixel points at: a table (its pick cylinder, radius 0.5),
 * a stove or prep counter (its box), else a floor tile. */
export function pick(x: number, y: number): Pick | null {
  if (!cfg || !lastState) return null;
  _ray.setFromCamera(pointerToNdc(x, y), camera);
  for (const height of [0.6, 0.3]) {
    const hit = tileAt(height);
    if (!hit) continue;
    // A waiting guest's table is a bigger target for a fingertip (the lit one).
    for (const t of lastState.tables) {
      const waiting = t.open && lastState.guests.some((g) => g.tableId === t.id && g.status === "seated");
      if (Math.hypot(hit.fx - t.x, hit.fy - t.y) <= (waiting ? 0.85 : 0.5)) return { kind: "table", id: t.id };
    }
    for (const s of lastState.stoves) if (Math.abs(hit.fx - s.x) <= 0.45 && Math.abs(hit.fy - s.y) <= 0.4) return { kind: "stove" };
    const stations = lastState.cfg.kitchen?.prep ? lastState.kitchen?.prepStations : undefined;
    if (stations) {
      for (const pan of prepPans) {
        const tile = stations[pan];
        if (Math.abs(hit.fx - tile.x) <= 0.42 && Math.abs(hit.fy - tile.y) <= 0.39) return { kind: "prep", pan };
      }
    }
  }
  const floor = tileAt(0);
  if (!floor || floor.x < 0 || floor.y < 0 || floor.x >= cfg.grid.w || floor.y >= cfg.grid.h) return null;
  return { kind: "tile", x: floor.x, y: floor.y };
}

// --- state → scene --------------------------------------------------------------------------
export function setHighlights(list: string[]): void { highlightSet = new Set(list); }
export function setReducedMotion(on: boolean): void { reducedMotion = on; }
/** A small camera impulse on serve and a stronger one on win / lose. */
export function event(kind: string, tableId?: number): void {
  if (kind === "serve" && tableId != null) {
    const tv = tableViews[tableId];
    if (tv) tv.userData.burstT = 0.45;
  }
  if (reducedMotion) return;
  if (kind === "serve") { shakeAmp = 0.03; shakeT = 0.18; }
  else if (kind === "win" || kind === "lose") { shakeAmp = 0.08; shakeT = 0.4; }
}
/** Projects a table's world position (above tabletop) to framebuffer physical pixels. */
export function projectTable(tableId: number): { x: number; y: number } | null {
  if (!cfg || !lastState) return null;
  const t = lastState.tables[tableId];
  if (!t) return null;
  const p = gridToWorld(t.x, t.y, new Vector3());
  p.y = 0.85;
  camera.updateMatrixWorld();
  p.project(camera);
  return { x: (p.x * 0.5 + 0.5) * lastFrameW, y: (0.5 - p.y * 0.5) * lastFrameH };
}

const cGreen = new Color(0x7fd08a), cAmber = new Color(0xffb35c), cRed = new Color(0xe0574d);
function patienceColor(ratio: number, out: Color): Color {
  if (ratio > 0.5) out.copy(cAmber).lerp(cGreen, (ratio - 0.5) * 2);
  else out.copy(cRed).lerp(cAmber, ratio * 2);
  return out;
}
const tmpColor = new Color();
const _a = new Vector3(), _b = new Vector3();

/** The room as of `state`; waiters between `prev`'s tiles and theirs by `alpha`. */
export function sync(state: State, prev: { id: number; x: number; y: number }[] | null, alpha: number): void {
  if (!world || state.cfg.id !== cfg?.id) return;
  lastState = state;
  const moving = !reducedMotion && !!look?.animated;
  if (equipmentViews) syncEquipment(state, equipmentViews, alpha);
  // tables: open state changes + patience rings + served plate + eating progress
  for (const t of state.tables) {
    const v = tableViews[t.id];
    if (!v) continue;
    if (t.open && v.userData.barrier) {
      const bar = v.userData.barrier as Object3D;
      v.remove(bar);
      disposeGroup(bar);
      v.userData.barrier = null;
      const body = v.userData.body as Group | undefined;
      if (body) body.visible = true;
      const badge = v.userData.badge as Mesh | undefined;
      if (badge) badge.visible = true;
    }
    const ring = v.userData.ring as Mesh;
    const eatRing = v.userData.eatRing as Mesh | undefined;
    const plate = v.userData.plate as Group | undefined;
    const g = t.guestId != null ? state.guests.find((x) => x.id === t.guestId && x.status === "seated") : undefined;
    const eating = t.guestId != null ? state.guests.find((x) => x.id === t.guestId && x.status === "eating") : undefined;
    syncOrderPlaque(v, g?.order, g?.delivered);
    if (plate) plate.visible = !!eating;
    if (eatRing) {
      eatRing.visible = !!eating;
      if (eating) {
        const rem = Math.max(0.15, (eating.eatTicks ?? 15) / 30);
        eatRing.scale.setScalar(0.68 + 0.34 * rem);
      }
    }
    const lit = highlightSet.has("table:" + t.id);
    if (g) {
      ring.visible = true;
      const ratio = Math.max(0, g.patience / g.maxPatience);
      ring.material.color.copy(patienceColor(ratio, tmpColor));
      const urgentPulse = !reducedMotion && ratio < 0.3 ? 1 + 0.08 * Math.sin(time * 10) : 1;
      ring.scale.setScalar((lit ? 1.15 : 1) * urgentPulse);
    } else if (lit) {
      ring.visible = true;
      ring.material.color.setHex(0xffd27a);
      ring.scale.setScalar(1.15);
    } else ring.visible = false;
  }
  // visible cooked plates on the kitchen counter pass
  for (let i = 0; i < passPlates.length; i++) {
    const pg = passPlates[i]!;
    pg.visible = i < state.stock;
    if (pg.visible && moving) pg.position.y = 0.505 + Math.floor(i / 6) * 0.055 + 0.008 * Math.sin(time * 3 + i);
  }
  // stoves: burner glow + cooking progress bar + steam while cooking
  const equipment = storedEquipment(state);
  for (const s of state.stoves) {
    let v = stoveViews[s.id];
    if (!v && theme) {
      v = buildStove(theme, look?.particles === "high", !!extendedRoom(state).equipment?.chores);
      v.position.copy(gridToWorld(s.x, s.y));
      world.add(v);
      stoveViews[s.id] = v;
    }
    if (!v) continue;
    const service = equipment?.stoves[s.id];
    const warning = v.userData.serviceIndicator as Mesh | undefined;
    if (warning) {
      warning.visible = !!service?.due;
      warning.material.color.setHex(service?.stalled ? 0xe65349 : 0xffac5c);
      em(warning).emissiveIntensity = service?.stalled ? 1.8 : 0.75;
    }
    const cooking = s.progress > 0 && !service?.stalled;
    const progFill = v.userData.progFill as Mesh | undefined;
    if (progFill) {
      const cookGoal = s.dish ? Math.max(10, Math.round(40 * (state.cfg.kitchen?.cookPercent ?? 100) / 100)) : 40;
      const frac = Math.min(1, Math.max(0, s.progress / cookGoal));
      progFill.visible = cooking && frac > 0.02;
      if (progFill.visible) {
        progFill.scale.x = Math.max(0.04, frac);
        progFill.position.x = -0.32 * (1 - frac);
        progFill.material.color.setHex(frac > 0.8 ? 0xffd27a : 0xe8a54b);
      }
    }
    em(v.userData.burner as Mesh).emissiveIntensity = cooking ? 2.2 + (moving ? 0.35 * Math.sin(time * 9 + s.id) : 0) : 0.15;
    const puffs = v.userData.steam as Mesh[];
    puffs.forEach((steam, i) => {
      steam.visible = cooking && !reducedMotion;
      if (!steam.visible) return;
      if (puffs.length === 1) { steam.position.y = 0.75 + 0.12 * Math.sin(state.tick * 0.15 + s.id); return; }
      const ph = (time * 0.45 + (steam.userData.offset as number)) % 1; // rise, swell, fade
      steam.position.set(Math.sin((ph + i) * 5) * 0.06, 0.66 + ph * 0.7, Math.cos((ph + i) * 4) * 0.05);
      steam.scale.setScalar(0.6 + ph * 1.1);
      steam.material.opacity = 0.32 * Math.sin(ph * PI);
    });
  }
  // candle + festoon shimmer (cosmetic)
  for (const f of flickers) {
    const b = f.userData.base as number, ph = f.userData.phase as number;
    em(f).emissiveIntensity = moving ? b * (0.86 + 0.1 * Math.sin(time * 7.3 + ph) + 0.06 * Math.sin(time * 17.1 + ph * 2)) : b;
  }
  // waiters: interpolate between snapshot positions; tray dish pucks
  for (const wt of state.waiters) {
    let v = waiterViews[wt.id];
    let a = alpha;
    if (!v) { // helper hired mid-game
      v = buildWaiter(0x7ec8e8, false);
      world.add(v);
      waiterViews[wt.id] = v;
      a = 1;
    }
    gridToWorld(wt.x, wt.y, _b);
    const pw = prev?.find((x) => x.id === wt.id);
    if (pw && (pw.x !== wt.x || pw.y !== wt.y) && !reducedMotion) {
      gridToWorld(pw.x, pw.y, _a);
      v.position.set(_a.x + (_b.x - _a.x) * a, 0, _a.z + (_b.z - _a.z) * a);
    } else v.position.copy(_b);
    const tray = v.userData.tray as Group;
    while (tray.children.length - 1 < wt.carrying) {
      const puck = new Mesh(new CylinderGeometry(0.1, 0.1, 0.03, seg(16)), gloss(0xf0e6d2, { roughness: 0.3, clearcoat: 0.9 }));
      puck.position.y = 0.02 + 0.035 * (tray.children.length - 1);
      puck.castShadow = true;
      tray.add(puck);
    }
    while (tray.children.length - 1 > wt.carrying) {
      const puck = tray.children[tray.children.length - 1]!;
      tray.remove(puck);
      disposeGroup(puck);
    }
  }
  // guests: seated at tables, queue at the door
  const seen = new Set<number>();
  let qi = 0;
  for (const g of state.guests) {
    seen.add(g.id);
    let v = guestViews.get(g.id);
    if (!v) {
      v = buildGuest([0xc96f4a, 0x6f8fc9, 0x8fc96f, 0xc9c06f, 0xa06fc9][g.id % 5]!);
      v.traverse((o) => { if (o instanceof Mesh) o.castShadow = true; });
      world.add(v);
      guestViews.set(g.id, v);
    }
    if (g.status === "queue" && g.tableId == null) {
      v.position.copy(queueSpots[Math.min(qi++, queueSpots.length - 1)]!);
    } else if (g.tableId != null) {
      const t = state.tables[g.tableId]!;
      gridToWorld(t.x, t.y, _a);
      const seatX = _a.x + 0.48, seatZ = _a.z;
      if (g.status === "queue" && (g.seatTicks ?? 0) > 0 && !reducedMotion) {
        const walk = Math.min(1, Math.max(0, 1 - (g.seatTicks ?? 0) / 12));
        // Clean 2-segment L-path along the aisle so guests walk around tables instead of through chairs
        const aisleZ = doorPos.z;
        if (walk < 0.65) {
          const u = walk / 0.65;
          v.position.set(doorPos.x + (seatX - doorPos.x) * u, 0, aisleZ);
        } else {
          const u = (walk - 0.65) / 0.35;
          v.position.set(seatX, 0, aisleZ + (seatZ - aisleZ) * u);
        }
      } else {
        v.position.set(seatX, 0, seatZ); // sits beside the table
      }
    }
    if (moving) v.position.y += 0.012 * (1 + Math.sin(time * 2.2 + (v.userData.phase as number))); // idle bob
  }
  for (const [id, v] of guestViews) {
    if (!seen.has(id)) { world.remove(v); disposeGroup(v); guestViews.delete(id); }
  }
  // player marker pulse (cosmetic, off under reduced motion)
  const marker = waiterViews[0]?.userData.marker as Mesh | undefined;
  if (marker) marker.scale.setScalar(reducedMotion ? 1 : 1 + 0.08 * Math.sin(time * 4));
}

// --- graphics level -------------------------------------------------------------------------
let envTex: Texture | null = null;
/** three.js's RoomEnvironment prefiltered once (the browser build's PMREM room). */
function buildEnvironment(): void {
  if (envTex) return;
  try {
    const envRoom = new RoomEnvironment(renderer); envRoom.position.y = 0; /* the page's three (pre-r183) builds the room at the origin */ envTex = new PMREMGenerator(renderer).fromScene(envRoom, 0.04).texture;
  } catch (e) {
    console.warn("environment:", e instanceof Error ? e.message : String(e));
  }
}

/** r160 scaled scene.environment by each material's envMapIntensity; the
 * engine (as three r163+) does that only for a material's own envMap, so
 * every standard material carries the room while reflections are on. */
function applyEnvMaps(): void {
  const env = look?.reflections ? envTex : null;
  scene.traverse((o) => {
    if (!(o instanceof Mesh)) return;
    const m = o.material;
    if (m instanceof MeshStandardMaterial && m.envMap !== env) { m.envMap = env; }
  });
}

/** The look for the frame's graphics level; cheap when nothing changed.
 * Rebuilds the room when its detail, particles or budget changed. */
export function applyLook(next: Look): void {
  if (look && JSON.stringify(look) === JSON.stringify(next)) return;
  look = next;
  BUD = next.budget;
  if (!built) setup();
  const shadows = next.shadows > 0;
  renderer.shadowMap.enabled = shadows;
  renderer.shadowMap.type = PCFSoftShadowMap;
  keyLight.castShadow = shadows;
  // Since minor 23 the engine keeps the game's mapSize whatever the level, so the level's size is set here.
  if (shadows) {
    keyLight.shadow.mapSize = next.shadows;
    // Engine 1.58.0 PCSS contact-hardening shadows (sharp near table legs & feet, softer higher up).
    (keyLight.shadow as unknown as { penumbra?: { angle: number } | null }).penumbra = { angle: 1.4 };
  } else {
    (keyLight.shadow as unknown as { penumbra?: { angle: number } | null }).penumbra = null;
  }
  if (next.reflections) {
    buildEnvironment();
    scene.environment = envTex;
    fill.intensity = 0.62;
  } else {
    scene.environment = null;
    fill.intensity = 1.08;
  }
  applyEnvMaps();
  // The browser build's composer chain with the level's effects (levelSettings()): which run, AO's
  // resolution and samples, bloom's resolution. Full-resolution AO (the engine's "high") takes the
  // browser's Ultra denoise radius.
  const ao = next.ao, full = !!ao && ao.resolution >= 1;
  renderer.ao = ao && {
    blendIntensity: 0.75, radius: 0.35, distanceExponent: 1.4, thickness: 1.0, scale: 1.0,
    samples: ao.samples, resolution: ao.resolution,
    denoise: { lumaPhi: 10, depthPhi: 2, normalPhi: 3, radius: full ? 6 : 4, rings: 2, samples: ao.denoiseSamples, radiusExponent: 2 },
  };
  // High threshold: only the emissive lamps, candles, burners and the door glow bloom.
  // The page's r160 UnrealBloomPass exactly (model "r160", strength 0.55 as written).
  renderer.bloom = next.bloom === null ? null : { model: "r160", strength: 0.55, radius: 0.3, threshold: 0.92, resolution: next.bloom };
  // The browser build's grade ShaderPass after OutputPass: a gentle S-curve
  // (0.22 of c²(3−2c)), saturation 1.1, cool shadows / warm highlights, and
  // the 0.24 vignette.
  renderer.grade = next.grade ? {
    space: "display", contrastCurve: "s", contrast: 0.22, saturation: 1.1,
    shadows: [0.97, 0.98, 1.03], highlights: [1.04, 1.0, 0.95], split: [0.2, 0.8],
    vignette: { amount: 0.24, inner: 0.38, outer: 0.85, scale: [1, 0.85] },
  } : null;
  renderer.antialias = next.antialias;
  renderer.motionBlur = next.bloom !== null ? { intensity: 0.25, samples: 8, maxPixels: 16, targetFps: 60, camera: false } : null;
  if (world && lastState && theme && builtKey !== lookKey()) build(lastState, theme, lastSeed);
}

// --- per frame ---------------------------------------------------------------------------
export function frame(dtRaw: number): void {
  if (!built || !look) return;
  const dt = Math.min(0.1, Math.max(0, dtRaw));
  time += dt; // flicker and idle bob read `moving`; steam and the marker pulse hide or rest under reduced motion
  if (!world) return;
  camera.position.copy(camBase.pos);
  camera.lookAt(camBase.target);
  if (shakeT > 0) {
    shakeT -= dt;
    const a = shakeAmp * Math.max(0, shakeT);
    camera.position.x += (Math.random() - 0.5) * a;
    camera.position.z += (Math.random() - 0.5) * a;
  }
  // Animate table serve celebration bursts
  for (const tv of tableViews) {
    if (!tv) continue;
    const bt = (tv.userData.burstT as number) || 0;
    const burst = tv.userData.burst as Mesh | undefined;
    if (!burst) continue;
    if (bt > 0) {
      const next = Math.max(0, bt - dt);
      tv.userData.burstT = next;
      const p = 1 - next / 0.45;
      burst.visible = true;
      burst.scale.setScalar(1 + p * 0.95);
      burst.material.opacity = (1 - p) * 0.85;
    } else if (burst.visible) {
      burst.visible = false;
    }
  }
}
