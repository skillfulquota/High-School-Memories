/* =========================================================================
   High School Memories - Production Progressive Web App Service Worker
   Version: 2.0.0 (Cloudflare Pages Root Migration)
   Scope: Configured to support root domain (/) and subdirectory deployments.
   ========================================================================= */

const CACHE_VERSION = 'hsm-v2.0.0';
const STATIC_CACHE = `hsm-static-${CACHE_VERSION}`;
const PAGES_CACHE = `hsm-pages-${CACHE_VERSION}`;
const IMAGES_CACHE = `hsm-images-${CACHE_VERSION}`;

const ALL_CACHES = [STATIC_CACHE, PAGES_CACHE, IMAGES_CACHE];

// Maximum number of gallery photographs to retain in the runtime cache
const MAX_IMAGE_CACHE_ENTRIES = 60;

// Essential Application Shell resources precached upon installation
// All paths are relative to sw.js location so they resolve correctly
// both at root (/) and under GitHub Pages (/High-School-Memories/)
const PRECACHE_ASSETS = [
  './',
  'index.html',
  'jbnsts-gall.html',
  'privacy.html',
  'upload.html',
  'offline.html',
  'style.css',
  'jbnsts-gall.css',
  'privacy.css',
  'upload.css',
  'upload.js',
  'pwa.css',
  'pwa.js',
  'site.webmanifest',
  'High School Memories Emblem.png',
  '20241129_230634-COLLAGE.jpg',
  'favicon/favicon.ico',
  'favicon/favicon-32x32.png',
  'favicon/favicon-16x16.png',
  'favicon/apple-touch-icon.png',
  'favicon/android-chrome-192x192.png',
  'favicon/android-chrome-512x512.png',
  'favicon/maskable-icon-192x192.png',
  'favicon/maskable-icon-512x512.png'
];

// Offline fallback image for uncached gallery photos
const OFFLINE_IMAGE_SVG = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 400 300" width="100%" height="100%">
  <rect width="400" height="300" fill="#18263d"/>
  <g fill="none" stroke="#b96d54" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" transform="translate(160, 95)">
    <rect x="3" y="3" width="74" height="74" rx="10" stroke="#777c83"/>
    <circle cx="26" cy="26" r="7"/>
    <path d="M73 54 L52 33 L20 65"/>
    <line x1="5" y1="5" x2="75" y2="75" stroke="#b96d54" stroke-width="3"/>
  </g>
  <text x="200" y="210" fill="#f5f1e9" font-family="Georgia, serif" font-size="14" font-weight="bold" text-anchor="middle">
    Photo Not Available Offline
  </text>
  <text x="200" y="232" fill="#777c83" font-family="Arial, sans-serif" font-size="11" text-anchor="middle">
    Reconnect to view this memory
  </text>
