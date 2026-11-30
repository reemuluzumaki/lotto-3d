import * as THREE from 'three';
import type RAPIER_NS from '@dimforge/rapier3d-compat';
import { ConvexGeometry } from 'three/examples/jsm/geometries/ConvexGeometry.js';
import { TABLE_Q, TABLE_O, toWorld, tableYawQ } from './frame';

type R = typeof RAPIER_NS;
export type Kind = 'wormholes' | 'bumpers' | 'accelerators' | 'vacuums' | 'slides' | 'paddles';
export const KINDS: { id: Kind; label: string; icon: string }[] = [
  { id: 'wormholes', label: 'Wormholes', icon: '🌀' },
  { id: 'bumpers', label: 'Bumpers', icon: '💥' },
  { id: 'slides', label: 'Slides & ramps', icon: '🛝' },
  { id: 'vacuums', label: 'Vacuum tubes', icon: '🌪️' },
  { id: 'accelerators', label: 'Accelerators', icon: '⚡' },
  { id: 'paddles', label: 'Spinning paddles', icon: '🌀' },
];

// ---- layout (table frame units; ball radius 0.5) ----
export const HALF_W = 10;
export const Z_TOP = -18;
export const Z_BOTTOM = 18;
export const Z_END = 20.75;
export const WALL_H = 3.4;
export const CEIL_FROM = -9;
export const BALL_R = 0.5;
export const EXIT_HALF = 0.8;
export const CAPTURE_Z = 19.0;

export interface Bumper { x: number; z: number; r: number; collider: RAPIER_NS.Collider; cap: THREE.Mesh; flash: number }
export interface Portal { x: number; z: number; color: number; disc: THREE.Mesh; ring: THREE.Mesh; flash: number }
export interface Wormhole { a: Portal; b: Portal }
export interface Pad { x: number; z: number; dir: THREE.Vector2; target: number; mesh: THREE.Mesh; tex: THREE.Texture; flash: number }
export interface Ring { center: THREE.Vector3; axis: THREE.Vector3; mesh: THREE.Mesh; flash: number }
export interface Vacuum { x: number; z: number; radius: number; curve: THREE.CatmullRomCurve3; length: number; lastEntry: number; swirl: THREE.Mesh; tube: THREE.Mesh; flash: number }
export interface Paddle { x: number; z: number; speed: number; body: RAPIER_NS.RigidBody; mesh: THREE.Object3D }

export class Course {
  group = new THREE.Group(); // table frame
  bumpers: Bumper[] = [];
  wormholes: Wormhole[] = [];
  pads: Pad[] = [];
  rings: Ring[] = [];
  vacuums: Vacuum[] = [];
  paddles: Paddle[] = [];
  enabled: Record<Kind, boolean> = { wormholes: true, bumpers: true, accelerators: true, vacuums: true, slides: true, paddles: true };
  kindObjects: Record<Kind, THREE.Object3D[]> = { wormholes: [], bumpers: [], accelerators: [], vacuums: [], slides: [], paddles: [] };
  kindColliders: Record<Kind, RAPIER_NS.Collider[]> = { wormholes: [], bumpers: [], accelerators: [], vacuums: [], slides: [], paddles: [] };
  bumperByHandle = new Map<number, Bumper>();
  gate!: { body: RAPIER_NS.RigidBody; mesh: THREE.Mesh; open: number; target: number; light: THREE.Mesh };
  trapdoor!: { body: RAPIER_NS.RigidBody; mesh: THREE.Mesh; open: number; target: number };
  hopper = { cx: -4, cz: -13.2, hx: 4.3, hz: 2.3, floorY: 9.0, top: 15 };
  spiral = { cx: 6, cz: -13.2, rIn: 1.5, rOut: 3.2, yTop: 19, yBot: 7.6, turns: 3, start: new THREE.Vector3(), startDir: new THREE.Vector3(-1, 0, 0) };
  rack: THREE.Vector3[] = [];
  megaRack = new THREE.Vector3();
  private mats: Record<string, THREE.Material> = {};

  constructor(private R: R, private world: RAPIER_NS.World, private scene: THREE.Scene) {
    this.group.quaternion.copy(TABLE_Q);
    this.group.position.copy(TABLE_O);
    scene.add(this.group);
    this.makeMaterials();
    this.buildTable();
    this.buildMechanisms();
    this.buildHopper();
    this.buildSpiral();
    this.buildVacuums();
    this.buildRack();
  }

  // ---------------------------------------------------------------- helpers
  private makeMaterials() {
    this.mats.chrome = new THREE.MeshStandardMaterial({ color: 0xdfe6ee, metalness: 1, roughness: 0.18 });
    this.mats.acrylic = new THREE.MeshPhysicalMaterial({ color: 0x7fd7ff, metalness: 0, roughness: 0.05, transparent: true, opacity: 0.16, depthWrite: false, side: THREE.DoubleSide });
    this.mats.glass = new THREE.MeshPhysicalMaterial({ color: 0xbfefff, metalness: 0, roughness: 0.02, transparent: true, opacity: 0.12, depthWrite: false, side: THREE.DoubleSide, clearcoat: 1 });
    this.mats.dark = new THREE.MeshStandardMaterial({ color: 0x1a2133, metalness: 0.6, roughness: 0.35 });
    this.mats.rail = new THREE.MeshPhysicalMaterial({ color: 0xff8a3d, metalness: 0.3, roughness: 0.25, clearcoat: 1, emissive: 0x401800 });
    this.mats.funnel = new THREE.MeshPhysicalMaterial({ color: 0xff9a4d, metalness: 0.1, roughness: 0.15, transparent: true, opacity: 0.42, emissive: 0x3a1400, clearcoat: 1, depthWrite: false });
    this.mats.wedge = new THREE.MeshPhysicalMaterial({ color: 0x3df5ff, metalness: 0.2, roughness: 0.2, clearcoat: 1, emissive: 0x053a40, transparent: true, opacity: 0.85 });
  }

