import { test } from 'node:test';
import assert from 'node:assert/strict';
import { availableQualities, profileFor, encodingLimits, normalizePreferences, viewerPreference } from '../src/profiles.js';
import { adapt, readReceiveStats, readStats } from '../src/stream-stats.js';
import { preferStereo } from '../src/opus.js';

test('all dimensions, FPS and automatic bitrate references', () => {
  for (const [height, width, at30, at60] of [[480, 854, 1.5, 2.5], [720, 1280, 3, 5],
    [1080, 1920, 5, 8], [1440, 2560, 10, 16], [2160, 3840, 20, 32]]) {
    for (const [fps, mbps] of [[30, at30], [60, at60]]) {
      const profile = profileFor({ quality: height, fps });
      assert.deepEqual([profile.width, profile.height, profile.fps, profile.bitrate], [width, height, fps, mbps * 1e6]);
    }
  }
});

test('manual range, migrated preferences and per-peer limits', () => {
  for (const bitrate of [0.25, 0.6, 1, 4, 7.25, 35]) assert.equal(profileFor({ bitrate }).bitrate, bitrate * 1e6);
  for (const bitrate of [0, 36, true, [], Infinity]) assert.equal(normalizePreferences({ bitrate }).bitrate, 'auto');
  assert.equal(normalizePreferences({ audio: false }).audio, false);
  assert.equal(viewerPreference({ quality: 'auto' }), null);
  assert.equal(viewerPreference({ quality: '2160', fps: 120 }), undefined);
  assert.equal(viewerPreference({ quality: '720', fps: 30, mbps: -1 }), undefined);
  const host = profileFor({ quality: 1440, fps: 60 });
  const source = { width: 2560, height: 1600, frameRate: 50 };
  assert.deepEqual(encodingLimits(host, source, viewerPreference({ quality: 720, fps: 30 })), {
    scaleResolutionDownBy: 1600 / 720, maxFramerate: 30, maxBitrate: 3e6,
  });
  const low = { width: 640, height: 360, frameRate: 24 };
  assert.deepEqual(encodingLimits(host, low, viewerPreference({ quality: 2160, fps: 60, mbps: 35 })), {
    scaleResolutionDownBy: 1, maxFramerate: 24, maxBitrate: 16e6,
  });
  assert.equal(encodingLimits(profileFor({ profile: 'games' }), source, null, 2).maxFramerate, 50);
  assert.equal(encodingLimits(profileFor({ profile: 'text' }), source, null, 2).maxFramerate, 25);
});

test('loss, RTT, bandwidth and encoder pressure degrade independently and recover with hysteresis', () => {
  const state = { level: 0, good: 0, bad: 0 };
  const otherPeer = { ...state };
  const limits = { maxFramerate: 60, maxBitrate: 5e6 };
  const poor = { health: 'poor', available: 2e6 };
  const good = { health: 'excellent', available: 7e6 };
  adapt(state, poor, limits);
  assert.equal(state.level, 0);
  adapt(state, poor, limits);
  assert.equal(state.level, 1);
  for (let i = 0; i < 5; i++) adapt(state, good, limits);
  assert.equal(state.level, 1);
  adapt(state, good, limits);
  assert.equal(state.level, 0);
  const cpu = { ...good, limitation: 'cpu', captureFps: 60, fps: 32 };
  adapt(state, cpu, limits);
  adapt(state, cpu, limits);
  assert.equal(state.level, 1);
  assert.equal(otherPeer.level, 0);
});

