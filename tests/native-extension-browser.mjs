import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import { mkdtemp, rm, copyFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { randomUUID } from 'node:crypto';
import { setTimeout as delay } from 'node:timers/promises';
import { build } from 'vite';

const [modulePath, executablePath] = process.argv.slice(2);
assert.ok(modulePath && executablePath, 'Pass Playwright index.mjs and a Chromium executable');
const { chromium } = await import(pathToFileURL(modulePath).href);
const directory = await mkdtemp(join(tmpdir(), 'nightshare-native-'));
const title = 'NightShare isolated test ' + randomUUID();
const source = fileURLToPath(new URL('./fixtures/local-signaling.js', import.meta.url));
const server = createServer((request, response) => {
  response.setHeader('content-type', 'text/html');
  response.end('<!doctype html><meta charset="utf-8"><canvas width="960" height="540"></canvas>');
});
await new Promise(resolveListen => server.listen(0, '127.0.0.1', resolveListen));
const origin = 'http://127.0.0.1:' + server.address().port;
process.env.VITE_SUPABASE_URL = 'https://nightshare-test.invalid';
process.env.VITE_SUPABASE_PUBLISHABLE_KEY = 'sb_publishable_test_fixture';
process.env.VITE_VIEWER_URL = origin;
process.env.VITE_STUN_URL = 'stun:127.0.0.1:3478';
let context;
async function waitFor(read, accept, message) {
  for (let i = 0; i < 100; i++) {
    const result = await read();
    if (accept(result)) return result;
    await delay(150);
  }
  throw new Error(message);
}
try {
  const outDir = join(directory, 'extension');
  await build({ mode: 'extension', logLevel: 'error',
    plugins: [{ name: 'native-test-realtime', enforce: 'pre', resolveId: id => id === './backend.js' ? source : null }],
    build: { outDir, rollupOptions: { input: { viewer: resolve('index.html') } } },
  });
  await copyFile('public/brand/apple-touch-icon.png', join(outDir, 'brand', 'apple-touch-icon.png'));
  context = await chromium.launchPersistentContext(join(directory, 'profile'), {
    executablePath, headless: process.env.NIGHTSHARE_NATIVE_HEADED !== '1', viewport: { width: 960, height: 650 },
    ignoreDefaultArgs: ['--disable-extensions', '--mute-audio'],
    args: ['--enable-unsafe-extension-debugging', '--auto-select-tab-capture-source-by-title=' + title,
      '--autoplay-policy=no-user-gesture-required', '--disable-background-timer-throttling'],
  });
  console.log('Browser ' + context.browser().version());
  const cdp = await context.browser().newBrowserCDPSession();
  const { id } = await cdp.send('Extensions.loadUnpacked', { path: outDir });
  const extension = 'chrome-extension://' + id;
  const first = await context.newPage();
  await first.goto(origin);
  async function setupSource(page, name, frequency) {
    await page.evaluate(({ name, frequency }) => {
      document.title = name;
      const canvas = document.querySelector('canvas');
      const draw = canvas.getContext('2d');
      let frame = 0;
      setInterval(() => {
        draw.fillStyle = '#252443';
        draw.fillRect(0, 0, 960, 540);
        draw.fillStyle = '#ddd4ff';
        draw.fillRect(frame++ % 800, 40, 140, 420);
      }, 33);
      const audio = new AudioContext();
      const gain = audio.createGain();
      gain.gain.value = .03;
      const merger = audio.createChannelMerger(2);
      merger.connect(gain).connect(audio.destination);
      const oscillators = [frequency, frequency + 250].map((frequency, channel) => {
        const oscillator = audio.createOscillator();
        oscillator.frequency.value = frequency;
        oscillator.connect(merger, 0, channel);
        oscillator.start();
        return oscillator;
      });
      window.nightshareTone = { audio, oscillators };
    }, { name, frequency });
  }
  await setupSource(first, title, 440);
  await first.waitForFunction(() => window.nightshareTone.audio.state === 'running');
  let popup = await context.newPage();
  await popup.goto(extension + '/popup.html');
  await popup.locator('#start:enabled').waitFor();
  await popup.locator('#start').click();
  const status = page => page.evaluate(() => chrome.runtime.sendMessage({ target: 'worker', action: 'status', includeStats: true }));
  const before = await waitFor(() => status(popup), state => {
    if (state.phase === 'error') throw new Error(state.message);
    return state.phase === 'live' && !!state.link && !state.busy;
  }, 'Capture did not reach the live state.');
  await waitFor(() => popup.evaluate(() => chrome.action.getBadgeText({})), value => value === 'LIVE', 'LIVE badge missing');
  console.log(JSON.stringify({ phase: 'capture', width: before.width || null, height: before.height || null, fps: before.fps || null, audio: before.audio }));

  const viewer = await context.newPage();
  await viewer.addInitScript(() => {
    const Native = window.RTCPeerConnection;
    window.releaseTestPeers = [];
    window.RTCPeerConnection = class extends Native {
      constructor(configuration) { super(configuration); window.releaseTestPeers.push(this); }
    };
  });
  await viewer.goto(extension + '/index.html' + new URL(before.link).hash);
  await viewer.locator('#join').click();
  await viewer.waitForFunction(() => document.querySelector('video').videoWidth > 0 && !document.querySelector('video').paused);
  console.log(await viewer.locator('video').evaluate(video => 'Native tab decoded at ' + video.videoWidth + ' × ' + video.videoHeight));
  assert.equal(before.audio, true, 'The browser did not provide a tab audio track');
  const audioSample = () => viewer.evaluate(async () => {
    const rows = [...(await window.releaseTestPeers.at(-1).getStats()).values()];
    const audio = rows.find(row => row.type === 'inbound-rtp' && row.kind === 'audio');
    return { bytes: audio?.bytesReceived ?? 0, energy: audio?.totalAudioEnergy ?? null };
  });
  let audioBefore;
  try { audioBefore = await waitFor(audioSample, sample => sample.bytes > 0 && sample.energy > 0, 'No received tab audio energy.'); }
  catch (error) {
    console.log(JSON.stringify({ phase: 'native-audio-observation', ...await audioSample() }));
    throw error;
  }
  await viewer.evaluate(async () => {
    const context = new AudioContext();
    const audio = context.createMediaStreamSource(document.querySelector('video').srcObject);
    const splitter = context.createChannelSplitter(2);
    const muted = context.createGain();
    muted.gain.value = 0;
    muted.connect(context.destination);
    audio.connect(splitter);
    const analyzers = [0, 1].map(channel => {
      const analyzer = context.createAnalyser();
      analyzer.fftSize = 4096;
      splitter.connect(analyzer, channel);
      analyzer.connect(muted);
      return analyzer;
    });
    window.releaseTestAudio = { context, analyzers };
    await context.resume();
  });
  const peaks = () => viewer.evaluate(() => window.releaseTestAudio.analyzers.map(analyzer => {
    const buffer = new Float32Array(analyzer.frequencyBinCount);
    analyzer.getFloatFrequencyData(buffer);
    let peak = 0;
    for (let bin = 1; bin < buffer.length; bin++) if (buffer[bin] > buffer[peak]) peak = bin;
    return Math.round(peak * window.releaseTestAudio.context.sampleRate / analyzer.fftSize);
  }));
  const near = (frequency, expected) => Math.abs(frequency - expected) < 30;
  async function verifySourceAudio(phase, expected) {
    const frequencies = await waitFor(peaks, values => values.every((value, channel) => near(value, expected[channel])),
      'The selected source did not deliver distinct left and right tones.').catch(async error => {
      console.log(JSON.stringify({ phase, frequencies: await peaks(), expected }));
      throw error;
    });
    const stereo = frequencies.every((frequency, channel) => near(frequency, expected[channel]));
    const channels = await viewer.evaluate(() => window.releaseTestPeers.at(-1).getReceivers()
      .find(receiver => receiver.track.kind === 'audio').track.getSettings().channelCount ?? null);
    console.log(JSON.stringify({ phase, frequencies, expected, stereo, channels, ...await audioSample() }));
  }
  await verifySourceAudio('native-audio', [440, 690]);
  const workerTarget = async () => (await cdp.send('Target.getTargets')).targetInfos.find(item =>
    item.type === 'service_worker' && item.url === extension + '/background.js')?.targetId;
  const serviceWorker = () => context.serviceWorkers().find(item => item.url() === extension + '/background.js');
  const originalWorker = await waitFor(serviceWorker, Boolean, 'Extension worker unavailable');
  await originalWorker.evaluate(() => { self.nightshareTestWorkerInstance = true; });
  await popup.close();
  const viewerCdp = await context.newCDPSession(viewer);
  await viewerCdp.send('ServiceWorker.enable');
  await viewerCdp.send('ServiceWorker.stopAllWorkers');
  await waitFor(workerTarget, value => !value, 'The Chromium worker did not stop');
  popup = await context.newPage();
  await popup.goto(extension + '/popup.html');
  await popup.locator('#live').waitFor();
  const restartedWorker = await waitFor(serviceWorker, Boolean, 'Extension worker did not restart');
  assert.equal(await restartedWorker.evaluate(() => self.nightshareTestWorkerInstance), undefined);
  assert.equal((await status(popup)).link, before.link);
  const contexts = await popup.evaluate(() => chrome.runtime.getContexts({ contextTypes: ['OFFSCREEN_DOCUMENT'] }));
  assert.equal(contexts.length, 1);

  const second = await context.newPage();
  await second.goto(origin);
  await first.evaluate(() => { document.title = 'Previously shared source'; });
  await setupSource(second, title, 1040);
  await popup.locator('#switch').click();
  await popup.locator('#popupNotice').filter({ hasText: 'Fonte alterada' }).waitFor();
  const after = await status(popup);
  assert.equal(after.link, before.link);
  assert.equal(after.audio, true);
  assert.equal(after.startedAt, before.startedAt);
  assert.equal(await viewer.evaluate(() => window.releaseTestPeers.length), 1);
  await waitFor(audioSample, sample => sample.bytes > audioBefore.bytes && sample.energy > audioBefore.energy,
    'Received audio did not advance after source change.');
  await verifySourceAudio('native-source-changed', [1040, 1290]);
  await popup.locator('#stop').click();
  await popup.locator('#roomConfirmation button[value=confirm]').click();
  await popup.locator('#start:enabled').waitFor();
  await viewer.waitForFunction(() => document.querySelector('#state').textContent === 'Transmissão encerrada');
  assert.equal(await popup.evaluate(() => chrome.action.getBadgeText({})), '');
  console.log('Native tab capture, audible samples, popup closed, forced worker restart, one offscreen context, same-link source change and shutdown passed.');
} catch (error) {
  console.error(error.message);
  process.exitCode = 1;
} finally {
  await context?.close();
  await new Promise(resolveClose => server.close(resolveClose));
  await rm(directory, { recursive: true, force: true, maxRetries: 6 }).catch(() => {});
}