  private col(desc: RAPIER_NS.ColliderDesc, restitution = 0.35, friction = 0.25) {
    desc.setRestitution(restitution).setFriction(friction);
    return this.world.createCollider(desc);
  }

  /** static box in the table frame */
  private boxL(x: number, y: number, z: number, hx: number, hy: number, hz: number, yaw = 0, mat: THREE.Material | null = null, restitution = 0.35, friction = 0.25) {
    const w = toWorld(x, y, z);
    const q = tableYawQ(yaw);
    const c = this.col(this.R.ColliderDesc.cuboid(hx, hy, hz).setTranslation(w.x, w.y, w.z).setRotation(q), restitution, friction);
    let mesh: THREE.Mesh | null = null;
    if (mat) {
      mesh = new THREE.Mesh(new THREE.BoxGeometry(hx * 2, hy * 2, hz * 2), mat);
      mesh.position.set(x, y, z);
      mesh.rotation.y = yaw;
      mesh.castShadow = mat !== this.mats.acrylic && mat !== this.mats.glass;
      mesh.receiveShadow = true;
      this.group.add(mesh);
    }
    return { c, mesh };
  }

  /** wall segment between two points of the table plane */
  private railL(x1: number, z1: number, x2: number, z2: number, h: number, mat: THREE.Material, thick = 0.25, kind?: Kind) {
    const dx = x2 - x1, dz = z2 - z1;
    const len = Math.hypot(dx, dz);
    const yaw = Math.atan2(-dz, dx);
    const { c, mesh } = this.boxL((x1 + x2) / 2, h / 2, (z1 + z2) / 2, len / 2, h / 2, thick, yaw, mat, 0.4);
    if (kind) { this.kindColliders[kind].push(c); if (mesh) this.kindObjects[kind].push(mesh); }
    return mesh;
  }

  private canvasTex(w: number, h: number, draw: (g: CanvasRenderingContext2D) => void) {
    const cv = document.createElement('canvas');
    cv.width = w; cv.height = h;
    draw(cv.getContext('2d')!);
    const t = new THREE.CanvasTexture(cv);
    t.colorSpace = THREE.SRGBColorSpace;
    t.anisotropy = 8;
    return t;
  }

