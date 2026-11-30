import './style.css';
import * as THREE from 'three';
import RAPIER from '@dimforge/rapier3d-compat';
import { OrbitControls } from 'three/examples/jsm/controls/OrbitControls.js';
import { EffectComposer } from 'three/examples/jsm/postprocessing/EffectComposer.js';
import { RenderPass } from 'three/examples/jsm/postprocessing/RenderPass.js';
import { UnrealBloomPass } from 'three/examples/jsm/postprocessing/UnrealBloomPass.js';
import { OutputPass } from 'three/examples/jsm/postprocessing/OutputPass.js';
import { RoomEnvironment } from 'three/examples/jsm/environments/RoomEnvironment.js';
import { Machine, GAMES, STEP, type GameId, type Phase } from './machine';
import { KINDS, type Kind } from './course';
import { Sfx } from './audio';
import { renderBatch, batchCsv, type BatchRow } from './batch';

const pad2 = (n: number) => String(n).padStart(2, '0');
const qs = new URLSearchParams(location.search);

interface HistoryItem { at: string; game: GameId; white: number[]; gold: number | null; seed: string }
const HKEY = 'lotto3d.history.v1';
const loadHistory = (): HistoryItem[] => { try { return JSON.parse(localStorage.getItem(HKEY) || '[]'); } catch { return []; } };
const saveHistory = (h: HistoryItem[]) => localStorage.setItem(HKEY, JSON.stringify(h.slice(0, 40)));

// ------------------------------------------------------------------ DOM
const app = document.getElementById('app')!;
app.innerHTML = `
<canvas id="gl"></canvas>
<div id="loading">Loading physics engine…</div>
<header class="bar">
  <div class="brand"><span class="logo">🎱</span><div><h1>Lotto 3D</h1><p>physics draw machine</p></div></div>
  <div class="games" role="tablist">
    <button data-game="lottotexas">Lotto Texas <small>6 of 54</small></button>
    <button data-game="megamillions">Mega Millions <small>5 of 70 + 1 of 24</small></button>
  </div>
  <button id="draw" class="primary">▶ Draw</button>
  <button id="reset" class="ghost">↺ Reset</button>
  <div id="status" class="status">Loading…</div>
</header>
<aside class="panel left">
  <h3>Mechanisms</h3>
  <div id="kinds"></div>
  <h3>Speed <span id="speedv">1.0×</span></h3>
  <input id="speed" type="range" min="0.25" max="3" step="0.25" value="1" />
  <h3>Camera</h3>
  <div class="cams">
    <button data-cam="overview">Overview</button><button data-cam="table">Table</button><button data-cam="hopper">Hopper</button>
    <button data-cam="spiral">Spiral</button><button data-cam="exit">Exit gate</button><button data-cam="follow">Follow lead</button>
  </div>
  <label class="tog"><input type="checkbox" id="orbit" /> Auto-orbit</label>
  <h3>Options</h3>
  <label class="tog"><input type="checkbox" id="sound" checked /> Sound effects</label>
  <label class="tog"><input type="checkbox" id="bloom" checked /> Bloom glow</label>
  <label class="tog"><input type="checkbox" id="shadows" checked /> Shadows</label>
  <h3>Batch test</h3>
  <div class="batchctl"><input id="batchN" type="number" min="1" max="1000" value="100" /> <button id="batchGo">Run batch</button></div>
  <div class="muted small">Fast sim: full physics, no rendering waits</div>
  <div id="stats" class="stats"></div>
</aside>
<div id="batchPanel" class="batchpanel" hidden>
  <div class="bbar"><b>Batch results</b><span><button id="batchCsv" class="tiny">⬇ CSV</button> <button id="batchStop" class="tiny">■ Stop</button> <button id="batchClose" class="tiny">✕</button></span></div>
  <div id="batchBody"></div>
</div>
<aside class="panel right">
  <h3>History</h3>
  <div id="history" class="history"></div>
  <h3>Events</h3>
  <div id="log" class="log"></div>
</aside>
<section class="tray">
  <div class="tray-title"><span id="trayGame"></span><span class="seed" title="128-bit seed from crypto.getRandomValues; it sets every initial condition of this draw">seed <code id="seed">-</code></span></div>
  <div id="slots" class="slots"></div>
  <div class="tray-actions">
    <button id="copy" class="ghost" disabled>📋 Copy numbers</button>
  </div>
</section>
<div id="toast" class="toast"></div>
`;
const $ = <T extends HTMLElement = HTMLElement>(s: string) => document.querySelector(s) as T;

