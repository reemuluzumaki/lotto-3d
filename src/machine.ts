import * as THREE from 'three';
import type RAPIER_NS from '@dimforge/rapier3d-compat';
import { Course, BALL_R, CAPTURE_Z, HALF_W } from './course';
import { toLocal, dirToLocal, dirToWorld, toWorld } from './frame';
import { makeAtlas, makeBallMaterial } from './ballTextures';
import { cryptoSeed, cryptoInt, sfc32FromHex, shuffle, type Rand } from './rng';
import type { Sfx } from './audio';

type R = typeof RAPIER_NS;
export type GameId = 'lottotexas' | 'megamillions';
export interface GameDef { id: GameId; name: string; white: number; pick: number; gold: number; goldPick: number }
export const GAMES: Record<GameId, GameDef> = {
  lottotexas: { id: 'lottotexas', name: 'Lotto Texas', white: 54, pick: 6, gold: 0, goldPick: 0 },
  megamillions: { id: 'megamillions', name: 'Mega Millions', white: 70, pick: 5, gold: 24, goldPick: 1 },
};
export type Phase = 'idle' | 'mixing' | 'drawing' | 'switching' | 'done';
type Mode = 'hopper' | 'play' | 'tube' | 'captured' | 'gone';

interface Ball {
  num: number;
  gold: boolean;
  inst: number;
  body: RAPIER_NS.RigidBody;
  collider: RAPIER_NS.Collider;
  mode: Mode;
  worm: number; pad: number; ring: number;
  refPos: THREE.Vector3; refT: number; nudges: number;
  tube: { vac: number; s: number } | null;
  anim: { from: THREE.Vector3; to: THREE.Vector3; t: number; q0: THREE.Quaternion } | null;
}

export interface MachineEvents {
  onPhase(p: Phase, label: string): void;
  onCapture(num: number, gold: boolean, order: number): void;
  onDone(white: number[], gold: number | null, seed: string): void;
  onLog(msg: string): void;
}

export const STEP = 1 / 120;
const GRAV = 14;
const WARMUP = 4;     // seconds of free mixing on the course before the gate starts cycling
const GATE_EVERY = 1.0; // seconds between gate openings
const GATE_OPEN = 1.8;  // max seconds the gate stays open
const FACE_Q = new THREE.Quaternion().setFromEuler(new THREE.Euler(-0.45, 0, 0));
const STALL = 20;       // seconds with no capture before the fallback kicks in

export class Machine {
  world: RAPIER_NS.World;
  eq: RAPIER_NS.EventQueue;
  course: Course;
  whites: Ball[] = [];
  golds: Ball[] = [];
  whiteMesh: THREE.InstancedMesh;
  goldMesh: THREE.InstancedMesh;
  game: GameDef = GAMES.lottotexas;
  phase: Phase = 'idle';
  t = 0;
  phaseT = 0;
  seed = '';
  rand: Rand = Math.random;
  drawn: number[] = [];
  mega: number | null = null;
  activeSet: 'white' | 'gold' = 'white';
  releaseT = 0;
  lastCaptureT = 0;
  gateOpenedAt = 0;
  lastGateClose = 0;
  stats = { wormholes: 0, bumpers: 0, boosts: 0, lifts: 0, nudges: 0, respawns: 0, fallbacks: 0 };
  private byCollider = new Map<number, Ball>();
  private _v = new THREE.Vector3();
  private _l = new THREE.Vector3();
  private _lv = new THREE.Vector3();
  private _m = new THREE.Matrix4();
  private _q = new THREE.Quaternion();
  private _s = new THREE.Vector3(1, 1, 1);
  private _zero = new THREE.Vector3(0, 0, 0);