  // ---------------------------------------------------------------- table
  private buildTable() {
    const len = Z_END - Z_TOP + 0.5;
    const midZ = (Z_END + Z_TOP) / 2;
    // floor: low friction, a little bounce
    this.boxL(0, -0.25, midZ, HALF_W + 0.5, 0.25, len / 2, 0, this.mats.dark, 0.3, 0.12);
    const floorTex = this.canvasTex(1024, 2048, (g) => {
      const grd = g.createLinearGradient(0, 0, 0, 2048);
      grd.addColorStop(0, '#0b1d3a'); grd.addColorStop(0.5, '#0a1430'); grd.addColorStop(1, '#170b2e');
      g.fillStyle = grd; g.fillRect(0, 0, 1024, 2048);
      g.strokeStyle = 'rgba(80,180,255,0.10)'; g.lineWidth = 2;
      for (let x = 0; x <= 1024; x += 51.2) { g.beginPath(); g.moveTo(x, 0); g.lineTo(x, 2048); g.stroke(); }
      for (let y = 0; y <= 2048; y += 51.2) { g.beginPath(); g.moveTo(0, y); g.lineTo(1024, y); g.stroke(); }
      g.save(); g.translate(512, 700); g.rotate(0);
      g.font = 'bold 120px "Arial Black", Arial'; g.textAlign = 'center';
      g.fillStyle = 'rgba(255,255,255,0.07)'; g.fillText('LOTTO 3D', 0, 0);
      g.font = 'bold 44px Arial'; g.fillText('PHYSICS DRAW MACHINE', 0, 70);
      g.restore();
      // chevrons toward the exit
      g.strokeStyle = 'rgba(255,200,80,0.25)'; g.lineWidth = 10;
      for (let i = 0; i < 4; i++) { const y = 1780 + i * 50; g.beginPath(); g.moveTo(420, y); g.lineTo(512, y + 40); g.lineTo(604, y); g.stroke(); }
    });
    const floor = new THREE.Mesh(new THREE.PlaneGeometry(HALF_W * 2, len), new THREE.MeshPhysicalMaterial({ map: floorTex, roughness: 0.32, metalness: 0.1, clearcoat: 0.6, clearcoatRoughness: 0.2 }));
    floor.rotation.x = -Math.PI / 2;
    floor.position.set(0, 0.005, midZ);
    floor.receiveShadow = true;
    this.group.add(floor);

    // side walls (acrylic) + chrome top rails
    for (const s of [-1, 1]) {
      this.boxL(s * (HALF_W + 0.25), WALL_H / 2, midZ, 0.25, WALL_H / 2, len / 2, 0, this.mats.acrylic, 0.45);
      const rail = new THREE.Mesh(new THREE.CylinderGeometry(0.12, 0.12, len, 12), this.mats.chrome);
      rail.rotation.x = Math.PI / 2; rail.position.set(s * (HALF_W + 0.25), WALL_H, midZ); rail.castShadow = true;
      this.group.add(rail);
    }
    // the open loading bay (no ceiling) gets tall walls so bouncing balls stay in
    const bayH = 9, bayLen = CEIL_FROM - Z_TOP + 0.5, bayMid = (CEIL_FROM + Z_TOP - 0.5) / 2;
    this.boxL(0, bayH / 2, Z_TOP - 0.25, HALF_W + 0.5, bayH / 2, 0.25, 0, this.mats.acrylic, 0.4);
    for (const s of [-1, 1]) this.boxL(s * (HALF_W + 0.25), WALL_H + (bayH - WALL_H) / 2, bayMid, 0.25, (bayH - WALL_H) / 2, bayLen / 2, 0, this.mats.acrylic, 0.4);
    this.boxL(0, WALL_H + (bayH - WALL_H) / 2, CEIL_FROM + 0.25, HALF_W + 0.5, (bayH - WALL_H) / 2, 0.25, 0, this.mats.acrylic, 0.4);
    // glass ceiling over the lower part keeps launched balls in the course
    this.boxL(0, WALL_H + 0.1, (CEIL_FROM + Z_END) / 2, HALF_W + 0.5, 0.1, (Z_END - CEIL_FROM) / 2, 0, null, 0.3);
    const ceil = new THREE.Mesh(new THREE.PlaneGeometry(HALF_W * 2, Z_END - CEIL_FROM), new THREE.MeshPhysicalMaterial({ color: 0xcff6ff, transparent: true, opacity: 0.035, roughness: 0, depthWrite: false, side: THREE.DoubleSide }));
    ceil.rotation.x = -Math.PI / 2; ceil.position.set(0, WALL_H + 0.01, (CEIL_FROM + Z_END) / 2);
    this.group.add(ceil);
    const ceilEdge = new THREE.Mesh(new THREE.BoxGeometry(HALF_W * 2 + 0.5, 0.08, 0.12), this.mats.chrome);
    ceilEdge.position.set(0, WALL_H, CEIL_FROM); this.group.add(ceilEdge);

    // V funnel to the exit (tall: up to the ceiling)
    this.railL(-HALF_W, 13, -EXIT_HALF - 0.25, 17.6, WALL_H, this.mats.funnel);
    this.railL(HALF_W, 13, EXIT_HALF + 0.25, 17.6, WALL_H, this.mats.funnel);
    // bottom wall + exit channel
    this.boxL(-(HALF_W + EXIT_HALF) / 2 - 0.25, WALL_H / 2, Z_BOTTOM + 0.25, (HALF_W - EXIT_HALF) / 2, WALL_H / 2, 0.25, 0, null);
    this.boxL((HALF_W + EXIT_HALF) / 2 + 0.25, WALL_H / 2, Z_BOTTOM + 0.25, (HALF_W - EXIT_HALF) / 2, WALL_H / 2, 0.25, 0, null);
    for (const s of [-1, 1]) this.boxL(s * (EXIT_HALF + 0.25), WALL_H / 2, 19.15, 0.25, WALL_H / 2, 1.6, 0, this.mats.acrylic, 0.3);
    this.boxL(0, WALL_H / 2, Z_END, EXIT_HALF + 0.5, WALL_H / 2, 0.25, 0, this.mats.acrylic, 0.2);

    // exit gate (kinematic, drops into the floor to let one ball through)
    const gw = toWorld(0, 0.7, 18.3);
    const gb = this.world.createRigidBody(this.R.RigidBodyDesc.kinematicPositionBased().setTranslation(gw.x, gw.y, gw.z).setRotation(TABLE_Q));
    this.world.createCollider(this.R.ColliderDesc.cuboid(EXIT_HALF + 0.05, 0.7, 0.15).setRestitution(0.2), gb);
    const gm = new THREE.Mesh(new THREE.BoxGeometry((EXIT_HALF + 0.05) * 2, 1.4, 0.3), new THREE.MeshPhysicalMaterial({ color: 0xff3355, emissive: 0x660011, metalness: 0.4, roughness: 0.2, clearcoat: 1 }));
    gm.position.set(0, 0.7, 18.3); gm.castShadow = true;
    this.group.add(gm);
    const light = new THREE.Mesh(new THREE.SphereGeometry(0.22, 16, 12), new THREE.MeshBasicMaterial({ color: 0xff2244 }));
    light.position.set(0, WALL_H + 0.35, 18.3);
    this.group.add(light);
    this.gate = { body: gb, mesh: gm, open: 0, target: 0, light };
    // "EXIT" arch
    const arch = new THREE.Mesh(new THREE.TorusGeometry(1.25, 0.09, 10, 40, Math.PI), new THREE.MeshStandardMaterial({ color: 0xffd54a, emissive: 0xffb300, emissiveIntensity: 2.2 }));
    arch.position.set(0, WALL_H - 1.2, 18.3);
    this.group.add(arch);
  }

