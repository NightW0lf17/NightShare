import { profileFor } from './preferences.js';
const choices = ['480','720','1080'];
export function qualityOptions(host) {
  return choices.filter(q => Number(q) <= host.height);
}
export function peerLimits(host, capture, quality) {
  const requested = qualityOptions(host).includes(quality) ? profileFor({quality, fps:String(host.fps)}) : host;
  const width = Math.min(host.width, requested.width), height = Math.min(host.height, requested.height);
  return {maxBitrate:Math.min(host.bitrate,requested.bitrate),maxFramerate:host.fps,
    scaleResolutionDownBy:Math.max(1,(capture.width||width)/width,(capture.height||height)/height)};
}
export function videoSample(report, previous) {
  const row = [...report.values()].find(r=>r.type==='inbound-rtp' && (r.kind==='video'||r.mediaType==='video') && !r.isRemote);
  if (!row) return {metrics:{},previous:null};
  const dt=(row.timestamp-previous?.timestamp)/1000;
  const same=previous?.id===row.id && dt>0;
  const bitrate=same && row.bytesReceived>=previous.bytesReceived ? (row.bytesReceived-previous.bytesReceived)*8/dt : null;
  const fps=Number.isFinite(row.framesPerSecond) ? row.framesPerSecond : same && Number.isFinite(row.framesDecoded) && row.framesDecoded>=previous.framesDecoded ? (row.framesDecoded-previous.framesDecoded)/dt : null;
  return {metrics:{width:row.frameWidth,height:row.frameHeight,fps,bitrate},previous:{id:row.id,timestamp:row.timestamp,bytesReceived:row.bytesReceived,framesDecoded:row.framesDecoded}};
}
