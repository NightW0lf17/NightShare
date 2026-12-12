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
          ? { popup: 'popup.html', offscreen: 'offscreen.html', background: 'src/background.js' }
          : { viewer: 'index.html' },
        output: {
          entryFileNames: '[name].js',
        },
      },
    },
    plugins: extension ? [{
      name: 'nightshare-manifest',
      generateBundle() {
        this.emitFile({
          type: 'asset',
          fileName: 'manifest.json',
          source: readFileSync('manifest.json', 'utf8'),
        });
        for (const fileName of Object.values(JSON.parse(readFileSync('manifest.json','utf8')).icons)) {
          this.emitFile({ type: 'asset', fileName, source: readFileSync('public/' + fileName) });
        }
      },
    }] : [],
  };
});