  constructor(private R: R, scene: THREE.Scene, private sfx: Sfx, private ev: MachineEvents) {
    this.world = new R.World({ x: 0, y: -GRAV, z: 0 });
    this.world.timestep = STEP;
    this.eq = new R.EventQueue(true);
    this.course = new Course(R, this.world, scene);
    const geo = new THREE.SphereGeometry(BALL_R, 36, 24);
    const mk = (count: number, kind: 'white' | 'gold') => {
      const atlas = makeAtlas(count, kind);
      const g = geo.clone();
      const tiles = new Float32Array(count * 2);
      tiles.set(atlas.offsets);
      g.setAttribute('aTile', new THREE.InstancedBufferAttribute(tiles, 2));
      const mesh = new THREE.InstancedMesh(g, makeBallMaterial(atlas, kind), count);
      mesh.castShadow = true;
      mesh.receiveShadow = true;
      mesh.frustumCulled = false;
      mesh.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
      scene.add(mesh);
      return mesh;
    };
    this.whiteMesh = mk(70, 'white');
    this.goldMesh = mk(24, 'gold');
    for (let i = 0; i < 70; i++) this.whites.push(this.makeBall(i + 1, false, i));
    for (let i = 0; i < 24; i++) this.golds.push(this.makeBall(i + 1, true, i));
  }

  private makeBall(num: number, gold: boolean, inst: number): Ball {
    const R = this.R;
    const body = this.world.createRigidBody(
      R.RigidBodyDesc.dynamic().setTranslation(0, -100 - inst * 2 - (gold ? 200 : 0), 0).setCcdEnabled(true).setCanSleep(false).setLinearDamping(0.04).setAngularDamping(0.15),
    );
    const collider = this.world.createCollider(R.ColliderDesc.ball(BALL_R).setDensity(1.2).setRestitution(0.5).setFriction(0.25), body);
    const b: Ball = { num, gold, inst, body, collider, mode: 'gone', worm: 0, pad: 0, ring: 0, refPos: new THREE.Vector3(), refT: 0, nudges: 0, tube: null, anim: null };
    this.byCollider.set(collider.handle, b);
    this.setMode(b, 'gone');
    return b;
  }

  private setMode(b: Ball, mode: Mode) {
    const R = this.R;
    const dyn = mode === 'hopper' || mode === 'play';
    b.body.setBodyType(dyn ? R.RigidBodyType.Dynamic : R.RigidBodyType.KinematicPositionBased, true);
    b.collider.setEnabled(dyn);
    if (mode === 'gone') {
      b.body.setTranslation({ x: 0, y: -100 - b.inst * 2 - (b.gold ? 200 : 0), z: 0 }, false);
      b.body.setLinvel(this._zero, false);
      b.body.setAngvel(this._zero, false);
    }
    b.mode = mode;
    b.tube = null;
    if (mode !== 'captured') b.anim = null;
  }

  get balls() { return this.activeSet === 'white' ? this.whites.slice(0, this.game.white) : this.golds; }

  private setPhase(p: Phase, label: string) {
    this.phase = p;
    this.phaseT = 0;
    this.ev.onPhase(p, label);
  }

  // ------------------------------------------------------------------ public API
  setGame(id: GameId) {
    this.game = GAMES[id];
    this.reset();
  }

  /** clear everything and show the current game's white balls resting in the hopper */
  reset() {
    for (const b of [...this.whites, ...this.golds]) this.setMode(b, 'gone');
    this.drawn = [];
    this.mega = null;
    this.activeSet = 'white';
    this.course.trapdoor.target = 0;
    this.course.trapdoor.open = 0;
    this.course.gate.target = 0;
    this.seed = '';
    this.fillHopper(this.whites.slice(0, this.game.white), sfc32FromHex(cryptoSeed()), false);
    this.setPhase('idle', 'Ready: press Draw');
  }

  draw() {
    this.reset();
    this.seed = cryptoSeed();
    this.rand = sfc32FromHex(this.seed);
    this.stats = { wormholes: 0, bumpers: 0, boosts: 0, lifts: 0, nudges: 0, respawns: 0, fallbacks: 0 };
    this.fillHopper(this.whites.slice(0, this.game.white), this.rand, true);
    this.setPhase('mixing', `Mixing ${this.game.white} balls…`);
    this.ev.onLog(`New draw · seed ${this.seed.slice(0, 8)}… · ${this.game.name}`);
  }

