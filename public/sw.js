const cacheName="scholar-offline-1";
self.addEventListener("install",event=>event.waitUntil(caches.open(cacheName).then(cache=>cache.addAll(["/offline.html","/mark-192.png"]))));
self.addEventListener("activate",event=>event.waitUntil(self.clients.claim()));
self.addEventListener("fetch",event=>{
  const url=new URL(event.request.url);
  if(event.request.mode==="navigate"&&url.origin===location.origin&&event.request.method==="GET"&&!url.pathname.startsWith("/api/")){
    event.respondWith(fetch(event.request).catch(()=>caches.match("/offline.html")));
  }
});
self.addEventListener("push",event=>{
  event.waitUntil(self.registration.showNotification("ScholarOS",{body:event.data.json().body,icon:"/mark-192.png"}));
});
self.addEventListener("notificationclick",event=>{
  event.notification.close();
  event.waitUntil(self.clients.openWindow("/student?tool=schedule"));
});