</svg>`;

/**
 * Limit number of items in a specific cache (FIFO/LRU eviction)
 */
async function trimCache(cacheName, maxItems) {
  try {
    const cache = await caches.open(cacheName);
    const keys = await cache.keys();
    if (keys.length > maxItems) {
      const keysToDelete = keys.slice(0, keys.length - maxItems);
      await Promise.all(keysToDelete.map(k => cache.delete(k)));
    }
  } catch (err) {
    console.warn('[SW] Cache trim error:', err);
  }
}

/* =========================================================================
   INSTALL EVENT
   ========================================================================= */
self.addEventListener('install', (event) => {
  self.skipWaiting();

  event.waitUntil(
    caches.open(STATIC_CACHE).then(async (cache) => {
      // Precache assets individually to ensure one missing file doesn't abort install
      const results = await Promise.allSettled(
        PRECACHE_ASSETS.map((asset) => {
          const request = new Request(asset, { cache: 'reload' });
          return fetch(request).then((response) => {
            if (response.ok) {
              return cache.put(asset, response);
            }
            throw new Error(`Failed to fetch ${asset}: ${response.status}`);
          });
        })
      );

      const failed = results.filter(r => r.status === 'rejected');
      if (failed.length > 0) {
        console.warn('[SW] Some assets failed to precache:', failed);
      }
    })
  );
});

/* =========================================================================
   ACTIVATE EVENT
   ========================================================================= */
self.addEventListener('activate', (event) => {
  event.waitUntil(
    caches.keys().then((keys) => {
      return Promise.all(
        keys.map((key) => {
          if (!ALL_CACHES.includes(key)) {
            console.log('[SW] Removing outdated cache:', key);
            return caches.delete(key);
          }
        })
      );
    }).then(() => self.clients.claim())
  );
});

/* =========================================================================
   FETCH EVENT & STRATEGIES
   ========================================================================= */
self.addEventListener('fetch', (event) => {
  const { request } = event;

  // Only handle HTTP/HTTPS GET requests
  if (request.method !== 'GET') return;
  const url = new URL(request.url);
  if (!url.protocol.startsWith('http')) return;

  // 1. Navigation requests (HTML pages) -> Network-First with Cache fallback & Offline page
  if (request.mode === 'navigate' || (request.headers.get('accept') && request.headers.get('accept').includes('text/html'))) {
    event.respondWith(handleNavigationRequest(request));
    return;
  }

  // 2. Photographs in jbnsts/ directory -> Cache-First with runtime image cache & offline placeholder
  if (url.pathname.includes('/jbnsts/')) {
    event.respondWith(handleGalleryImage(request));
    return;
  }

  // 3. Static Assets (CSS, JS, Icons, Collages, Manifest) -> Stale-While-Revalidate / Cache-First
  event.respondWith(handleStaticAsset(request));
});

/**
 * Strategy: Network-First for HTML pages with Cache fallback and offline page
 */
async function handleNavigationRequest(request) {
  try {
    const networkResponse = await fetch(request);
    if (networkResponse && networkResponse.ok) {
      const cache = await caches.open(PAGES_CACHE);
      cache.put(request, networkResponse.clone());
      return networkResponse;
    }
  } catch (err) {
    // Network failed or offline - fall through to cache
  }

  // Check pages cache first, then static cache with ignoreSearch
  const cachedPage = await caches.match(request, { ignoreSearch: true });
  if (cachedPage) {
    return cachedPage;
  }

  // Check matching by pathname (e.g. index.html vs ./)
  const url = new URL(request.url);
  const fallbackKey = url.pathname.endsWith('/') ? `${url.pathname}index.html` : url.pathname;
  const fallbackMatch = await caches.match(fallbackKey, { ignoreSearch: true });
  if (fallbackMatch) {
    return fallbackMatch;
  }

  // Specifically handle root domain (/) navigation on Cloudflare Pages
  if (url.pathname === '/' || url.pathname.endsWith('/index.html')) {
    const rootMatch = (await caches.match('./', { ignoreSearch: true })) || (await caches.match('index.html', { ignoreSearch: true }));
    if (rootMatch) {
      return rootMatch;
    }
  }

  // Uncached page requested while offline -> return offline.html
  const offlinePage = await caches.match('offline.html');
  if (offlinePage) {
    return offlinePage;
  }

  return new Response('<h1>Offline</h1><p>High School Memories is currently offline.</p>', {
    headers: { 'Content-Type': 'text/html' }
  });
}

/**
 * Strategy: Cache-First for static assets with background revalidation
 */
async function handleStaticAsset(request) {
  const cachedResponse = await caches.match(request);

  const fetchPromise = fetch(request).then(async (networkResponse) => {
    if (networkResponse && networkResponse.ok) {
      const cache = await caches.open(STATIC_CACHE);
      cache.put(request, networkResponse.clone());
    }
    return networkResponse;
  }).catch(() => null);

  // Return cached version immediately if found, updating in background
  if (cachedResponse) {
    return cachedResponse;
  }

  // Otherwise wait for network
  const networkResponse = await fetchPromise;
  if (networkResponse) {
    return networkResponse;
  }

  // Final fallback
  return new Response('', { status: 408, statusText: 'Request Timeout / Offline' });
}

/**
 * Strategy: Cache-First for gallery photographs with runtime cache and bounds
 */
async function handleGalleryImage(request) {
  const imageCache = await caches.open(IMAGES_CACHE);
  const cachedImage = await imageCache.match(request);

  if (cachedImage) {
    return cachedImage;
  }

  try {
    const networkResponse = await fetch(request);
    if (networkResponse && networkResponse.ok) {
      imageCache.put(request, networkResponse.clone());
      // Trim image cache in background to prevent unlimited storage growth
      trimCache(IMAGES_CACHE, MAX_IMAGE_CACHE_ENTRIES);
      return networkResponse;
    }
  } catch (err) {
    // Network failed and photograph is not cached
  }

  // Check if image exists in any cache (e.g. static cache)
  const fallbackMatch = await caches.match(request);
  if (fallbackMatch) {
    return fallbackMatch;
  }

  // Return SVG placeholder instead of broken image icon
  return new Response(OFFLINE_IMAGE_SVG, {
    status: 200,
    headers: {
      'Content-Type': 'image/svg+xml',
      'Cache-Control': 'no-store'
    }
  });
}

/* =========================================================================
   CLIENT MESSAGING (skipWaiting, cache cleanup, status)
   ========================================================================= */
self.addEventListener('message', (event) => {
  if (!event.data) return;

  if (event.data.action === 'skipWaiting') {
    self.skipWaiting();
  } else if (event.data.action === 'clearImageCache') {
    caches.delete(IMAGES_CACHE);
  }
});