  private fillHopper(set: Ball[], rand: Rand, energetic: boolean) {
    const h = this.course.hopper;
    const spots: THREE.Vector3[] = [];
    const nx = 8, nz = 4;
    for (let layer = 0; spots.length < set.length + 8; layer++) {
      for (let ix = 0; ix < nx; ix++) for (let iz = 0; iz < nz; iz++) {
        spots.push(new THREE.Vector3(
          h.cx - h.hx + 0.6 + ix * ((h.hx * 2 - 1.2) / (nx - 1)) + (layer % 2) * 0.25,
          h.floorY + 0.62 + layer * 1.08,
          h.cz - h.hz + 0.6 + iz * ((h.hz * 2 - 1.2) / (nz - 1)),
        ));
      }
    }
    const order = shuffle(set.slice(), rand);
    order.forEach((b, i) => {
      this.setMode(b, 'hopper');
      const p = spots[i];
      b.body.setTranslation({ x: p.x + (rand() - 0.5) * 0.08, y: p.y, z: p.z + (rand() - 0.5) * 0.08 }, true);
      const e = new THREE.Euler(rand() * 6.283, rand() * 6.283, rand() * 6.283);
      b.body.setRotation(this._q.setFromEuler(e), true);
      const s = energetic ? 2 : 0.2;
      b.body.setLinvel({ x: (rand() - 0.5) * s, y: rand() * s, z: (rand() - 0.5) * s }, true);
      b.body.setAngvel({ x: (rand() - 0.5) * 6, y: (rand() - 0.5) * 6, z: (rand() - 0.5) * 6 }, true);
      b.worm = b.pad = b.ring = 0;
      b.refPos.copy(p);
      b.refT = this.t;
      b.nudges = 0;
    });
  }

  private release() {
    this.course.trapdoor.target = 1;
    for (const b of this.balls) if (b.mode === 'hopper') { b.mode = 'play'; b.refT = this.t; }
    this.releaseT = this.t;
    this.lastCaptureT = this.t;
    this.lastGateClose = this.t;
    this.sfx.release();
    const need = this.activeSet === 'white' ? this.game.pick : this.game.goldPick;
    this.setPhase('drawing', this.activeSet === 'white' ? `Drawing ${need} of ${this.game.white}…` : 'Drawing the Mega Ball…');
  }

  // ------------------------------------------------------------------ simulation step
  step() {
    const h = STEP;
    this.t += h;
    this.phaseT += h;
    const c = this.course;
    c.stepKinematics(this.t, h);
    const rand = this.rand;

    if (this.phase === 'mixing') {
      // air-jet popcorn mixing in the hopper
      const floorY = c.hopper.floorY;
      for (const b of this.balls) {
        if (b.mode !== 'hopper' || rand() > 0.03) continue;
        const p = b.body.translation();
        const v = b.body.linvel();
        if (p.y > floorY + 2.2 || v.y > 1) continue; // jets only lift balls that are low and not already rising
        const m = b.body.mass();
        b.body.applyImpulse({ x: (rand() - 0.5) * 2.2 * m, y: (3.5 + rand() * 3) * m, z: (rand() - 0.5) * 2.2 * m }, true);
      }
      if (this.phaseT > 2.2) this.release();
    } else if (this.phase === 'switching') {
      if (this.phaseT > 0.9 && this.activeSet === 'white') {
        this.activeSet = 'gold';
        this.fillHopper(this.golds, rand, true);
        this.setPhase('mixing', 'Mixing 24 gold Mega Balls…');
      }
    } else if (this.phase === 'drawing') {
      const since = this.t - this.releaseT;
      if (since > WARMUP) {
        if (c.gate.target === 0 && this.t - this.lastGateClose > GATE_EVERY) {
          c.gate.target = 1; this.gateOpenedAt = this.t; this.sfx.gate();
        } else if (c.gate.target === 1 && this.t - this.gateOpenedAt > GATE_OPEN) {
          c.gate.target = 0; this.lastGateClose = this.t;
        }
        if (this.t - this.lastCaptureT > STALL) this.fallback();
      }
    }

    let speedSum = 0, speedN = 0;
    for (const b of this.balls) {
      if (b.mode === 'play') {
        this.ballLogic(b, h);
        const v = b.body.linvel();
        speedSum += Math.hypot(v.x, v.y, v.z); speedN++;
      } else if (b.mode === 'tube') this.tubeLogic(b, h);
      else if (b.mode === 'captured') this.animLogic(b, h);
    }
    // captured whites stay on the rack during the gold phase
    if (this.activeSet === 'gold') for (const b of this.whites) if (b.mode === 'captured') this.animLogic(b, h);
    this.rollLevel = speedN ? speedSum / speedN / 25 : 0;

    this.world.step(this.eq);
    this.eq.drainCollisionEvents((h1, h2, started) => {
      if (!started || !c.enabled.bumpers) return;
      const bump = c.bumperByHandle.get(h1) ?? c.bumperByHandle.get(h2);
      const ball = this.byCollider.get(h1) ?? this.byCollider.get(h2);
      if (!bump || !ball || ball.mode !== 'play') return;
      const lp = toLocal(ball.body.translation(), this._l);
      const dx = lp.x - bump.x, dz = lp.z - bump.z;
      const d = Math.hypot(dx, dz) || 1;
      const m = ball.body.mass() * 5.5;
      const w = dirToWorld((dx / d) * m, 0, (dz / d) * m, this._v);
      ball.body.applyImpulse(w, true);
      bump.flash = 1;
      this.stats.bumpers++;
      this.sfx.bumper();
    });

    // capture: first balls past the gate line are the drawn numbers
    for (const b of this.balls) {
      if (b.mode !== 'play') continue;
      const lp = toLocal(b.body.translation(), this._l);
      if (lp.z > CAPTURE_Z && Math.abs(lp.x) < 1.6 && lp.y < 3.6) this.capture(b);
    }
  }
  rollLevel = 0;