  // ---------------------------------------------------------------- mechanisms
  private buildMechanisms() {
    const R = this.R;
    // --- bumpers
    const bumperSpots: [number, number][] = [[-5, -4], [0, -1.5], [5, -4], [0, 5.5], [-6.5, 9.5], [3.2, -12.2]];
    for (const [x, z] of bumperSpots) {
      const r = 0.75;
      const w = toWorld(x, 0.55, z);
      const c = this.col(R.ColliderDesc.cylinder(0.55, r).setTranslation(w.x, w.y, w.z).setRotation(TABLE_Q).setActiveEvents(R.ActiveEvents.COLLISION_EVENTS), 0.95, 0.05);
      c.setRestitutionCombineRule(R.CoefficientCombineRule.Max);
      const g = new THREE.Group();
      g.position.set(x, 0, z);
      const base = new THREE.Mesh(new THREE.CylinderGeometry(r, r * 1.05, 0.9, 32), this.mats.chrome);
      base.position.y = 0.45; base.castShadow = true;
      const cap = new THREE.Mesh(new THREE.CylinderGeometry(r * 0.92, r * 0.92, 0.25, 32), new THREE.MeshStandardMaterial({ color: 0xff2d95, emissive: 0xff2d95, emissiveIntensity: 0.4, roughness: 0.3 }));
      cap.position.y = 1.0;
      const skirt = new THREE.Mesh(new THREE.TorusGeometry(r * 1.02, 0.08, 10, 32), new THREE.MeshStandardMaterial({ color: 0xffffff, emissive: 0x66ccff, emissiveIntensity: 1.6 }));
      skirt.rotation.x = Math.PI / 2; skirt.position.y = 0.3;
      g.add(base, cap, skirt);
      this.group.add(g);
      const b: Bumper = { x, z, r, collider: c, cap, flash: 0 };
      this.bumpers.push(b);
      this.bumperByHandle.set(c.handle, b);
      this.kindObjects.bumpers.push(g);
      this.kindColliders.bumpers.push(c);
    }

    // --- wormholes (paired portals; velocity preserved)
    const swirlTex = (hue: number) => this.canvasTex(256, 256, (g) => {
      const cx = 128;
      const grd = g.createRadialGradient(cx, cx, 0, cx, cx, 128);
      grd.addColorStop(0, `hsla(${hue},100%,90%,1)`); grd.addColorStop(0.35, `hsla(${hue},100%,55%,0.9)`); grd.addColorStop(1, `hsla(${hue},100%,30%,0)`);
      g.fillStyle = grd; g.fillRect(0, 0, 256, 256);
      g.strokeStyle = 'rgba(255,255,255,0.75)'; g.lineWidth = 6;
      for (let arm = 0; arm < 4; arm++) {
        g.beginPath();
        for (let t = 0; t < 1; t += 0.01) {
          const a = arm * Math.PI / 2 + t * 5.5; const rr = 8 + t * 116;
          const px = cx + Math.cos(a) * rr, py = cx + Math.sin(a) * rr;
          if (t === 0) g.moveTo(px, py); else g.lineTo(px, py);
        }
        g.stroke();
      }
    });
    const pairs: [number, number, number, number, number, number][] = [
      [-8, 0.5, 7, 11, 0xb04dff, 275],
      [8, 0.5, -3, -12.5, 0x00e5ff, 188],
    ];
    for (const [ax, az, bx, bz, color, hue] of pairs) {
      const tex = swirlTex(hue);
      const mk = (x: number, z: number): Portal => {
        const disc = new THREE.Mesh(new THREE.CircleGeometry(1.15, 48), new THREE.MeshBasicMaterial({ map: tex, transparent: true, blending: THREE.AdditiveBlending, depthWrite: false }));
        disc.rotation.x = -Math.PI / 2; disc.position.set(x, 0.03, z);
        const ring = new THREE.Mesh(new THREE.TorusGeometry(1.15, 0.09, 12, 48), new THREE.MeshStandardMaterial({ color, emissive: color, emissiveIntensity: 2.6 }));
        ring.rotation.x = -Math.PI / 2; ring.position.set(x, 0.08, z);
        this.group.add(disc, ring);
        this.kindObjects.wormholes.push(disc, ring);
        return { x, z, color, disc, ring, flash: 0 };
      };
      this.wormholes.push({ a: mk(ax, az), b: mk(bx, bz) });
    }

    // --- accelerator pads (boost along an arrow) + a boost ring
    const arrowTex = () => {
      const t = this.canvasTex(128, 256, (g) => {
        g.fillStyle = 'rgba(0,0,0,0)'; g.clearRect(0, 0, 128, 256);
        for (let i = 0; i < 2; i++) {
          const y = i * 128;
          g.fillStyle = 'rgba(120,255,120,0.95)';
          g.beginPath(); g.moveTo(64, y + 14); g.lineTo(118, y + 70); g.lineTo(90, y + 70); g.lineTo(90, y + 116); g.lineTo(38, y + 116); g.lineTo(38, y + 70); g.lineTo(10, y + 70); g.closePath(); g.fill();
        }
      });
      t.wrapS = t.wrapT = THREE.RepeatWrapping;
      t.repeat.set(1, 1.5);
      return t;
    };
    const padSpots: [number, number, number, number, number][] = [[0, 9.2, 0, -1, 12], [-7.3, 6.5, 1, -0.45, 10], [7.3, 6.5, -1, -0.45, 10]];
    for (const [x, z, dx, dz, target] of padSpots) {
      const dir = new THREE.Vector2(dx, dz).normalize();
      const tex = arrowTex();
      const mesh = new THREE.Mesh(new THREE.PlaneGeometry(1.4, 2.4), new THREE.MeshBasicMaterial({ map: tex, transparent: true, color: 0x9dff9d, depthWrite: false, blending: THREE.AdditiveBlending }));
      mesh.rotation.x = -Math.PI / 2;
      mesh.rotation.z = Math.atan2(-dir.x, -dir.y); // plane's +v maps to -z
      mesh.position.set(x, 0.02, z);
      const frame = new THREE.Mesh(new THREE.RingGeometry(1.25, 1.42, 4, 1), new THREE.MeshStandardMaterial({ color: 0x39ff6a, emissive: 0x39ff6a, emissiveIntensity: 2.2, side: THREE.DoubleSide }));
      frame.rotation.x = -Math.PI / 2; frame.rotation.z = Math.PI / 4 + Math.atan2(-dir.x, -dir.y); frame.position.set(x, 0.015, z);
      this.group.add(mesh, frame);
      this.kindObjects.accelerators.push(mesh, frame);
      this.pads.push({ x, z, dir, target, mesh, tex, flash: 0 });
    }
    {
      const center = new THREE.Vector3(3.5, 1.0, -7.5);
      const axis = new THREE.Vector3(-1, 0, 0.35).normalize();
      const mesh = new THREE.Mesh(new THREE.TorusGeometry(1.0, 0.13, 14, 40), new THREE.MeshStandardMaterial({ color: 0xffe14a, emissive: 0xffb300, emissiveIntensity: 2.4, metalness: 0.4, roughness: 0.3 }));
      mesh.position.copy(center);
      mesh.lookAt(center.clone().add(axis));
      this.group.add(mesh);
      this.kindObjects.accelerators.push(mesh);
      this.rings.push({ center, axis, mesh, flash: 0 });
    }

    // --- slides: deflector rails and jump ramps
    this.railL(-HALF_W, -9.2, -6.6, -6.9, 1.1, this.mats.rail, 0.2, 'slides');
    this.railL(HALF_W, -9.2, 6.6, -6.9, 1.1, this.mats.rail, 0.2, 'slides');
    // splitter "tent" (apex uphill) so nothing can pocket against it
    this.railL(0, 12.3, -1.8, 13.5, 1.0, this.mats.rail, 0.18, 'slides');
    this.railL(0, 12.3, 1.8, 13.5, 1.0, this.mats.rail, 0.18, 'slides');
    for (const [x, z] of [[-4, 11.4], [4, 11.4], [-1.5, -5.5]] as [number, number][]) {
      const w = 1.0, l = 1.3, h = 0.75;
      const pts = [[-w, 0, -l], [w, 0, -l], [-w, 0, l], [w, 0, l], [-w, h, l], [w, h, l]].map(([a, b, c]) => new THREE.Vector3(a, b, c));
      const flat = new Float32Array(pts.flatMap((p) => [p.x, p.y, p.z]));
      const wpos = toWorld(x, 0, z);
      const desc = this.R.ColliderDesc.convexHull(flat)!;
      const c = this.col(desc.setTranslation(wpos.x, wpos.y, wpos.z).setRotation(TABLE_Q), 0.2, 0.05);
      const mesh = new THREE.Mesh(new ConvexGeometry(pts), this.mats.wedge);
      mesh.position.set(x, 0, z); mesh.castShadow = true; mesh.receiveShadow = true;
      this.group.add(mesh);
      this.kindObjects.slides.push(mesh);
      this.kindColliders.slides.push(c);
    }

    // --- spinning paddles + the funnel mixer
    const mkPaddle = (x: number, z: number, half: number, speed: number, cross: boolean) => {
      const w = toWorld(x, 0.45, z);
      const body = this.world.createRigidBody(R.RigidBodyDesc.kinematicPositionBased().setTranslation(w.x, w.y, w.z).setRotation(TABLE_Q));
      const g = new THREE.Group();
      g.position.set(x, 0.45, z);
      const mat = new THREE.MeshPhysicalMaterial({ color: 0x7c4dff, emissive: 0x2a0a80, metalness: 0.5, roughness: 0.25, clearcoat: 1 });
      const arms = cross ? [0, Math.PI / 2] : [0];
      for (const a of arms) {
        const cd = R.ColliderDesc.cuboid(half, 0.38, 0.14).setRestitution(0.5).setFriction(0.1);
        cd.setRotation(new THREE.Quaternion().setFromAxisAngle(new THREE.Vector3(0, 1, 0), a));
        const c = this.world.createCollider(cd, body);
        this.kindColliders.paddles.push(c);
        const m = new THREE.Mesh(new THREE.BoxGeometry(half * 2, 0.76, 0.28), mat);
        m.rotation.y = a; m.castShadow = true;
        g.add(m);
      }
      const hub = new THREE.Mesh(new THREE.CylinderGeometry(0.28, 0.28, 0.9, 20), this.mats.chrome);
      g.add(hub);
      this.group.add(g);
      this.kindObjects.paddles.push(g);
      this.paddles.push({ x, z, speed, body, mesh: g });
    };
    mkPaddle(-5, 3.5, 1.7, 2.3, false);
    mkPaddle(5, 3.5, 1.7, -2.3, false);
    mkPaddle(0, 15.5, 1.45, 0.9, true);
  }

