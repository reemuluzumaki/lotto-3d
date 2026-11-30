// Zero-dependency production server for Lotto 3D: serves dist/ on http://localhost:5174
// GET /api/health  -> {"ok":true,"app":"lotto-3d"}
// POST /api/shutdown with header "X-Lotto-3D: stop" -> exits (used by stop-lotto-3d.vbs)
import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const DIST = path.join(ROOT, 'dist');
const DATA = path.join(ROOT, 'data');
const PORT = Number(process.env.PORT) || 5174;
const TYPES = {
  '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.css': 'text/css; charset=utf-8',
  '.svg': 'image/svg+xml', '.png': 'image/png', '.ico': 'image/x-icon', '.json': 'application/json', '.wasm': 'application/wasm', '.map': 'application/json',
};

const server = http.createServer((req, res) => {
  const url = new URL(req.url, 'http://localhost');
  if (url.pathname === '/api/health') {
    res.writeHead(200, { 'content-type': 'application/json', 'cache-control': 'no-store' });
    return res.end(JSON.stringify({ ok: true, app: 'lotto-3d', pid: process.pid }));
  }
  if (url.pathname === '/api/shutdown' && req.method === 'POST') {
    if (req.headers['x-lotto-3d'] !== 'stop') { res.writeHead(403); return res.end('missing X-Lotto-3D: stop header'); }
    res.writeHead(200, { 'content-type': 'application/json' });
    res.end('{"ok":true,"stopping":true}');
    return setTimeout(() => process.exit(0), 200);
  }
  let rel = decodeURIComponent(url.pathname);
  if (rel.endsWith('/')) rel += 'index.html';
  const file = path.normalize(path.join(DIST, rel));
  if (!file.startsWith(DIST)) { res.writeHead(403); return res.end(); }
  fs.stat(file, (err, st) => {
    const target = !err && st.isFile() ? file : path.join(DIST, 'index.html');
    fs.readFile(target, (e2, buf) => {
      if (e2) { res.writeHead(404); return res.end('Not built yet: run npm run build'); }
      const ext = path.extname(target).toLowerCase();
      res.writeHead(200, {
        'content-type': TYPES[ext] || 'application/octet-stream',
        'cache-control': target.includes(`${path.sep}assets${path.sep}`) ? 'public, max-age=31536000, immutable' : 'no-cache',
      });
      res.end(buf);
    });
  });
});

const PID_FILE = path.join(DATA, 'server.pid');
server.listen(PORT, '127.0.0.1', () => {
  fs.mkdirSync(DATA, { recursive: true });
  fs.writeFileSync(PID_FILE, String(process.pid));
  console.log(`\n  🎱 Lotto 3D running at http://localhost:${PORT}\n`);
});
server.on('error', (e) => {
  console.error(e.code === 'EADDRINUSE' ? `Port ${PORT} is already in use (is Lotto 3D already running?).` : e);
  process.exit(1);
});
const cleanup = () => { try { if (fs.readFileSync(PID_FILE, 'utf8') === String(process.pid)) fs.unlinkSync(PID_FILE); } catch {} };
process.on('exit', cleanup);
for (const sig of ['SIGINT', 'SIGTERM', 'SIGBREAK']) process.on(sig, () => process.exit(0));