  private ballLogic(b: Ball, h: number) {
    const c = this.course;
    const t = this.t;
    const pos = b.body.translation();
    const lp = toLocal(pos, this._l);
    // out of bounds -> respawn
    if (pos.y < -14 || Math.abs(lp.x) > HALF_W + 2 || lp.z > 23 || lp.z < -21 || lp.y < -2) {
      this.respawn(b, 'left the course');
      return;
    }
    const onTable = lp.y < 2.4 && lp.y > -0.5;
    const m = b.body.mass();
    if (onTable) {
      const v = b.body.linvel();
      const lv = dirToLocal(v, this._lv);
      if (c.enabled.wormholes) {
        for (const w of c.wormholes) {
          for (const [p, o] of [[w.a, w.b], [w.b, w.a]]) {
            if (t < b.worm) break;
            const dx = lp.x - p.x, dz = lp.z - p.z;
            if (dx * dx + dz * dz < 0.8 * 0.8) {
              const sp = Math.hypot(lv.x, lv.z);
              let ux = sp > 0.3 ? lv.x / sp : this.rand() - 0.5, uz = sp > 0.3 ? lv.z / sp : this.rand() - 0.5;
              const un = Math.hypot(ux, uz) || 1; ux /= un; uz /= un;
              const nx = THREE.MathUtils.clamp(o.x + ux * 1.25, -HALF_W + 0.7, HALF_W - 0.7);
              const nz = o.z + uz * 1.25;
              const wp = toWorld(nx, Math.max(BALL_R + 0.05, lp.y), nz, this._v);
              b.body.setTranslation(wp, true);
              // velocity is preserved (both portals lie in the same plane); keep at least a little motion
              if (sp < 2.5) {
                const k = (2.5 - sp);
                b.body.applyImpulse(dirToWorld(ux * k * m, 0, uz * k * m, this._v), true);
              }
              b.worm = t + 1.0;
              p.flash = o.flash = 1;
              this.stats.wormholes++;
              this.sfx.wormhole();
              return;
            }
          }
        }
      }
      if (c.enabled.accelerators) {
        for (const p of c.pads) {
          if (t < b.pad) break;
          const rx = lp.x - p.x, rz = lp.z - p.z;
          const along = rx * p.dir.x + rz * p.dir.y;
          const perp = -rx * p.dir.y + rz * p.dir.x;
          if (Math.abs(along) < 1.2 && Math.abs(perp) < 0.7) {
            const va = lv.x * p.dir.x + lv.z * p.dir.y;
            const k = Math.max(1.5, p.target - va) * m;
            b.body.applyImpulse(dirToWorld(p.dir.x * k, 0, p.dir.y * k, this._v), true);
            b.pad = t + 0.6;
            p.flash = 1;
            this.stats.boosts++;
            this.sfx.boost();
          }
        }
        for (const r of c.rings) {
          if (t < b.ring) break;
          if (lp.distanceTo(r.center) < 0.95) {
            const k = 9 * m;
            b.body.applyImpulse(dirToWorld(r.axis.x * k, r.axis.y * k, r.axis.z * k, this._v), true);
            b.ring = t + 0.8;
            r.flash = 1;
            this.stats.boosts++;
            this.sfx.boost();
          }
        }
      }
      if (c.enabled.vacuums) {
        for (let i = 0; i < c.vacuums.length; i++) {
          const vac = c.vacuums[i];
          const dx = vac.x - lp.x, dz = vac.z - lp.z;
          const d = Math.hypot(dx, dz);
          if (d > vac.radius) continue;
          if (d < 0.6 && t - vac.lastEntry > 0.7) {
            vac.lastEntry = t;
            vac.flash = 1;
            this.setMode(b, 'tube');
            b.tube = { vac: i, s: 0 };
            this.stats.lifts++;
            this.sfx.vacuum();
            return;
          }
          const a = (24 * (1 - d / vac.radius) + 5) * m * h;
          b.body.applyImpulse(dirToWorld((dx / (d || 1)) * a, 0, (dz / (d || 1)) * a, this._v), true);
        }
      }
    }
    // anti-stuck: nudge, then respawn
    const p3 = this._v.set(pos.x, pos.y, pos.z);
    if (p3.distanceTo(b.refPos) > 0.7) {
      b.refPos.copy(p3); b.refT = t; b.nudges = 0;
    } else if (b.nudges < 2 && t - b.refT > 3.2 + b.nudges * 2.5) {
      const a = this.rand() * Math.PI * 2;
      const k = (3 + this.rand() * 2) * m;
      b.body.applyImpulse(dirToWorld(Math.cos(a) * k, 1.5 * m, Math.sin(a) * k, this._v), true);
      b.nudges++;
      this.stats.nudges++;
    } else if (t - b.refT > 10) {
      this.respawn(b, 'stuck');
    }
  }

