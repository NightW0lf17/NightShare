export const profiles = {
  480: { width: 854, height: 480, mbps: 1.5 },
  720: { width: 1280, height: 720, mbps: 3 },
  1080: { width: 1920, height: 1080, mbps: 5 },
  1440: { width: 2560, height: 1440, mbps: 10 },
  2160: { width: 3840, height: 2160, mbps: 20 },
};
export function normalizePreferences(input = {}) {
  return {
    quality: Object.hasOwn(profiles, input.quality) ? String(input.quality) : '1080',
    fps: ['30', '60'].includes(String(input.fps)) ? String(input.fps) : '60',
    bitrate: ['auto','2','4','6','8','12','16','24','35'].includes(String(input.bitrate)) ? String(input.bitrate) : 'auto',
    audio: input.audio !== false,
  };
}
export function profileFor(input) {
  const p = normalizePreferences(input);
  const base = profiles[p.quality];
  return { width: base.width, height: base.height, fps: Number(p.fps),
    bitrate: Math.round((p.bitrate === 'auto' ? base.mbps * (p.fps === '60' ? 1.6 : 1) : Number(p.bitrate)) * 1_000_000) };
}
