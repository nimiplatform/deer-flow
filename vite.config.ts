import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';
import tailwindcss from '@tailwindcss/vite';

export default defineConfig({
  base: './',
  cacheDir: 'node_modules/.vite-deerflow-desktop',
  optimizeDeps: { entries: ['index.html'] },
  build: { outDir: 'dist/renderer' },
  plugins: [react(), tailwindcss()],
  server: {
    host: '127.0.0.1',
    port: 6147,
    strictPort: true,
    watch: { ignored: ['**/.nimi/local/**', '**/backend/.venv/**', '**/frontend/.next/**'] },
  },
});
