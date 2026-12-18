
const VERSION='1.6.1';
self.addEventListener('install',()=>{});
self.addEventListener('message',e=>{if(e.data==='ACTIVATE')self.skipWaiting()});
self.addEventListener('activate',e=>e.waitUntil(self.clients.claim()));
// Network-first by default; no interception of other apps or their data.