  private respawn(b: Ball, why: string) {
    const s = this.course.spiral;
    this.setMode(b, 'play');
    b.body.setTranslation({ x: s.start.x, y: s.start.y + 0.3, z: s.start.z }, true);
    b.body.setLinvel({ x: s.startDir.x * 3, y: 0, z: s.startDir.z * 3 }, true);
    b.refPos.copy(s.start); b.refT = this.t; b.nudges = 0;
    this.stats.respawns++;
    this.ev.onLog(`Ball ${b.num} ${why}: respawned at the spiral`);
  }

  private tubeLogic(b: Ball, h: number) {
    const vac = this.course.vacuums[b.tube!.vac];
    b.tube!.s += 13 * h;
    const u = b.tube!.s / vac.length;
    if (u >= 1) {
      const s = this.course.spiral;
      this.setMode(b, 'play');
      b.body.setTranslation(s.start, true);
      b.body.setLinvel({ x: s.startDir.x * 3.2, y: -0.3, z: s.startDir.z * 3.2 }, true);
      b.refPos.copy(s.start); b.refT = this.t; b.nudges = 0;
      return;
    }
    b.body.setNextKinematicTranslation(vac.curve.getPointAt(u, this._v));
  }

  private animLogic(b: Ball, h: number) {
    if (!b.anim) return;
    b.anim.t = Math.min(1, b.anim.t + h / 0.9);
    const k = b.anim.t;
    const e = k < 0.5 ? 2 * k * k : 1 - Math.pow(-2 * k + 2, 2) / 2;
    const p = this._v.lerpVectors(b.anim.from, b.anim.to, e);
    p.y += Math.sin(Math.PI * k) * 1.6;
    b.body.setTranslation(p, false);
    // turn the number toward the viewer while it flies to the rack
    b.body.setRotation(this._q.copy(b.anim.q0).slerp(FACE_Q, e), false);
    if (k >= 1) b.anim = null;
  }

