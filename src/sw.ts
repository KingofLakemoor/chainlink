/// <reference lib="webworker" />
declare const self: ServiceWorkerGlobalScope & typeof globalThis;

import { initializeApp } from 'firebase/app';
import { getMessaging, onBackgroundMessage } from 'firebase/messaging/sw';
import firebaseConfig from '../firebase-applet-config.json';
import { normalizeNotificationUrl } from './utils/notificationUrls';

// VERSION: 1.0.3 - Contextual notification click navigation

self.addEventListener('install', () => {
  self.skipWaiting();
});

self.addEventListener('activate', (event) => {
  let needsReload = false;
  event.waitUntil(
    caches.keys().then((cacheNames) => {
      return Promise.all(
        cacheNames.map((cacheName) => {
          if (cacheName.includes('workbox') || cacheName.includes('precache')) {
            needsReload = true;
          }
          return caches.delete(cacheName);
        })
      );
    })
  );
  self.clients.claim();
});

self.addEventListener('fetch', (event) => {
  // Pass-through fetch handler for PWA requirements
});

self.addEventListener('message', (event) => {
  if (event.data && event.data.type === 'SKIP_WAITING') {
    self.skipWaiting();
  }
});

function resolveSameOriginUrl(rawUrl?: string): URL {
  const safePath = normalizeNotificationUrl(rawUrl);
  try {
    const resolved = new URL(safePath, self.location.origin);
    if (resolved.origin !== self.location.origin) {
      return new URL('/', self.location.origin);
    }
    return resolved;
  } catch {
    return new URL('/', self.location.origin);
  }
}

try {
  const app = initializeApp(firebaseConfig);
  const messaging = getMessaging(app);
  
  onBackgroundMessage(messaging, (payload) => {
    console.log('[sw.ts] Received background message ', payload);
    
    // Support both notification and data payloads to avoid duplicates
    const title = payload.notification?.title || payload.data?.title || "ChainLink Update";
    const body = payload.notification?.body || payload.data?.body;
    const rawUrl = payload.data?.url || payload.data?.link || '/';
    const resolvedUrl = resolveSameOriginUrl(rawUrl);
    
    const notificationOptions = {
      body: body,
      icon: '/logo.png',
      data: {
         url: resolvedUrl.pathname + resolvedUrl.search + resolvedUrl.hash
      }
    };
    self.registration.showNotification(title, notificationOptions);
  });
} catch (error) {
  console.error('Failed to initialize Firebase Messaging in Service Worker', error);
}

self.addEventListener('notificationclick', function(event) {
  event.notification.close();
  const fallbackHref = new URL('/', self.location.origin).href;
  const rawUrl = event.notification.data?.url || event.notification.data?.link || '/';
  const targetUrl = resolveSameOriginUrl(rawUrl);
  const targetHref = targetUrl.href;
  const targetPath = targetUrl.pathname + targetUrl.search + targetUrl.hash;
  
  event.waitUntil(
    (async () => {
      try {
        const windowClients = await self.clients.matchAll({ type: 'window', includeUncontrolled: true });

        // 1. If a tab is already open at the exact target route, just focus it
        for (const client of windowClients) {
          try {
            const clientUrl = new URL(client.url);
            if (
              clientUrl.origin === targetUrl.origin &&
              clientUrl.pathname === targetUrl.pathname &&
              clientUrl.search === targetUrl.search &&
              'focus' in client
            ) {
              return await client.focus();
            }
          } catch {}
        }

        // 2. Otherwise reuse an existing same-origin app window and navigate it to the contextual route
        const sameOriginClient = windowClients.find((client) => {
          try {
            return new URL(client.url).origin === self.location.origin;
          } catch {
            return false;
          }
        });

        if (sameOriginClient) {
          if ('focus' in sameOriginClient) {
            await sameOriginClient.focus();
          }
          if ('navigate' in sameOriginClient && typeof sameOriginClient.navigate === 'function') {
            try {
              await sameOriginClient.navigate(targetHref);
              return sameOriginClient;
            } catch {
              // Fall through to postMessage SPA navigation
            }
          }
          sameOriginClient.postMessage({ type: 'NOTIFICATION_NAVIGATE', url: targetPath });
          return sameOriginClient;
        }

        // 3. No app window open — open a new window at the exact target URL
        if (self.clients.openWindow) {
          try {
            return await self.clients.openWindow(targetHref);
          } catch {
            return await self.clients.openWindow(fallbackHref);
          }
        }
      } catch {
        // Guarantee fallback to main picks board on any unexpected failure
        if (self.clients.openWindow) {
          return self.clients.openWindow(fallbackHref);
        }
      }
    })()
  );
});
