"use client";

import { usePathname } from "next/navigation";
import { useEffect, useRef } from "react";

// Mirrors TRACKED_PATHS in backend/app/models/page_view.py. Anything else, including
// /text-us, /portal, and /dev, is never sent (TDD 4.6.9).
const TRACKED_PATHS = new Set([
  "/",
  "/about",
  "/contact",
  "/faq",
  "/resources",
]);

type PrivacyNavigator = Navigator & { globalPrivacyControl?: boolean };

function optedOut() {
  const nav = navigator as PrivacyNavigator;
  return nav.globalPrivacyControl === true || nav.doNotTrack === "1";
}

// Only another site's hostname, never its path or query.
function externalReferrerHost() {
  try {
    const referrer = new URL(document.referrer);
    if (referrer.protocol !== "https:" && referrer.protocol !== "http:")
      return null;
    return referrer.hostname === window.location.hostname
      ? null
      : referrer.hostname;
  } catch {
    return null;
  }
}

/** Reports cookieless page views to our own backend. Renders nothing. */
export function PageViewBeacon() {
  const pathname = usePathname();
  const lastPath = useRef<string | null>(null);
  const landed = useRef(false);

  useEffect(() => {
    // Also absorbs Strict Mode's second effect run in development.
    if (lastPath.current === pathname) return;
    lastPath.current = pathname;
    if (!TRACKED_PATHS.has(pathname) || optedOut()) return;

    // document.referrer stays the landing referrer across client-side navigation, so only
    // the first view of a page load can credit another site.
    const referrerHost = landed.current ? null : externalReferrerHost();
    landed.current = true;

    fetch("/api/pageviews", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ path: pathname, referrer_host: referrerHost }),
      keepalive: true,
    }).catch(() => {
      // Best effort: analytics must never affect the page.
    });
  }, [pathname]);

  return null;
}
