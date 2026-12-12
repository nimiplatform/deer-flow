import path from 'node:path';
import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';
import { nimiAppVitePlugin } from '@nimiplatform/app-tools/vite';

const appRoot = import.meta.dirname;

export function rendererConfig(
  carrier: 'desktop' | 'web',
  nimiPluginOptions?: Parameters<typeof nimiAppVitePlugin>[0],
) {
  const outDir = path.resolve(appRoot, carrier === 'desktop' ? 'dist/renderer' : 'dist-web');
  return defineConfig({
    base: './',
    cacheDir: path.resolve(appRoot, `node_modules/.vite-deerflow-${carrier}`),
    optimizeDeps: { entries: [carrier === 'web' ? 'src/main.web.tsx' : 'index.html'] },
    plugins: [
      nimiAppVitePlugin({
        root: appRoot,
        ...nimiPluginOptions,
      }),
      react(),
      ...(carrier === 'web'
        ? [{
            name: 'deerflow-web-entry',
            transformIndexHtml: {
              order: 'pre' as const,
              handler: (html: string) => html.replace('/src/main.tsx', '/src/main.web.tsx'),
            },
          }]
        : []),
    ],
    build: { outDir, emptyOutDir: true },
    server: {
      host: '127.0.0.1',
      port: 6147,
      strictPort: true,
      watch: { ignored: ['**/.nimi/local/**', '**/backend/.venv/**', '**/frontend/.next/**'] },
    },
  });
}

export default rendererConfig('desktop');
