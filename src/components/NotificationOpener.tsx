"use client";

import { useEffect } from "react";

// The app can be back on screen before sw.js has written its note, so look more than once.
const LOOKS_MS = [0, 500, 1500, 3000];
const FRESH_MS = 60_000; // an older note is from a tap that's already been dealt with

// Goes to the title when a notification is tapped; the other half of sw.js, which explains why.
export function NotificationOpener() {
  useEffect(() => {
    if (!("serviceWorker" in navigator) || !("caches" in window)) return;
    let leaving = false;

    async function takeNote(): Promise<string | null> {
      const cache = await caches.open("mymdb-open");
      const note = await cache.match("/__open");
      if (!note) return null;
      await cache.delete("/__open");
      const { url, at } = await note.json();
      return Date.now() - at < FRESH_MS ? url : null;
    }

    // A full load, not a client-side one: what's on screen predates the news.
    function go(url: string, wasOpen: boolean) {
      const to = new URL(url, location.origin);
      if (leaving || to.origin !== location.origin) return;
      const here = to.href === location.href;
      if (here && !wasOpen) return; // the tap just opened the app on this address
      leaving = true;
      if (here) location.reload();
      else location.assign(to.href);
    }

    let looks: ReturnType<typeof setTimeout>[] = [];
    const check = () => {
      looks.forEach(clearTimeout);
      looks = [];
      if (document.visibilityState !== "visible") return;
      looks = LOOKS_MS.map((ms) =>
        setTimeout(() => {
          takeNote()
            .then((url) => url && go(url, false))
            .catch(() => {});
        }, ms),
      );
      // Phones can keep an old sw.js for a long time unless asked.
      navigator.serviceWorker
        .getRegistration("/")
        .then((r) => r?.update())
        .catch(() => {});
    };
    const onMessage = (e: MessageEvent) => {
      if (e.data?.type !== "open" || typeof e.data.url !== "string") return;
      const url: string = e.data.url;
      void takeNote()
        .catch(() => {})
        .then(() => go(url, true));
    };

    check();
    navigator.serviceWorker.addEventListener("message", onMessage);
    document.addEventListener("visibilitychange", check);
    return () => {
      looks.forEach(clearTimeout);
      navigator.serviceWorker.removeEventListener("message", onMessage);
      document.removeEventListener("visibilitychange", check);
    };
  }, []);
  return null;
}
