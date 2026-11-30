import * as THREE from 'three';

// One canvas atlas per ball set. Each tile is 2:1 (equirectangular) so the number is not stretched
// on the sphere; the number is painted twice (front + back) inside a white roundel.
export const TILE_W = 256;
export const TILE_H = 128;
export const ATLAS_COLS = 8;

const BAND = ['#e53935', '#1e88e5', '#43a047', '#fb8c00', '#8e24aa', '#00897b', '#d81b60', '#3949ab'];

export interface Atlas {
  texture: THREE.CanvasTexture;
  cols: number;
  rows: number;
  /** per-ball (index 0 = number 1) tile offset in tile units, already flipped for flipY */
  offsets: Float32Array;
}

export function makeAtlas(count: number, kind: 'white' | 'gold'): Atlas {
  const cols = ATLAS_COLS;
  const rows = Math.ceil(count / cols);
  const cv = document.createElement('canvas');
  cv.width = cols * TILE_W;
  cv.height = rows * TILE_H;
  const g = cv.getContext('2d')!;
  const offsets = new Float32Array(count * 2);
  for (let i = 0; i < count; i++) {
    const n = i + 1;
    const c = i % cols;
    const r = Math.floor(i / cols);
    const x0 = c * TILE_W;
    const y0 = r * TILE_H;
    g.save();
    g.beginPath();
    g.rect(x0, y0, TILE_W, TILE_H);
    g.clip();
    if (kind === 'gold') {
      const grd = g.createLinearGradient(0, y0, 0, y0 + TILE_H);
      grd.addColorStop(0, '#fff0a8');
      grd.addColorStop(0.5, '#f5c400');
      grd.addColorStop(1, '#b88600');
      g.fillStyle = grd;
      g.fillRect(x0, y0, TILE_W, TILE_H);
    } else {
      g.fillStyle = '#f7f7f4';
      g.fillRect(x0, y0, TILE_W, TILE_H);
      // coloured equator band like a real draw-machine ball
      g.fillStyle = BAND[Math.floor((n - 1) / 10) % BAND.length];
      g.fillRect(x0, y0 + TILE_H * 0.3, TILE_W, TILE_H * 0.4);
    }
    for (const u of [0.25, 0.75]) {
      const cx = x0 + TILE_W * u;
      const cy = y0 + TILE_H * 0.5;
      // roundel (a 2:1 tile maps 360°x180°, so pixels are square on the equator)
      g.fillStyle = kind === 'gold' ? '#1b1b1b' : '#ffffff';
      g.beginPath();
      g.arc(cx, cy, 30, 0, Math.PI * 2);
      g.fill();
      g.save();
      g.translate(cx, cy);
      g.fillStyle = kind === 'gold' ? '#ffd54a' : '#111';
      g.font = `bold ${n >= 10 ? 34 : 42}px "Arial Black", Arial, sans-serif`;
      g.textAlign = 'center';
      g.textBaseline = 'middle';
      g.fillText(String(n), 0, 2);
      if (n === 6 || n === 9 || n === 66 || n === 69 || n === 68 || n === 16 || n === 19 || n === 61) {
        g.fillRect(-11, 17, 22, 3); // underline to tell 6 from 9
      }
      g.restore();
    }
    g.restore();
    offsets[i * 2] = c;
    offsets[i * 2 + 1] = rows - 1 - r;
  }
  const texture = new THREE.CanvasTexture(cv);
  texture.colorSpace = THREE.SRGBColorSpace;
  texture.anisotropy = 8;
  texture.generateMipmaps = true;
  texture.minFilter = THREE.LinearMipmapLinearFilter;
  return { texture, cols, rows, offsets };
}

/** Physical material that reads its tile from a per-instance `aTile` attribute. */
export function makeBallMaterial(atlas: Atlas, kind: 'white' | 'gold') {
  const m = new THREE.MeshPhysicalMaterial({
    map: atlas.texture,
    roughness: kind === 'gold' ? 0.22 : 0.18,
    metalness: kind === 'gold' ? 0.35 : 0.0,
    clearcoat: 1,
    clearcoatRoughness: 0.06,
  });
  m.onBeforeCompile = (sh) => {
    sh.vertexShader = sh.vertexShader
      .replace('#include <common>', '#include <common>\nattribute vec2 aTile;')
      .replace(
        '#include <uv_vertex>',
        `#include <uv_vertex>
#ifdef USE_MAP
  vMapUv = (vMapUv * vec2(0.996, 0.98) + vec2(0.002, 0.01) + aTile) / vec2(${atlas.cols.toFixed(1)}, ${atlas.rows.toFixed(1)});
#endif`,
      );
  };
  m.customProgramCacheKey = () => `ball-atlas-${kind}-${atlas.cols}x${atlas.rows}`;
  return m;
}