  // ---------------------------------------------------------------- hopper (world aligned)
  private buildHopper() {
    const h = this.hopper;
    const R = this.R;
    const wallH = (h.top - h.floorY) / 2;
    const yMid = h.floorY + wallH;
    const add = (x: number, y: number, z: number, hx: number, hy: number, hz: number) =>
      this.world.createCollider(R.ColliderDesc.cuboid(hx, hy, hz).setTranslation(x, y, z).setRestitution(0.4).setFriction(0.2));
    add(h.cx - h.hx - 0.15, yMid, h.cz, 0.15, wallH, h.hz + 0.3);
    add(h.cx + h.hx + 0.15, yMid, h.cz, 0.15, wallH, h.hz + 0.3);
    add(h.cx, yMid, h.cz - h.hz - 0.15, h.hx + 0.3, wallH, 0.15);
    add(h.cx, yMid, h.cz + h.hz + 0.15, h.hx + 0.3, wallH, 0.15);
    add(h.cx, h.top + 0.15, h.cz, h.hx + 0.3, 0.15, h.hz + 0.3); // lid
    const glass = new THREE.Mesh(new THREE.BoxGeometry(h.hx * 2, wallH * 2, h.hz * 2), this.mats.glass);
    glass.position.set(h.cx, yMid, h.cz);
    this.scene.add(glass);
    const edges = new THREE.LineSegments(new THREE.EdgesGeometry(new THREE.BoxGeometry(h.hx * 2, wallH * 2, h.hz * 2)), new THREE.LineBasicMaterial({ color: 0x9fe8ff, transparent: true, opacity: 0.55 }));
    edges.position.copy(glass.position);
    this.scene.add(edges);
    // legs
    for (const sx of [-1, 1]) for (const sz of [-1, 1]) {
      const leg = new THREE.Mesh(new THREE.CylinderGeometry(0.1, 0.1, 6, 8), this.mats.chrome);
      leg.position.set(h.cx + sx * h.hx, h.floorY - 3, h.cz + sz * h.hz);
      this.scene.add(leg);
    }
    const body = this.world.createRigidBody(R.RigidBodyDesc.kinematicPositionBased().setTranslation(h.cx, h.floorY - 0.2, h.cz));
    this.world.createCollider(R.ColliderDesc.cuboid(h.hx + 0.1, 0.2, h.hz + 0.1).setRestitution(0.3).setFriction(0.3), body);
    const mesh = new THREE.Mesh(new THREE.BoxGeometry(h.hx * 2 + 0.2, 0.4, h.hz * 2 + 0.2), new THREE.MeshPhysicalMaterial({ color: 0x2b3550, metalness: 0.8, roughness: 0.3, clearcoat: 1 }));
    mesh.position.set(h.cx, h.floorY - 0.2, h.cz); mesh.castShadow = true; mesh.receiveShadow = true;
    this.scene.add(mesh);
    this.trapdoor = { body, mesh, open: 0, target: 0 };
    // label
    const lab = new THREE.Mesh(new THREE.PlaneGeometry(5, 0.9), new THREE.MeshBasicMaterial({ transparent: true, map: this.canvasTex(512, 92, (g) => { g.font = 'bold 54px Arial'; g.fillStyle = '#9fe8ff'; g.textAlign = 'center'; g.fillText('MIXING HOPPER', 256, 64); }) }));
    lab.position.set(h.cx, h.top + 0.7, h.cz + h.hz);
    this.scene.add(lab);
  }

