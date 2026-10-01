"use client";

import { useEffect, useState } from "react";
import { Share, X } from "lucide-react";

const KEY = "reelpick.install-hint-dismissed";

// iPhone Safari never offers to install a web app; tell people how.
export function InstallHint() {
  const [show, setShow] = useState(false);

  useEffect(() => {
    const ios = /iphone|ipad|ipod/i.test(navigator.userAgent);
    const standalone =
      window.matchMedia("(display-mode: standalone)").matches ||
      (navigator as Navigator & { standalone?: boolean }).standalone === true;
    let dismissed = false;
    try {
      dismissed = localStorage.getItem(KEY) === "1";
    } catch {}
    // eslint-disable-next-line react-hooks/set-state-in-effect -- browser-only check after mount
    setShow(ios && !standalone && !dismissed);
  }, []);

  if (!show) return null;
  return (
    <div className="card mb-6 flex animate-rise items-start gap-3 p-3.5 text-sm">
      <span className="rounded-xl bg-accent/15 p-2 text-accent" aria-hidden>
        <Share className="h-4 w-4" />
      </span>
      <p className="flex-1 text-muted">
        Install Reelpick: tap <strong className="text-text">Share</strong> in Safari, then{" "}
        <strong className="text-text">Add to Home Screen</strong>.
      </p>
      <button
        className="text-muted"
        aria-label="Dismiss"
        onClick={() => {
          try {
            localStorage.setItem(KEY, "1");
          } catch {}
          setShow(false);
        }}
      >
        <X className="h-4 w-4" />
      </button>
    </div>
  );
}