// ------------------------------------------------------------------ three.js
const canvas = $<HTMLCanvasElement>('#gl');
const renderer = new THREE.WebGLRenderer({ canvas, antialias: true, powerPreference: 'high-performance', preserveDrawingBuffer: qs.has('shot') });
renderer.setPixelRatio(Math.min(window.devicePixelRatio, 2));
renderer.toneMapping = THREE.ACESFilmicToneMapping;
renderer.toneMappingExposure = 1.0;
renderer.shadowMap.enabled = true;
renderer.shadowMap.type = THREE.PCFSoftShadowMap;
const scene = new THREE.Scene();
scene.background = new THREE.Color(0x05070f);
scene.fog = new THREE.Fog(0x05070f, 70, 140);
const pmrem = new THREE.PMREMGenerator(renderer);
scene.environment = pmrem.fromScene(new RoomEnvironment(), 0.04).texture;
scene.environmentIntensity = 0.45;

const camera = new THREE.PerspectiveCamera(45, 1, 0.1, 300);
camera.position.set(0, 40, 41);
const controls = new OrbitControls(camera, canvas);
controls.enableDamping = true;
controls.target.set(0, 3, 1);
controls.maxDistance = 110;
controls.minDistance = 4;

scene.add(new THREE.HemisphereLight(0xbfd8ff, 0x1a1030, 0.55));
const key = new THREE.DirectionalLight(0xffffff, 1.8);
key.position.set(14, 38, 20);
key.castShadow = true;
key.shadow.mapSize.set(2048, 2048);
Object.assign(key.shadow.camera, { left: -28, right: 28, top: 30, bottom: -30, near: 5, far: 100 });
key.shadow.bias = -0.0004;
key.shadow.normalBias = 0.03;
scene.add(key);
const rimA = new THREE.PointLight(0xff3fa4, 60, 60, 1.6); rimA.position.set(-16, 10, 10); scene.add(rimA);
const rimB = new THREE.PointLight(0x2fd8ff, 60, 60, 1.6); rimB.position.set(16, 12, -6); scene.add(rimB);
// stage
const stage = new THREE.Mesh(new THREE.CylinderGeometry(34, 36, 1, 64), new THREE.MeshStandardMaterial({ color: 0x0b0f1c, metalness: 0.4, roughness: 0.6 }));
stage.position.y = -9; stage.receiveShadow = true; scene.add(stage);
const grid = new THREE.GridHelper(68, 34, 0x1f6fff, 0x14244a);
(grid.material as THREE.Material).transparent = true; (grid.material as THREE.Material).opacity = 0.35;
grid.position.y = -8.48; scene.add(grid);

const size = new THREE.Vector2();
const rt = new THREE.WebGLRenderTarget(1, 1, { samples: 4, type: THREE.HalfFloatType });
const composer = new EffectComposer(renderer, rt);
composer.addPass(new RenderPass(scene, camera));
const bloom = new UnrealBloomPass(new THREE.Vector2(256, 256), 0.55, 0.4, 1.4);
composer.addPass(bloom);
composer.addPass(new OutputPass());
let useBloom = true;

function resize() {
  const w = window.innerWidth, h = window.innerHeight;
  renderer.setSize(w, h, false);
  composer.setSize(w, h);
  camera.aspect = w / h;
  camera.updateProjectionMatrix();
  renderer.getSize(size);
}
window.addEventListener('resize', resize);
resize();

// ------------------------------------------------------------------ camera presets
type Cam = 'overview' | 'table' | 'hopper' | 'spiral' | 'exit' | 'follow';
const CAMS: Record<Exclude<Cam, 'follow'>, [THREE.Vector3, THREE.Vector3]> = {
  overview: [new THREE.Vector3(0, 40, 41), new THREE.Vector3(0, -0.5, 2.5)],
  table: [new THREE.Vector3(-14, 16, 22), new THREE.Vector3(0, 0, 4)],
  hopper: [new THREE.Vector3(-1, 22, 2), new THREE.Vector3(-1, 11, -13)],
  spiral: [new THREE.Vector3(19, 18, -1), new THREE.Vector3(5, 12, -13)],
  exit: [new THREE.Vector3(4, 6, 31), new THREE.Vector3(0, -1.6, 19.5)],
};
let cam: Cam = 'overview';
let tween: { p0: THREE.Vector3; t0: THREE.Vector3; p1: THREE.Vector3; t1: THREE.Vector3; k: number } | null = null;
function setCam(c: Cam) {
  cam = c;
  document.querySelectorAll<HTMLButtonElement>('[data-cam]').forEach((b) => b.classList.toggle('on', b.dataset.cam === c));
  if (c === 'follow') return;
  const [p, t] = CAMS[c];
  tween = { p0: camera.position.clone(), t0: controls.target.clone(), p1: p.clone(), t1: t.clone(), k: 0 };
}

