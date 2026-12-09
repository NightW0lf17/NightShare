import { readFileSync } from 'node:fs';
import { defineConfig } from 'vite';

export default defineConfig(({ mode }) => {
  const extension = mode === 'extension';
  return {
    base: './',
    build: {
      outDir: extension ? 'dist/extension' : 'dist/viewer',
      rollupOptions: {
        input: extension
          ? { offscreen: 'offscreen.html', popup: 'popup.html', background: 'src/background.js' }
          : { viewer: 'index.html' },
        output: {
          entryFileNames: '[name].js',
        },
      },
    },
    plugins: extension ? [{
      name: 'fluxshare-manifest',
      generateBundle() {
        this.emitFile({
          type: 'asset',
          fileName: 'manifest.json',
          source: readFileSync('manifest.json', 'utf8'),
        });
      },
    }] : [],
  };
});
