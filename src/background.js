const offscreenUrl=chrome.runtime.getURL('offscreen.html');
const popupUrl=chrome.runtime.getURL('popup.html');
let creating;
async function prepare(){
  const contexts=await chrome.runtime.getContexts({contextTypes:['OFFSCREEN_DOCUMENT'],documentUrls:[offscreenUrl]});
  if(contexts.length) return;
  creating ??= chrome.offscreen.createDocument({url:'offscreen.html',reasons:['DISPLAY_MEDIA','WEB_RTC'],justification:'Manter a captura e WebRTC ativos ao fechar o popup.'}).finally(()=>{creating=undefined;});
  await creating;
}
async function badge(phase){
  const active=phase==='live';
  await chrome.action.setBadgeBackgroundColor({color:active?'#16a34a':'#a16207'});
  await chrome.action.setBadgeText({text:active?'LIVE':phase==='reconnecting'?'…':''});
}
chrome.runtime.onMessage.addListener((message,sender,respond)=>{
  if(sender.id!==chrome.runtime.id || message?.target!=='worker') return;
  if(sender.url===offscreenUrl && message.action==='state'){void badge(message.phase).catch(()=>{});respond({ok:true});return;}
  if(sender.url!==popupUrl || message.action!=='prepare') return;
  prepare().then(()=>respond({ok:true}),error=>respond({ok:false,message:error.message}));
  return true;
});
