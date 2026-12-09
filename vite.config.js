import { readFileSync } from 'node:fs';
import { defineConfig, loadEnv } from 'vite';

export default defineConfig(({ mode }) => {
  const key = loadEnv(mode, process.cwd(), 'VITE_').VITE_SUPABASE_PUBLISHABLE_KEY;
  if (key && !key.startsWith('sb_publishable_')) {
    let role;
    try { role = JSON.parse(Buffer.from(key.split('.')[1], 'base64url').toString()).role; }
    catch { /* Reject unknown key formats. */ }
    if (role !== 'anon') throw new Error('Use somente uma chave publicável ou uma chave legada anon no frontend.');
  }
  const extension = mode === 'extension';
  return {
    base: './',
    publicDir: extension ? false : 'public',
    build: {
      assetsInlineLimit: file => file.endsWith('symbol.svg') ? false : undefined,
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
      name: 'nightshare-manifest',
      generateBundle() {
        const manifest = readFileSync('manifest.json', 'utf8');
        this.emitFile({
          type: 'asset',
          fileName: 'manifest.json',
          source: manifest,
        });
        for (const fileName of Object.values(JSON.parse(manifest).icons)) {
          this.emitFile({ type: 'asset', fileName, source: readFileSync('public/' + fileName) });
        }
      },
    }] : [],
  };
});
