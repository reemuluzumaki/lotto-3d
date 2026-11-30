// Batch runner helpers: chi-square goodness of fit and the results panel.
function gser(a: number, x: number) {
  let s = 1 / a, t = s, ap = a;
  for (let i = 0; i < 1000; i++) { ap++; t *= x / ap; s += t; if (Math.abs(t) < Math.abs(s) * 1e-15) break; }
  return s * Math.exp(-x + a * Math.log(x) - lgamma(a));
}
function gcf(a: number, x: number) {
  const tiny = 1e-300;
  let b = x + 1 - a, c = 1 / tiny, d = 1 / b, h = d;
  for (let i = 1; i < 1000; i++) {
    const an = -i * (i - a); b += 2;
    d = an * d + b; if (Math.abs(d) < tiny) d = tiny; d = 1 / d;
    c = b + an / c; if (Math.abs(c) < tiny) c = tiny;
    const de = d * c; h *= de; if (Math.abs(de - 1) < 1e-15) break;
  }
  return Math.exp(-x + a * Math.log(x) - lgamma(a)) * h;
}
function lgamma(z: number): number {
  const g = 7, c = [0.99999999999980993, 676.5203681218851, -1259.1392167224028, 771.32342877765313, -176.61502916214059, 12.507343278686905, -0.13857109526572012, 9.9843695780195716e-6, 1.5056327351493116e-7];
  if (z < 0.5) return Math.log(Math.PI / Math.sin(Math.PI * z)) - lgamma(1 - z);
  z -= 1; let x = c[0];
  for (let i = 1; i < g + 2; i++) x += c[i] / (z + i);
  const t = z + g + 0.5;
  return 0.5 * Math.log(2 * Math.PI) + (z + 0.5) * Math.log(t) - t + Math.log(x);
}
export function chiSquare(counts: number[]) {
  const n = counts.reduce((a, b) => a + b, 0);
  const e = n / counts.length;
  const stat = counts.reduce((s, v) => s + ((v - e) * (v - e)) / e, 0);
  const a = (counts.length - 1) / 2, x = stat / 2;
  const p = x <= 0 ? 1 : x < a + 1 ? 1 - gser(a, x) : gcf(a, x);
  return { stat, p, expected: e };
}

export interface BatchRow { seed: string; white: number[]; mega: number | null; secs: number; respawns: number; fallbacks: number }

function bars(counts: number[], color: string) {
  const { expected } = chiSquare(counts);
  const max = Math.max(...counts, expected) * 1.15 || 1;
  const hi = Math.max(...counts), lo = Math.min(...counts);
  const w = 100 / counts.length;
  const rects = counts.map((v, i) => {
    const h = (v / max) * 100;
    const fill = v === hi ? '#ff2d95' : v === lo ? '#7f8cff' : color;
    return `<rect x="${i * w + w * 0.1}" y="${100 - h}" width="${w * 0.8}" height="${h}" fill="${fill}"><title>${i + 1}: ${v}</title></rect>`;
  }).join('');
  const ey = 100 - (expected / max) * 100;
  const labels = counts.map((_, i) => ((i + 1) % 5 === 0 || i === 0 ? `<text x="${i * w + w / 2}" y="108" font-size="4" text-anchor="middle" fill="#8a9bbd">${i + 1}</text>` : '')).join('');
  return `<svg viewBox="0 0 100 110" preserveAspectRatio="none" class="bchart">${rects}<line x1="0" x2="100" y1="${ey}" y2="${ey}" stroke="#ffd54a" stroke-width="0.6" stroke-dasharray="2 1.5"/>${labels}</svg>`;
}

function rank(counts: number[], hot: boolean, n = 5) {
  return counts.map((v, i) => [i + 1, v]).sort((a, b) => (hot ? b[1] - a[1] : a[1] - b[1]) || a[0] - b[0]).slice(0, n)
    .map(([k, v]) => `<b>${String(k).padStart(2, '0')}</b>×${v}`).join(' ');
}

export function renderBatch(rows: BatchRow[], game: { name: string; white: number; gold: number }, target: number, running: boolean) {
  const wc = new Array(game.white).fill(0);
  const mc = new Array(game.gold).fill(0);
  for (const r of rows) { r.white.forEach((n) => wc[n - 1]++); if (r.mega != null) mc[r.mega - 1]++; }
  const n = rows.length;
  const avg = n ? rows.reduce((s, r) => s + r.secs, 0) / n : 0;
  const resp = rows.reduce((s, r) => s + r.respawns, 0);
  const fb = rows.filter((r) => r.fallbacks > 0).length;
  const cw = chiSquare(wc);
  let html = `<div class="bhead"><b>${game.name}</b> · ${n}/${target} draws ${running ? '<span class="spin">running…</span>' : 'done'}</div>
  <div class="bstats"><span>χ² p = <b>${n ? cw.p.toFixed(2) : '-'}</b></span><span>avg <b>${avg.toFixed(1)}s</b> sim</span><span>respawns <b>${resp}</b></span><span>fallbacks <b>${fb}</b></span></div>
  ${n && cw.expected < 5 ? '<div class="bsub warn">Under ~5 expected per number the χ² p-value is rough; run 100+ draws.</div>' : ''}
  <div class="bsub">White balls · expected ${cw.expected.toFixed(2)} each</div>${bars(wc, '#3df5ff')}
  <div class="bhot">Hot: ${rank(wc, true)}<br/>Cold: ${rank(wc, false)}</div>`;
  if (game.gold) {
    const cm = chiSquare(mc);
    html += `<div class="bsub">Mega Ball · expected ${cm.expected.toFixed(2)} · χ² p = ${n ? cm.p.toFixed(2) : '-'}</div>${bars(mc, '#ffd54a')}<div class="bhot">Hot: ${rank(mc, true, 3)} · Cold: ${rank(mc, false, 3)}</div>`;
  }
  return html;
}

export function batchCsv(rows: BatchRow[], gold: boolean) {
  const k = rows[0]?.white.length ?? 0;
  const head = ['draw', 'seed', ...Array.from({ length: k }, (_, i) => `ball${i + 1}_in_order`), ...(gold ? ['mega_ball'] : []), 'sim_seconds', 'respawns', 'fallback_fired'];
  const lines = rows.map((r, i) => [i + 1, r.seed, ...r.white, ...(gold ? [r.mega ?? ''] : []), r.secs.toFixed(1), r.respawns, r.fallbacks ? 'yes' : 'no'].join(','));
  return [head.join(','), ...lines].join('\n');
}
