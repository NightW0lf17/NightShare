export function preferStereo(answer) {
  const sdp = answer.sdp;
  const sections = sdp.split(/(?=^m=)/m);
  const audio = sections.findIndex(section => section.startsWith('m=audio '));
  if (audio < 0) return answer;
  const opus = sections[audio].match(/^a=rtpmap:(\d+) opus\/48000\/2\r?$/im);
  if (!opus) return answer;
  const fmtp = new RegExp('^a=fmtp:' + opus[1] + ' ([^\\r\\n]*)', 'm');
  if (fmtp.test(sections[audio])) {
    sections[audio] = sections[audio].replace(fmtp, (_, settings) => {
      const parameters = settings.split(';').filter(value => !/^\s*stereo\s*=/i.test(value));
      return 'a=fmtp:' + opus[1] + ' ' + [...parameters, 'stereo=1'].join(';');
    });
  } else {
    sections[audio] = sections[audio].replace(opus[0], 'a=rtpmap:' + opus[1] + ' opus/48000/2\r\na=fmtp:' + opus[1] + ' stereo=1' + (opus[0].endsWith('\r') ? '\r' : ''));
  }
  return { type: answer.type, sdp: sections.join('') };
}
