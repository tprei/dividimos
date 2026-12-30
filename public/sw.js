// Service worker — offline cache + fallback for PWA installability.

try {
  importScripts("/sw-preview.js");
} catch (error) {
  console.warn("[sw] sw-preview.js did not load; notifications stay generic:", error);
}

const CACHE_VERSION = "v10";
const STATIC_CACHE = `dividimos-static-${CACHE_VERSION}`;
const RUNTIME_CACHE = `dividimos-runtime-${CACHE_VERSION}`;
const SHELL_CACHE = `dividimos-shell-${CACHE_VERSION}`;
const AVATAR_CACHE = `dividimos-avatars-${CACHE_VERSION}`;
const OFFLINE_URL = "/offline.html";

// Where an image shared by another app waits for the page to read it. The
// names match src/shared/device/shared-image.ts, and a new worker keeps it.
const SHARED_IMAGE_CACHE = "dividimos-shared-image";
const SHARED_IMAGE_ENTRY = "/app/share/image";
const SHARE_RECEIVE_PATH = "/app/share/receive";
const SHARE_PAGE = "/app/share";

// Cap on cached optimized images. Each avatar photo has a few width variants
// (srcSet per device pixel ratio), so a few hundred entries comfortably covers
// an account's contacts while keeping storage bounded.
const AVATAR_CACHE_LIMIT = 300;

// Assets to precache on install — keep this list small and static.
const PRECACHE_URLS = [
  OFFLINE_URL,
  "/icon-192.png",
  "/icon-512.png",
  "/badge-72.png",
];

function expectedPrecacheType(pathname) {
  return pathname === OFFLINE_URL ? "text/html" : "image/png";
}

function hasContentType(response, expected) {
  const contentType = response.headers?.get("content-type")?.split(";", 1)[0].trim().toLowerCase();
  return contentType === expected;
}

async function precacheUrl(cache, pathname) {
  const url = new URL(pathname, self.location.origin);
  if (url.origin !== self.location.origin) {
    throw new Error(`Refusing cross-origin precache URL: ${pathname}`);
  }
  const response = await fetch(url.toString(), { cache: "no-store" });
  if (!response.ok || !hasContentType(response, expectedPrecacheType(url.pathname))) {
    throw new Error(`Invalid precache response: ${pathname}`);
  }
  await cache.put(pathname, response.clone());
}

// ── Install ──────────────────────────────────────────────────────────
self.addEventListener("install", (event) => {
  event.waitUntil(
    caches.open(STATIC_CACHE).then(async (cache) => {
      await Promise.all(PRECACHE_URLS.map((pathname) => precacheUrl(cache, pathname)));
      return self.skipWaiting();
    })
  );
});

// ── Activate ─────────────────────────────────────────────────────────
// Clean up old caches from previous versions.
self.addEventListener("activate", (event) => {
  const CURRENT_CACHES = new Set([STATIC_CACHE, RUNTIME_CACHE, SHELL_CACHE, AVATAR_CACHE, SHARED_IMAGE_CACHE]);
  event.waitUntil(
    caches
      .keys()
      .then((names) =>
        Promise.all(
          names
            .filter((name) => !CURRENT_CACHES.has(name))
            .map((name) => caches.delete(name))
        )
      )
      .then(() => self.clients.claim())
  );
});

// ── Share target ─────────────────────────────────────────────────────
// The phone hands a shared image to the installed app as a form post (see
// share_target in src/app/manifest.ts). Answering it here keeps the image on
// the device until the person says what it is.
async function receiveSharedImage(request) {
  let search = "?lost=1";
  try {
    // An earlier image never stands in for this one.
    await caches.delete(SHARED_IMAGE_CACHE);
    const form = await request.formData();
    const images = form.getAll("image").filter((file) => typeof file !== "string" && file.size > 0);
    if (images.length > 0) {
      const [image] = images;
      const cache = await caches.open(SHARED_IMAGE_CACHE);
      await cache.put(
        SHARED_IMAGE_ENTRY,
        new Response(image, { headers: { "Content-Type": image.type, "X-Shared-At": String(Date.now()) } }),
      );
      search = images.length > 1 ? `?images=${images.length}` : "";
    }
  } catch (error) {
    console.error("[sw] a shared image could not be kept:", error);
  }
  return Response.redirect(new URL(`${SHARE_PAGE}${search}`, self.location.origin).toString(), 303);
}

