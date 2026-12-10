export const profiles = {
  480: { width: 854, height: 480, mbps: { 30: 1.5, 60: 2.5 } },
  720: { width: 1280, height: 720, mbps: { 30: 3, 60: 5 } },
  1080: { width: 1920, height: 1080, mbps: { 30: 5, 60: 8 } },
  1440: { width: 2560, height: 1440, mbps: { 30: 10, 60: 16 } },
  2160: { width: 3840, height: 2160, mbps: { 30: 20, 60: 32 } },
};
export const optimizations = {
  games: { hint: 'motion', degradation: 'maintain-framerate', scaling: [1, 1.25, 1.5, 2, 2.5] },
  video: { hint: 'motion', degradation: 'balanced', scaling: [1, 1, 1.25, 1.5, 2], fps: [1, 1, 0.85, 0.75, 0.6] },
  text: { hint: 'text', degradation: 'maintain-resolution', scaling: [1, 1, 1, 1, 1.25], fps: [1, 0.75, 0.5, 0.4, 0.3] },
};
const validBitrate = value => Number.isFinite(value) && value >= 0.25 && value <= 35;
export function normalizePreferences(input = {}) {
  input ??= {};
  const quality = ['string', 'number'].includes(typeof input.quality) ? String(input.quality) : '';
  const fps = ['string', 'number'].includes(typeof input.fps) ? String(input.fps) : '';
  const bitrate = typeof input.bitrate === 'string' || typeof input.bitrate === 'number' ? Number(input.bitrate) : NaN;
  return {
    quality: Object.hasOwn(profiles, quality) ? quality : '1080',
    fps: ['30', '60'].includes(fps) ? fps : '60',
    bitrate: validBitrate(bitrate) ? String(bitrate) : 'auto',
    profile: typeof input.profile === 'string' && Object.hasOwn(optimizations, input.profile) ? input.profile : 'video',
    audio: input.audio !== false,
  };
}
export function profileFor(input) {
  const p = normalizePreferences(input);
  const base = profiles[p.quality];
  return { width: base.width, height: base.height, fps: Number(p.fps),
    bitrate: Math.round((p.bitrate === 'auto' ? base.mbps[p.fps] : Number(p.bitrate)) * 1_000_000),
    optimization: optimizations[p.profile] };
}

export function viewerPreference(request, defaultFps) {
  if (!request || typeof request !== 'object') return undefined;
  const { quality, fps: requestedFps, mbps } = request;
  if (quality === 'auto' && requestedFps === undefined && mbps === undefined) return null;
  const fps = requestedFps === undefined ? defaultFps : requestedFps;
  if (!['string', 'number'].includes(typeof quality) || !Object.hasOwn(profiles, quality) ||
      ![30, 60].includes(fps) || (mbps !== undefined && !validBitrate(mbps))) return undefined;
  const bitrate = mbps !== undefined ? mbps : requestedFps !== undefined ? profiles[quality].mbps[fps] : null;
  return { ...profiles[quality], quality: String(quality), fps: requestedFps, bitrate: bitrate === null ? null : Math.round(bitrate * 1_000_000) };
}

export function availableQualities(host, capture) {
  if (!(capture.width > 0 && capture.height > 0)) return [];
  const scale = Math.max(1, capture.width / host.width, capture.height / host.height);
  const width = capture.width / scale;
  const height = capture.height / scale;
  return Object.keys(profiles).filter(key => {
    const preset = profiles[key];
    return preset.width <= host.width && preset.height <= host.height &&
      (preset.width <= width + 2 || preset.height <= height + 2);
  });
}

export function encodingLimits(host, capture, viewer, level = 0) {
  const { scaling, fps } = host.optimization;
  const width = Math.min(host.width, viewer?.width ?? Infinity);
  const height = Math.min(host.height, viewer?.height ?? Infinity);
  const frameRate = Math.min(host.fps, viewer?.fps ?? Infinity, capture.frameRate || Infinity);
  const viewerBitrate = viewer?.bitrate ?? (viewer ? viewer.mbps[host.fps] * 1_000_000 : Infinity);
  const bitrate = Math.min(host.bitrate, viewerBitrate);
  return {
    scaleResolutionDownBy: Math.max(1, (capture.width || width) / width, (capture.height || height) / height) * scaling[level],
    maxFramerate: Math.floor(frameRate * (fps?.[level] ?? 1)),
    maxBitrate: Math.round(bitrate * [1, 0.8, 0.62, 0.45, 0.32][level]),
  };
}
