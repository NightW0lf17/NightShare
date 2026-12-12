import './style.css';
import { connectBackend, roomRequest, signaling } from './backend.js';
import { createPeer } from './peer.js';
import { videoSample } from './viewer-quality.js';

const get = (id) => document.getElementById(id);
const { video, state, status, join, leave, play, placeholder } =
  Object.fromEntries(['video', 'state', 'status', 'join', 'leave', 'play', 'placeholder'].map(id => [id, get(id)]));
const invite = location.hash.slice(1);
const validInvite = /^[a-f0-9]{64}$/.test(invite);
let current;
const quality=get('viewerQuality'), qualityStatus=get('qualityStatus');
function resetQuality(session) {
  clearInterval(session.statsTimer); clearTimeout(session.qualityTimeout);
  session.statsTimer=undefined; session.channel=undefined; session.confirmedQuality='auto'; session.previousStats=null;
  quality.replaceChildren(new Option('Automática','auto')); quality.disabled=true;
  qualityStatus.textContent='Disponível quando a transmissão conectar.';
  for(const id of ['actualResolution','actualFps','actualBitrate']) get(id).textContent='—';
}
function attachQuality(session,peer,channel) {
  if(current!==session||session.peer!==peer||channel.label!=='nightshare-quality-v1'||session.channel)return;
  session.channel=channel;
  channel.onmessage=({data})=>{
    if(current!==session||session.peer!==peer||session.channel!==channel||typeof data!=='string'||data.length>1000)return;
    let message;try{message=JSON.parse(data);}catch{return;}
    if(message?.type!=='quality-state'||!Array.isArray(message.options))return;
    const options=['auto',...['480','720','1080'].filter(q=>message.options.includes(q))];
    const selected=options.includes(message.selected)?message.selected:'auto';
    clearTimeout(session.qualityTimeout);
    quality.replaceChildren(...options.map(q=>new Option(q==='auto'?'Automática':q+'p',q)));
    quality.value=selected; session.confirmedQuality=selected; quality.disabled=false;
    qualityStatus.textContent=message.error||'Limite solicitado: '+(selected==='auto'?'automático':selected+'p')+'.';
  };
  channel.onclose=()=>{
    if(session.channel!==channel)return;
    clearTimeout(session.qualityTimeout);session.channel=undefined;quality.disabled=true;
    qualityStatus.textContent='Controle de qualidade indisponível.';
  };
}
quality.onchange=()=>{
  const session=current,channel=session?.channel;
  if(channel?.readyState!=='open')return;
  const desired=quality.value;quality.disabled=true;qualityStatus.textContent='Aplicando qualidade…';
  try{channel.send(JSON.stringify({type:'quality',quality:desired}));}
  catch{quality.value=session.confirmedQuality;quality.disabled=false;qualityStatus.textContent='Não foi possível enviar a solicitação.';return;}
  clearTimeout(session.qualityTimeout);
  session.qualityTimeout=setTimeout(()=>{
    if(current!==session||session.channel!==channel)return;
    quality.value=session.confirmedQuality;quality.disabled=false;qualityStatus.textContent='O anfitrião não confirmou a alteração.';
  },5000);
};
async function sample(session,peer) {
  if(session.sampling||current!==session||session.peer!==peer||peer.connection.connectionState!=='connected')return;
  session.sampling=true;
  try {
    const report=await peer.connection.getStats();
    if(current!==session||session.peer!==peer)return;
    const {metrics,previous}=videoSample(report,session.previousStats);session.previousStats=previous;
    const width=metrics.width||video.videoWidth, height=metrics.height||video.videoHeight;
    get('actualResolution').textContent=width&&height?width+' × '+height:'—';
    get('actualFps').textContent=Number.isFinite(metrics.fps)?Math.round(metrics.fps)+' FPS':'—';
    get('actualBitrate').textContent=Number.isFinite(metrics.bitrate)?(metrics.bitrate/1e6).toLocaleString('pt-BR',{maximumFractionDigits:2})+' Mbps':'—';
  }catch{}finally{session.sampling=false;}
}

function clearPeer(session, notify = true) {
  clearTimeout(session.timeout);
  resetQuality(session);
  if (session.peer) {
    if (notify) session.send('leave').catch(() => {});
    session.peer.close();
    session.peer = null;
  }
  video.srcObject = null;
  video.hidden = true;
  play.hidden = true;
  placeholder.hidden = false;
}

function finish(session, message) {
  if (!session || current !== session) return;
  current = undefined;
  clearInterval(session.check);
  clearPeer(session);
  void session.signal?.close().catch(() => {});
  state.textContent = 'Convidado';
  state.dataset.phase='idle';
  status.textContent = message;
  leave.hidden = true;
  join.hidden = !validInvite;
}

