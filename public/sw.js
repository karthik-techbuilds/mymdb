// Service worker for phone notifications only; it caches nothing.
// Registered by src/lib/push.ts when someone turns notifications on.

self.addEventListener("install", () => self.skipWaiting());
self.addEventListener("activate", (event) => event.waitUntil(self.clients.claim()));

self.addEventListener("push", (event) => {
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

self.addEventListener("notificationclick", (event) => {
  event.notification.close();
  const url = new URL(event.notification.data?.url ?? "/", self.location.origin).href;
  event.waitUntil(
    (async () => {
      const [open] = await self.clients.matchAll({ type: "window" });
      if (open) {
        try {
          await open.focus();
          await open.navigate(url);
          return;
        } catch {} // some browsers refuse; open a window instead
      }
      await self.clients.openWindow(url);
    })(),
  );
});
