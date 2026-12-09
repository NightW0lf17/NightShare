import assert from 'node:assert/strict';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { setTimeout as delay } from 'node:timers/promises';
import { createServer } from 'vite';

const [modulePath, target] = process.argv.slice(2);
assert.ok(modulePath && target, 'Pass the Playwright index.mjs and either firefox or a Chromium executable.');
const playwright = await import(pathToFileURL(modulePath).href);
const browserSignals = fileURLToPath(new URL('./fixtures/local-signaling.js', import.meta.url));
process.env.VITE_SUPABASE_URL = 'https://nightshare-test.invalid';
process.env.VITE_SUPABASE_PUBLISHABLE_KEY = 'sb_publishable_test_fixture';
process.env.VITE_STUN_URL = 'stun:127.0.0.1:3478';
process.env.VITE_VIEWER_URL = 'http://127.0.0.1/';
const server = await createServer({
  plugins: [{
    name: 'test-realtime',
    enforce: 'pre',
    resolveId: id => id === './backend.js' ? browserSignals : null,
    transformIndexHtml: () => [{
      tag: 'script',
      injectTo: 'head-prepend',
      children: `
        window.testPeers = [];
        window.RTCPeerConnection = class extends window.RTCPeerConnection {
          constructor(...args) { super(...args); window.testPeers.push(this); }
        };
      `,
    }],
  }],
  optimizeDeps: { noDiscovery: true },
  server: { host: '127.0.0.1', port: 0, watch: null },
});
let browser;
async function until(fn, predicate, name) {
  for (let retries = 0; retries < 140; retries++) {
    const value = await fn();
    if (predicate(value)) return value;
    await delay(125);
  }
  throw new Error('Timed out: ' + name);
}