function attempt(session) {
  if (current !== session || !session.signal?.ready || session.peer) return;
  const id = crypto.randomUUID();
  const send = (type, data) => session.signal.send({ from: id, to: 'host', type, data });
  const peer = createPeer(send, () => retry('A conexão falhou. Tentando novamente…'));
  session.id = id;
  session.peer = peer;
  session.send = send;
  const pc = peer.connection;

  function retry(message) {
    if (session.peer !== peer || current !== session) return;
    clearPeer(session);
    state.textContent = 'Reconectando';
    state.dataset.phase='reconnecting';
    status.textContent = message;
    session.timeout = setTimeout(() => attempt(session), 2_500);
  }

  const setDeadline = () => {
    clearTimeout(session.timeout);
    session.timeout = setTimeout(() => retry('Aguardando a transmissão…'), 12_000);
  };

  pc.ondatachannel = ({channel}) => attachQuality(session,peer,channel);
  pc.ontrack = ({ streams }) => {
    if (session.peer === peer && streams[0]) video.srcObject = streams[0];
  };
  pc.onconnectionstatechange = () => {
    if (session.peer !== peer) return;
    if (pc.connectionState === 'connected') {
      clearTimeout(session.timeout);
      state.textContent = 'Ao vivo';
      state.dataset.phase='live';
      if(!session.statsTimer)session.statsTimer=setInterval(()=>void sample(session,peer),1000);
      void sample(session,peer);
      if(!session.channel)qualityStatus.textContent='Aguardando suporte do anfitrião.';
      placeholder.hidden = true;
      video.hidden = false;
      video.play().catch(() => { if (session.peer === peer) play.hidden = false; });
    }
    if (pc.connectionState === 'disconnected') setDeadline();
    if (pc.connectionState === 'failed') retry('Conexão interrompida. Tentando novamente…');
  };
  state.textContent = 'Conectando';
  state.dataset.phase='starting';
  status.textContent = 'Aguardando a transmissão…';
  setDeadline();
  send('hello').catch(() => retry('Sinalização indisponível. Tentando novamente…'));
}

function receive(session, message) {
  if (current !== session || message?.from !== 'host') return;
  const { to, type, data } = message;
  if (to === '*' && type === 'end') finish(session, 'O anfitrião encerrou a transmissão.');
  const peer = session.peer;
  if (!peer || to !== session.id) return;
  if (type === 'full') return finish(session, 'A sala atingiu o limite de espectadores.');
  if (type === 'offer' && data?.type === 'offer') {
    const pc = peer.connection;
    peer.enqueue(async () => {
      await peer.remote(data);
      await pc.setLocalDescription(await pc.createAnswer());
      if (session.peer === peer) await session.send('answer', pc.localDescription.toJSON());
    });
  }
  if (type === 'ice' && data) peer.enqueue(() => peer.ice(data));
}

join.onclick = async () => {
  const session = {};
  current = session;
  join.hidden = true;
  leave.hidden = false;
  status.textContent = 'Entrando na sala…';
  try {
    const client = await connectBackend();
    const room = await roomRequest(client, 'flux_join', { invite_code: invite });
    if (current !== session) return;
    if (!room) return finish(session, 'O link é inválido ou a transmissão já terminou.');
    session.signal = signaling(client, room, message => receive(session, message), ready => {
      if (current !== session) return;
      if (ready) attempt(session);
      else if (!session.peer) status.textContent = 'Reconectando à sala…';
    }, 'viewer');
    await session.signal.joined;
    if (current !== session) return;
    attempt(session);
    let checking = false;
    session.check = setInterval(async () => {
      if (checking) return;
      checking = true;
      try {
        if (!await roomRequest(client, 'flux_join', { invite_code: invite })) {
          finish(session, 'A transmissão terminou.');
        }
      } catch {
        if (current === session && !session.peer) status.textContent = 'Aguardando a conexão com a sala…';
      } finally {
        checking = false;
      }
    }, 15_000);
  } catch (error) {
    finish(session, error.message);
  }
};

leave.onclick = () => finish(current, 'Você saiu da transmissão.');
play.onclick = () => video.play().then(() => { play.hidden = true; }).catch(() => {});
window.addEventListener('pagehide', () => {
  if (current) finish(current, 'Você saiu da transmissão.');
});
if (validInvite) {
  join.hidden = false;
  status.textContent = 'Entre para receber o vídeo e o áudio compartilhados.';
}