// ------------------------------------------------------------------ app state
const sfx = new Sfx();
let machine: Machine;
let speed = 1;
let gameId: GameId = (qs.get('game') as GameId) in GAMES ? (qs.get('game') as GameId) : 'lottotexas';
let history = loadHistory();
let last: HistoryItem | null = null;
const logLines: string[] = [];

function toast(msg: string) {
  const t = $('#toast');
  t.textContent = msg;
  t.classList.add('show');
  clearTimeout((toast as unknown as { h: number }).h);
  (toast as unknown as { h: number }).h = window.setTimeout(() => t.classList.remove('show'), 2200);
}
function log(msg: string) {
  const time = new Date().toLocaleTimeString([], { hour: '2-digit', minute: '2-digit', second: '2-digit' });
  logLines.unshift(`<div><span>${time}</span> ${msg}</div>`);
  logLines.length = Math.min(logLines.length, 14);
  $('#log').innerHTML = logLines.join('');
}
function ballHtml(n: number | null, gold = false, extra = '') {
  return `<span class="ball ${gold ? 'gold' : ''} ${n == null ? 'empty' : ''} ${extra}" data-band="${n == null ? '' : Math.floor((n - 1) / 10)}">${n == null ? '' : n}</span>`;
}
function renderSlots() {
  const g = GAMES[gameId];
  const drawn = machine?.drawn ?? [];
  let html = '';
  for (let i = 0; i < g.pick; i++) html += ballHtml(drawn[i] ?? null, false, drawn[i] != null && i === drawn.length - 1 ? 'pop' : '');
  if (g.gold) html += `<span class="plus">+</span>${ballHtml(machine?.mega ?? null, true, machine?.mega != null ? 'pop' : '')}`;
  $('#slots').innerHTML = html;
  $('#trayGame').textContent = g.name + (drawn.length ? ` · drawn in order` : '');
}
function renderHistory() {
  $('#history').innerHTML = history.length
    ? history.slice(0, 12).map((h) => `<div class="hrow" title="seed ${h.seed}"><div class="hmeta">${GAMES[h.game].name}<span>${new Date(h.at).toLocaleString([], { month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit' })}</span></div><div class="hballs">${[...h.white].sort((a, b) => a - b).map((n) => ballHtml(n)).join('')}${h.gold != null ? ballHtml(h.gold, true) : ''}</div></div>`).join('') + '<button id="clearHist" class="tiny">Clear history</button>'
    : '<div class="muted">No draws yet. Press <b>Draw</b>.</div>';
  $('#clearHist')?.addEventListener('click', () => { history = []; saveHistory(history); renderHistory(); });
}
function numbersText(h: HistoryItem) {
  const w = [...h.white].sort((a, b) => a - b).map(pad2).join(' ');
  return `${GAMES[h.game].name}: ${w}${h.gold != null ? `  Mega Ball ${pad2(h.gold)}` : ''}  (Lotto 3D draw ${new Date(h.at).toLocaleString()}, seed ${h.seed})`;
}
async function copyText(s: string) {
  try { await navigator.clipboard.writeText(s); return true; } catch {
    const ta = document.createElement('textarea'); ta.value = s; document.body.appendChild(ta); ta.select();
    const ok = document.execCommand('copy'); ta.remove(); return ok;
  }
}
function setGameUi() {
  document.querySelectorAll<HTMLButtonElement>('[data-game]').forEach((b) => b.classList.toggle('on', b.dataset.game === gameId));
  document.body.dataset.game = gameId;
}

