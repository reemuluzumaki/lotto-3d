import { defineConfig, type Plugin } from 'vite';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = path.dirname(fileURLToPath(import.meta.url));

// Rapier loads wasm via new URL('rapier_wasm3d_bg.wasm', import.meta.url).
// After the production bundle, that resolves to dist/assets/, so copy the file there.
function copyRapierWasm(): Plugin {
  return {
    name: 'copy-rapier-wasm',
    generateBundle() {
      const src = path.join(root, 'node_modules/@dimforge/rapier3d-compat/dist/rapier_wasm3d_bg.wasm');
      this.emitFile({
        type: 'asset',
        fileName: 'assets/rapier_wasm3d_bg.wasm',
        source: fs.readFileSync(src),
      });
    },
  };
}

export default defineConfig({
  // Local Senju dev/preview keeps a relative base so file paths still work.
  // GitHub Pages builds set VITE_BASE=/lotto-3d/.
  base: process.env.VITE_BASE || './',
  server: { port: 5174, strictPort: true },
  preview: { port: 5174, strictPort: true },
  plugins: [copyRapierWasm()],
  build: { target: 'es2022', chunkSizeWarningLimit: 6000 },
});
