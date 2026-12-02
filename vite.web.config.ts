import { defineConfig, loadEnv, mergeConfig } from 'vite';
import { nimiWebViteConfig } from '@nimiplatform/app-tools/web';
import base from './vite.config.ts';

export default defineConfig(({ mode, command }) =>
  mergeConfig(
    mergeConfig(base, {
      cacheDir: 'node_modules/.vite-deerflow-web',
      optimizeDeps: { entries: ['src/main.web.tsx'] },
      build: { outDir: 'dist-web' },
      plugins: [
        {
          name: 'deerflow-web-entry',
          transformIndexHtml: {
            order: 'pre',
            handler: (html: string) => html.replace('/src/main.tsx', '/src/main.web.tsx'),
          },
        },
      ],
    }),
    nimiWebViteConfig({
      root: import.meta.dirname,
      env: { ...loadEnv(mode, import.meta.dirname, ''), ...process.env },
      credentialMode: 'same-origin-cookie',
      serve: command === 'serve',
      release: mode === 'web-release',
    }),
  ),
);