  // ---------------------------------------------------------------- spiral chute (world aligned)
  private buildSpiral() {
    const s = this.spiral;
    const seg = 420;
    const phiEnd = Math.PI / 2 + Math.PI * 2 * 3;
    const phiStart = phiEnd - Math.PI * 2 * s.turns;
    const pos: number[] = [];
    const idx: number[] = [];
    const wallH = 1.0;
    for (let i = 0; i <= seg; i++) {
      const t = i / seg;
      const phi = phiStart + (phiEnd - phiStart) * t;
      const y = s.yTop - (s.yTop - s.yBot) * t;
      const c = Math.cos(phi), sn = Math.sin(phi);
      // inner floor, outer floor (slightly banked), outer wall top
      pos.push(s.cx + c * s.rIn, y, s.cz + sn * s.rIn);
      pos.push(s.cx + c * s.rOut, y + 0.12, s.cz + sn * s.rOut);
      pos.push(s.cx + c * s.rOut, y + wallH, s.cz + sn * s.rOut);
      if (i < seg) {
        const a = i * 3, b = (i + 1) * 3;
        idx.push(a, b, a + 1, a + 1, b, b + 1); // floor
        idx.push(a + 1, b + 1, a + 2, a + 2, b + 1, b + 2); // wall
      }
    }
    const verts = new Float32Array(pos);
    const inds = new Uint32Array(idx);
    this.world.createCollider(this.R.ColliderDesc.trimesh(verts, inds).setRestitution(0.2).setFriction(0.15));
    const geo = new THREE.BufferGeometry();
    geo.setAttribute('position', new THREE.BufferAttribute(verts, 3));
    geo.setIndex(new THREE.BufferAttribute(inds, 1));
    geo.computeVertexNormals();
    const mesh = new THREE.Mesh(geo, new THREE.MeshPhysicalMaterial({ color: 0x35e0ff, metalness: 0.3, roughness: 0.2, clearcoat: 1, side: THREE.DoubleSide, transparent: true, opacity: 0.8 }));
    mesh.castShadow = true; mesh.receiveShadow = true;
    this.scene.add(mesh);
    // centre column
    const colH = s.yTop - s.yBot + 2.5;
    const cy = s.yBot - 0.5 + colH / 2;
    this.world.createCollider(this.R.ColliderDesc.cylinder(colH / 2, s.rIn).setTranslation(s.cx, cy, s.cz).setRestitution(0.2).setFriction(0.1));
    const col = new THREE.Mesh(new THREE.CylinderGeometry(s.rIn, s.rIn, colH, 32), this.mats.chrome);
    col.position.set(s.cx, cy, s.cz); col.castShadow = true;
    this.scene.add(col);
    const capTop = new THREE.Mesh(new THREE.SphereGeometry(s.rIn, 24, 12, 0, Math.PI * 2, 0, Math.PI / 2), new THREE.MeshStandardMaterial({ color: 0x35e0ff, emissive: 0x0a6a80, metalness: 0.5, roughness: 0.2 }));
    capTop.position.set(s.cx, cy + colH / 2, s.cz);
    this.scene.add(capTop);
    const rMid = (s.rIn + s.rOut) / 2;
    s.start.set(s.cx + Math.cos(phiStart) * rMid, s.yTop + 0.75, s.cz + Math.sin(phiStart) * rMid);
    s.startDir.set(-Math.sin(phiStart), 0, Math.cos(phiStart)).normalize();
  }

