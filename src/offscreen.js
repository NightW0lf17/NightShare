import { connectBackend, roomRequest, signaling } from './backend.js';
import { createPeer } from './peer.js';
import { preferences, profileFor } from './preferences.js';
import { qualityOptions, peerLimits } from './viewer-quality.js';

const maxViewers = 4;
let current, busy = false, phase = 'idle', message = 'Pronto para compartilhar.';
function publish(next, text) {
  phase = next; message = text;
  chrome.runtime.sendMessage({ target:'worker', action:'state', phase }).catch(() => {});
}
function snapshot() {
  const s = current;
  const track = s?.stream?.getVideoTracks()[0];
  const settings = track?.getSettings() || {};
  return { phase, message, busy, link:s?.link || '', startedAt:s?.startedAt || 0,
    viewers:s ? [...s.peers.values()].filter(p => p.connection.connectionState === 'connected').length : 0,
    source:track?.label || '', width:settings.width || 0, height:settings.height || 0, fps:settings.frameRate || 0,
    audio:s?.stream?.getAudioTracks().some(t => t.readyState === 'live') || false, prefs:s?.prefs };
}
async function setLimits(sender, profile, quality = 'auto') {
  const params = sender.getParameters();
  if (!params.encodings?.length) return false;
  Object.assign(params.encodings[0], peerLimits(profile, sender.track?.getSettings() || {}, quality));
  params.degradationPreference = 'maintain-resolution';
  try { await sender.setParameters(params); return true; } catch { return false; }
}
function qualityState(session, peer, error) {
  const channel = peer.qualityChannel;
  if (current !== session || channel?.readyState !== 'open') return;
  try { channel.send(JSON.stringify({type:'quality-state', options:qualityOptions(session.profile), selected:peer.quality || 'auto', ...(error && {error})})); } catch {}
}
function attachQuality(session, peer) {
  const channel = peer.qualityChannel = peer.connection.createDataChannel('nightshare-quality-v1');
  channel.onopen = () => qualityState(session, peer);
  let last = -Infinity;
  channel.onmessage = ({data}) => {
    if (current !== session || typeof data !== 'string' || data.length > 120) return;
    let request; try { request = JSON.parse(data); } catch { return; }
    if (request?.type !== 'quality' || !['auto',...qualityOptions(session.profile)].includes(request.quality)) return;
    if (performance.now()-last < 500) {qualityState(session,peer,'Tente novamente em instantes.');return;}
    last=performance.now();
    void peer.enqueue(async()=>{
      if (current !== session || channel.readyState !== 'open') return;
      if (!['auto',...qualityOptions(session.profile)].includes(request.quality)) {qualityState(session,peer,'Qualidade indisponível.');return;}
      const sender=peer.connection.getSenders().find(s=>s.track?.kind==='video');
      if (!sender || !await setLimits(sender,session.profile,request.quality)) {qualityState(session,peer,'O navegador não aceitou a qualidade.');return;}
      peer.quality=request.quality;
      qualityState(session,peer);
    });
  };
}
function removePeer(session, id, peer = session.peers.get(id)) {
  if (!peer || session.peers.get(id) !== peer) return;
  clearTimeout(peer.timeout);
  session.peers.delete(id);
  peer.connection.onconnectionstatechange = null;
  peer.close();
}

function handleSignal(session, message) {
  if (current !== session || !message || message.to !== 'host') return;
  const { from, type, data } = message;
  if (typeof from !== 'string' || !/^[a-f0-9-]{36}$/.test(from)) return;
  let peer = session.peers.get(from);
  if (type === 'hello') {
    if (peer) return;
    const send = (kind, payload) => session.signal.send({ from: 'host', to: from, type: kind, data: payload });
    if (session.peers.size >= maxViewers) {
      send('full').catch(() => {});
      return;
    }
    peer = createPeer(send, () => removePeer(session, from, peer));
    session.peers.set(from, peer);
    const pc = peer.connection;
    peer.timeout = setTimeout(() => removePeer(session, from, peer), 25_000);
    pc.onconnectionstatechange = () => {
      if (pc.connectionState === 'connected') clearTimeout(peer.timeout);
      if (pc.connectionState === 'disconnected') {
        clearTimeout(peer.timeout);
        peer.timeout = setTimeout(() => removePeer(session, from, peer), 10_000);
      }
      if (['failed', 'closed'].includes(pc.connectionState)) removePeer(session, from, peer);

    };
    peer.enqueue(async () => {
      for (const track of session.stream.getTracks()) {
        const sender = pc.addTrack(track, session.stream);
        if (track.kind === 'video') {
          await setLimits(sender, session.profile);
        }
      }
      attachQuality(session, peer);
      await pc.setLocalDescription(await pc.createOffer());
      await send('offer', pc.localDescription.toJSON());
    });
  }
  if (!peer) return;
  if (type === 'answer' && data?.type === 'answer') peer.enqueue(async () => {
    await peer.remote(data);
    const sender = peer.connection.getSenders().find(s=>s.track?.kind==='video');
    if (sender) await setLimits(sender,session.profile,peer.quality);
  });
  if (type === 'ice' && data) peer.enqueue(() => peer.ice(data));
  if (type === 'leave') removePeer(session, from);
}


