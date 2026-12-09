import assert from 'node:assert/strict';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import { setTimeout as delay } from 'node:timers/promises';
import { preview } from 'vite';

const [modulePath, executablePath] = process.argv.slice(2);
assert.ok(modulePath && executablePath, 'Pass the Playwright index.mjs and the Chrome executable.');
const { chromium } = await import(pathToFileURL(modulePath).href);
const profile = await mkdtemp(join(tmpdir(), 'nightshare-brand-'));
const server = await preview({ build: { outDir: 'dist/viewer' }, preview: { host: '127.0.0.1', port: 0 } });
let context;

try {
  context = await chromium.launchPersistentContext(profile, {
    executablePath, viewport: { width: 348, height: 640 },
    ignoreDefaultArgs: ['--disable-extensions'],
    args: ['--enable-unsafe-extension-debugging'],
  });
  const cdp = await context.browser().newBrowserCDPSession();
  const { id } = await cdp.send('Extensions.loadUnpacked', { path: resolve('dist/extension') });
  const extension = 'chrome-extension://' + id;
  const popup = await context.newPage();
  await popup.goto(extension + '/popup.html');
  await popup.locator('#start:enabled').waitFor();
  assert.equal(await popup.locator('header .brand').innerText(), 'NightShare');
  assert.ok(await popup.locator('.brand img').evaluate(image => image.complete && image.naturalWidth > 0));
  assert.equal(await popup.locator('parsererror').count(), 0);
  assert.equal(await popup.locator('svg > symbol#copyIcon').count(), 1);

  const iconChecks = await popup.evaluate(async () => {
    const { icons, action } = chrome.runtime.getManifest();
    return await Promise.all(Object.entries(icons).map(async ([size, path]) => {
      const image = new Image();
      image.src = chrome.runtime.getURL(path);
      await image.decode();
      const canvas = document.createElement('canvas');
      canvas.width = image.width;
      canvas.height = image.height;
      const drawing = canvas.getContext('2d');
      drawing.drawImage(image, 0, 0);
      const pixels = drawing.getImageData(0, 0, image.width, image.height).data;
      return {
        size: Number(size), width: image.width, height: image.height, alpha: pixels[3],
        hasGlyph: pixels.some((channel, i) => i % 4 === 3 && channel === 255 && pixels[i - 3] < 40),
        action: action.default_icon[size] === path,
      };
    }));
  });
  assert.deepEqual(iconChecks.map(icon => icon.size), [16, 32, 48, 128]);
  for (const icon of iconChecks) {
    assert.equal(icon.width, icon.size);
    assert.equal(icon.height, icon.size);
    assert.equal(icon.alpha, 0);
    assert.ok(icon.action && icon.hasGlyph);
  }

  const engine = await context.newPage();
  await engine.goto(extension + '/offscreen.html');
  const reportPhase = phase => engine.evaluate(value => chrome.runtime.sendMessage({ target: 'worker', action: 'state', phase: value }), phase);
  const assertBadge = async text => {
    for (let i = 0; i < 60; i++) {
      if (await popup.evaluate(() => chrome.action.getBadgeText({})) === text) return;
      await delay(100);
    }
    assert.fail('Expected badge ' + JSON.stringify(text));
  };
  assert.equal((await reportPhase('live')).ok, true);
  await assertBadge('LIVE');
  await reportPhase('idle');
  await assertBadge('');

  await popup.evaluate(() => {
    const link = 'https://example.invalid/#' + 'a'.repeat(64);
    let phase = 'idle';
    chrome.runtime.sendMessage = async ({ action }) => {
      if (action === 'start') {
        phase = 'live';
        return { ok: true, message: 'Transmissão iniciada.' };
      }
      if (action === 'switch') return { ok: true, message: 'Fonte alterada.' };
      if (action === 'stop') return { ok: false, message: 'Falha de conexão.' };
      return { phase, link: phase === 'live' ? link : '', audio: false, prefs: { audio: true }, message: 'Pronto para compartilhar.' };
    };
    Object.defineProperty(navigator.clipboard, 'writeText', { value: async () => {} });
  });
  await popup.locator('#start').focus();
  const outline = await popup.locator('#start').evaluate(node => getComputedStyle(node).outlineStyle);
  assert.equal(outline, 'solid');
  await popup.locator('#start').press('Enter');
  await popup.locator('#popupNotice').getByText('Transmissão iniciada.').waitFor();
  await popup.locator('#copy').click();
  await popup.locator('#popupNotice').getByText('Link copiado.').waitFor();
  await popup.locator('#popupNotice').waitFor({ state: 'hidden' });
  assert.equal(await popup.locator('#audioState').getAttribute('data-tone'), 'warning');
  await popup.locator('#switch').click();
  await popup.locator('#popupNotice').getByText('Fonte alterada.').waitFor();
  await popup.locator('#stop').click();
  await popup.locator('#roomConfirmation button[value="confirm"]').click();
  await popup.locator('#status[data-tone="error"]').getByText('Falha de conexão.').waitFor();
  await popup.locator('#popupNotice').waitFor({ state: 'hidden' });
  assert.equal(await popup.locator('#status').innerText(), 'Falha de conexão.');
  await popup.setViewportSize({ width: 320, height: 640 });
  if (process.env.NIGHTSHARE_POPUP_SCREENSHOT) await popup.screenshot({ path: process.env.NIGHTSHARE_POPUP_SCREENSHOT });
  const size = await popup.evaluate(() => ({
    viewport: innerWidth, scroll: document.documentElement.scrollWidth,
    overflow: [...document.querySelectorAll('body *')].filter(node => node.getBoundingClientRect().right > innerWidth)
      .map(node => [node.id, node.tagName, node.getBoundingClientRect().right]),
  }));
  assert.ok(size.scroll <= size.viewport, JSON.stringify(size));

  const viewer = await context.newPage();
  await viewer.setViewportSize({ width: 1280, height: 800 });
  const origin = 'http://127.0.0.1:' + server.httpServer.address().port;
  await viewer.goto(origin + '/#' + 'a'.repeat(64));
  await viewer.locator('#join').waitFor();
  assert.equal(await viewer.locator('svg > symbol#icon-play').count(), 1);
  assert.equal(await viewer.title(), 'NightShare — Transmissão');
  const formats = ['link[rel=icon][type="image/svg+xml"]', 'link[rel=icon][type="image/png"]', 'link[rel=apple-touch-icon]'];
  for (const selector of formats) {
    const url = await viewer.locator(selector).evaluate(node => node.href);
    const resource = await context.request.get(url);
    assert.ok(resource.ok(), selector);
    assert.match(resource.headers()['content-type'], /image\/(svg\+xml|png)/);
  }
  const contrast = await viewer.evaluate(() => {
    const luminance = color => (color.length === 4 ? color.slice(1).replace(/(.)/g, '$1$1') : color.slice(1))
      .match(/../g).map(value => parseInt(value, 16) / 255)
      .map(value => value <= .04045 ? value / 12.92 : ((value + .055) / 1.055) ** 2.4)
      .reduce((sum, value, index) => sum + value * [.2126, .7152, .0722][index], 0);
    return ['dark', 'light'].map(theme => {
      document.documentElement.dataset.theme = theme;
      const style = getComputedStyle(document.documentElement);
      return [
        ['--on-primary', '--primary', 4.5], ['--text', '--background', 4.5], ['--muted', '--surface', 4.5],
        ['--control-border', '--surface', 3], ['--accent', '--panel', 3], ['--danger-text', '--panel', 4.5],
      ].map(([foreground, background, minimum]) => {
        const values = [foreground, background].map(token => luminance(style.getPropertyValue(token).trim()));
        return { theme, foreground, ratio: (Math.max(...values) + .05) / (Math.min(...values) + .05), minimum };
      });
    }).flat();
  });
  for (const sample of contrast) assert.ok(sample.ratio >= sample.minimum, JSON.stringify(sample));
  await viewer.locator('#theme').selectOption('light');
  assert.equal(await viewer.locator('meta[name=theme-color]').getAttribute('content'), '#f5f5f7');
  await viewer.locator('#theme').selectOption('dark');
  assert.equal(await viewer.locator('meta[name=theme-color]').getAttribute('content'), '#0d0d12');
  await viewer.emulateMedia({ colorScheme: 'light', reducedMotion: 'reduce' });
  await viewer.locator('#theme').selectOption('system');
  assert.equal(await viewer.locator('html').getAttribute('data-theme'), 'light');
  await viewer.emulateMedia({ colorScheme: 'dark', reducedMotion: 'reduce' });
  await viewer.waitForFunction(() => document.documentElement.dataset.theme === 'dark');
  assert.equal(await viewer.locator('.entry-icon').evaluate(node => getComputedStyle(node).animationName), 'none');
  assert.equal(await viewer.locator('.panel').evaluate(node => getComputedStyle(node).transitionDuration.split(',')[0].trim()), '0s');
  console.log('Brand assets, loaded extension, badge, notifications, contrast, themes and reduced motion passed');
} finally {
  await context?.close();
  await new Promise(resolveClose => server.httpServer.close(resolveClose));
  await rm(profile, { recursive: true, force: true, maxRetries: 6 }).catch(() => {});
}