  // ---------------------------------------------------------------- vacuums + lift tubes
  private buildVacuums() {
    const s = this.spiral;
    const swirlTex = this.canvasTex(256, 256, (g) => {
      const grd = g.createRadialGradient(128, 128, 20, 128, 128, 128);
      grd.addColorStop(0, 'rgba(120,255,255,0.0)'); grd.addColorStop(0.3, 'rgba(120,255,255,0.55)'); grd.addColorStop(1, 'rgba(0,120,255,0)');
      g.fillStyle = grd; g.fillRect(0, 0, 256, 256);
      g.strokeStyle = 'rgba(220,255,255,0.7)'; g.lineWidth = 4;
      for (let k = 0; k < 6; k++) {
        g.beginPath();
        for (let t = 0; t <= 1; t += 0.02) {
          const a = k * Math.PI / 3 - t * 3; const r = 128 - t * 100;
          const x = 128 + Math.cos(a) * r, y = 128 + Math.sin(a) * r;
          if (t === 0) g.moveTo(x, y); else g.lineTo(x, y);
        }
        g.stroke();
      }
    });
    for (const side of [-1, 1]) {
      const x = side * 6, z = 14.2;
      const mouth = toWorld(x, 0.55, z);
      const top = toWorld(x, WALL_H + 0.6, z);
      const pts = [
        mouth,
        toWorld(x, 1.8, z),
        toWorld(x, WALL_H + 0.9, z),
        toWorld(side * 9.2, WALL_H + 1.5, z - 0.6),
        toWorld(side * 12.4, WALL_H + 1.2, z - 3),
        toWorld(side * 12.6, 4.6, 0),
        toWorld(side * 12.4, 6.5, -9),
        ...(side < 0
          ? [new THREE.Vector3(-8, 17.5, -8), new THREE.Vector3(1, 21.2, -8.6)]
          : [new THREE.Vector3(12, 16, -9.5)]),
        new THREE.Vector3(10.4, 21.0, s.start.z - 1.0),
        new THREE.Vector3(s.start.x + 1.6, s.start.y + 0.55, s.start.z),
        s.start.clone(),
      ];
      const curve = new THREE.CatmullRomCurve3(pts, false, 'centripetal');
      const tube = new THREE.Mesh(new THREE.TubeGeometry(curve, 260, 0.62, 14, false), new THREE.MeshPhysicalMaterial({ color: 0x9fe8ff, transparent: true, opacity: 0.11, roughness: 0.02, metalness: 0, emissive: 0x0b5560, emissiveIntensity: 0.25, depthWrite: false, side: THREE.DoubleSide }));
      this.scene.add(tube);
      // hood over the suction mouth
      const hood = new THREE.Mesh(new THREE.CylinderGeometry(0.66, 1.1, 1.6, 24, 1, true), new THREE.MeshPhysicalMaterial({ color: 0x9fe8ff, transparent: true, opacity: 0.3, roughness: 0.05, side: THREE.DoubleSide, depthWrite: false }));
      hood.position.set(x, 2.15, z);
      const band = new THREE.Mesh(new THREE.TorusGeometry(1.1, 0.07, 10, 32), new THREE.MeshStandardMaterial({ color: 0x00e5ff, emissive: 0x00e5ff, emissiveIntensity: 2.4 }));
      band.rotation.x = Math.PI / 2; band.position.set(x, 1.35, z);
      const swirl = new THREE.Mesh(new THREE.CircleGeometry(1.95, 48), new THREE.MeshBasicMaterial({ map: swirlTex, transparent: true, depthWrite: false, blending: THREE.AdditiveBlending }));
      swirl.rotation.x = -Math.PI / 2; swirl.position.set(x, 0.025, z);
      this.group.add(hood, band, swirl);
      this.kindObjects.vacuums.push(hood, band, swirl);
      this.vacuums.push({ x, z, radius: 1.9, curve, length: curve.getLength(), lastEntry: -9, swirl, tube, flash: 0 });
    }
  }

