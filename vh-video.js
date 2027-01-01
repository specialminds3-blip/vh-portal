// VH Videoopkald - indgående og udgående opkald.
// Begge retninger bruger det eksisterende VH Videotelefon-opkaldsformat.
(function(){
'use strict';
const $=id=>document.getElementById('vhVideo-'+id);
const byId=id=>document.getElementById(id);
const STORE='vh-portal-video-inbound-v1',VERSION='vh-inbound-0.2',MAX_CONTACTS=12;
const DEFAULT_URL=new URL('../vh-videotelefon/',location.href).href;
let peer=null,call=null,localStream=null,state='idle',generation=0,timeout=null,ringTimer=null,voiceTimer=null,ringEpoch=0,audio=null,ready=false,ringSpeech=null,retryTimer=null,attempts=0,activeContact=null,verifyPending=null,libraryPromise=null,connectGeneration=0,unloading=false;
let config=null,loading=false,playRetryTimer=null;
const ringChimes=new Set();
let ringUtterance=null,ringUtteranceAt=0;
let outgoingConfig=null,outgoingPeer=null,outgoingAttempt=null;
let outgoingRelease=Promise.resolve();
// Behold det oprindelige lagernavn, så eksisterende kontakter og valg ikke går tabt.
const OUT_STORE='vh-portal-video-outgoing-test-v1';
// An old cached HTML page must still be able to receive calls during an update.
const outgoingAvailable=!!($('outEnabled')&&$('outForm')&&$('picker')&&$('pickerList'));
const seenNonces=new Map(),keyValid=k=>typeof k==='string'&&/^[a-f0-9]{32}$/.test(k);
const randomKey=()=>Array.from(crypto.getRandomValues(new Uint8Array(16)),x=>x.toString(16).padStart(2,'0')).join('');
const secure=!!(window.isSecureContext&&window.crypto?.subtle&&window.crypto?.getRandomValues);
function validUrl(v){
 try{const u=new URL(v);return u.protocol==='https:'&&!u.username&&!u.password&&!u.search&&!u.hash?u.href:''}catch(e){return ''}
}
// Only local, optional SMS recipient; never part of the call identity or link.
function normalSmsNumber(value){
 const raw=typeof value==='string'?value.trim():'';
 if(!raw)return '';
 const number=raw.replace(/[\s().-]/g,'').replace(/^00/,'+');
 return /^\+?\d{5,15}$/.test(number)?number:null;
}
function readConfig(){
 try{
  const c=JSON.parse(localStorage.getItem(STORE)||'null');
  if(c&&keyValid(c.tablet)&&Array.isArray(c.contacts)){
   const contacts=c.contacts.filter(x=>x&&keyValid(x.id)&&keyValid(x.secret)&&typeof x.name==='string'&&x.name.trim()).slice(0,MAX_CONTACTS).map(x=>({id:x.id,secret:x.secret,name:x.name.trim().slice(0,60),phone:normalSmsNumber(x.phone)||'',photo:typeof x.photo==='string'&&/^data:image\/jpeg;base64,[A-Za-z0-9+/=]+$/.test(x.photo)?x.photo:''}));
   return {tablet:c.tablet,enabled:c.enabled===true,voice:c.voice!==false,chime:typeof c.chime==='boolean'?c.chime:c.voice===false,url:validUrl(c.url)||DEFAULT_URL,contacts};
  }
 }catch(e){}
 return {tablet:secure?randomKey():'',enabled:false,voice:true,chime:false,url:DEFAULT_URL,contacts:[]};
}
function feedback(msg=''){$('feedback').textContent=msg}
function status(text){$('status').textContent=text+' · Videosignal 2'}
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
 closeScanner();
 byId('vhVideoDetails').open=false;
 for(const id of ['inDirection','outDirection','inSettings'])if($(id))$(id).open=false;
 if($('settingsFeedback'))$('settingsFeedback').textContent='';
 if($('outLinkFeedback'))$('outLinkFeedback').textContent='';
 $('enabled').checked=config.enabled;$('voice').checked=config.voice;if($('chime'))$('chime').checked=config.chime;$('relativeUrl').value=config.url;
 feedback();renderAdmin();if(outgoingAvailable){outFeedback();renderOutgoingAdmin();}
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
// Separate outgoing storage; never touch incoming identities or links.
function parseOutgoingLink(value){
 try{
  const raw=String(value).trim();
  // Tillad også en kopieret SMS med et enkelt opkaldslink.
  const links=(raw.match(/https:\/\/[^\s<>"']+/gi)||[]).filter(x=>x.includes('#role=relative'));
  const text=/^https:\/\/[^\s]+$/i.test(raw)?raw:links.length===1?links[0]:raw;
  const u=new URL(text);
  if(u.protocol!=='https:'||u.username||u.password||u.search)return null;
  const h=new URLSearchParams(u.hash.slice(1));
  if(h.get('role')!=='relative')return null;
  const tablet=h.get('tablet'),contact=h.get('contact'),secret=h.get('secret');
  if(![tablet,contact,secret].every(keyValid))return null;
  return {tablet,contact,secret,link:u.href};
 }catch(e){return null}
}
function validOutgoingPhoto(photo){return typeof photo==='string'&&/^data:image\/jpeg;base64,[A-Za-z0-9+/=]+$/.test(photo)?photo:''}
function readOutgoingConfig(){
 try{
  const saved=JSON.parse(localStorage.getItem(OUT_STORE)||'null');
  if(saved&&Array.isArray(saved.contacts)){
   const contacts=[];
   for(const c of saved.contacts){
    const target=parseOutgoingLink(c?.link);
    if(!target||target.tablet===config.tablet||!keyValid(c.id)||typeof c.name!=='string'||!c.name.trim()||contacts.some(x=>x.id===c.id||x.contact===target.contact))continue;
    contacts.push({id:c.id,name:c.name.trim().slice(0,60),photo:validOutgoingPhoto(c.photo),...target});
    if(contacts.length>=MAX_CONTACTS)break;
   }
   return {enabled:saved.enabled===true,contacts};
  }
 }catch(e){}
 return {enabled:false,contacts:[]};
}
function outFeedback(msg=''){ $('outFeedback').textContent=msg }
function saveOutgoing(next){
 try{
  if(!secure)throw Error();
  // Only persist the private link and display data; parsed credentials are reconstructed on load.
  localStorage.setItem(OUT_STORE,JSON.stringify({enabled:next.enabled,contacts:next.contacts.map(({id,name,photo,link})=>({id,name,photo,link}))}));
  outgoingConfig=next;
 }catch(e){outFeedback('Kunne ikke gemme udgående videoopkald. Kontrollér HTTPS og lagerplads.');return false}
 // Recompute the portal grid using its ordinary renderer.
 try{render()}catch(e){}
 return true;
}
function checkedTarget(value,otherId){
 const target=parseOutgoingLink(value);
 if(!target)throw Error('Indsæt et gyldigt personligt VH-opkaldslink fra den anden portal.');
 if(target.tablet===config.tablet)throw Error('Dette link tilhører denne portal. Brug linket fra den anden enhed.');
 if(outgoingConfig.contacts.some(c=>c.id!==otherId&&c.contact===target.contact))throw Error('Dette opkaldslink er allerede tilføjet.');
 return target;
}
// QR-læsning sker på enheden; kamera og billeder sendes ikke til en server.
let decoderPromise=null,scanToken=0,scanStream=null,scanTimer=null,scanTarget=null;
function loadDecoder(){
 if(typeof window.jsQR==='function')return Promise.resolve(window.jsQR);
 if(decoderPromise)return decoderPromise;
 decoderPromise=new Promise((resolve,reject)=>{
  const tag=document.createElement('script');tag.src=new URL('./jsQR.js?v=1.4.0',location.href).href;
  const timeout=setTimeout(()=>{tag.remove();reject(Error('QR-læseren kunne ikke indlæses. Prøv igen eller indsæt linket.'))},12000);
  tag.onload=()=>{clearTimeout(timeout);if(typeof window.jsQR==='function')resolve(window.jsQR);else{tag.remove();reject(Error('QR-læseren kunne ikke indlæses.'))}};
  tag.onerror=()=>{clearTimeout(timeout);tag.remove();reject(Error('QR-læseren kunne ikke indlæses. Prøv igen eller indsæt linket.'))};
  document.head.append(tag);
 }).catch(e=>{decoderPromise=null;throw e});
 return decoderPromise;
}
function stopScanMedia(){
 ++scanToken;clearTimeout(scanTimer);scanTimer=null;
 if(scanStream)for(const track of scanStream.getTracks())track.stop();
 scanStream=null;const preview=$('scanPreview');if(preview){preview.srcObject=null;preview.hidden=true}
}
function closeScanner(){
 stopScanMedia();scanTarget=null;
 const dialog=$('scanDialog');if(dialog?.open)dialog.close();
}
function scanMessage(message){if($('scanStatus'))$('scanStatus').textContent=message}
function putLink(value,field,id,statusField){
 const target=checkedTarget(value,id);field.value=target.link;
 if(statusField)statusField.textContent='Opkaldslink klar. Udfyld navnet og gem kontakten.';
 return target;
}
async function pasteLink(field,id,statusField){
 try{
  if(!navigator.clipboard?.readText)throw Error('Hold fingeren på feltet Opkaldslink og vælg Indsæt.');
  const value=await navigator.clipboard.readText();
  putLink(value,field,id,statusField);
 }catch(e){field.focus();if(statusField)statusField.textContent=e.name==='NotAllowedError'?'Hold fingeren på feltet Opkaldslink og vælg Indsæt.':(e.message||'Indsæt linket manuelt i feltet.')}
}
function decodeImage(decoder,source,width,height,limit=1200){
 if(!width||!height)return null;
 const scale=Math.min(1,limit/Math.max(width,height)),canvas=document.createElement('canvas');
 canvas.width=Math.max(1,Math.round(width*scale));canvas.height=Math.max(1,Math.round(height*scale));
 const ctx=canvas.getContext('2d',{willReadFrequently:true});ctx.drawImage(source,0,0,canvas.width,canvas.height);
 const data=ctx.getImageData(0,0,canvas.width,canvas.height);
 return decoder(data.data,data.width,data.height,{inversionAttempts:'attemptBoth'})?.data||null;
}
function acceptScan(value){
 if(!scanTarget)return false;
 try{const {field,id,statusField}=scanTarget;putLink(value,field,id,statusField);closeScanner();return true}
 catch(e){scanMessage(e.message+' Prøv en anden QR-kode.');return false}
}
async function startScanCamera(){
 if(!scanTarget||!$('scanDialog')?.open)return;
 stopScanMedia();const token=scanToken;
 $('scanStart').hidden=true;scanMessage('Starter kameraet …');
 try{
  if(!navigator.mediaDevices?.getUserMedia)throw Error('Kameraet er ikke tilgængeligt.');
  // Request the camera directly from the click; only video, never microphone.
  const stream=await navigator.mediaDevices.getUserMedia({video:{facingMode:{ideal:'environment'},width:{ideal:1280},height:{ideal:720}},audio:false});
  if(token!==scanToken||!scanTarget){for(const track of stream.getTracks())track.stop();return}
  scanStream=stream;const preview=$('scanPreview');preview.srcObject=stream;preview.hidden=false;await preview.play();
  const decoder=await loadDecoder();
  if(token!==scanToken||!scanTarget)return;
  scanMessage('Hold QR-koden i kameraets billede.');
  const frame=()=>{
   if(token!==scanToken||!scanTarget)return;
   try{if(preview.readyState>=2){
    const value=decodeImage(decoder,preview,preview.videoWidth,preview.videoHeight,1000);
    if(value&&acceptScan(value))return;
   }}catch(e){scanMessage('Kameraet kan ikke læses. Vælg et billede af QR-koden.');stopScanMedia();$('scanStart').hidden=false;return}
   scanTimer=setTimeout(frame,250);
  };frame();
 }catch(e){if(token!==scanToken)return;stopScanMedia();$('scanStart').hidden=false;scanMessage('Kamera eller QR-læser kunne ikke startes. Kontrollér kameratilladelsen, vælg et QR-billede, eller indsæt linket manuelt.')}
}
function openScanner(field,id,statusField){
 if(!$('scanDialog')){if(statusField)statusField.textContent='Indsæt opkaldslinket manuelt.';return}
 closeScanner();scanTarget={field,id,statusField};$('scanImage').value='';$('scanDialog').showModal();startScanCamera();
}
if($('scanDialog')){
 $('scanClose').onclick=closeScanner;
 $('scanStart').onclick=startScanCamera;
 $('scanDialog').addEventListener('cancel',e=>{e.preventDefault();closeScanner()});
 $('scanDialog').addEventListener('close',()=>{if(!$('scanDialog').open&&scanTarget){stopScanMedia();scanTarget=null}});
 $('scanImage').addEventListener('change',async()=>{
  const file=$('scanImage').files[0];if(!file||!scanTarget)return;
  stopScanMedia();const token=scanToken;$('scanStart').hidden=false;scanMessage('Læser QR-koden i billedet …');
  if(!file.type.startsWith('image/')||file.size>30*1024*1024){scanMessage('Vælg et billede på højst 30 MB.');return}
  const url=URL.createObjectURL(file);
  try{
   const decoder=await loadDecoder(),img=new Image();
   await new Promise((resolve,reject)=>{img.onload=resolve;img.onerror=()=>reject(Error('Billedet kunne ikke åbnes.'));img.src=url});
   if(token!==scanToken||!scanTarget)return;
   const value=decodeImage(decoder,img,img.naturalWidth,img.naturalHeight,1400)||decodeImage(decoder,img,img.naturalWidth,img.naturalHeight,2400);
   if(value){acceptScan(value)}else scanMessage('Ingen QR-kode fundet. Prøv med et skarpere billede, tættere på QR-koden.');
  }catch(e){if(token===scanToken)scanMessage(e.message||'Billedet kunne ikke læses.')}
  finally{URL.revokeObjectURL(url);if(token===scanToken)$('scanImage').value=''}
 });
}
function renderOutgoingAdmin(expandedId){
 $('outEnabled').checked=outgoingConfig.enabled;
 $('outOptions').hidden=false;
 if($('outCount'))$('outCount').textContent=contactCount(outgoingConfig.contacts.length)+' · '+(outgoingConfig.enabled?'Slået til':'Slået fra');
 $('outAdd').disabled=outgoingConfig.contacts.length>=MAX_CONTACTS;
 const list=$('outContacts');list.replaceChildren();
 if(!outgoingConfig.contacts.length){const p=document.createElement('p');p.className='vh-video-note';p.textContent='Ingen kontakter endnu.';list.append(p)}
 for(const c of outgoingConfig.contacts){
  const detail=document.createElement('details');detail.className='vh-video-contact';detail.open=c.id===expandedId;
  const summary=document.createElement('summary'),avatar=document.createElement('span'),name=document.createElement('span');
  avatar.className='vh-video-avatar';paintAvatar(avatar,c);name.textContent=c.name;summary.append(avatar,name);detail.append(summary);
  const editName=document.createElement('input');editName.type='text';editName.maxLength=60;editName.value=c.name;
  const editLink=document.createElement('input');editLink.type='text';editLink.inputMode='url';editLink.autocomplete='off';editLink.spellcheck=false;editLink.value=c.link;
  const editPhoto=document.createElement('input');editPhoto.type='file';editPhoto.accept='image/*';
  detail.append(label('Navn',editName));
  const buttons=document.createElement('div');buttons.className='vh-video-action-grid';
  const linkStatus=document.createElement('p');linkStatus.className='vh-video-copied';linkStatus.setAttribute('role','status');
  buttons.append(makeButton('Scan ny QR-kode',()=>openScanner(editLink,c.id,linkStatus),'primary'),makeButton('Indsæt kopieret link',()=>pasteLink(editLink,c.id,linkStatus)));
  detail.append(buttons,label('Opkaldslink',editLink),linkStatus,label('Udskift billede',editPhoto));
  const edit=makeButton('Gem kontakt',async()=>{
   try{
    const name=editName.value.trim();if(!name)throw Error('Skriv et navn.');
    const target=checkedTarget(editLink.value,c.id);
    edit.disabled=true;
    const photo=editPhoto.files[0]?await photoFromFile(editPhoto.files[0]):c.photo;
    if(!outgoingConfig.contacts.some(x=>x.id===c.id))return;
    if(saveOutgoing({...outgoingConfig,contacts:outgoingConfig.contacts.map(x=>x.id===c.id?{id:c.id,name,photo,...target}:x)})){renderOutgoingAdmin(c.id);outFeedback('Kontakt gemt.')}
   }catch(e){outFeedback(e.message||'Kunne ikke gemme kontakten.')}finally{edit.disabled=false}
  },'vh-video-action');detail.append(edit);
  if(c.photo)detail.append(makeButton('Fjern billede',()=>{
   if(saveOutgoing({...outgoingConfig,contacts:outgoingConfig.contacts.map(x=>x.id===c.id?{...x,photo:''}:x)})){renderOutgoingAdmin(c.id);outFeedback('Billede fjernet.')}
  },'vh-video-action'));
  detail.append(makeButton('Fjern kontakt',()=>{
   if(!confirm('Vil du fjerne '+c.name+' fra udgående opkald?'))return;
   if(saveOutgoing({...outgoingConfig,contacts:outgoingConfig.contacts.filter(x=>x.id!==c.id)})){renderOutgoingAdmin();outFeedback('Kontakt fjernet fra denne enhed.')}
  },'danger vh-video-action'));list.append(detail);
 }
}
if(outgoingAvailable){
$('outEnabled').onchange=()=>{
 const enabled=$('outEnabled').checked;
 if(saveOutgoing({...outgoingConfig,enabled})){
  renderOutgoingAdmin();outFeedback(enabled?'Videoopkald er slået til. Knappen vises, når du har en kontakt.':'Videoopkald er slået fra. Dine kontakter er bevaret.');
 }else $('outEnabled').checked=outgoingConfig.enabled;
};
if($('outSave'))$('outSave').onclick=()=>$('outEnabled').onchange();
$('outScan')?.addEventListener('click',()=>openScanner($('outLink'),null,$('outLinkFeedback')));
$('outPaste')?.addEventListener('click',()=>pasteLink($('outLink'),null,$('outLinkFeedback')));
$('outLink').addEventListener('input',()=>{if($('outLinkFeedback'))$('outLinkFeedback').textContent=''});
$('outForm').onsubmit=async e=>{
 e.preventDefault();if(outgoingConfig.contacts.length>=MAX_CONTACTS)return;
 $('outAdd').disabled=true;
 try{
  const name=$('outName').value.trim();if(!name)throw Error('Skriv et navn.');
  const target=checkedTarget($('outLink').value);
  if(!secure)throw Error('Videoopkald kræver HTTPS.');
  const photo=await photoFromFile($('outPhoto').files[0]);
  if(outgoingConfig.contacts.length>=MAX_CONTACTS)return;
  checkedTarget(target.link);
  const c={id:randomKey(),name,photo,...target};
  if(saveOutgoing({...outgoingConfig,enabled:true,contacts:[...outgoingConfig.contacts,c]})){$('outForm').reset();if($('outLinkFeedback'))$('outLinkFeedback').textContent='';renderOutgoingAdmin();outFeedback('Kontakt oprettet. Videoopkald vises nu på portalens forside.')}
 }catch(e){outFeedback(e.message||'Kunne ikke tilføje kontakten.')}
 finally{$('outAdd').disabled=outgoingConfig.contacts.length>=MAX_CONTACTS}
};
}
function pickerOpen(){return !!$('picker')?.open}
function closePicker(){if(pickerOpen())$('picker').close()}
function openPicker(message=''){
 if(!outgoingAvailable||!outgoingConfig.enabled||!outgoingConfig.contacts.length||isBusy()||unloading)return;
 const list=$('pickerList');list.replaceChildren();
 $('pickerStatus').textContent=message;$('pickerStatus').hidden=!message;
 for(const c of outgoingConfig.contacts){
  const b=document.createElement('button');b.type='button';b.setAttribute('aria-label','Ring til '+c.name);
  const avatar=document.createElement('span');avatar.className='vh-video-avatar';avatar.setAttribute('aria-hidden','true');paintAvatar(avatar,c);
  const name=document.createElement('span');name.textContent=c.name;b.append(avatar,name);
  b.onclick=()=>dialOutgoing(c.id);list.append(b);
 }
 try{stopMessageReminder()}catch(e){}
 if(!pickerOpen())$('picker').showModal();
}
if(outgoingAvailable){
 $('pickerBack').onclick=closePicker;
 $('picker').addEventListener('close',()=>{try{syncMessageReminder();offerUpdate()}catch(e){}});
}
function homeTile(){
 if(!outgoingAvailable||!outgoingConfig?.enabled||!outgoingConfig.contacts.length)return null;
 const b=document.createElement('button');b.type='button';b.className='tile';b.style.background='#21834e';
 const e=document.createElement('span');e.className='emoji';e.textContent='📹';e.setAttribute('aria-hidden','true');
 b.append(e,document.createTextNode('Videoopkald'));b.onclick=()=>openPicker();return b;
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

// Open the native compose window only. Sending stays with the user.
function smsUri(link,phone=''){
 const number=normalSmsNumber(phone);
 if(number===null)throw Error('Indtast et gyldigt telefonnummer, eller lad feltet stå tomt.');
 const body='Hej! Du kan ringe til mig med videoopkald via Vores Hverdag ved at trykke på dette link:\n\n'+link;
 // Apple's Messages app commonly uses a different SMS URI form than Android.
 // Some iPads identify as Mac Safari, so also check touch capabilities.
 const ios=/iPad|iPhone|iPod/i.test(navigator.userAgent||'')||
  (/Mac/i.test(navigator.platform||'')&&navigator.maxTouchPoints>1);
 const prefix=ios?'sms://'+number+';?&body=':'sms:'+number+'?body=';
 return prefix+encodeURIComponent(body);
}
function sendSms(field,phoneField){
 try{
  const uri=smsUri(field.value,phoneField.value);
  feedback('Hvis SMS-appen ikke åbner, kan du bruge QR-koden eller vælge Kopiér eller del link på anden måde.');
  // Synchronous navigation in the user gesture is important on mobile Safari.
  window.location.href=uri;
 }catch(e){feedback(e.message||'Kunne ikke åbne SMS-appen. Brug Kopiér link i stedet.');}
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
   const instruction=document.createElement('p');instruction.textContent='På en anden Vores Hverdag-portal: Vælg “Hvem kan denne enhed ringe til?” og “Scan QR-kode”. På en almindelig mobil: Scan med kameraet, og åbn linket.';
   const warning=document.createElement('p');warning.textContent='Koden giver adgang til at ringe til denne enhed. Del den kun med den pågældende kontakt.';
   panel.replaceChildren(canvas,instruction,warning);
  }catch(e){if(request===token&&!panel.hidden)panel.textContent='QR-koden kunne ikke vises. Prøv igen, eller brug Kopiér link.'}
 },'vh-video-action');
 toggle.setAttribute('aria-expanded','false');
 detail.append(toggle,panel);
}

function contactCount(n){return n===0?'Ingen kontakter':n===1?'1 kontakt':n+' kontakter'}
function renderAdmin(expandedId){
 $('enabled').checked=config.enabled;
 if($('inCount'))$('inCount').textContent=contactCount(config.contacts.length)+' · '+(config.enabled?'Slået til':'Slået fra');
 $('add').disabled=config.contacts.length>=MAX_CONTACTS;
 const list=$('contacts');list.replaceChildren();
 if(!config.contacts.length){const p=document.createElement('p');p.className='note';p.textContent='Ingen kontakter endnu.';list.append(p)}
 for(const c of config.contacts){
  const detail=document.createElement('details');detail.className='vh-video-contact';detail.open=c.id===expandedId;
  const summary=document.createElement('summary'),avatar=document.createElement('span'),name=document.createElement('span');avatar.className='vh-video-avatar';paintAvatar(avatar,c);name.textContent=c.name;summary.append(avatar,name);detail.append(summary);
  const field=document.createElement('input');field.type='text';field.readOnly=true;field.value=accessLink(c);field.setAttribute('aria-label','Personligt link til '+c.name);
  const hint=document.createElement('p');hint.className='vh-video-note';hint.textContent='Giv '+c.name+' adgang til at ringe til denne enhed:';detail.append(hint);
  appendQrControl(detail,field);
  const editPhone=document.createElement('input');editPhone.type='tel';editPhone.inputMode='tel';editPhone.maxLength=32;editPhone.autocomplete='off';editPhone.value=c.phone||'';editPhone.placeholder='Fx +45 12345678';
  detail.append(label('Telefonnummer til SMS (valgfrit)',editPhone));
  const sms=makeButton('Send link som SMS',()=>sendSms(field,editPhone),'primary vh-video-action');detail.append(sms);
  const more=document.createElement('details');more.className='vh-video-settings';const moreSummary=document.createElement('summary');moreSummary.textContent='Kopiér eller del link på anden måde';more.append(moreSummary,label('Personligt opkaldslink',field));
  const copy=makeButton('Kopiér link',()=>copyLink(field,copy),'primary vh-video-action');more.append(copy);
  if(navigator.share){more.append(makeButton('Del link',async()=>{try{await navigator.share({title:'VH Videoopkald',url:field.value})}catch(e){if(e.name!=='AbortError')feedback('Deling mislykkedes. Kopiér linket i stedet.')}},'vh-video-action'))}
  detail.append(more);
  const settings=document.createElement('details');settings.className='vh-video-settings';const settingsSummary=document.createElement('summary');settingsSummary.textContent='Rediger eller fjern kontakt';settings.append(settingsSummary);
  const editName=document.createElement('input');editName.type='text';editName.maxLength=60;editName.value=c.name;
  const editPhoto=document.createElement('input');editPhoto.type='file';editPhoto.accept='image/*';
  settings.append(label('Navn',editName),label('Udskift billede',editPhoto));
  const phoneHint=document.createElement('p');phoneHint.className='vh-video-note';phoneHint.textContent='Hvis du ændrer telefonnummeret ovenfor, kan du gemme det her.';settings.append(phoneHint);
  const edit=makeButton('Gem kontakt',async()=>{
   const value=editName.value.trim();if(!value){feedback('Skriv et navn.');return}
   const phone=normalSmsNumber(editPhone.value);if(phone===null){feedback('Indtast et gyldigt telefonnummer, eller lad feltet stå tomt.');editPhone.focus();return}
   edit.disabled=true;
   try{const photo=editPhoto.files[0]?await photoFromFile(editPhoto.files[0]):c.photo;if(replaceContact(c.id,x=>({...x,name:value,phone,photo}))){renderAdmin(c.id);feedback('Kontakt gemt.')}}
   catch(e){feedback(e.message||'Kunne ikke gemme billedet.')}finally{edit.disabled=false}
  },'vh-video-action');settings.append(edit);
  if(c.photo)settings.append(makeButton('Fjern billede',()=>{if(replaceContact(c.id,x=>({...x,photo:''}))){renderAdmin(c.id);feedback('Billede fjernet.')}},'vh-video-action'));
  const actions=document.createElement('div');actions.className='actions';
  actions.append(makeButton('Nyt link',()=>{
   if(!confirm('Det gamle opkaldslink virker ikke længere. Vil du oprette et nyt?'))return;
   const newId=randomKey();if(replaceContact(c.id,x=>({...x,id:newId,secret:randomKey()}))){renderAdmin(newId);feedback('Nyt link oprettet. Send det nye link til '+c.name+'.')}
  }),makeButton('Fjern adgang',()=>{
   if(!confirm('Vil du fjerne '+c.name+' og tilbagekalde opkaldslinket?'))return;
   if(saveConfig({...config,contacts:config.contacts.filter(x=>x.id!==c.id)})){renderAdmin();feedback('Adgang fjernet.');refreshReception()}
  },'danger'));
  settings.append(actions);detail.append(settings);list.append(detail);
 }

}
$('addForm').onsubmit=async e=>{
 e.preventDefault();
 const name=$('newName').value.trim();
 if(!name||config.contacts.length>=MAX_CONTACTS)return;
 if(!secure){feedback('Videoopkald kræver en HTTPS-adresse.');return}
 const phone=normalSmsNumber($('newPhone')?.value||'');
 if(phone===null){feedback('Indtast et gyldigt telefonnummer, eller lad feltet stå tomt.');$('newPhone')?.focus();return}
 $('add').disabled=true;
 try{
  const photo=await photoFromFile($('newPhoto').files[0]);
  const c={id:randomKey(),secret:randomKey(),name,phone,photo};
  if(saveConfig({...config,enabled:true,contacts:[...config.contacts,c]})){$('addForm').reset();renderAdmin(c.id);feedback('Kontakt oprettet. Vælg Vis QR-kode eller Send link som SMS ved '+name+' nedenfor.');$('contacts').querySelector('details[open]')?.scrollIntoView({block:'nearest'});refreshReception()}
 }catch(e){feedback(e.message||'Kunne ikke oprette kontakten.')}
 finally{$('add').disabled=config.contacts.length>=MAX_CONTACTS}
};
function bytes(hex){return Uint8Array.from(hex.match(/../g),x=>parseInt(x,16))}
function proofText(tablet,contact,nonce,time){return [VERSION,tablet,contact,nonce,time].join(':')}
async function proofKey(secret){return crypto.subtle.importKey('raw',bytes(secret),{name:'HMAC',hash:'SHA-256'},false,['sign','verify'])}
async function outgoingProof(target){
 const nonce=randomKey(),time=Date.now();
 const msg=proofText(target.tablet,target.contact,nonce,time);
 const proof=await crypto.subtle.sign('HMAC',await proofKey(target.secret),new TextEncoder().encode(msg));
 return {version:VERSION,nonce,time,proof:Array.from(new Uint8Array(proof),b=>b.toString(16).padStart(2,'0')).join('')};
}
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

$('enabled').onchange=()=>{
 const enabled=$('enabled').checked;
 if(saveConfig({...config,enabled})){renderAdmin();feedback(enabled?'Modtagelse af opkald er slået til.':'Modtagelse er slået fra. Dine kontakter er bevaret.');refreshReception()}
 else $('enabled').checked=config.enabled;
};
function settingsFeedback(msg){if($('settingsFeedback'))$('settingsFeedback').textContent=msg;else feedback(msg)}
$('save').onclick=()=>{
 const url=validUrl($('relativeUrl').value.trim());
 if(!url){settingsFeedback('Indtast et gyldigt HTTPS-link til pårørendes opkaldsside.');return}
 if(!saveConfig({...config,voice:$('voice').checked,chime:$('chime')?$('chime').checked:config.chime,url})){settingsFeedback('Indstillingerne kunne ikke gemmes.');return}
 renderAdmin();settingsFeedback('Ringeindstillinger gemt.');if($('chime'))$('chime').checked=config.chime;refreshReception();
};
function prepareAudio(){
 if(!eligible())return;
 try{const AC=window.AudioContext||window.webkitAudioContext;if(!AC)return;audio=audio||new AC();if(audio.state==='suspended')audio.resume().catch(()=>{})}catch(e){}
}
function chime(){
 if(!audio||audio.state!=='running')return;
 try{const osc=audio.createOscillator(),gain=audio.createGain();osc.type='sine';osc.frequency.value=660;gain.gain.setValueAtTime(.32,audio.currentTime);gain.gain.exponentialRampToValueAtTime(.001,audio.currentTime+.4);osc.connect(gain);gain.connect(audio.destination);ringChimes.add(osc);osc.onended=()=>{ringChimes.delete(osc);try{osc.disconnect();gain.disconnect()}catch(e){}};osc.start();osc.stop(audio.currentTime+.42)}catch(e){}
}
$('sound').onclick=async()=>{
 try{const AC=window.AudioContext||window.webkitAudioContext;if(!AC)throw Error();audio=audio||new AC();await audio.resume();chime();settingsFeedback('Ringelyd aktiveret i denne session.')}
 catch(e){settingsFeedback('Ringelyden kunne ikke aktiveres. Aktivér stemmebesked og kontrollér lydstyrken.')}
};
document.addEventListener('pointerdown',prepareAudio,true);
document.addEventListener('keydown',prepareAudio,true);
// Keep ringing and speech tied to the exact incoming-call lifetime.
function stopRing(){
 ++ringEpoch;
 clearInterval(ringTimer);ringTimer=null;
 clearInterval(voiceTimer);voiceTimer=null;
 for(const osc of ringChimes)try{osc.stop()}catch(e){}
 ringChimes.clear();
 const mode=ringSpeech;ringSpeech=null;ringUtterance=null;
 try{
  if(mode==='native'&&typeof fully!=='undefined'&&typeof fully.stopTextToSpeech==='function')fully.stopTextToSpeech();
  else if(mode==='web')window.speechSynthesis?.cancel();
 }catch(e){}
}
function startRing(c){
 stopRing();
 const epoch=ringEpoch;
 const live=()=>epoch===ringEpoch&&state==='incoming';
 prepareAudio();
 function startChime(){
  if(!live()||ringTimer!==null)return;
  chime();ringTimer=setInterval(()=>{if(live())chime()},2500);
 }
 // Existing voice-enabled setups now default to voice only. If voice is
 // disabled, or unsupported, do not leave the incoming call silent.
 if(config.chime||!config.voice)startChime();
 if(!config.voice)return;
 const text=c.name+' ringer. Tryk på den grønne knap.';
 function say(){
  if(!live())return;
  try{
   if(typeof fully!=='undefined'&&typeof fully.textToSpeech==='function'){
    // The existing Android/Fully bridge starts a fresh utterance each time.
    // Avoid a separate stop command between announcements.
    ringSpeech='native';
    fully.textToSpeech(text,'da_DK');
    return;
   }
  }catch(e){ringSpeech=null}
  try{
   const speech=window.speechSynthesis;
   if(speech&&typeof SpeechSynthesisUtterance==='function'){
    if(ringUtterance&&Date.now()-ringUtteranceAt<12000)return;
    if(ringUtterance){ringUtterance=null;speech.cancel()}
    const u=new SpeechSynthesisUtterance(text);
    u.lang='da-DK';ringSpeech='web';ringUtterance=u;ringUtteranceAt=Date.now();
    u.onend=()=>{if(live()&&ringUtterance===u)ringUtterance=null};
    u.onerror=()=>{if(live()&&ringUtterance===u){ringUtterance=null;startChime()}};
    speech.speak(u);
    return;
   }
  }catch(e){ringUtterance=null}
  startChime();
 }
 say();
 voiceTimer=setInterval(say,5000);
}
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
 closeScanner();
 state=next;
 for(const x of ['incoming','connecting','active'])$(x).hidden=x!==next;
 const d=$('dialog');
 if(next==='idle'){if(d.open)d.close()}
 else if(!d.open)d.showModal();
}
function silencePortal(){
 closePicker();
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
// Confirm a live control connection before ringing, independent of media.
// Keep the original protocol tag for the already updated personal links.
const CONTROL_TAG='vh-call-control-v1', controlLinks=new Map();
const CONTROL_BUILD='2', CALL_LEASE_MS=7000;
let activeControl=null;
function clearControlTimers(link){
 clearTimeout(link.readyTimer);clearInterval(link.pulse);clearInterval(link.watchdog);
}
function rawControl(link,type){
 if(link.d.open)try{link.d.send({type,nonce:link.nonce});return true}catch(e){}
 return false;
}
function sendControl(link,type){return !link.closed&&rawControl(link,type)}
function controlClosed(link){
 if(link.closed)return;
 link.closed=true;clearControlTimers(link);
 if(link.rejectReady){const reject=link.rejectReady;link.rejectReady=null;reject(Error('Opkald afbrudt'))}
 if(activeControl===link){activeControl=null;finish('Opkald afsluttet.')}
}
function closeControlTransport(link){
 if(link.transportClosed)return;
 link.transportClosed=true;clearTimeout(link.endRetry);clearTimeout(link.endDeadline);
 try{link.d.close()}catch(e){}
}
function endCallControl(){
 const link=activeControl;activeControl=null;
 if(!link)return false;
 const sent=rawControl(link,'end');
 controlClosed(link);
 if(sent){
  // Do not tear down the outbound peer before the recipient has received END.
  // Retry if the first packet is delayed or lost; old v1 callers still understand END.
  let attempts=0;
  const retry=()=>{
   if(link.transportClosed||!link.d.open)return;
   rawControl(link,'end');
   if(++attempts<4)link.endRetry=setTimeout(retry,250);
  };
  link.endRetry=setTimeout(retry,180);
  link.endDeadline=setTimeout(()=>closeControlTransport(link),1450);
 }else closeControlTransport(link);
 return sent;
}
function watchControl(link){
 link.d.on('close',()=>{link.transportClosed=true;clearTimeout(link.endRetry);clearTimeout(link.endDeadline);controlClosed(link)});
 link.d.on('error',()=>{controlClosed(link);closeControlTransport(link)});
 link.d.on('data',msg=>{
  if(!msg||msg.nonce!==link.nonce)return;
  if(msg.type==='end-ack'){
   if(link.closed)closeControlTransport(link);
   return;
  }
  if(msg.type==='end'){
   rawControl(link,'end-ack');
   controlClosed(link);
   // Allow the acknowledgement to leave before closing the channel.
   clearTimeout(link.endDeadline);
   link.endDeadline=setTimeout(()=>closeControlTransport(link),300);
  }else if(!link.closed&&msg.type==='ping')link.lastSeen=Date.now();
 });
}
function startCallControl(p,id,metadata){
 metadata.control=CONTROL_TAG;
 const d=p.connect(id,{reliable:true,serialization:'json',metadata:{vhControl:CONTROL_TAG,nonce:metadata.nonce}});
 if(!d)return Promise.reject(Error('Ingen opkaldsforbindelse'));
 const link={d,nonce:metadata.nonce,closed:false,lastSeen:Date.now()};
 activeControl=link;
 return new Promise((resolve,reject)=>{
  link.rejectReady=reject;
  watchControl(link);
  d.on('data',msg=>{
   if(link.closed||!link.rejectReady||msg?.type!=='ready'||msg.nonce!==link.nonce)return;
   link.rejectReady=null;clearTimeout(link.readyTimer);
   sendControl(link,'ping');link.pulse=setInterval(()=>sendControl(link,'ping'),1000);
   resolve();
  });
  link.readyTimer=setTimeout(()=>{
   if(link.rejectReady){link.rejectReady=null;reject(Error('Modtageren er ikke klar'))}
  },12000);
 });
}
function incomingControlKey(id,nonce){return id+':'+nonce}
function controlIsLive(link){return !!(link&&!link.closed&&link.d.open&&Date.now()-link.lastSeen<=CALL_LEASE_MS)}
function registerIncomingControl(p,d){
 const m=d.metadata;
 if(peer!==p||!eligible()||!config?.contacts?.some(x=>relativePeer(x.id)===d.peer)||
    m?.vhControl!==CONTROL_TAG||!keyValid(m.nonce)||controlLinks.size>=24){
  try{d.close()}catch(e){}return;
 }
 const key=incomingControlKey(d.peer,m.nonce);
 if(controlLinks.has(key)){try{d.close()}catch(e){}return}
 const link={d,nonce:m.nonce,closed:false,lastSeen:Date.now(),created:Date.now(),incoming:true};
 controlLinks.set(key,link);
 watchControl(link);
 const acknowledge=()=>{link.opened=true;link.lastSeen=Date.now();sendControl(link,'ready')};
 d.on('open',acknowledge);if(d.open)acknowledge();
 // Keep the closed nonce briefly, so a delayed media offer cannot start ringing.
 setTimeout(()=>{
  if(controlLinks.get(key)===link)controlLinks.delete(key);
  if(activeControl!==link){controlClosed(link);closeControlTransport(link)}
 },90000);
 link.watchdog=setInterval(()=>{
  // Even if END and the channel's close event are both lost, an incoming
  // invitation cannot keep ringing without fresh heartbeats from its caller.
  if(!link.opened&&Date.now()-link.created<15000)return;
  if((activeControl===link?state!=='active':true)&&Date.now()-link.lastSeen>CALL_LEASE_MS){
   controlClosed(link);closeControlTransport(link);
  }
 },500);
}
function bindIncomingControl(c){
 // Fail closed on old callers. An unmonitored offer is exactly what leads to
 // ghost ringing. Existing invitation credentials remain valid after reload.
 if(c.metadata?.control!==CONTROL_TAG)return false;
 const link=controlLinks.get(incomingControlKey(c.peer,c.metadata.nonce));
 if(!controlIsLive(link))return false;
 activeControl=link;return true;
}
function pendingControl(){
 return [...controlLinks.values()].some(link=>!link.closed&&Date.now()-link.created<15000);
}
function canAnswerControl(){
 return !!(activeControl?.incoming&&controlIsLive(activeControl));
}

function finish(message='',close=true){
 const wasBusy=isBusy(),wasOutgoing=!!outgoingAttempt;outgoingAttempt=null;
 ++generation;clearTimeout(timeout);timeout=null;stopRing();const previous=call;call=null;activeContact=null;
 const sentEnd=endCallControl();
 if(close&&previous)try{previous.close()}catch(e){}
 destroyOutgoingPeer(sentEnd?1600:0);releaseMedia();view('idle');
 if(wasOutgoing&&!unloading&&!document.hidden)openPicker(message);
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
 if(!canAnswerControl()){finish('Opkaldet er ikke længere aktivt.');return}
 const token=generation,c=call;stopRing();view('connecting');if($('connectingTitle'))$('connectingTitle').textContent='Forbinder …';$('connectingText').textContent='Starter kamera og mikrofon.';armTimeout(45000,'Videosamtalen kunne ikke forbindes. Prøv igen.');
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
// Use the very same relative peer identity and authenticated metadata as
// the ordinary caller page. This independent peer lives ONLY for one call.
// The existing tablet peer remains registered and refuses other calls while busy.
function destroyOutgoingPeer(delay=0){
 const p=outgoingPeer;outgoingPeer=null;
 const destroy=()=>{if(p&&!p.destroyed)try{p.destroy()}catch(e){}};
 if(delay){outgoingRelease=new Promise(resolve=>setTimeout(()=>{destroy();resolve()},delay));}else destroy();
}
async function dialOutgoing(id){
 if(isBusy()||!outgoingConfig.enabled)return;
 const target=outgoingConfig.contacts.find(c=>c.id===id);
 if(!target)return;
 if(verifyPending){openPicker('Der er muligvis et indgående opkald på vej. Prøv igen om lidt.');return}
 if(!secure||navigator.onLine===false){openPicker('Videoopkald kræver internet og HTTPS.');return}
 const token=++generation;outgoingAttempt=target;activeContact=target;
 state='connecting';silencePortal();view('connecting');
 $('connectingTitle').textContent='Ringer til '+target.name+' …';
 $('connectingText').textContent='Starter kamera og mikrofon.';
 armTimeout(45000,'Kunne ikke starte opkaldet. Prøv igen.');
 const current=()=>token===generation&&outgoingAttempt===target&&!unloading;
 try{
  // Start media during the contact button's user gesture, before network awaits.
  const stream=await capture(token);if(!stream||!current())return;
  $('connectingText').textContent='Forbinder til opkaldstjenesten …';
  await loadPeer();await outgoingRelease;if(!current())return;
  const p=new Peer(relativePeer(target.contact),{debug:1,pingInterval:5000});outgoingPeer=p;
  const live=()=>current()&&outgoingPeer===p;
  p.on('call',reject);
  p.on('error',e=>{
   if(!live())return;
   if(e?.type==='unavailable-id')finish('Det personlige opkaldslink er allerede i brug. Luk den anden opkaldsside, eller opret et særskilt link til denne enhed.');
   else if(e?.type==='peer-unavailable')finish('Den anden portal er ikke tilgængelig. Kontrollér at den er åben, forbundet og klar til videoopkald.');
   else if(state!=='active')finish('Forbindelsen kunne ikke etableres. Prøv igen.');
  });
  p.on('disconnected',()=>{if(live()&&state!=='active')finish('Forbindelsen blev afbrudt. Prøv igen.')});
  p.on('close',()=>{if(live())finish('Forbindelsen er lukket.')});
  p.on('open',async()=>{
   if(!live())return;
   try{
    const metadata=await outgoingProof(target);
    if(!live())return;
    await startCallControl(p,tabletPeer(target.tablet),metadata);
    if(!live()||!activeControl||activeControl.closed)return;
    const c=p.call(tabletPeer(target.tablet),stream,{metadata});
    if(!c)throw Error();
    attachMedia(c);
    $('connectingText').textContent='Venter på at '+target.name+' svarer.';
    armTimeout(70000,'Der kom ikke svar på opkaldet.');
   }catch(e){if(live())finish('Opkaldet kunne ikke startes. Prøv igen.')}
  });
 }catch(e){
  if(current())finish(e?.name==='NotAllowedError'?'Kamera eller mikrofon blev afvist. Kontrollér enhedens tilladelser.':'Kunne ikke starte kamera, mikrofon eller opkaldstjenesten.');
 }
}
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
  if(!bindIncomingControl(c)){reject(c);return}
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
function busyConnection(){return state!=='idle'||!!verifyPending||pendingControl()}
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
  p.on('connection',d=>registerIncomingControl(p,d));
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
 if(document.hidden){
  // A mobile file picker can temporarily hide the page. Stop video but retain the target so the selected QR image can be processed on return.
  if(scanTarget){stopScanMedia();$('scanStart').hidden=false;scanMessage('Vælg et QR-billede, eller start kameraet igen.')}
  hiddenAt=Date.now();return
 }
 const slept=hiddenAt&&Date.now()-hiddenAt>=WAKE_MS;hiddenAt=0;checkConnection(!!slept);
});
window.addEventListener('focus',()=>{if(!document.hidden)checkConnection()});
window.addEventListener('pagehide',()=>{closeScanner();unloading=true;closePicker();finish();destroyPeer()});
window.addEventListener('pageshow',e=>{unloading=false;if(e.persisted){renewPending=true;checkConnection(true)}else checkConnection()});
setInterval(()=>checkConnection(),CHECK_MS);
config=readConfig();outgoingConfig=readOutgoingConfig();window.VHVideo={isBusy,openAdmin,homeTile,pickerOpen,closeScanner};
if(outgoingAvailable&&outgoingConfig.enabled&&outgoingConfig.contacts.length){try{render()}catch(e){}}
if(secure)refreshReception();else status('Videoopkald kræver HTTPS.');
})();