// ------------------------------------------------------------------ boot
async function boot() {
  await RAPIER.init();
  machine = new Machine(RAPIER, scene, sfx, {
    onPhase(p: Phase, label: string) {
      $('#status').textContent = label;
      $('#status').dataset.phase = p;
      ($('#draw') as HTMLButtonElement).textContent = p === 'idle' || p === 'done' ? '▶ Draw' : '▶ Redraw';
      if (p === 'mixing' || p === 'idle') renderSlots();
    },
    onCapture(num, gold, order) {
      renderSlots();
      log(gold ? `<b class="g">Mega Ball ${num}</b> captured` : `Ball <b>${num}</b> captured (#${order})`);
    },
    onDone(white, gold, seed) {
      if (batchDrawDone(white, gold)) return;
      last = { at: new Date().toISOString(), game: gameId, white, gold, seed };
      history.unshift(last);
      saveHistory(history);
      renderHistory();
      ($('#copy') as HTMLButtonElement).disabled = false;
      const sorted = [...white].sort((a, b) => a - b).map(pad2).join(' ');
      $('#status').textContent = `Draw complete: ${sorted}${gold != null ? ` · Mega Ball ${pad2(gold)}` : ''}`;
      log(`Draw complete in ${(machine.t - drawStartT).toFixed(1)}s sim time`);
    },
    onLog: log,
  });
  (window as unknown as Record<string, unknown>).__lotto3d = { machine, startBatch, getBatch: () => batch, showBatch: () => showBatch(), setCam, setSpeed: (s: number) => setSpeed(s), draw: () => doDraw() };
  for (const k of KINDS) {
    const id = `k-${k.id}`;
    const el = document.createElement('label');
    el.className = 'tog kind';
    el.innerHTML = `<input type="checkbox" id="${id}" checked /> <span>${k.icon}</span> ${k.label}`;
    $('#kinds').appendChild(el);
    el.querySelector('input')!.addEventListener('change', (e) => machine.course.setKind(k.id as Kind, (e.target as HTMLInputElement).checked));
  }
  machine.setGame(gameId);
  setGameUi();
  renderSlots();
  renderHistory();
  $('#loading').remove();
  setCam('overview');
  requestAnimationFrame(frame);
  if (qs.has('autodraw')) doDraw();
}

let drawStartT = 0;
function doDraw() {
  sfx.unlock();
  machine.draw();
  drawStartT = machine.t;
  last = null;
  ($('#copy') as HTMLButtonElement).disabled = true;
  $('#seed').textContent = machine.seed;
  renderSlots();
}
function setSpeed(s: number) {
  speed = s;
  ($('#speed') as HTMLInputElement).value = String(s);
  $('#speedv').textContent = `${s.toFixed(2).replace(/0$/, '')}×`;
}

$('#draw').addEventListener('click', () => { stopBatch(); doDraw(); });
$('#reset').addEventListener('click', () => { sfx.unlock(); machine.reset(); $('#seed').textContent = '-'; renderSlots(); ($('#copy') as HTMLButtonElement).disabled = true; });
document.querySelectorAll<HTMLButtonElement>('[data-game]').forEach((b) => b.addEventListener('click', () => {
  sfx.unlock();
  stopBatch();
  gameId = b.dataset.game as GameId;
  machine.setGame(gameId);
  setGameUi();
  $('#seed').textContent = '-';
  renderSlots();
}));
document.querySelectorAll<HTMLButtonElement>('[data-cam]').forEach((b) => b.addEventListener('click', () => setCam(b.dataset.cam as Cam)));
$('#speed').addEventListener('input', (e) => setSpeed(Number((e.target as HTMLInputElement).value)));
$('#orbit').addEventListener('change', (e) => { controls.autoRotate = (e.target as HTMLInputElement).checked; controls.autoRotateSpeed = 0.6; });
$('#sound').addEventListener('change', (e) => { sfx.unlock(); sfx.setEnabled((e.target as HTMLInputElement).checked); });
$('#bloom').addEventListener('change', (e) => { useBloom = (e.target as HTMLInputElement).checked; });
$('#shadows').addEventListener('change', (e) => { key.castShadow = (e.target as HTMLInputElement).checked; });
$('#copy').addEventListener('click', async () => { if (last && await copyText(numbersText(last))) toast('Numbers copied'); });
window.addEventListener('keydown', (e) => {
  if ((e.target as HTMLElement).tagName === 'INPUT') return;
  if (e.code === 'Space' || e.key === 'd') { e.preventDefault(); doDraw(); }
  if (e.key === 'r') $('#reset').click();
  const n = Number(e.key);
  if (n >= 1 && n <= 6) setCam((['overview', 'table', 'hopper', 'spiral', 'exit', 'follow'] as Cam[])[n - 1]);
});
if (qs.get('speed')) setSpeed(Number(qs.get('speed')));