// ── Fetch ────────────────────────────────────────────────────────────
// Strategy: cache-first with background revalidation for /app navigations
// (the static shell); network-first for other navigations and immutable static
// assets. All other same-origin requests pass through uncached so that
// authenticated responses (RSC payloads, etc.) are never stored.

// Only immutable, content-hashed assets are eligible for runtime caching.
// request.destination reflects the loading context (script/style/font/image
// for tags, "empty" for programmatic fetch including RSC payloads).
function isCacheableAsset(request, url) {
  return (
    url.pathname.startsWith("/_next/static/") ||
    request.destination === "script" ||
    request.destination === "style" ||
    request.destination === "font" ||
    request.destination === "image"
  );
}

// A gateway that is up but broken is an outage from the user's point of view,
// so these statuses get the offline fallback. Every other status, including
// 404 and 500, is the app deliberately answering and is passed through.
const TRANSIENT_STATUSES = new Set([502, 503, 504]);

// A navigation that never settles is worse than one that fails: the tab spins
// with nothing to read. After this long the fallback is served instead.
const NAVIGATION_TIMEOUT_MS = 8000;

function isOutage(response) {
  return !response || TRANSIENT_STATUSES.has(response.status);
}

// Evicts the oldest entries (Cache API keys iterate in creation order) once
// the avatar cache grows past its cap.
async function trimAvatarCache() {
  const cache = await caches.open(AVATAR_CACHE);
  const keys = await cache.keys();
  await Promise.all(
    keys.slice(0, Math.max(0, keys.length - AVATAR_CACHE_LIMIT)).map((key) => cache.delete(key)),
  );
}

/**
 * Fetches with a deadline. Resolves to null on rejection or timeout so callers
 * treat both the same way, and aborts the request so a stalled connection is
 * not left holding the socket.
 */
function fetchWithDeadline(request) {
  const controller =
    typeof AbortController === "function" ? new AbortController() : null;
  let timer = null;

  const network = fetch(
    request,
    controller ? { signal: controller.signal } : undefined,
  ).catch(() => null);

  const deadline = new Promise((resolve) => {
    timer = setTimeout(() => {
      if (controller) controller.abort();
      resolve(null);
    }, NAVIGATION_TIMEOUT_MS);
  });

  return Promise.race([network, deadline]).finally(() => {
    if (timer !== null) clearTimeout(timer);
  });
}

function isEligibleAppShellResponse(response, requestUrl) {
  if (!response || !response.ok || response.type === "opaque") return false;
  const contentType = response.headers?.get("content-type")?.toLowerCase() ?? "";
  if (!contentType.startsWith("text/html")) return false;
  const finalUrl = response.url ? new URL(response.url, self.location.origin) : requestUrl;
  return finalUrl.origin === self.location.origin && finalUrl.pathname.startsWith("/app");
}

