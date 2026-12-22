// ==========================================
// 1. IMPORTAÇÕES E CONFIGURAÇÃO DO FIREBASE
// ==========================================
importScripts('https://www.gstatic.com/firebasejs/12.18.0/firebase-app-compat.js');
importScripts('https://www.gstatic.com/firebasejs/12.18.0/firebase-messaging-compat.js');

firebase.initializeApp({
  apiKey: ["AIzaSy", "A_oYOr2t7", "LoRqOKu", "PLuQxWfd_4lDi3Jec"].join(""),
  authDomain: "diario-natural-push.firebaseapp.com",
  projectId: "diario-natural-push",
  storageBucket: "diario-natural-push.firebasestorage.app",
  messagingSenderId: "629001525446",
  appId: "1:629001525446:web:24fe67c300957c36979fc7",
  measurementId: "G-7MDYWKZLYT"
});

const messaging = firebase.messaging();

// Push com o app fechado (lembrete de treino e teste)
messaging.onBackgroundMessage((payload) => {
  const n = (payload && payload.notification) || {};
  const data = (payload && payload.data) || {};
  self.registration.showNotification(n.title || 'MeuTreino', {
    body: n.body || 'Hora de voltar para o treino!',
    icon: '/icon.svg',
    badge: '/icon.svg',
    data: { url: data.url || '/' }
  });
});

self.addEventListener('notificationclick', (event) => {
  event.notification.close();
  const url = (event.notification.data && event.notification.data.url) || '/';
  event.waitUntil(
    clients.matchAll({ type: 'window', includeUncontrolled: true }).then((list) => {
      for (const client of list) {
        if ('focus' in client) return client.focus();
      }
      return clients.openWindow(url);
    })
  );
});

// ==========================================
// 2. LÓGICA DE CACHE (FUNCIONAMENTO OFFLINE)
// ==========================================
const CACHE_NAME = 'diario-natural-v10';
const assetsToCache = [
  './',
  './index.html',
  './cloud.js',
  './push.js',
  './manifest.json',
  './icon.svg',
  './icon-192.png',
  './icon-512.png',
  './icon-maskable-512.png',
  'https://cdnjs.cloudflare.com/ajax/libs/html2canvas/1.4.1/html2canvas.min.js'
];

// Instala o Service Worker e salva os arquivos no cache
self.addEventListener('install', (event) => {
  event.waitUntil(
    caches.open(CACHE_NAME).then((cache) => {
      console.log('[sw.js] Fazendo cache dos arquivos para modo offline');
      return cache.addAll(assetsToCache);
    })
  );
  self.skipWaiting();
});

// Ativa o Service Worker e limpa caches antigos (importante para o Vercel)
self.addEventListener('activate', (event) => {
  event.waitUntil(
    caches.keys().then((cacheNames) => {
      return Promise.all(
        cacheNames.map((cacheName) => {
          if (cacheName !== CACHE_NAME) {
            console.log('[sw.js] Apagando cache antigo:', cacheName);
            return caches.delete(cacheName);
          }
        })
      );
    })
  );
  self.clients.claim();
});

// Intercepta as requisições para funcionar sem internet
self.addEventListener('fetch', (event) => {
  // Ignora requisições do Firebase/Google e foca só no app
  if (event.request.url.includes('firestore') || event.request.url.includes('firebase') || event.request.url.includes('google')) {
      return;
  }

  // Rede primeiro (app sempre atualizado), cache só como reserva offline.
  // Nunca cacheia chamadas de API.
  if (event.request.url.includes('/api/')) return;
  event.respondWith(
    fetch(event.request).then((response) => {
      const copy = response.clone();
      caches.open(CACHE_NAME).then((cache) => cache.put(event.request, copy));
      return response;
    }).catch(() => caches.match(event.request).then((r) => r || caches.match('./index.html')))
  );
});