  // ---------------------------------------------------------------- results rack
  private buildRack() {
    // winners' rail floating above the exit gate: drawn balls fly up into these cups
    const y = WALL_H + 1.35, z = 19.6;
    const g = new THREE.Group();
    const bar = new THREE.Mesh(new THREE.BoxGeometry(11.6, 0.18, 1.3), new THREE.MeshPhysicalMaterial({ color: 0x141a2c, metalness: 0.7, roughness: 0.25, clearcoat: 1 }));
    bar.position.set(0, y - 0.09, z); bar.castShadow = true; bar.receiveShadow = true;
    const trim = new THREE.Mesh(new THREE.BoxGeometry(11.6, 0.06, 0.06), new THREE.MeshStandardMaterial({ color: 0xffd54a, emissive: 0xffb300, emissiveIntensity: 2.5 }));
    trim.position.set(0, y, z + 0.66);
    g.add(bar, trim);
    for (const sx of [-5.4, 5.4]) {
      const post = new THREE.Mesh(new THREE.CylinderGeometry(0.08, 0.08, 1.4, 10), this.mats.chrome);
      post.position.set(sx, WALL_H + 0.6, z); g.add(post);
    }
    for (let i = 0; i < 6; i++) {
      const x = -4.6 + i * 1.3;
      this.rack.push(toWorld(x, y + BALL_R, z));
      const cup = new THREE.Mesh(new THREE.TorusGeometry(0.42, 0.06, 8, 24), this.mats.chrome);
      cup.rotation.x = Math.PI / 2; cup.position.set(x, y + 0.03, z);
      g.add(cup);
    }
    this.megaRack.copy(toWorld(4.6, y + BALL_R, z));
    const gcup = new THREE.Mesh(new THREE.TorusGeometry(0.45, 0.07, 8, 24), new THREE.MeshStandardMaterial({ color: 0xffd54a, emissive: 0xb38600, metalness: 1, roughness: 0.2 }));
    gcup.rotation.x = Math.PI / 2; gcup.position.set(4.6, y + 0.03, z);
    g.add(gcup);
    this.group.add(g);
  }

  // ---------------------------------------------------------------- runtime
  setKind(kind: Kind, on: boolean) {
    this.enabled[kind] = on;
    for (const o of this.kindObjects[kind]) o.visible = on;
    for (const c of this.kindColliders[kind]) c.setEnabled(on);
  }

  private _q = new THREE.Quaternion();
  private _v = new THREE.Vector3();
  /** advance kinematic parts by one physics step */
  stepKinematics(t: number, dt: number) {
    for (const p of this.paddles) {
      const a = p.speed * t;
      p.body.setNextKinematicRotation(tableYawQ(a, this._q));
      p.mesh.rotation.y = a;
    }
    const g = this.gate;
    g.open += Math.sign(g.target - g.open) * Math.min(Math.abs(g.target - g.open), dt * 7);
    const gy = 0.7 - g.open * 1.75;
    const gw = toWorld(0, gy, 18.3, this._v);
    g.body.setNextKinematicTranslation(gw);
    g.mesh.position.y = gy;
    const td = this.trapdoor;
    td.open += Math.sign(td.target - td.open) * Math.min(Math.abs(td.target - td.open), dt * 2.2);
    const tx = this.hopper.cx - td.open * 10;
    td.body.setNextKinematicTranslation({ x: tx, y: this.hopper.floorY - 0.2, z: this.hopper.cz });
    td.mesh.position.x = tx;
  }

  /** per-frame visual animation */
  animate(time: number, dt: number) {
    for (const w of this.wormholes) {
      for (const [p, s] of [[w.a, 1], [w.b, -1]] as [Portal, number][]) {
        p.disc.rotation.z += dt * 3 * s;
        p.flash = Math.max(0, p.flash - dt * 3);
        const k = 1 + 0.08 * Math.sin(time * 4) + p.flash * 0.35;
        p.disc.scale.setScalar(k);
        (p.ring.material as THREE.MeshStandardMaterial).emissiveIntensity = 2.4 + p.flash * 4;
      }
    }
    for (const b of this.bumpers) {
      b.flash = Math.max(0, b.flash - dt * 5);
      const m = b.cap.material as THREE.MeshStandardMaterial;
      m.emissiveIntensity = 0.4 + b.flash * 5;
      b.cap.scale.setScalar(1 + b.flash * 0.15);
    }
    for (const p of this.pads) {
      p.tex.offset.y -= dt * 1.6;
      p.flash = Math.max(0, p.flash - dt * 4);
      (p.mesh.material as THREE.MeshBasicMaterial).color.setScalar(0.6 + p.flash * 1.4).multiply(new THREE.Color(0.6, 1, 0.6));
    }
    for (const r of this.rings) {
      r.flash = Math.max(0, r.flash - dt * 4);
      (r.mesh.material as THREE.MeshStandardMaterial).emissiveIntensity = 2.2 + r.flash * 5;
      r.mesh.rotateZ(dt * 1.5);
    }
    for (const v of this.vacuums) {
      v.swirl.rotation.z += dt * 4;
      v.flash = Math.max(0, v.flash - dt * 2);
      (v.tube.material as THREE.MeshPhysicalMaterial).emissiveIntensity = 0.25 + v.flash * 2.2;
    }
    const lm = this.gate.light.material as THREE.MeshBasicMaterial;
    lm.color.set(this.gate.open > 0.5 ? 0x33ff77 : 0xff2244);
  }
}