// ------------------------------------------------------------------ batch runner
let batch: { rows: BatchRow[]; target: number; running: boolean; t0: number; game: GameId } | null = null;
let batchRenderT = 0;
function showBatch() {
  if (!batch) return;
  const g = GAMES[batch.game];
  $('#batchBody').innerHTML = renderBatch(batch.rows, g, batch.target, batch.running);
  ($('#batchStop') as HTMLButtonElement).disabled = !batch.running;
  ($('#batchGo') as HTMLButtonElement).textContent = batch.running ? 'Running…' : 'Run batch';
}
function startBatch() {
  const n = Math.max(1, Math.min(1000, Math.round(Number(($('#batchN') as HTMLInputElement).value) || 100)));
  batch = { rows: [], target: n, running: true, t0: 0, game: gameId };
  $('#batchPanel').hidden = false;
  machine.draw();
  batch.t0 = machine.t;
  $('#seed').textContent = machine.seed;
  showBatch();
}
function stopBatch() {
  if (!batch) return;
  batch.running = false;
  showBatch();
}
/** called from onDone while a batch is running */
function batchDrawDone(white: number[], gold: number | null) {
  if (!batch || !batch.running) return false;
  batch.rows.push({ seed: machine.seed, white, mega: gold, secs: machine.t - batch.t0, respawns: machine.stats.respawns, fallbacks: machine.stats.fallbacks });
  if (batch.rows.length >= batch.target) { batch.running = false; showBatch(); toast(`Batch of ${batch.target} draws finished`); }
  return true;
}
$('#batchGo').addEventListener('click', () => { if (!batch?.running) startBatch(); });
$('#batchStop').addEventListener('click', stopBatch);
$('#batchClose').addEventListener('click', () => { stopBatch(); $('#batchPanel').hidden = true; });
$('#batchCsv').addEventListener('click', () => {
  if (!batch?.rows.length) return;
  const blob = new Blob([batchCsv(batch.rows, GAMES[batch.game].gold > 0)], { type: 'text/csv' });
  const a = document.createElement('a');
  a.href = URL.createObjectURL(blob);
  a.download = `lotto3d-batch-${batch.game}-${batch.rows.length}.csv`;
  a.click();
  setTimeout(() => URL.revokeObjectURL(a.href), 2000);
});

// ------------------------------------------------------------------ loop
let lastNow = performance.now();
let acc = 0;
let fpsAcc = 0, fpsN = 0, fps = 0, hudT = 0;
const followOff = new THREE.Vector3(0, 7, 10);
function frame(now: number) {
  const dt = Math.min(0.1, (now - lastNow) / 1000);
  lastNow = now;
  if (batch?.running) {
    // fast sim: step as many physics ticks as fit in ~28 ms per frame
    const until = performance.now() + 28;
    while (performance.now() < until && batch.running) {
      for (let i = 0; i < 60; i++) machine.step();
      if (machine.phase === 'done' && batch.running) { machine.draw(); batch.t0 = machine.t; }
    }
    acc = 0;
    batchRenderT += dt;
    if (batchRenderT > 0.4) { batchRenderT = 0; showBatch(); $('#seed').textContent = machine.seed; }
  } else {
    acc += dt * speed;
    let n = 0;
    const maxSteps = 18;
    while (acc >= STEP && n < maxSteps) { machine.step(); acc -= STEP; n++; }
    if (n >= maxSteps) acc = 0;
  }
  machine.syncVisuals();
  machine.course.animate(now / 1000, dt);
  sfx.setRoll(machine.rollLevel);

  if (tween) {
    tween.k = Math.min(1, tween.k + dt / 1.1);
    const e = 1 - Math.pow(1 - tween.k, 3);
    camera.position.lerpVectors(tween.p0, tween.p1, e);
    controls.target.lerpVectors(tween.t0, tween.t1, e);
    if (tween.k >= 1) tween = null;
  } else if (cam === 'follow') {
    const L = machine.leader();
    if (L) {
      controls.target.lerp(L, 0.08);
      camera.position.lerp(L.clone().add(followOff), 0.05);
    }
  }
  controls.update();
  if (useBloom) composer.render(); else renderer.render(scene, camera);

  fpsAcc += dt; fpsN++;
  if (fpsAcc > 0.5) { fps = fpsN / fpsAcc; fpsAcc = 0; fpsN = 0; }
  hudT += dt;
  if (hudT > 0.25) {
    hudT = 0;
    const c = machine.counts();
    const s = machine.stats;
    $('#stats').innerHTML = `<div><b>${fps.toFixed(0)}</b> fps</div><div><b>${c.play}</b> rolling · <b>${c.tube}</b> in tubes</div>
      <div>🌀 ${s.wormholes} · 💥 ${s.bumpers} · ⚡ ${s.boosts} · 🌪️ ${s.lifts}</div><div class="muted">nudges ${s.nudges} · respawns ${s.respawns} · fallbacks ${s.fallbacks}</div>`;
  }
  requestAnimationFrame(frame);
}

boot().catch((e) => {
  console.error(e);
  $('#loading').textContent = 'Could not start: ' + (e?.message ?? e);
});