async function finish(session, reason, next = 'idle') {
  if (!session || current !== session) return;
  current = undefined;
  publish('stopping','Encerrando transmissão…');
  clearInterval(session.heartbeat);
  for (const id of session.peers.keys()) removePeer(session,id);
  session.stream?.getTracks().forEach(track => track.stop());
  try {
    if (session.room) {
      await session.signal?.send({ from:'host', to:'*', type:'end' }).catch(() => {});
      await roomRequest(session.client,'flux_end',{room_id:session.room});
    }
  } catch { reason += ' A sala expirará automaticamente.'; }
  finally {
    await session.signal?.close().catch(() => {});
    publish(next,reason);
  }
}
async function start(prefs) {
  if (current) return {ok:false,message:'Já existe uma transmissão.'};
  const session = { peers:new Map(), prefs, profile:profileFor(prefs) };
  current = session;
  publish('selecting','Selecione o que deseja compartilhar.');
  try {
    const url = new URL(import.meta.env.VITE_VIEWER_URL || location.origin);
    if (url.protocol !== 'https:' && !(url.protocol === 'http:' && ['localhost','127.0.0.1'].includes(url.hostname))) throw new Error('Configure VITE_VIEWER_URL com o endereço HTTPS do espectador.');
    const {width,height,fps} = session.profile;
    session.stream = await navigator.mediaDevices.getDisplayMedia({
      video:{width:{ideal:width,max:width},height:{ideal:height,max:height},frameRate:{ideal:fps,max:fps}},
      audio:prefs.audio,systemAudio:prefs.audio?'include':'exclude',selfBrowserSurface:'exclude'
    });
    const [track] = session.stream.getVideoTracks();
    track.contentHint = 'detail';
    track.addEventListener('ended', () => {
      if (session.link && current === session) void finish(session,'Compartilhamento encerrado.');
    }, {once:true});
    publish('starting','Criando sala privada…');
    session.client = await connectBackend();
    const room = await roomRequest(session.client,'flux_create');
    session.room = room.id;
    if (track.readyState === 'ended') throw new Error('Captura encerrada.');
    session.signal = signaling(session.client,room.id,m => handleSignal(session,m),ready => {
      if (current === session && session.link) publish(ready?'live':'reconnecting',ready?'Transmitindo.':'Reconectando à sala…');
    },'host');
    await session.signal.joined;
    if (track.readyState === 'ended') throw new Error('Captura encerrada.');
    let lastRenewal = Date.now(), renewing = false;
    session.heartbeat = setInterval(async () => {
      if (renewing || current !== session) return;
      renewing = true;
      try {
        const alive = await roomRequest(session.client,'flux_renew',{room_id:room.id});
        if (!alive) void finish(session,'A sala expirou.');
        else lastRenewal = Date.now();
      } catch { if (Date.now()-lastRenewal>=90000) void finish(session,'A conexão com o servidor foi perdida.','error'); }
      finally { renewing=false; }
    },20000);
    url.hash=room.invite; session.link=url.href; session.startedAt=Date.now();
    publish('live',session.stream.getAudioTracks().length?'Transmitindo vídeo e áudio.':'Transmitindo vídeo.');
    return {ok:true,message};
  } catch (error) {
    await finish(session,error.name==='NotAllowedError'?'Seleção cancelada ou captura negada.':error.message,error.name==='NotAllowedError'?'idle':'error');
    return {ok:false,message};
  }
}
async function changeQuality(prefs) {
  const session=current;
  if(!session?.link) return {ok:false,message:'Nenhuma transmissão ativa.'};
  const next=profileFor(prefs), track=session.stream.getVideoTracks()[0];
  try { await track.applyConstraints({width:{max:next.width},height:{max:next.height},frameRate:{max:next.fps}}); }
  catch { return {ok:false,message:'A fonte não aceitou a qualidade solicitada.'}; }
  if(current!==session) return {ok:false,message:'A transmissão terminou.'};
  session.prefs={...prefs,audio:session.prefs.audio}; session.profile=next;
  let partial=false;
  await Promise.all([...session.peers.values()].map(peer=>peer.enqueue(async()=>{
    if (!qualityOptions(next).includes(peer.quality)) peer.quality='auto';
    for(const sender of peer.connection.getSenders()) if(sender.track?.kind==='video' && !await setLimits(sender,next,peer.quality)) partial=true;
    qualityState(session,peer);
  })));
  return {ok:!partial,message:partial?'Qualidade da captura alterada; alguns limites de envio não foram aceitos.':'Qualidade atualizada.'};
}
chrome.runtime.onMessage.addListener((request,sender,respond)=>{
  if(sender.id!==chrome.runtime.id || sender.url!==chrome.runtime.getURL('popup.html') || request?.target!=='engine') return;
  if(request.action==='status') {respond(snapshot());return;}
  if(busy || phase==='stopping') {respond({ok:false,message:'Operação em andamento.'});return;}
  let task;
  if(request.action==='start') task=()=>start(preferences(request.prefs));
  else if(request.action==='quality') task=()=>changeQuality(preferences(request.prefs));
  else if(request.action==='stop') task=async()=>{await finish(current,'Transmissão encerrada.');return {ok:true,message};};
  if(!task) return;
  busy=true;
  Promise.resolve().then(task).then(result=>{busy=false;respond(result);},error=>{busy=false;respond({ok:false,message:error.message||'Falha na operação.'});});
  return true;
});
window.addEventListener('pagehide',()=>current?.stream?.getTracks().forEach(track=>track.stop()));
