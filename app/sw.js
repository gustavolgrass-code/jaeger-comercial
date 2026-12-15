// app instalado: abre mesmo sem internet com a última versão guardada. Sempre tenta a rede primeiro (as atualizações chegam na hora);
// só usa a cópia guardada quando a rede falha. Supabase, Bling e outros sites não passam por aqui.
const CACHE = 'jaeger-v4';
self.addEventListener('install', e => { self.skipWaiting(); e.waitUntil(caches.open(CACHE).then(c => c.addAll(['/', '/index.html', '/app.js', '/db.js', '/styles.css', '/config.js']).catch(() => {}))); });
self.addEventListener('activate', e => { e.waitUntil(caches.keys().then(ks => Promise.all(ks.filter(k => k !== CACHE).map(k => caches.delete(k)))).then(() => self.clients.claim())); });
self.addEventListener('fetch', e => {
  const r = e.request, u = new URL(r.url);
  if (r.method !== 'GET' || u.origin !== location.origin) return;
  e.respondWith(fetch(r.mode === 'navigate' ? r.url : r, { cache: 'no-cache', credentials: 'same-origin' }).then(res => { if (res.ok) { const cp = res.clone(); caches.open(CACHE).then(c => c.put(r, cp)); } return res; })
    .catch(() => caches.match(r).then(m => m || (r.mode === 'navigate' ? caches.match('/index.html') : Response.error()))));
});
// lembrete de tarefa: tocar na notificação abre o app
self.addEventListener('notificationclick', e => { e.notification.close(); e.waitUntil(self.clients.matchAll({ type: 'window', includeUncontrolled: true }).then(cs => { const c = cs[0]; if (c) return c.focus(); return self.clients.openWindow('/'); })); });
// aviso que chega do servidor (lembrete de tarefa), mesmo com o app fechado
self.addEventListener('push', e => { let d = {}; try { d = e.data ? e.data.json() : {}; } catch (_) { d = { titulo: e.data ? e.data.text() : 'Jaeger’s' }; }
  e.waitUntil(self.registration.showNotification(d.titulo || 'Lembrete', { body: d.texto || '', tag: d.tag, icon: '/img/icone-192.png', badge: '/img/icone-192.png', vibrate: [200, 100, 200], renotify: true })); });
