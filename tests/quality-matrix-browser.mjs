import assert from 'node:assert/strict';
import { pathToFileURL } from 'node:url';
import { createServer } from 'vite';

const [modulePath, executablePath] = process.argv.slice(2);
assert.ok(modulePath && executablePath, 'Pass Playwright index.mjs and a Chromium executable');
const { chromium } = await import(pathToFileURL(modulePath).href);
const server = await createServer({ server: { host: '127.0.0.1', port: 0, watch: null }, optimizeDeps: { noDiscovery: true } });
let browser;
try {
  await server.listen();
  browser = await chromium.launch({ executablePath, args: ['--autoplay-policy=no-user-gesture-required'] });
  const page = await browser.newPage();
  await page.goto('http://127.0.0.1:' + server.httpServer.address().port + '/tests/webrtc.html');
  console.log('Browser ' + browser.version());
  for (const quality of [480, 720, 1080, 1440, 2160]) {
    for (const fps of [30, 60]) {
      const sample = await page.evaluate(async ({ quality, fps }) => {
        const { profileFor, encodingLimits } = await import('/src/profiles.js');
        const { preferStereo } = await import('/src/opus.js');
        const { readStats } = await import('/src/stream-stats.js');
        const bitrate = quality === 1080 && fps === 30 ? '6' : 'auto';
        const profile = profileFor({ quality, fps, bitrate, profile: 'text' });
        const canvas = document.createElement('canvas');
        canvas.width = profile.width;
        canvas.height = profile.height;
        const drawing = canvas.getContext('2d', { alpha: false });
        const stream = canvas.captureStream(fps);
        const source = stream.getVideoTracks()[0];
        const context = new AudioContext();
        const tone = context.createOscillator();
        const audio = context.createMediaStreamDestination();
        tone.connect(audio);
        tone.start();
        stream.addTrack(audio.stream.getAudioTracks()[0]);
        const host = new RTCPeerConnection();
        const viewer = new RTCPeerConnection();
        const video = document.createElement('video');
        video.muted = true;
        document.body.append(video);
        viewer.ontrack = e => {
          video.srcObject = e.streams[0];
          void video.play().catch(() => {});
        };
        let frame = 0;
        const paint = setInterval(() => {
          drawing.fillStyle = '#21243d';
          drawing.fillRect(0, 0, canvas.width, canvas.height);
          drawing.fillStyle = '#b392ff';
          drawing.fillRect(frame * 11 % Math.max(1, canvas.width - 145), 50, 140, canvas.height * .8);
          drawing.fillStyle = '#f0ede7';
          drawing.font = '40px sans-serif';
          drawing.fillText('NightShare ' + frame++, 18, 48);
        }, 1000 / fps);
        const sleep = ms => new Promise(resolve => setTimeout(resolve, ms));
        async function waitFor(predicate, name) {
          for (let step = 0; step < 80; step++) {
            if (predicate()) return;
            await sleep(125);
          }
          throw new Error(name + ' timed out');
        }
        const inbound = async () => {
          const report = await viewer.getStats();
          const rows = [...report.values()];
          return {
            video: rows.find(row => row.type === 'inbound-rtp' && row.kind === 'video' && row.framesDecoded > 0),
            audio: rows.find(row => row.type === 'inbound-rtp' && row.kind === 'audio' && row.bytesReceived > 0),
          };
        };
        try {
          await context.resume();
          const settings = source.getSettings();
          const sender = host.addTransceiver(source, {
            direction: 'sendonly', streams: [stream], sendEncodings: [encodingLimits(profile, settings)],
          }).sender;
          host.addTransceiver(stream.getAudioTracks()[0], { direction: 'sendonly', streams: [stream] });
          await host.setLocalDescription(await host.createOffer());
          await waitFor(() => host.iceGatheringState === 'complete', 'Host ICE');
          await viewer.setRemoteDescription(host.localDescription);
          await viewer.setLocalDescription(preferStereo(await viewer.createAnswer()));
          await waitFor(() => viewer.iceGatheringState === 'complete', 'Viewer ICE');
          await host.setRemoteDescription(viewer.localDescription);
          await waitFor(() => video.videoWidth > 0, 'Decoded video');
          await sleep(1800);
          const first = await inbound();
          const uploads = new Map();
          const before = readStats(await host.getStats(), null, uploads);
          await sleep(4000);
          const last = await inbound();
          const sent = readStats(await host.getStats(), before.previous, uploads).metrics;
          const decoded = last.video;
          const measuredFps = first.video && decoded && decoded.timestamp > first.video.timestamp
            ? 1000 * (decoded.framesDecoded - first.video.framesDecoded) / (decoded.timestamp - first.video.timestamp) : null;
          return { quality, fps, bitrate, capture: [settings.width, settings.height], captureFps: sent.captureFps,
            sent: [sent.width, sent.height], sentFps: sent.fps, received: [decoded?.frameWidth, decoded?.frameHeight],
            receivedFps: measuredFps === null ? null : Number(measuredFps.toFixed(2)),
            ceiling: sender.getParameters().encodings[0].maxBitrate, observedMbps: sent.videoRate === null ? null : Number((sent.videoRate / 1e6).toFixed(4)),
            limitation: sent.limitation, audioBytes: last.audio?.bytesReceived ?? 0, audioCodec: sent.audioCodec,
          };
        } finally {
          clearInterval(paint);
          host.close();
          viewer.close();
          stream.getTracks().forEach(track => track.stop());
          video.remove();
          await context.close();
        }
      }, { quality, fps });
      assert.ok(sample.audioBytes > 0 && sample.receivedFps > 0, 'No RTP media for ' + quality + '/' + fps);
      console.log(JSON.stringify(sample));
    }
  }
} finally {
  await browser?.close();
  await server.close();
}