test('stats use transport deltas without counting RTP and ICE counters again', () => {
  const report = (timestamp, bytes) => new Map(Object.entries({
    transport: { id: 'transport', type: 'transport', bytesSent: bytes + 2000, selectedCandidatePairId: 'pair' },
    pair: { bytesSent: bytes + 2000, currentRoundTripTime: 0.34, availableOutgoingBitrate: 2e6 },
    video: { id: 'video', kind: 'video', type: 'outbound-rtp', transportId: 'transport', timestamp,
      bytesSent: bytes, frameWidth: 1280, frameHeight: 720, framesPerSecond: 30, remoteId: 'remote' },
    remote: { fractionLost: 0.04 },
  }));
  const upload = new Map();
  const first = readStats(report(1000, 1000), null, upload);
  assert.equal(first.uploadDelta, 3000);
  assert.equal(first.metrics.videoRate, null);
  assert.equal(first.metrics.health, 'poor');
  assert.equal(first.metrics.videoCodec, undefined);
  const second = readStats(report(2000, 201000), first.previous, upload);
  assert.equal(second.uploadDelta, 200000);
  assert.equal(second.metrics.videoRate, 1.6e6);
  const empty = readStats(new Map(), null, upload);
  assert.equal(empty.metrics.health, null);
  assert.equal(empty.uploadDelta, null);
});

test('stereo preference changes only the negotiated audio Opus payload', () => {
  const answer = { type: 'answer', sdp: 'v=0\r\nm=audio 9 RTP 111\r\na=rtpmap:111 opus/48000/2\r\na=fmtp:111 minptime=10;stereo=0\r\nm=video 9 RTP 111\r\na=fmtp:111 ignored\r\n' };
  const stereo = preferStereo(answer);
  assert.match(stereo.sdp, /minptime=10;stereo=1\r\n/);
  assert.match(stereo.sdp, /m=video 9 RTP 111\r\na=fmtp:111 ignored/);
  assert.deepEqual(preferStereo(stereo), stereo);
});

test('viewer presets follow the source and host and a resolution-only request follows the host FPS', () => {
  const host = profileFor({ quality: 1080, fps: 60 });
  assert.deepEqual(availableQualities(host, { width: 2560, height: 1440 }), ['480', '720', '1080']);
  assert.deepEqual(availableQualities(host, { width: 1280, height: 720 }), ['480', '720']);
  assert.deepEqual(availableQualities(host, { width: 768, height: 1024 }), ['480', '720']);
  assert.deepEqual(availableQualities(host, { width: 320, height: 240 }), []);
  assert.deepEqual(availableQualities(host, {}), []);
  const preference = viewerPreference({ quality: '720' }, 30);
  const limits = encodingLimits(host, { width: 1920, height: 1080, frameRate: 60 }, preference);
  assert.deepEqual(limits, { maxBitrate: 5e6, maxFramerate: 60, scaleResolutionDownBy: 1.5 });
});

test('receiver statistics use actual sample deltas and omit measurements on a new stream', () => {
  const report = video => new Map([
    ['video', { id: 'video', type: 'inbound-rtp', kind: 'video', transportId: 'transport', codecId: 'codec', ...video }],
    ['transport', { type: 'transport', selectedCandidatePairId: 'ice' }],
    ['ice', { currentRoundTripTime: 0.32 }],
    ['codec', { mimeType: 'video/VP8' }],
    ['audio', { id: 'audio', type: 'inbound-rtp', kind: 'audio', codecId: 'opus' }],
    ['opus', { mimeType: 'audio/opus' }],
  ]);
  const first = readReceiveStats(report({ timestamp: 1000, bytesReceived: 1000, framesDecoded: 60, packetsReceived: 90, packetsLost: 2 }));
  assert.equal(first.metrics.rate, null);
  assert.equal(first.metrics.loss, null);
  const second = readReceiveStats(report({
    timestamp: 2000, bytesReceived: 201000, framesDecoded: 90, packetsReceived: 180, packetsLost: 6,
    frameWidth: 1280, frameHeight: 720, framesDropped: 3,
  }), first.previous).metrics;
  assert.deepEqual(second, { width: 1280, height: 720, fps: 30, rate: 1.6e6, rtt: 0.32, loss: 4 / 94,
    health: 'poor', codec: 'video/VP8', audioCodec: 'audio/opus', dropped: 3 });
  const empty = readReceiveStats(new Map(), first.previous).metrics;
  assert.equal(empty.health, null);
  assert.equal(empty.audioCodec, undefined);
  assert.equal(empty.dropped, null);
});
