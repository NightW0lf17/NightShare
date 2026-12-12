import './style.css';
import {preferences,profileFor} from './preferences.js';
const get=id=>document.getElementById(id);
const rpc=(action,data={})=>chrome.runtime.sendMessage({target:'engine',action,...data});
const key='nightshare.lite.preferences';
let ready=false,busy=false,polling=false,active=false,notice='';
const fields=['quality','fps','mode','bitrate','audio'].map(get);
function prefs(){return preferences({quality:get('quality').value,fps:get('fps').value,bitrate:get('mode').value==='auto'?'auto':get('bitrate').value,audio:get('audio').checked});}
function setPrefs(p){p=preferences(p);get('quality').value=p.quality;get('fps').value=p.fps;get('mode').value=p.bitrate==='auto'?'auto':'manual';get('bitrate').value=p.bitrate==='auto'?'8':p.bitrate;get('audio').checked=p.audio;}
function valid(){return get('mode').value==='auto'||(get('bitrate').value!==''&&get('bitrate').validity.valid);}
function estimate(){const manual=get('mode').value==='manual';get('bitrate').hidden=get('bitrateLabel').hidden=!manual;get('estimate').textContent=valid()?'Até '+(profileFor(prefs()).bitrate/1e6).toLocaleString('pt-BR')+' Mbps por espectador.':'Informe um bitrate válido.';}
function save(){if(valid())try{localStorage.setItem(key,JSON.stringify(prefs()));}catch{}estimate();}
try{setPrefs(JSON.parse(localStorage.getItem(key)||'{}'));}catch{setPrefs({});}
estimate();for(const el of fields)el.addEventListener('change',save);
get('weak').onclick=()=>{setPrefs({...prefs(),quality:'480',fps:'30',bitrate:'0.6'});save();};
const labels={idle:'Pronto',selecting:'Selecionando',starting:'Conectando',live:'Ao vivo',reconnecting:'Reconectando',stopping:'Encerrando',error:'Falha'};
function elapsed(time){const n=time?Math.max(0,Math.floor((Date.now()-time)/1000)):0;return [Math.floor(n/3600),Math.floor(n/60)%60,n%60].map(v=>String(v).padStart(2,'0')).join(':');}
function render(s){
  active=!!s.link;
  const locked=busy||s.busy||['selecting','starting','stopping'].includes(s.phase);
  get('state').textContent=labels[s.phase]||'Pronto';get('state').dataset.phase=s.phase;
  get('viewers').textContent=(s.viewers||0)+' / 4';get('duration').textContent=elapsed(s.startedAt);
  get('live').hidden=!active;get('start').hidden=active;get('start').disabled=!ready||locked;
  get('stop').disabled=locked;get('apply').hidden=!active;get('apply').disabled=locked;
  for(const field of fields)field.disabled=locked;
  get('audio').disabled=locked||active;get('weak').disabled=locked;
  if(get('invite').value!==s.link)get('invite').value=s.link||'';
  get('source').textContent=[s.source,s.width&&s.height?s.width+' × '+s.height:'',s.fps?Math.round(s.fps)+' FPS':'',s.audio?'Com áudio':'Sem áudio'].filter(Boolean).join(' · ');
  get('status').textContent=notice||s.message||'Pronto para compartilhar.';
}
async function refresh(){if(!ready||polling)return;polling=true;try{const s=await rpc('status');if(s?.phase)render(s);else throw new Error('Estado indisponível.');}catch(e){get('status').textContent='Não foi possível consultar a transmissão: '+e.message;get('start').disabled=true;}finally{polling=false;}}
async function action(name){
  if(busy)return;
  if(name!=='stop'&&!valid()){get('bitrate').reportValidity();return;}
  busy=true;notice='';get('start').disabled=get('stop').disabled=get('apply').disabled=true;
  try{const result=await rpc(name,{prefs:prefs()});notice=result?.message||'';}catch(e){notice='Não foi possível concluir: '+e.message;}
  finally{busy=false;await refresh();}
}
get('start').onclick=()=>action('start');get('stop').onclick=()=>action('stop');get('apply').onclick=()=>action('quality');
get('copy').onclick=async()=>{try{await navigator.clipboard.writeText(get('invite').value);notice='Link copiado.';}catch{get('invite').select();notice='Pressione Ctrl+C para copiar.';}get('status').textContent=notice;};
chrome.runtime.sendMessage({target:'worker',action:'prepare'}).then(r=>{ready=r?.ok===true;if(!ready)get('status').textContent=r?.message||'Não foi possível preparar a captura.';else void refresh();}).catch(e=>{get('status').textContent=e.message;});
const timer=setInterval(refresh,1000);window.addEventListener('pagehide',()=>clearInterval(timer),{once:true});