try {
  for (const module of ['/src/viewer.js', '/src/offscreen.js']) {
    assert.match((await server.transformRequest(module)).code, /tests\/fixtures\/local-signaling\.js/);
  }
  await server.listen();
  const origin = 'http://127.0.0.1:' + server.httpServer.address().port;
  browser = target === 'firefox'
    ? await playwright.firefox.launch({ firefoxUserPrefs: { 'media.autoplay.default': 0 } })
    : await playwright.chromium.launch({
      executablePath: target,
      args: ['--disable-background-timer-throttling', '--autoplay-policy=no-user-gesture-required'],
    });
  console.log('Browser ' + browser.version());
  const page = await browser.newPage({ viewport: { width: 1440, height: 960 } });
  await page.goto(origin + '/tests/fixtures/local-host.html');
  const evaluate = expression => page.evaluate(expression);
  async function wait(expression, name) {
    try { return await until(() => evaluate(expression), Boolean, name); }
    catch (error) {
      const views = await evaluate(`window.viewers?.map(frame => ({
        state: frame.contentDocument?.getElementById('state')?.textContent,
        status: frame.contentDocument?.getElementById('status')?.textContent,
        hashLength: frame.contentWindow.location.hash.length,
        video: frame.contentDocument?.getElementById('video')?.videoWidth,
        focus: frame.contentDocument?.activeElement?.id,
        controls: frame.contentDocument?.getElementById('player')?.dataset.controls,
        peers: frame.contentWindow.testPeers?.map(peer => [peer.connectionState, peer.signalingState, peer.iceConnectionState]),
      }))`);
      throw new Error(error.message + ' ' + JSON.stringify(views));
    }
  }
  const read = (slot, id, suffix) => 'node(' + slot + ', ' + JSON.stringify(id) + ')' + suffix;
  const click = (slot, id) => evaluate(read(slot, id, '.click()'));
  const element = (slot, id) => page.frameLocator('iframe').nth(slot).locator('#' + id);
  const press = (slot, key) => element(slot, 'player').press(key);
  const change = (slot, id, value) => evaluate(
    'node(' + slot + ', ' + JSON.stringify(id) + ").value=" + JSON.stringify(value) + "; node(" +
    slot + ', ' + JSON.stringify(id) + ").dispatchEvent(new Event('change'))");

  await wait('window.hostStarted?.ok', 'synthetic host started');
  await evaluate(`
    window.viewers = [];
    window.node = (slot, id) => viewers[slot]?.contentDocument?.getElementById(id);
    window.addViewer = (hash, width, height) => {
      const frame = document.createElement('iframe');
      frame.allowFullscreen = true;
      frame.src = '/#' + hash;
      frame.style.cssText = 'display:block;border:0;width:' + width + 'px;height:' + height + 'px';
      viewers.push(frame);
      document.body.append(frame);
    };
    addViewer('invalid', 450, 760);
  `);
  await wait("node(0, 'state')?.textContent === 'Link inválido' && node(0, 'join').hidden", 'invalid syntax');
  await evaluate("viewers[0].contentWindow.location.hash = 'b'.repeat(64)");
  await wait("!node(0, 'join').hidden", 'valid format');
  await click(0, 'join');
  await wait("node(0, 'state').textContent === 'Link inválido'", 'unknown invite');
  await evaluate("viewers[0].contentWindow.location.hash = 'a'.repeat(64); addViewer('a'.repeat(64), 1200, 750)");
  await wait("[0,1].every(slot => node(slot, 'state')?.textContent === 'Convite privado' && node(slot, 'join')?.onclick)", 'viewer interfaces loaded');
  await evaluate(`viewers[0].contentWindow.eval(\`
    (() => {
      const video = document.getElementById('video');
      video.play = () => {
        delete video.play;
        return Promise.reject(new DOMException('Test playback policy', 'NotAllowedError'));
      };
    })();
  \`)`);
  await click(0, 'join');
  await click(1, 'join');
  await wait("node(0, 'playbackNotice').dataset.state === 'blocked' && !node(0, 'resume').hidden", 'autoplay fallback after simulated policy rejection');
  await element(0, 'resume').click();
  for (const slot of [0, 1]) {
    await wait(read(slot, 'video', '.videoWidth === 1280 && !') + read(slot, 'video', '.paused'), 'video playing for viewer ' + slot);
    await wait(read(slot, 'headCount', ".textContent === '2'"), 'total viewer count');
    await wait(read(slot, 'codec', ".textContent.startsWith('video/')"), 'video codec from getStats');
  }
  const audioBytes = slot => evaluate(`viewers[${slot}].contentWindow.testPeers.at(-1).getStats().then(report =>
    [...report.values()].find(row => row.type === 'inbound-rtp' && row.kind === 'audio')?.bytesReceived || 0)`);
  const initialAudio = await until(() => audioBytes(0), bytes => bytes > 0, 'received audio media');
  console.log('Entry, real video and audio, invalid invites and two connected viewers');

  const captureBeforeCancel = await evaluate("engineCommand('status')");
  await evaluate('window.cancelNextCapture = true');
  const cancelled = await evaluate("engineCommand('switch')");
  assert.equal(cancelled.ok, false);
  assert.match(cancelled.message, /Seleção cancelada/);
  const captureAfterCancel = await evaluate("engineCommand('status')");
  assert.equal(captureAfterCancel.phase, 'live');
  assert.equal(captureAfterCancel.link, captureBeforeCancel.link);
  await until(() => audioBytes(0), bytes => bytes > initialAudio, 'audio survives selection cancellation');
  console.log('A simulated picker cancellation preserves the live room and audio');

  assert.equal(await evaluate("node(0, 'viewerChatSection').hidden"), true);
  assert.equal((await evaluate("engineCommand('manage', {operation:'settings', options:{limit:4,locked:false,chat:true}})")).ok, true);
  await wait("!node(0, 'viewerChatSection').hidden && !node(1, 'viewerChatSection').hidden", 'host activates chat');
  await evaluate(`{
    const form = node(0, 'viewerChat').querySelector('form');
    form.querySelector('input').value = '<b>Mensagem sem HTML</b>';
    form.requestSubmit();
  }`);
  await wait("node(1, 'viewerChat').textContent.includes('<b>Mensagem sem HTML</b>')", 'peer chat message as literal text');
  assert.equal(await evaluate("node(1, 'viewerChat').querySelector('ol b')"), null);
  assert.equal(await evaluate("node(1, 'viewerChat').querySelector('.chat-count').textContent"), '1 não lidas');
  assert.equal(await evaluate("engineCommand('chat',{text:'Mensagem do anfitrião'}).then(result=>result.ok)"), true);
  assert.equal(await evaluate("engineCommand('chat',{text:'Segunda mensagem imediata'}).then(result=>result.ok)"), false);
  assert.equal((await evaluate("engineCommand('manage', {operation:'rotate', options:{}})")).ok, true);
  assert.equal(await evaluate("engineCommand('status').then(result=>new URL(result.link).hash === '#' + 'c'.repeat(64))"), true);
  assert.equal(await evaluate("viewers[0].contentWindow.testPeers.length === 1 && !node(0, 'video').paused"), true);
  assert.equal((await evaluate("engineCommand('manage', {operation:'settings', options:{limit:4,locked:false,chat:false}})")).ok, true);
  await wait("node(0, 'viewerChatSection').hidden && node(1, 'viewerChat').querySelector('ol').children.length === 0", 'chat disabled and cleared');
  console.log('Chat, text-only rendering, rate limit and invite rotation while streaming');

  assert.equal(await evaluate("node(0, 'video').controls"), false);
  await press(0, 'k');
  await wait("node(0, 'video').paused && !node(0, 'playerPaused').hidden && node(0, 'playerLive').hidden", 'local pause');
  assert.equal(await evaluate("node(1, 'video').paused || viewers[0].contentWindow.testPeers.length !== 1"), false);
  await press(0, 'Space');
  await wait("!node(0, 'video').paused && !node(0, 'playerLive').hidden", 'local resume');

  await evaluate("node(0, 'volume').value='35'; node(0, 'volume').dispatchEvent(new Event('input'))");
  await press(0, 'ArrowUp');
  assert.equal(await evaluate("node(0, 'video').volume"), 0.4);
  await element(0, 'volume').press('ArrowUp');
  assert.equal(await evaluate("node(0, 'video').volume"), 0.41);
  await press(0, 'm');
  assert.equal(await evaluate("node(0, 'video').muted && node(1, 'video').volume === 1"), true);
  await click(0, 'mute');
  assert.equal(await evaluate("!node(0, 'video').muted && node(0, 'video').volume === 0.41"), true);
  await evaluate("node(0, 'volume').value='0'; node(0, 'volume').dispatchEvent(new Event('input'))");
  await click(0, 'mute');
  assert.equal(await evaluate("!node(0, 'video').muted && node(0, 'video').volume === 0.41"), true);
  await press(0, 'm');

  await element(0, 'video').hover({ position: { x: 40, y: 40 } });
  await wait("node(0, 'player').dataset.controls === 'hidden' && viewers[0].contentWindow.getComputedStyle(node(0, 'playerControls')).pointerEvents === 'none'", 'three-second auto-hide and no invisible click target');
  await element(0, 'player').focus();
  await page.keyboard.press('Tab');
  await wait("node(0, 'player').dataset.controls === 'visible' && node(0, 'playerChrome').contains(viewers[0].contentDocument.activeElement)", 'keyboard focus reveals player controls');
  await delay(3200);
  assert.equal(await evaluate("node(0, 'player').dataset.controls"), 'visible');
  await press(0, '?');
  assert.equal(await evaluate("node(0, 'shortcutHelp').open"), true);
  await element(0, 'shortcutHelp').press('Escape');
  await wait("!node(0, 'shortcutHelp').open", 'escape closes keyboard help');
  console.log('Local pause and resume, volume, mute, shortcuts, idle controls and keyboard focus');

  assert.equal(await evaluate("Array.from(node(0, 'quality').options, x => x.value).join(',')"), 'auto,480,720');
  await click(0, 'playerSettings');
  await delay(3200);
  assert.equal(await evaluate("node(0, 'player').dataset.controls === 'visible' && !node(0, 'playerMenu').hidden"), true);
  await change(0, 'playerQuality', '480');
  await wait("node(0, 'video').videoHeight > 0 && node(0, 'video').videoHeight <= 480 && !node(0, 'quality').disabled", 'actual individual resolution change');
  assert.equal(await evaluate("node(0, 'quality').value === '480' && node(0, 'playerQuality').value === '480'"), true);
  assert.equal(await evaluate("node(1, 'video').videoWidth"), 1280);
  await until(() => audioBytes(0), bytes => bytes > initialAudio, 'audio continuity after changing quality');
  assert.equal(await evaluate("viewers[0].contentWindow.testPeers.length"), 1);
  await change(0, 'quality', 'auto');
  await wait("node(0, 'video').videoWidth === 1280", 'quality recovery to auto');
  assert.equal(await evaluate("node(0, 'playerQuality').value"), 'auto');
  await click(0, 'showStats');
  await wait("!node(0, 'playerStats').hidden && node(0, 'playerStats').querySelector('[data-stat=audioCodec]').textContent.startsWith('audio/')", 'advanced overlay shows real audio codec');
  assert.equal(await evaluate("node(0, 'playerStats').querySelector('[data-stat=codec]').textContent === node(0, 'codec').textContent"), true);
  await click(0, 'showStats');
  assert.equal(await evaluate("node(0, 'playerStats').hidden"), true);
  await evaluate("node(0, 'video').dispatchEvent(new PointerEvent('pointerdown', { bubbles:true, pointerType:'mouse' }))");
  assert.equal(await evaluate("node(0, 'playerMenu').hidden"), true);
  await evaluate(`{
    node(0, 'player').focus();
    const frame = viewers[0].contentWindow;
    node(0, 'video').dispatchEvent(new frame.PointerEvent('pointermove', { bubbles:true, pointerType:'mouse' }));
    node(0, 'video').dispatchEvent(new frame.PointerEvent('pointerdown', { bubbles:true, pointerType:'touch' }));
    node(0, 'video').click();
  }`);
  assert.equal(await evaluate("node(0, 'player').dataset.controls"), 'hidden');
  await click(0, 'video');
  assert.equal(await evaluate("node(0, 'player').dataset.controls"), 'visible');
  const hostUpdate = await evaluate("engineCommand('quality', { prefs: { quality:'480', fps:'30', profile:'games' } })");
  assert.equal(hostUpdate.ok, true);
  await wait("Array.from(node(0, 'quality').options, x => x.value).join(',') === 'auto,480' && node(1, 'video').videoHeight <= 480", 'host changes available quality');
  console.log('Individual quality changes, host ceiling, audio continuity and return to auto');

  await click(0, 'togglePanel');
  assert.equal(await evaluate("node(0, 'panel').hidden"), false);
  await change(0, 'theme', 'light');
  assert.equal(await evaluate("viewers[0].contentDocument.documentElement.dataset.theme"), 'light');
  assert.equal(await evaluate("viewers[0].contentDocument.documentElement.scrollWidth <= viewers[0].clientWidth"), true);
  assert.equal(await evaluate("node(0, 'panel').getBoundingClientRect().top >= node(0, 'video').getBoundingClientRect().bottom - 1"), true);
  for (const [width, height] of [[360, 640], [640, 360], [800, 1080], [1366, 768], [1920, 1080], [2560, 1440], [3440, 1440], [3840, 2160]]) {
    await evaluate("Object.assign(viewers[0].style, {width:'" + width + "px', height:'" + height + "px'})");
    await wait("viewers[0].contentWindow.innerWidth === " + width, 'viewport resized');
    assert.equal(await evaluate("viewers[0].contentDocument.documentElement.scrollWidth <= viewers[0].clientWidth"), true);
    assert.equal(await evaluate("viewers[0].contentWindow.getComputedStyle(node(0, 'video')).objectFit"), 'contain');
    assert.equal(await evaluate("viewers[0].contentWindow.testPeers.length"), 1);
  }
  await evaluate("Object.assign(viewers[0].style, {width:'450px', height:'760px'})");
  await change(0, 'theme', 'dark');
  assert.equal(await evaluate("viewers[0].contentDocument.documentElement.dataset.theme"), 'dark');
  await change(0, 'theme', 'system');
  assert.equal(await evaluate("viewers[0].contentDocument.documentElement.dataset.theme === (viewers[0].contentWindow.matchMedia('(prefers-color-scheme: dark)').matches ? 'dark' : 'light')"), true);
  await change(0, 'theme', 'light');
  await press(1, 't');
  assert.equal(await evaluate("node(1, 'panel').hidden && viewers[1].contentDocument.body.hasAttribute('data-cinema')"), true);
  await wait("node(1, 'player').dataset.controls === 'hidden'", 'controls hide in cinema');
  await press(1, 'Escape');
  assert.equal(await evaluate("node(1, 'panel').hidden"), false);
  const before = await evaluate("node(1, 'video').getBoundingClientRect().width");
  await click(1, 'togglePanel');
  await wait("node(1, 'video').getBoundingClientRect().width > " + before, 'video expands after the panel closes');
  assert.equal(await evaluate("node(1, 'video').paused"), false);
  await element(1, 'video').hover({ position: { x: 40, y: 40 } });
  if (process.env.NIGHTSHARE_VIEWER_SCREENSHOT) {
    await page.locator('iframe').nth(1).screenshot({ path: process.env.NIGHTSHARE_VIEWER_SCREENSHOT });
  }
  await element(1, 'fullscreenToggle').click();
  await wait("viewers[1].contentDocument.fullscreenElement === node(1, 'player') && node(1, 'panel').hidden", 'entire player enters native fullscreen');
  await wait("node(1, 'player').dataset.controls === 'hidden' && viewers[1].contentWindow.getComputedStyle(node(1, 'video')).cursor === 'none'", 'cursor hides in fullscreen');
  await element(1, 'video').hover({ position: { x: 65, y: 55 } });
  await wait("node(1, 'player').dataset.controls === 'visible'", 'motion reveals fullscreen controls');
  await element(1, 'fullscreenToggle').click();
  await wait("!viewers[1].contentDocument.fullscreenElement && node(1, 'panel').hidden", 'fullscreen exit restores prior collapsed panel');
  await evaluate(`{
    const doc = viewers[1].contentDocument;
    for (const property of ['fullscreenEnabled', 'webkitFullscreenEnabled']) Object.defineProperty(doc, property, { configurable:true, value:false });
  }`);
  await press(1, 'f');
  assert.equal(await evaluate("node(1, 'player').hasAttribute('data-fullscreen-fallback')"), true);
  await press(1, 'Escape');
  assert.equal(await evaluate("node(1, 'player').hasAttribute('data-fullscreen-fallback')"), false);
  await evaluate("delete viewers[1].contentDocument.fullscreenEnabled; delete viewers[1].contentDocument.webkitFullscreenEnabled");
  await element(1, 'video').dblclick({ position: { x: 50, y: 50 } });
  await wait("viewers[1].contentDocument.fullscreenElement === node(1, 'player')", 'double click enters fullscreen');
  await press(1, 'Escape');
  await wait("!viewers[1].contentDocument.fullscreenElement", 'escape exits fullscreen');
  assert.equal(await evaluate("viewers[1].contentWindow.testPeers.length"), 1);

  if (!await evaluate("node(1, 'pipToggle').hidden")) {
    await element(1, 'video').hover({ position: { x: 60, y: 60 } });
    await element(1, 'pipToggle').click();
    await wait("viewers[1].contentDocument.pictureInPictureElement === node(1, 'video') && node(1, 'pipToggle').getAttribute('aria-pressed') === 'true'", 'native picture-in-picture');
    assert.equal(await evaluate("node(1, 'video').paused"), false);
    await press(1, 'p');
    await wait("!viewers[1].contentDocument.pictureInPictureElement && node(1, 'pipToggle').getAttribute('aria-pressed') === 'false'", 'exit native picture-in-picture');
    console.log('Native Picture-in-Picture entered and exited');
  } else {
    assert.equal(await evaluate("viewers[1].contentDocument.pictureInPictureEnabled === true"), false);
    console.log('Picture-in-Picture control hidden because the browser exposes no API');
  }
  if (target !== 'firefox') {
    await evaluate("node(1, 'video').dispatchEvent(new viewers[1].contentWindow.Event('waiting'))");
    await wait("!node(1, 'playbackNotice').hidden && node(1, 'playerLive').hidden", 'waiting for video hides the live indicator');
    await wait("node(1, 'playbackStatus').textContent.includes('demorando') && !node(1, 'resume').hidden", 'long wait offers playback retry');
    await evaluate("node(1, 'video').dispatchEvent(new viewers[1].contentWindow.Event('playing'))");
    await wait("node(1, 'playbackNotice').hidden", 'player recovers from buffering');
  }
  await evaluate("addViewer('invalid', 360, 680)");
  await wait("node(2, 'theme')?.value === 'light' && node(2, 'panel').hidden && node(2, 'video').volume === 0.41 && node(2, 'video').muted", 'theme, panel, volume and mute persist for a fresh page');
  console.log('Themes, responsive layout, cinema, fullscreen, cursor and persistence');

  await evaluate("viewers[2].contentWindow.location.hash = 'a'.repeat(64)");
  await wait("!node(2, 'join').hidden", 'old invite looks well-formed');
  await click(2, 'join');
  await wait("node(2, 'state').textContent === 'Convite invalidado'", 'rotated link rejects new viewer');
  await evaluate("viewers[2].contentWindow.location.hash = 'c'.repeat(64)");
  await wait("!node(2, 'join').hidden", 'new invite is available');
  await click(2, 'join');
  await wait("node(2, 'state').textContent === 'Ao vivo' && node(1, 'headCount').textContent === '3'", 'new invite admits viewer');
  assert.equal(await evaluate(`engineCommand('status').then(result =>
    engineCommand('manage', {operation:'kick', options:{ticket:result.participants.at(-1).ticket}})).then(result=>result.ok)`), true);
  await wait("node(2, 'state').textContent === 'Acesso removido' && node(2, 'video').srcObject === null && node(1, 'headCount').textContent === '2'", 'viewer revocation closes only that connection');
  console.log('Rotated invitation rejects new entry and revocation closes the selected peer');

  async function reconnectAndLeave() {
    await evaluate(`viewers[0].contentWindow.eval(\`
      (() => {
        const peer = testPeers.at(-1);
        Object.defineProperty(peer, 'connectionState', { value: 'failed' });
        peer.onconnectionstatechange();
      })();
    \`)`);
    await wait("node(0, 'state').textContent === 'Reconectando'", 'reconnection feedback');
    await wait("viewers[0].contentWindow.testPeers.length === 2 && node(0, 'state').textContent === 'Ao vivo' && node(0, 'headCount').textContent === '2'", 'automatic reconnection');
    await click(0, 'leave');
    await wait("node(0, 'status').textContent.includes('Você saiu') && node(1, 'headCount').textContent === '1'", 'leave and count fall');
  }

  const soakSeconds = Number(process.env.NIGHTSHARE_SOAK_SECONDS || 0);
  if (soakSeconds > 0) {
    assert.notEqual(target, 'firefox', 'Resource measurement uses the Chromium DevTools protocol.');
    const browserCdp = await browser.newBrowserCDPSession();
    const pageCdp = await page.context().newCDPSession(page);
    const samples = [];
    const hostUpload = async () => await evaluate("engineCommand('status').then(s=>s.stats?.upload || 0)");
    const totalCpu = async () => {
      const { processInfo } = await browserCdp.send('SystemInfo.getProcessInfo');
      return processInfo.reduce((total, process) => total + process.cpuTime, 0);
    };
    async function sampleAudience(count, slot) {
      const uploadBefore = await hostUpload();
      const cpuBefore = await totalCpu();
      const start = performance.now();
      await until(() => audioBytes(slot), bytes => bytes > 0, 'audio received by viewer');
      await delay(6000);
      const seconds = (performance.now() - start) / 1000;
      const { usedSize } = await pageCdp.send('Runtime.getHeapUsage');
      console.log(JSON.stringify({ phase: 'audience', count, seconds, uploadMbps: (await hostUpload() - uploadBefore) * 8 / 1e6 / seconds,
        browserCpuCores: (await totalCpu() - cpuBefore) / seconds, heapBytes: usedSize }));
    }
    const loaded = await hostUpload();
    await sampleAudience(2, 1);
    for (let count = 3; count <= 4; count++) {
      const slot = count;
      await evaluate("addViewer('c'.repeat(64), 680, 500)");
      await wait("node(" + slot + ", 'join')?.onclick && !node(" + slot + ", 'join').hidden", 'extra viewer ready');
      await click(slot, 'join');
      await wait("node(1, 'headCount').textContent === '" + count + "'", 'active viewer count ' + count);
      await sampleAudience(count, slot);
    }
    assert.ok(await hostUpload() > loaded);
    await click(3, 'leave');
    await click(4, 'leave');
    await wait("node(1, 'headCount').textContent === '2'", 'extra viewers released');

    await reconnectAndLeave();
    await sampleAudience(1, 1);
    const link = await evaluate("engineCommand('status').then(s=>s.link)");
    const initialAudioBytes = await audioBytes(1);
    const initialUpload = await hostUpload();
    const initialCpu = await totalCpu();
    const started = performance.now();
    await evaluate('fixtureMetrics.failNextHeartbeat = true');
    while (true) {
      const elapsed = (performance.now() - started) / 1000;
      const stats = await evaluate(`viewers[1].contentWindow.testPeers[0].getStats().then(report => {
        const video = [...report.values()].find(row=>row.type==='inbound-rtp' && row.kind==='video');
        return { width:video?.frameWidth, height:video?.frameHeight, framesDecoded:video?.framesDecoded };
      })`);
      const upload = await hostUpload();
      const cpu = await totalCpu();
      const audio = await audioBytes(1);
      const { usedSize } = await pageCdp.send('Runtime.getHeapUsage');
      assert.equal(await evaluate("node(1, 'state').textContent"), 'Ao vivo');
      assert.equal(await evaluate("engineCommand('status').then(s=>s.link)"), link);
      if (samples.length) {
        assert.ok(audio > samples.at(-1).audio, 'audio advances during soak');
        assert.ok(stats.framesDecoded > samples.at(-1).framesDecoded, 'video advances during soak');
        assert.ok(upload >= samples.at(-1).upload);
      }
      const entry = { seconds: Math.round(elapsed), ...stats, audio, upload, cpu, heapBytes: usedSize };
      samples.push(entry);
      console.log(JSON.stringify({ phase: 'soak-sample', ...entry }));
      if (elapsed >= soakSeconds) break;
      await delay(Math.max(50, Math.min(60, soakSeconds - elapsed) * 1000));
    }
    assert.ok(await audioBytes(1) > initialAudioBytes);
    const duration = (performance.now() - started) / 1000;
    const heartbeats = await evaluate('fixtureMetrics');
    assert.equal(heartbeats.failedHeartbeats, 1);
    assert.ok(heartbeats.heartbeats > 1);
    console.log(JSON.stringify({ phase: 'soak-complete', duration, heartbeats, samples: samples.length,
      uploadMbps: (await hostUpload() - initialUpload) * 8 / 1e6 / duration,
      browserCpuCores: (await totalCpu() - initialCpu) / duration }));
  } else {
    await reconnectAndLeave();
  }
  assert.equal((await evaluate('finishHost()')).ok, true);
  await wait("node(1, 'state').textContent === 'Transmissão encerrada' && node(1, 'video').srcObject === null", 'host ending the stream');
  await click(1, 'join');
  await wait("node(1, 'status').textContent.includes('expirou')", 'closed room rejects reentry');
  console.log('Automatic reconnection after simulated failure, departure and host shutdown');

} finally {
  await browser?.close();
  await server.close();
}
