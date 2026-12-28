// Service worker for phone notifications only; it caches nothing.
// Registered by src/lib/push.ts when someone turns notifications on.

self.addEventListener("install", () => self.skipWaiting());
self.addEventListener("activate", (event) => event.waitUntil(self.clients.claim()));

self.addEventListener("push", (event) => {
  // The browser is already showing this one and will open its link itself (see pushPayload).
  if (event.notification) return;
  // Phones require every push to show something, so fall back rather than stay silent.
  let message = {};
  try {
    message = event.data?.json() ?? {};
  } catch {}
  event.waitUntil(
    self.registration.showNotification(message.title ?? "Something new on MyMDb", {
      body: message.body,
      icon: "/icons/icon-192.png",
      tag: message.tag,
      data: { url: message.url ?? "/" },
    }),
  );
});

// Open the title the notification is about. iPhones bring an app that's already open to the
// front but ignore client.navigate(), so the page does the navigating (NotificationOpener).
// It's told twice: a message, and a note in Cache Storage in case the page was asleep or
// iOS starts the app on Home instead of the address given to openWindow().
self.addEventListener("notificationclick", (event) => {
  event.notification.close();
  const url = new URL(event.notification.data?.url ?? "/", self.location.origin).href;
  const noted = caches
    .open("mymdb-open")
    .then((c) => c.put("/__open", new Response(JSON.stringify({ url, at: Date.now() }))))
    .catch(() => {});
  event.waitUntil(
    (async () => {
      const [open] = await self.clients.matchAll({ type: "window", includeUncontrolled: true });
      try {
        if (open) {
          open.postMessage({ type: "open", url });
          await open.focus();
        } else {
          await self.clients.openWindow(url);
        }
      } catch {
        // Some browsers refuse to focus a tab; open a window instead.
        if (open) await self.clients.openWindow(url).catch(() => {});
      }
      await noted;
    })(),
  );
});