  private capture(b: Ball) {
    const c = this.course;
    if (this.phase !== 'drawing') { this.respawn(b, 'slipped through after the draw'); return; }
    const from = new THREE.Vector3().copy(b.body.translation() as THREE.Vector3Like);
    const r0 = b.body.rotation();
    const q0 = () => new THREE.Quaternion(r0.x, r0.y, r0.z, r0.w);
    this.setMode(b, 'captured');
    c.gate.target = 0;
    this.lastGateClose = this.t;
    this.lastCaptureT = this.t;
    if (b.gold) {
      this.mega = b.num;
      b.anim = { from, to: c.megaRack.clone(), t: 0, q0: q0() };
      this.sfx.capture(true);
      this.ev.onCapture(b.num, true, 1);
      this.finish();
    } else {
      this.drawn.push(b.num);
      b.anim = { from, to: c.rack[this.drawn.length - 1].clone(), t: 0, q0: q0() };
      this.sfx.capture(false);
      this.ev.onCapture(b.num, false, this.drawn.length);
      if (this.drawn.length >= this.game.pick) {
        if (this.game.gold) {
          for (const w of this.whites) if (w.mode === 'play' || w.mode === 'tube' || w.mode === 'hopper') this.setMode(w, 'gone');
          this.course.trapdoor.target = 0;
          this.setPhase('switching', 'White balls done · loading the gold Mega Balls…');
        } else this.finish();
      }
    }
  }

  private finish() {
    this.course.gate.target = 0;
    this.setPhase('done', 'Draw complete');
    this.sfx.done();
    this.ev.onDone(this.drawn.slice(), this.mega, this.seed);
  }

  private fallback() {
    const cands = this.balls.filter((b) => {
      if (b.mode !== 'play') return false;
      const lp = toLocal(b.body.translation(), this._l);
      return lp.y < 2 && lp.z > -18 && lp.z < 18;
    });
    this.lastCaptureT = this.t - STALL / 2;
    if (!cands.length) return;
    const b = cands[cryptoInt(cands.length)];
    b.body.setTranslation(toWorld(0, BALL_R + 0.05, 17.0, this._v), true);
    b.body.setLinvel(dirToWorld(0, 0, 1.5, this._v), true);
    this.course.gate.target = 1;
    this.gateOpenedAt = this.t;
    this.stats.fallbacks++;
    this.ev.onLog(`Anti-stall fallback: no ball through for ${STALL}s, crypto-picked ball ${b.num} placed at the gate`);
  }

  // ------------------------------------------------------------------ rendering
  syncVisuals() {
    const put = (mesh: THREE.InstancedMesh, set: Ball[], n: number) => {
      for (let i = 0; i < set.length; i++) {
        const b = set[i];
        if (b.mode === 'gone' || i >= n) {
          this._m.makeScale(0, 0, 0);
        } else {
          const p = b.body.translation();
          const r = b.body.rotation();
          this._m.compose(this._l.set(p.x, p.y, p.z), this._q.set(r.x, r.y, r.z, r.w), this._s);
        }
        mesh.setMatrixAt(i, this._m);
      }
      mesh.instanceMatrix.needsUpdate = true;
    };
    put(this.whiteMesh, this.whites, this.game.white);
    put(this.goldMesh, this.golds, 24);
  }

  counts() {
    let play = 0, tube = 0;
    for (const b of this.balls) { if (b.mode === 'play' || b.mode === 'hopper') play++; else if (b.mode === 'tube') tube++; }
    return { play, tube };
  }

  /** world position of the ball that is closest to the exit (for the follow camera) */
  leader(): THREE.Vector3 | null {
    let best: Ball | null = null, bz = -1e9;
    for (const b of this.balls) {
      if (b.mode !== 'play') continue;
      const lp = toLocal(b.body.translation(), this._l);
      if (lp.y < 2.5 && lp.z > bz) { bz = lp.z; best = b; }
    }
    if (!best) return null;
    const p = best.body.translation();
    return new THREE.Vector3(p.x, p.y, p.z);
  }
}