self.addEventListener("fetch", (event) => {
  const { request } = event;

  if (request.method === "POST" && request.url === `${self.location.origin}${SHARE_RECEIVE_PATH}`) {
    event.respondWith(receiveSharedImage(request));
    return;
  }

  // Only handle GET requests
  if (request.method !== "GET") return;

  // Skip cross-origin requests (CDN, analytics, Supabase API, etc.)
  if (!request.url.startsWith(self.location.origin)) return;

  // Skip API routes and auth routes — these should never be cached
  const url = new URL(request.url);
  if (url.pathname.startsWith("/api/") || url.pathname.startsWith("/auth/")) return;
  if (url.pathname === "/claim" || url.pathname.startsWith("/claim/")) return;

  // Navigation requests (HTML pages)
  if (request.mode === "navigate") {
    // /app/** shell — respond cache-first and revalidate in the background
    if (url.pathname.startsWith("/app")) {
      event.respondWith(
        caches.open(SHELL_CACHE).then((cache) =>
          cache.match(request).then((cached) => {
            const validCached = isEligibleAppShellResponse(cached, url);
            if (cached && !validCached && typeof cache.delete === "function") {
              void cache.delete(request);
            }

            const revalidate = fetchWithDeadline(request).then((response) => {
              if (isEligibleAppShellResponse(response, url)) {
                // Chained into whatever keeps this event alive, so the worker
                // cannot be killed between the response and the write.
                return cache
                  .put(request, response.clone())
                  .then(() => response, () => response);
              }
              return response;
            });

            if (validCached) {
              if (typeof event.waitUntil === "function") {
                event.waitUntil(revalidate);
              }
              return cached;
            }

            return revalidate.then((networkResponse) =>
              isOutage(networkResponse)
                ? caches.match(OFFLINE_URL)
                : networkResponse,
            );
          }),
        ),
      );
      return;
    }

    // Other navigations — network-first, offline fallback only
    event.respondWith(
      fetchWithDeadline(request).then((response) =>
        isOutage(response) ? caches.match(OFFLINE_URL) : response,
      ),
    );
    return;
  }

  // Optimized images (only avatars use the optimizer today) are requested with
  // a stable URL per photo and width, so a cache-first pass here makes repeat
  // views instant instead of paying a network round trip every time the shell
  // re-renders. Bounded by AVATAR_CACHE_LIMIT; a version bump wipes it.
  if (request.destination === "image" && url.pathname === "/_next/image") {
    event.respondWith(
      caches
        .open(AVATAR_CACHE)
        .then(async (cache) => {
          const cached = await cache.match(request);
          if (cached) return cached;
          const response = await fetch(request);
          if (response.ok) {
            const write = cache
              .put(request, response.clone())
              .then(trimAvatarCache);
            if (typeof event.waitUntil === "function") {
              event.waitUntil(write);
            }
          }
          return response;
        }),
    );
    return;
  }

  // Deny by default: only immutable static assets are cached. RSC payloads
  // and any other authenticated response pass through without caching.
  if (!isCacheableAsset(request, url)) return;

  // Static assets — network-first with cache fallback
  event.respondWith(
    fetch(request)
      .then((response) => {
        // Only cache successful responses, and keep the event alive until the
        // write settles rather than firing it off and hoping.
        if (response.ok) {
          const clone = response.clone();
          const write = caches
            .open(RUNTIME_CACHE)
            .then((cache) => cache.put(request, clone));
          if (typeof event.waitUntil === "function") {
            event.waitUntil(write);
          } else {
            return write.then(() => response, () => response);
          }
        }
        return response;
      })
      .catch(() => caches.match(request)),
  );
});

// ── Push ──────────────────────────────────────────────────────────────
const NOTIFICATION_TITLE = "Dividimos";
const GENERIC_ACTIVITY_BODY = "Nova atividade em um grupo";
const STRUCTURAL_BODIES = new Set([
  "Você recebeu um convite",
  "Divisão de itens disponível",
  "Nova atividade em uma conversa",
  GENERIC_ACTIVITY_BODY,
]);
const DEFAULT_NOTIFICATION_URL = "/app";

self.addEventListener("push", (event) => {
  if (!event.data) return;

  let payload;
  try {
    payload = event.data.json();
  } catch {
    return;
  }
  if (typeof payload !== "object" || payload === null || Array.isArray(payload)) return;

  const body =
    typeof payload.body === "string" && STRUCTURAL_BODIES.has(payload.body)
      ? payload.body
      : GENERIC_ACTIVITY_BODY;
  const url =
    typeof payload.url === "string" && isSafeUrl(payload.url)
      ? payload.url
      : DEFAULT_NOTIFICATION_URL;
  const tagMatch = typeof payload.tag === "string" ? /^event-([0-9]+)$/.exec(payload.tag) : null;

  event.waitUntil(
    (async () => {
      const title = await previewNotificationTitle(payload, tagMatch);
      await self.registration.showNotification(title, {
        body,
        icon: "/icon-192.png",
        badge: "/badge-72.png",
        tag: tagMatch !== null ? payload.tag : undefined,
        data: { url },
      });
    })()
  );
});

