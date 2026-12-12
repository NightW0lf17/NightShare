const dimensions = { 480: [854, 480, 1.5, 2.5], 720: [1280, 720, 3, 5], 1080: [1920, 1080, 5, 8] };
export function preferences(input = {}) {
  const quality = Object.hasOwn(dimensions, String(input?.quality)) ? String(input.quality) : '1080';
  const fps = ['30','60'].includes(String(input?.fps)) ? String(input.fps) : '60';
  const number = Number(input?.bitrate);
  return { quality, fps, bitrate: Number.isFinite(number) && number >= 0.25 && number <= 35 ? String(number) : 'auto', audio: input?.audio !== false };
}
export function profileFor(input) {
  const p = preferences(input);
  const [width,height,low,high] = dimensions[p.quality];
  return { width,height,fps:Number(p.fps),bitrate:Math.round((p.bitrate === 'auto' ? (p.fps === '30' ? low : high) : Number(p.bitrate))*1e6) };
}
