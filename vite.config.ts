import { defineConfig } from 'vite';

export default defineConfig({
  // Local Senju dev/preview keeps a relative base so file paths still work.
  // GitHub Pages builds set VITE_BASE=/lotto-3d/.
  base: process.env.VITE_BASE || './',
  server: { port: 5174, strictPort: true },
  preview: { port: 5174, strictPort: true },
  build: { target: 'es2022', chunkSizeWarningLimit: 6000 },
});
