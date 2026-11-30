// Fair randomness: a 128-bit seed comes from the browser's crypto RNG (crypto.getRandomValues).
// All initial conditions (ball order, spawn jitter, launch spin) and anti-stuck nudges are derived
// from that seed with sfc32, so the seed shown in the HUD fully describes the start of a draw.
export function cryptoSeed(): string {
  const a = new Uint32Array(4);
  crypto.getRandomValues(a);
  return Array.from(a, (x) => x.toString(16).padStart(8, '0')).join('');
}

export function cryptoInt(n: number): number {
  // unbiased integer in [0, n)
  const a = new Uint32Array(1);
  const lim = Math.floor(0x100000000 / n) * n;
  do crypto.getRandomValues(a);
  while (a[0] >= lim);
  return a[0] % n;
}

export type Rand = () => number;

export function sfc32FromHex(hex: string): Rand {
  const h = hex.padEnd(32, '0');
  let a = parseInt(h.slice(0, 8), 16) >>> 0;
  let b = parseInt(h.slice(8, 16), 16) >>> 0;
  let c = parseInt(h.slice(16, 24), 16) >>> 0;
  let d = parseInt(h.slice(24, 32), 16) >>> 0;
  const next = () => {
    a >>>= 0; b >>>= 0; c >>>= 0; d >>>= 0;
    let t = (a + b) | 0;
    a = b ^ (b >>> 9);
    b = (c + (c << 3)) | 0;
    c = (c << 21) | (c >>> 11);
    d = (d + 1) | 0;
    t = (t + d) | 0;
    c = (c + t) | 0;
    return (t >>> 0) / 4294967296;
  };
  for (let i = 0; i < 20; i++) next();
  return next;
}

export function shuffle<T>(arr: T[], rand: Rand): T[] {
  for (let i = arr.length - 1; i > 0; i--) {
    const j = Math.floor(rand() * (i + 1));
    [arr[i], arr[j]] = [arr[j], arr[i]];
  }
  return arr;
}
