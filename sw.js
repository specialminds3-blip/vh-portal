const VERSION='1.7.33';
const CACHE='vh-portal-shell-'+VERSION;
const BASE=new URL(self.registration.scope);
const assets=['./index.html','./manifest.json','./vh-theme.css','./vh-logo.png','./icon-192.png','./icon-512.png','./vh-video.js?v=1.7.28','./jsQR.js?v=1.4.0','./qrcode.js','./peerjs.min.js'];
const urls=assets.map(path=>new URL(path,BASE).href);
const home=new URL('./index.html',BASE).href;
const calendarUrl=['../vh-faelles/vh-calendar-v2.js','../vh-faelles/vh-ical-parser-v1.js'].map(p=>new URL(p,BASE).href);
const sharedUrls=['../vh-faelles/vh-header.css','../vh-faelles/vh-header.js','../vh-faelles/vh-calendar-v2.js','../vh-faelles/vh-ical-parser-v1.js'].map(p=>new URL(p,BASE).href);

// Gem kun portalens egne offentlige statiske filer, så administration og
// Wi-Fi-genvej kan åbnes igen offline efter én succesfuld installation.
self.addEventListener('install',event=>{
 event.waitUntil(caches.open(CACHE).then(async cache=>{
  // Den nye kalenderfunktion skal være tilgængelig før versionen aktiveres.
  await cache.addAll([...urls,...calendarUrl].map(url=>new Request(url,{cache:'reload'})));
  // Fælles topbjælke hentes online, med tidligere kopi som offline-reserve.
  await Promise.all(sharedUrls.filter(url=>!calendarUrl.includes(url)).map(url=>cache.add(new Request(url,{cache:'reload'})).catch(()=>{})));
 }));
});
self.addEventListener('message',e=>{if(e.data==='ACTIVATE')self.skipWaiting()});
self.addEventListener('activate',event=>{
 event.waitUntil((async()=>{
  for(const key of await caches.keys())if(key.startsWith('vh-portal-shell-')&&key!==CACHE)await caches.delete(key);
  await self.clients.claim();
 })());
});
self.addEventListener('fetch',event=>{
 const request=event.request,url=new URL(request.url);
 if(request.method!=='GET'||url.origin!==BASE.origin||url.searchParams.has('vhNetworkCheck'))return;
 // Ikke andre VH-apps, API'er, videoopkald, opkaldslinks eller persondata.
 const navigation=request.mode==='navigate'&&(url.pathname===BASE.pathname||url.pathname===new URL(home).pathname);
 const shared=sharedUrls.includes(url.href);
 const asset=urls.includes(url.href)||shared;
 if(!navigation&&!asset)return;
 const key=navigation?home:url.href;
 event.respondWith((async()=>{
  const cache=await caches.open(CACHE);
  const controller=new AbortController();
  const timer=setTimeout(()=>controller.abort(),5000);
  try{
   const response=await fetch(request,{signal:controller.signal,...((shared||navigation)?{cache:'no-cache'}:{})});
   if(response.ok){
    if(shared)try{await cache.put(key,response.clone())}catch(_){}
    return response;
   }
   const saved=await cache.match(key);
   return saved||response;
  }catch(error){
   const saved=await cache.match(key);
   if(saved)return saved;
   throw error;
  }finally{clearTimeout(timer)}
 })());
});
