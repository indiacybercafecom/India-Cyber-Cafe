import fs from 'fs';
import path from 'path';
import tailwindcss from '@tailwindcss/vite';
import react from '@vitejs/plugin-react';
import { defineConfig } from 'vite';

const copyManifestPlugin = () => ({
  name: 'copy-ext-manifest',
  closeBundle() {
    const src = path.resolve(__dirname, 'manifest.json');
    const dest = path.resolve(__dirname, 'dist', 'manifest.json');
    fs.mkdirSync(path.dirname(dest), { recursive: true });
    fs.copyFileSync(src, dest);
  },
});

export default defineConfig({
  root: __dirname,
  base: './',
  publicDir: path.resolve(__dirname, 'public'),
  plugins: [react(), tailwindcss(), copyManifestPlugin()],
  resolve: {
    alias: {
      'react-router-dom': path.resolve(__dirname, 'src/shared/routerShim.tsx'),
    },
  },
  worker: {
    format: 'es',
  },
  build: {
    outDir: path.resolve(__dirname, 'dist'),
    emptyOutDir: true,
    target: 'es2022',
    modulePreload: false,
    rollupOptions: {
      input: {
        popup: path.resolve(__dirname, 'popup/index.html'),
        sidepanel: path.resolve(__dirname, 'sidepanel/index.html'),
        'service-worker': path.resolve(__dirname, 'background/service-worker.ts'),
      },
      output: {
        entryFileNames: (chunk) =>
          chunk.name === 'service-worker' ? 'background/service-worker.js' : 'assets/[name]-[hash].js',
        chunkFileNames: 'assets/[name]-[hash].js',
        assetFileNames: 'assets/[name]-[hash][extname]',
      },
    },
  },
});