// The optional group-name preview replaces only the title. Body, url, tag,
// icon and badge stay exactly what the generic payload already allowed, and
// every absent, locked, off, corrupt or stale capsule falls back to the
// brand title rather than to raw payload text.
async function previewNotificationTitle(payload, tagMatch) {
  if (tagMatch === null) return NOTIFICATION_TITLE;
  const api = self.DividimosPushPreview;
  if (typeof api !== "object" || api === null) return NOTIFICATION_TITLE;
  const preview = payload.preview;
  if (typeof preview !== "object" || preview === null || Array.isArray(preview)) {
    return NOTIFICATION_TITLE;
  }
  const { namespace, recipientUserId, sealed } = preview;
  if (typeof namespace !== "string" || typeof recipientUserId !== "string" || sealed === undefined) {
    return NOTIFICATION_TITLE;
  }
  let outcome = null;
  try {
    outcome = await api.openWebPushPreview({
      namespace,
      recipientUserId,
      eventId: Number(tagMatch[1]),
      sealed,
    });
  } catch {
    outcome = null;
  }
  if (
    typeof outcome === "object" &&
    outcome !== null &&
    outcome.kind === "group_name" &&
    typeof outcome.groupName === "string"
  ) {
    return outcome.groupName;
  }
  return NOTIFICATION_TITLE;
}

// ── Notification Click ────────────────────────────────────────────────
function isSafeUrl(url) {
  try {
    const u = new URL(url, self.location.origin);
    return u.origin === self.location.origin;
  } catch { return false; }
}

// Taps are relayed to the open window with a message instead of
// WindowClient.navigate(), which WebKit can reject with
// "TypeError: navigate failed" (bugs.webkit.org/show_bug.cgi?id=263687).
// The window acks over a MessageChannel; if it never does (a window still
// running an older bundle without the listener), navigate is the fallback.
// When no window is open, the target is parked here until the freshly
// opened page asks for it after mount.
let pendingNotificationUrl = null;
const PENDING_URL_TTL_MS = 60000;
const NAVIGATE_ACK_TIMEOUT_MS = 1500;

// Resolves once the window acked, or after the deadline spent attempting the
// navigate fallback.
function relayNavigation(client, url) {
  return new Promise((resolve) => {
    const channel = new MessageChannel();
    let settled = false;
    const finish = () => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      resolve();
    };
    channel.port1.onmessage = finish;
    const timer = setTimeout(() => {
      if (settled) return;
      settled = true;
      client
        .navigate(new URL(url, self.location.origin).toString())
        .catch((error) => console.warn("[sw] navigate fallback failed:", error))
        .finally(resolve);
    }, NAVIGATE_ACK_TIMEOUT_MS);
    client.postMessage({ type: "notification-navigate", url }, [channel.port2]);
  });
}

self.addEventListener("notificationclick", (event) => {
  event.notification.close();

  const raw = event.notification.data?.url;
  const targetUrl = raw && isSafeUrl(raw) ? raw : "/app";

  event.waitUntil(
    self.clients
      .matchAll({ type: "window", includeUncontrolled: true })
      .then(async (clientList) => {
        const client = clientList.find((c) => c.url.startsWith(self.location.origin));
        if (client && "focus" in client) {
          pendingNotificationUrl = null;
          // focus() must be called during click activation, before any await.
          const focused = client.focus();
          await relayNavigation(client, targetUrl);
          return focused;
        }
        pendingNotificationUrl = { url: targetUrl, at: Date.now() };
        return self.clients.openWindow(new URL(targetUrl, self.location.origin).toString());
      })
  );
});

self.addEventListener("message", (event) => {
  const data = event.data;
  if (!data || data.type !== "notification-navigate-ready") return;
  if (!pendingNotificationUrl || Date.now() - pendingNotificationUrl.at > PENDING_URL_TTL_MS) {
    return;
  }
  event.source.postMessage({ type: "notification-navigate", url: pendingNotificationUrl.url });
  pendingNotificationUrl = null;
});
