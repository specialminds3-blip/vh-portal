// VH Videoopkald - portalmodtager. Samme opkaldsprotokol som den afprøvede
// VH Videotelefon-test 0.2; ingen udgående videoopkald fra portalen.
(function(){
'use strict';
const $=id=>document.getElementById('vhVideo-'+id);
const byId=id=>document.getElementById(id);
const STORE='vh-portal-video-inbound-v1',VERSION='vh-inbound-0.2',MAX_CONTACTS=12;
const DEFAULT_URL=new URL('../vh-videotelefon/',location.href).href;
let peer=null,call=null,localStream=null,state='idle',generation=0,timeout=null,ringTimer=null,audio=null,ready=false,ringSpeech=false,retryTimer=null,attempts=0,activeContact=null,verifyPending=null,libraryPromise=null,connectGeneration=0,unloading=false;
let config=null,loading=false,playRetryTimer=null;
const seenNonces=new Map(),keyValid=k=>typeof k==='string'&&/^[a-f0-9]{32}$/.test(k);
const randomKey=()=>Array.from(crypto.getRandomValues(new Uint8Array(16)),x=>x.toString(16).padStart(2,'0')).join('');
const secure=!!(window.isSecureContext&&window.crypto?.subtle&&window.crypto?.getRandomValues);
function validUrl(v){
 try{const u=new URL(v);return u.protocol==='https:'&&!u.username&&!u.password&&!u.search&&!u.hash?u.href:''}catch(e){return ''}
}
function readConfig(){
 try{
  const c=JSON.parse(localStorage.getItem(STORE)||'null');
  if(c&&keyValid(c.tablet)&&Array.isArray(c.contacts)){
   const contacts=c.contacts.filter(x=>x&&keyValid(x.id)&&keyValid(x.secret)&&typeof x.name==='string'&&x.name.trim()).slice(0,MAX_CONTACTS).map(x=>({id:x.id,secret:x.secret,name:x.name.trim().slice(0,60),photo:typeof x.photo==='string'&&/^data:image\/jpeg;base64,[A-Za-z0-9+/=]+$/.test(x.photo)?x.photo:''}));
   return {tablet:c.tablet,enabled:c.enabled===true,voice:c.voice!==false,url:validUrl(c.url)||DEFAULT_URL,contacts};
  }
 }catch(e){}
 return {tablet:secure?randomKey():'',enabled:false,voice:true,url:DEFAULT_URL,contacts:[]};
}
function feedback(msg=''){$('feedback').textContent=msg}
function status(text){$('status').textContent=text}
function saveConfig(next){
 try{
  if(!secure||!keyValid(next.tablet))throw Error();
  localStorage.setItem(STORE,JSON.stringify(next));config=next;return true;
 }catch(e){feedback('Kunne ikke gemme på denne enhed. Kontrollér HTTPS, lagerplads og browserindstillinger.');return false}
}
function tabletPeer(id){return 'vh-v2-t-'+id}
function relativePeer(id){return 'vh-v2-r-'+id}
function accessLink(c){const u=new URL(config.url);u.hash=new URLSearchParams({role:'relative',tablet:config.tablet,contact:c.id,secret:c.secret}).toString();return u.href}
function eligible(){return !!(secure&&config?.enabled&&config.contacts.length)}
function isBusy(){return state!=='idle'}
function openAdmin(){
 byId('vhVideoDetails').open=false;
 $('enabled').checked=config.enabled;$('voice').checked=config.voice;$('relativeUrl').value=config.url;
 feedback();renderAdmin();
}
function initials(name){return name.trim().split(/\s+/).slice(0,2).map(x=>x[0]?.toUpperCase()||'').join('')||'?'};
function paintAvatar(el,c){
 el.replaceChildren();
 if(c?.photo){const img=document.createElement('img');img.src=c.photo;img.alt='';el.append(img)}
 else el.textContent=initials(c?.name||'Pårørende');
}
function makeButton(text,fn,cls='small'){
 const b=document.createElement('button');b.type='button';b.className=cls;b.textContent=text;b.onclick=fn;return b;
}
function label(text,input){const l=document.createElement('label');l.textContent=text;l.append(input);return l}
function photoFromFile(file){
 if(!file)return Promise.resolve('');
 if(!file.type.startsWith('image/')||file.size>20*1024*1024)return Promise.reject(Error('Vælg et billede på højst 20 MB.'));
 return new Promise((resolve,reject)=>{
  const url=URL.createObjectURL(file),img=new Image();
  img.onload=()=>{
   try{const c=document.createElement('canvas'),size=224;c.width=c.height=size;const side=Math.min(img.naturalWidth,img.naturalHeight);if(!side)throw Error();c.getContext('2d').drawImage(img,(img.naturalWidth-side)/2,(img.naturalHeight-side)/2,side,side,0,0,size,size);resolve(c.toDataURL('image/jpeg',.78))}
   catch(e){reject(Error('Billedet kunne ikke behandles.'))}
   finally{URL.revokeObjectURL(url)}
  };
  img.onerror=()=>{URL.revokeObjectURL(url);reject(Error('Billedet kunne ikke åbnes.'))};img.src=url;
 });
}
function replaceContact(id,fn){
 const next={...config,contacts:config.contacts.map(c=>c.id===id?fn(c):c)};
 return saveConfig(next);
}
async function copyLink(field,button){
 try{
  if(navigator.clipboard?.writeText){try{await navigator.clipboard.writeText(field.value)}catch(e){field.focus();field.select();if(!document.execCommand('copy'))throw e}}
  else{field.focus();field.select();if(!document.execCommand('copy'))throw Error()}
  button.textContent='Link kopieret';setTimeout(()=>button.textContent='Kopiér link',2000);
 }catch(e){field.focus();field.select();feedback('Markér og kopiér linket manuelt.')}
}

// QR-koder genereres lokalt. Kontaktens hemmelige link sendes aldrig til
// en ekstern QR-tjeneste eller gemmes i et billede på en server.
let qrLibraryPromise=null;
function loadQrLibrary(){
 if(typeof qrcode==='function')return Promise.resolve();
 if(qrLibraryPromise)return qrLibraryPromise;
 qrLibraryPromise=new Promise((resolve,reject)=>{
  const tag=document.createElement('script');tag.src=new URL('./qrcode.js',location.href).href;tag.integrity='sha384-8FWZA6BGMXhsfO+BLtrJK0We6gg5o1JyO8xQm6peWDEUs17ACA5ziE/NIAkl9z2k';tag.async=true;tag.referrerPolicy='no-referrer';
  let timer=setTimeout(()=>{tag.remove();reject(Error('Timeout'))},12000);
  tag.onload=()=>{clearTimeout(timer);if(typeof qrcode==='function')resolve();else{tag.remove();reject(Error('QR-biblioteket kunne ikke indlæses.'))}};
  tag.onerror=()=>{clearTimeout(timer);tag.remove();reject(Error('QR-biblioteket kunne ikke indlæses.'))};
  document.head.append(tag);
 }).catch(e=>{qrLibraryPromise=null;throw e});
 return qrLibraryPromise;
}
function makeQrCanvas(link){
 const qr=qrcode(0,'M');
 qr.addData(link,'Byte');qr.make();
 const n=qr.getModuleCount(),quiet=4,scale=Math.max(4,Math.floor(560/(n+quiet*2)));
 const canvas=document.createElement('canvas'),size=(n+quiet*2)*scale;
 canvas.width=canvas.height=size;
 canvas.setAttribute('role','img');canvas.setAttribute('aria-label','QR-kode med det personlige opkaldslink');
 const ctx=canvas.getContext('2d');if(!ctx)throw Error('QR-koden kan ikke vises.');
 ctx.imageSmoothingEnabled=false;ctx.fillStyle='#ffffff';ctx.fillRect(0,0,size,size);
 ctx.fillStyle='#000000';
 for(let row=0;row<n;row++)for(let col=0;col<n;col++)if(qr.isDark(row,col))ctx.fillRect((col+quiet)*scale,(row+quiet)*scale,scale,scale);
 return canvas;
}
function appendQrControl(detail,field){
 const panel=document.createElement('div');panel.className='vh-video-qr-panel';panel.hidden=true;
 let request=0;
 const toggle=makeButton('Vis QR-kode',async()=>{
  const token=++request;
  if(!panel.hidden){panel.hidden=true;panel.replaceChildren();toggle.textContent='Vis QR-kode';toggle.setAttribute('aria-expanded','false');return}
  panel.hidden=false;toggle.textContent='Skjul QR-kode';toggle.setAttribute('aria-expanded','true');
  panel.textContent='Danner QR-kode …';
  try{
   await loadQrLibrary();
   if(request!==token||panel.hidden||!panel.isConnected)return;
   const canvas=makeQrCanvas(field.value);
   const instruction=document.createElement('p');instruction.textContent='Scan koden med telefonens kamera. Åbn linket, og del det privat via SMS, hvis det skal videresendes.';
   const warning=document.createElement('p');warning.textContent='Koden giver adgang til at ringe til tabletten. Del den kun med den pågældende kontakt.';
   panel.replaceChildren(canvas,instruction,warning);
  }catch(e){if(request===token&&!panel.hidden)panel.textContent='QR-koden kunne ikke vises. Prøv igen, eller brug Kopiér link.'}
 },'vh-video-action');
 toggle.setAttribute('aria-expanded','false');
 detail.append(toggle,panel);
}

function renderAdmin(expandedId){
 $('add').disabled=config.contacts.length>=MAX_CONTACTS;
 const list=$('contacts');list.replaceChildren();
 if(!config.contacts.length){const p=document.createElement('p');p.className='note';p.textContent='Ingen pårørende endnu.';list.append(p)}
 for(const c of config.contacts){
  const detail=document.createElement('details');detail.className='vh-video-contact';detail.open=c.id===expandedId;
  const summary=document.createElement('summary'),avatar=document.createElement('span'),name=document.createElement('span');avatar.className='vh-video-avatar';paintAvatar(avatar,c);name.textContent=c.name;summary.append(avatar,name);detail.append(summary);
  const field=document.createElement('input');field.type='text';field.readOnly=true;field.value=accessLink(c);field.setAttribute('aria-label','Personligt link til '+c.name);
  detail.append(label('Personligt opkaldslink',field));
  const copy=makeButton('Kopiér link',()=>copyLink(field,copy),'primary vh-video-action');detail.append(copy);
  appendQrControl(detail,field);
  if(navigator.share){detail.append(makeButton('Del link',async()=>{try{await navigator.share({title:'VH Videoopkald',url:field.value})}catch(e){if(e.name!=='AbortError')feedback('Deling mislykkedes. Kopiér linket i stedet.')}},'vh-video-action'))}
  const editName=document.createElement('input');editName.type='text';editName.maxLength=60;editName.value=c.name;
  const editPhoto=document.createElement('input');editPhoto.type='file';editPhoto.accept='image/*';
  detail.append(label('Navn',editName),label('Udskift billede',editPhoto));
  const edit=makeButton('Gem navn og billede',async()=>{
   const value=editName.value.trim();if(!value){feedback('Skriv et navn.');return}
   edit.disabled=true;
   try{const photo=editPhoto.files[0]?await photoFromFile(editPhoto.files[0]):c.photo;if(replaceContact(c.id,x=>({...x,name:value,photo}))){renderAdmin(c.id);feedback('Kontakt gemt.')}}
   catch(e){feedback(e.message||'Kunne ikke gemme billedet.')}finally{edit.disabled=false}
  },'vh-video-action');detail.append(edit);
  if(c.photo)detail.append(makeButton('Fjern billede',()=>{if(replaceContact(c.id,x=>({...x,photo:''}))){renderAdmin(c.id);feedback('Billede fjernet.')}},'vh-video-action'));
  const actions=document.createElement('div');actions.className='actions';
  actions.append(makeButton('Nyt link',()=>{
   if(!confirm('Det gamle opkaldslink virker ikke længere. Vil du oprette et nyt?'))return;
   const newId=randomKey();if(replaceContact(c.id,x=>({...x,id:newId,secret:randomKey()}))){renderAdmin(newId);feedback('Nyt link oprettet. Send det nye link til '+c.name+'.')}
  }),makeButton('Fjern adgang',()=>{
   if(!confirm('Vil du fjerne '+c.name+' og tilbagekalde opkaldslinket?'))return;
   if(saveConfig({...config,contacts:config.contacts.filter(x=>x.id!==c.id)})){renderAdmin();feedback('Adgang fjernet.');refreshReception()}
  },'danger'));
  detail.append(actions);list.append(detail);
 }

}
$('addForm').onsubmit=async e=>{
 e.preventDefault();
 const name=$('newName').value.trim();
 if(!name||config.contacts.length>=MAX_CONTACTS)return;
 if(!secure){feedback('Videoopkald kræver en HTTPS-adresse.');return}
 $('add').disabled=true;
 try{
  const photo=await photoFromFile($('newPhoto').files[0]);
  const c={id:randomKey(),secret:randomKey(),name,photo};
  if(saveConfig({...config,contacts:[...config.contacts,c]})){$('addForm').reset();renderAdmin(c.id);feedback('Kontakt oprettet. Kopiér linket, og send det til '+name+'.');refreshReception()}
 }catch(e){feedback(e.message||'Kunne ikke oprette kontakten.')}
 finally{$('add').disabled=config.contacts.length>=MAX_CONTACTS}
};
function bytes(hex){return Uint8Array.from(hex.match(/../g),x=>parseInt(x,16))}
function proofText(tablet,contact,nonce,time){return [VERSION,tablet,contact,nonce,time].join(':')}
async function proofKey(secret){return crypto.subtle.importKey('raw',bytes(secret),{name:'HMAC',hash:'SHA-256'},false,['sign','verify'])}
async function verifyProof(c,m){
 if(!m||m.version!==VERSION||!keyValid(m.nonce)||!Number.isSafeInteger(m.time)||Math.abs(Date.now()-m.time)>300000||typeof m.proof!=='string'||!/^[a-f0-9]{64}$/.test(m.proof))return false;
 for(const [k,t] of seenNonces)if(Date.now()-t>600000)seenNonces.delete(k);
 const nonceKey=c.id+':'+m.nonce;if(seenNonces.has(nonceKey))return false;
 const msg=proofText(config.tablet,c.id,m.nonce,m.time);
 const ok=await crypto.subtle.verify('HMAC',await proofKey(c.secret),bytes(m.proof),new TextEncoder().encode(msg));
 if(!ok||seenNonces.has(nonceKey))return false;
 seenNonces.set(nonceKey,Date.now());
 if(seenNonces.size>512)seenNonces.delete(seenNonces.keys().next().value);
 return true;
}

$('save').onclick=()=>{
 const url=validUrl($('relativeUrl').value.trim());
 if(!url){feedback('Indtast et gyldigt HTTPS-link til pårørendes opkaldsside.');return}
 if(!saveConfig({...config,enabled:$('enabled').checked,voice:$('voice').checked,url})){return}
 renderAdmin();feedback('Videoindstillinger gemt.');refreshReception();
};
function prepareAudio(){
 if(!eligible())return;
 try{const AC=window.AudioContext||window.webkitAudioContext;if(!AC)return;audio=audio||new AC();if(audio.state==='suspended')audio.resume().catch(()=>{})}catch(e){}
}
function chime(){
 if(!audio||audio.state!=='running')return;
 try{const osc=audio.createOscillator(),gain=audio.createGain();osc.type='sine';osc.frequency.value=660;gain.gain.setValueAtTime(.16,audio.currentTime);gain.gain.exponentialRampToValueAtTime(.001,audio.currentTime+.4);osc.connect(gain);gain.connect(audio.destination);osc.start();osc.stop(audio.currentTime+.42)}catch(e){}
}
$('sound').onclick=async()=>{
 try{const AC=window.AudioContext||window.webkitAudioContext;if(!AC)throw Error();audio=audio||new AC();await audio.resume();chime();feedback('Ringelyd aktiveret i denne session.')}
 catch(e){feedback('Ringelyden kunne ikke aktiveres. Aktivér stemmebesked og kontrollér lydstyrken.')}
};
document.addEventListener('pointerdown',prepareAudio,true);
document.addEventListener('keydown',prepareAudio,true);
function stopRing(){
 clearInterval(ringTimer);ringTimer=null;
 if(ringSpeech){
  try{if(typeof fully!=='undefined'&&typeof fully.stopTextToSpeech==='function')fully.stopTextToSpeech();else window.speechSynthesis?.cancel()}catch(e){}
  ringSpeech=false;
 }
}
function sayCaller(c){
 if(!config.voice)return;
 try{
  const text=c.name+' ringer til dig. Tryk på den grønne knap for at svare.';
  if(typeof fully!=='undefined'&&typeof fully.textToSpeech==='function'){ringSpeech=true;fully.textToSpeech(text,'da_DK')}
  else if(window.speechSynthesis&&typeof SpeechSynthesisUtterance==='function'){
   const u=new SpeechSynthesisUtterance(text);u.lang='da-DK';ringSpeech=true;u.onend=u.onerror=()=>ringSpeech=false;window.speechSynthesis.speak(u)
  }
 }catch(e){ringSpeech=false}
}
function startRing(c){prepareAudio();chime();ringTimer=setInterval(chime,2500);sayCaller(c)}
function resetPlaybackHint(){
 $('audioHint').hidden=true;const v=$('remote');v.removeAttribute('role');v.removeAttribute('tabindex');v.removeAttribute('aria-label');
}
function playbackHint(){
 $('audioHint').hidden=false;const v=$('remote');v.setAttribute('role','button');v.setAttribute('tabindex','0');v.setAttribute('aria-label','Aktivér lyd og video');
}
function playRemote(c,stream,retry=true){
 if(!c||call!==c||$('remote').srcObject!==stream)return;
 const v=$('remote');clearTimeout(playRetryTimer);playRetryTimer=null;
 try{v.muted=false;v.defaultMuted=false;v.volume=1}catch(e){}
 const valid=()=>call===c&&v.srcObject===stream;
 const failed=()=>{
  if(!valid())return;
  clearTimeout(playRetryTimer);
  if(retry)playRetryTimer=setTimeout(()=>playRemote(c,stream,false),350);
  else playbackHint();
 };
 try{
  const result=v.play();
  if(result?.then)result.then(()=>{if(valid()){clearTimeout(playRetryTimer);playRetryTimer=null;resetPlaybackHint()}}).catch(failed);
  else if(!v.paused)resetPlaybackHint();
  // Some WebViews leave the playback promise pending indefinitely.
  playRetryTimer=setTimeout(()=>{if(valid()&&v.paused){if(retry)playRemote(c,stream,false);else playbackHint()}},1800);
 }catch(e){failed()}
}
// A separate button is not necessary. If autoplay is blocked, the picture
// itself becomes the secondary control; the help text appears only then.
$('remote').addEventListener('click',()=>{if(call&&state==='active')playRemote(call,$('remote').srcObject,false)});
$('remote').addEventListener('keydown',e=>{if((e.key==='Enter'||e.key===' ')&&call&&state==='active'&&!$('audioHint').hidden){e.preventDefault();playRemote(call,$('remote').srcObject,false)}});
$('remote').addEventListener('playing',()=>{if(state==='active'){clearTimeout(playRetryTimer);playRetryTimer=null;resetPlaybackHint()}});
function releaseMedia(){clearTimeout(playRetryTimer);playRetryTimer=null;if(localStream)for(const track of localStream.getTracks())track.stop();localStream=null;$('local').srcObject=null;$('remote').srcObject=null;resetPlaybackHint()}
function view(next){
 state=next;
 for(const x of ['incoming','connecting','active'])$(x).hidden=x!==next;
 const d=$('dialog');
 if(next==='idle'){if(d.open)d.close()}
 else if(!d.open)d.showModal();
}
function silencePortal(){
 // isBusy() er allerede sand; portalens kalenderstemmen og service-worker
 // aktivering holdes tilbage, mens opkaldet er åbent.
 try{stopMessageReminder();vhCancelName();vhStopSpeech();window.speechSynthesis?.cancel()}catch(e){}
 try{if(byId('lostDialog').open)closeLost()}catch(e){}
 try{if(byId('login').open)byId('login').close()}catch(e){}
 // Stop et evt. HTML-fullscreen-video. Kiosk/OS-samtaler kan ikke overtages.
 try{if(document.fullscreenElement)document.exitFullscreen()?.catch(()=>{})}catch(e){}
 // Brug portalens normale Tilbage-funktion: fjerner iframen, så radio,
 // fjernsyn, musik og oplæsning ikke fortsætter i baggrunden.
 if(!byId('viewer').hidden){
  try{byId('back').click()}catch(e){
   byId('frame').src='about:blank';byId('viewer').hidden=true;byId('home').hidden=false;
  }
 }
}
function finish(message='',close=true){
 const wasBusy=isBusy();
 ++generation;clearTimeout(timeout);timeout=null;stopRing();const previous=call;call=null;activeContact=null;
 if(close&&previous)try{previous.close()}catch(e){}
 releaseMedia();view('idle');
 if(message)feedback(message);
 if(!unloading&&wasBusy){
  // Tillad først andre stemmer og opdateringer igen, når opkaldet er lukket.
  try{offerUpdate();syncMessageReminder()}catch(e){}
  setTimeout(()=>checkConnection(),0);
 }
}
function armTimeout(ms,message){clearTimeout(timeout);timeout=setTimeout(()=>finish(message),ms)}
async function capture(token){
 if(!navigator.mediaDevices?.getUserMedia)throw Error('Kamera kræver HTTPS.');
 const stream=await navigator.mediaDevices.getUserMedia({video:{facingMode:'user',width:{ideal:640},height:{ideal:480}},audio:true});
 if(token!==generation){stream.getTracks().forEach(t=>t.stop());return null}
 localStream=stream;return stream;
}
function attachMedia(c){
 call=c;
 c.on('stream',stream=>{
  if(call!==c)return;
  clearTimeout(timeout);timeout=null;stopRing();view('active');
  $('activeTitle').textContent='Samtale med '+(activeContact?.name||'pårørende');
  $('remote').srcObject=stream;$('local').srcObject=localStream;
  playRemote(c,stream);$('local').play().catch(()=>{});
 });
 c.on('close',()=>{if(call===c)finish('Opkald afsluttet.',false)});
 c.on('error',()=>{if(call===c)finish('Forbindelsen blev afbrudt.')});
}
$('answer').onclick=async()=>{
 if(state!=='incoming'||!call)return;
 const token=generation,c=call;stopRing();view('connecting');$('connectingText').textContent='Starter kamera og mikrofon.';armTimeout(45000,'Videosamtalen kunne ikke forbindes. Prøv igen.');
 try{const stream=await capture(token);if(!stream||call!==c)return;c.answer(stream)}
 catch(e){
  if(token===generation){
   // Vis den konkrete fejl, så det også er muligt at finde tilladelsesproblemer.
   const message=e?.name==='NotAllowedError'?'Kamera eller mikrofon blev afvist. Kontrollér enhedens tilladelser.':'Kunne ikke starte kamera og mikrofon.';
   finish(message);
  }
 }
};
$('decline').onclick=()=>finish('Opkald afvist.');$('hangup').onclick=()=>finish();$('cancel').onclick=()=>finish('Opkald afsluttet.');
$('dialog').addEventListener('cancel',e=>{e.preventDefault();finish('Opkald afsluttet.')});
$('dialog').addEventListener('close',()=>{if(!$('dialog').open&&isBusy())finish('Opkald afsluttet.')});
function reject(c){try{c.close()}catch(e){}}
async function incoming(p,c){
 if(peer!==p||!eligible()||isBusy()||verifyPending){reject(c);return}
 const contact=config.contacts.find(x=>relativePeer(x.id)===c.peer);
 if(!contact){reject(c);return}
 verifyPending=c;let closed=false;
 c.on('close',()=>{closed=true;if(verifyPending===c)verifyPending=null});
 try{
  const valid=await verifyProof(contact,c.metadata);
  const stillAllowed=config.contacts.some(x=>x.id===contact.id&&x.secret===contact.secret);
  if(!valid||closed||peer!==p||!eligible()||!stillAllowed||isBusy()){reject(c);return}
  ++generation;activeContact=config.contacts.find(x=>x.id===contact.id);attachMedia(c);
  // Markér optaget før andre apps stoppes, så der ikke startes kalender-TTS.
  state='incoming';silencePortal();
  paintAvatar($('callerPhoto'),activeContact);$('incomingTitle').textContent=activeContact.name+' ringer til dig';
  view('incoming');startRing(activeContact);armTimeout(60000,'Ubesvaret opkald.');
 }catch(e){reject(c);if(call===c)finish('Kunne ikke vise det indgående opkald.',false)}
 finally{if(verifyPending===c)verifyPending=null}
}
function destroyPeer(){
 ++connectGeneration;loading=false;clearTimeout(retryTimer);retryTimer=null;
 const p=peer;peer=null;ready=false;
 if(verifyPending){reject(verifyPending);verifyPending=null}
 if(p&&!p.destroyed)try{p.destroy()}catch(e){}
}
function loadPeer(){
 if(typeof Peer==='function')return Promise.resolve();
 if(libraryPromise)return libraryPromise;
 libraryPromise=new Promise((resolve,reject)=>{
  const tag=document.createElement('script');tag.src=new URL('./peerjs.min.js',location.href).href;tag.integrity='sha384-nlUQ8ZqCbvStErob+biJNzSgltf6urV3VGqhfIfzhmg9RXmpeRm76ELw0pYnKlTR';tag.async=true;tag.referrerPolicy='no-referrer';
  let timer=setTimeout(()=>{tag.remove();reject(Error('Timeout'))},15000);
  tag.onload=()=>{clearTimeout(timer);if(typeof Peer==='function')resolve();else{tag.remove();reject(Error('PeerJS'))}};
  tag.onerror=()=>{clearTimeout(timer);tag.remove();reject(Error('Netværk'))};
  document.head.append(tag);
 }).catch(e=>{libraryPromise=null;throw e});
 return libraryPromise;
}
function disabledStatus(){return !config?.enabled?'Indgående opkald er slået fra.':!secure?'HTTPS kræves.':'Tilføj mindst én pårørende.'}
function peerId(){return tabletPeer(config.tablet)}
function readyStatus(){return 'Klar til at modtage opkald'}
function handleIncoming(p,c){incoming(p,c)}
function onPeerUnavailable(){if(state!=='idle'&&state!=='active')finish('Opkaldet kunne ikke forbindes. Prøv igen.')}
// Watchdog: PeerJS' heartbeat er ikke en bekræftelse på, at serveren kan modtage opkald.
const CHECK_MS=10000, CONNECT_TIMEOUT=20000, WAKE_MS=30000, RENEW_MS=600000;
let connectionStarted=0, connectedAt=0, lastCheck=Date.now(), hiddenAt=0, renewPending=false;
function socketHealthy(p){
 if(!p||p.destroyed||p.disconnected||!p.open)return false;
 try{return typeof p.socket?._wsOpen==='function'?p.socket._wsOpen():true}catch(e){return false}
}
function busyConnection(){return state!=='idle'||!!verifyPending}
function retry(p, conflict=false){
 if(peer!==p||retryTimer||!eligible()||unloading||navigator.onLine===false)return;
 const delay=conflict?30000:Math.min(30000,1000*Math.pow(2,Math.min(attempts++,5)));
 retryTimer=setTimeout(()=>{
  retryTimer=null;if(peer!==p||!eligible()||unloading)return;
  if(busyConnection()){renewPending=true;return}
  if(ready&&socketHealthy(p))return;
  connect();
 },delay);
}
async function connect(){
 if(busyConnection()){renewPending=true;return}
 destroyPeer();
 if(!eligible()){status(disabledStatus());return}
 if(unloading)return;
 if(navigator.onLine===false){status('Ingen internetforbindelse – venter …');return}
 renewPending=false;
 const token=++connectGeneration;loading=true;connectedAt=0;connectionStarted=Date.now();status('Forbinder …');
 try{
  await loadPeer();if(token!==connectGeneration||!eligible()||unloading)return;
  if(navigator.onLine===false){loading=false;status('Ingen internetforbindelse – venter …');return}
  const p=new Peer(peerId(),{debug:1,pingInterval:5000});peer=p;loading=false;
  p.on('open',()=>{if(peer!==p)return;ready=true;attempts=0;connectedAt=Date.now();clearTimeout(retryTimer);retryTimer=null;status(readyStatus(),true)});
  p.on('call',c=>handleIncoming(p,c));
  p.on('disconnected',()=>{if(peer!==p)return;ready=false;status('Forbindelse afbrudt – prøver igen');retry(p)});
  p.on('close',()=>{if(peer!==p)return;ready=false;status('Ikke forbundet – prøver igen');if(state!=='idle')finish('Forbindelsen er lukket.');retry(p)});
  p.on('error',e=>{
   if(peer!==p)return;
   if(e.type==='peer-unavailable'){onPeerUnavailable();return}
   // En signalserverfejl behøver ikke at afbryde en etableret WebRTC-samtale.
   ready=false;
   const conflict=e.type==='unavailable-id';
   status(conflict?'Opkaldslinket er allerede i brug – prøver igen om lidt.':'Forbindelsesfejl – prøver igen');
   if(conflict){clearTimeout(retryTimer);retryTimer=null}
   retry(p,conflict);
  });
 }catch(e){if(token!==connectGeneration)return;loading=false;status('Kunne ikke indlæse opkaldstjenesten – prøver igen');retry(null)}
}
function checkConnection(force=false){
 const now=Date.now(),sleepGap=now-lastCheck>WAKE_MS;lastCheck=now;
 if(!eligible()||unloading)return;
 if(force||sleepGap)renewPending=true;
 if(busyConnection())return; // Ingen planlagt genforbindelse under opkald.
 if(navigator.onLine===false){ready=false;status('Ingen internetforbindelse – venter …');return}
 if(loading){if(now-connectionStarted>CONNECT_TIMEOUT)connect();return}
 if(retryTimer)return;
 if(!peer||peer.destroyed||peer.disconnected||(ready&&!socketHealthy(peer))||(!ready&&now-connectionStarted>CONNECT_TIMEOUT)){connect();return}
 if(!ready){if(renewPending||connectedAt>=connectionStarted)connect();return}
 if(renewPending||now-connectedAt>RENEW_MS){connect();return}
}
function refreshReception(){
 if(!eligible()){destroyPeer();status(disabledStatus());return}
 checkConnection();
}
function reconnect(immediate=false){
 if(!eligible()){refreshReception();return}
 if(busyConnection()){renewPending=true;return}
 destroyPeer();attempts=0;status('Forbinder …');
 retryTimer=setTimeout(()=>{retryTimer=null;connect()},immediate?100:1000);
}
$('reconnect').onclick=()=>reconnect(true);
window.addEventListener('offline',()=>{ready=false;status('Ingen internetforbindelse – venter …');renewPending=true;clearTimeout(retryTimer);retryTimer=null});
window.addEventListener('online',()=>{if(!eligible()||unloading)return;clearTimeout(retryTimer);retryTimer=null;checkConnection(true)});
document.addEventListener('visibilitychange',()=>{
 if(document.hidden){hiddenAt=Date.now();return}
 const slept=hiddenAt&&Date.now()-hiddenAt>=WAKE_MS;hiddenAt=0;checkConnection(!!slept);
});
window.addEventListener('focus',()=>{if(!document.hidden)checkConnection()});
window.addEventListener('pagehide',()=>{unloading=true;finish();destroyPeer()});
window.addEventListener('pageshow',e=>{unloading=false;if(e.persisted){renewPending=true;checkConnection(true)}else checkConnection()});
setInterval(()=>checkConnection(),CHECK_MS);
config=readConfig();window.VHVideo={isBusy,openAdmin};
if(secure)refreshReception();else status('Videoopkald kræver HTTPS.');
})();
