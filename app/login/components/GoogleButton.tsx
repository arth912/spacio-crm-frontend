"use client";

import React, { useEffect, useRef } from "react";

declare global {
  interface Window {
    google?: any;
  }
}

const GSI_SRC = "https://accounts.google.com/gsi/client";

function loadGsi(): Promise<boolean> {
  return new Promise((resolve) => {
    if (window.google?.accounts?.id) return resolve(true);
    let script = document.querySelector<HTMLScriptElement>(`script[src="${GSI_SRC}"]`);
    if (!script) {
      script = document.createElement("script");
      script.src = GSI_SRC;
      script.async = true;
      script.defer = true;
      document.head.appendChild(script);
    }
    script.addEventListener("load", () => resolve(true), { once: true });
    script.addEventListener("error", () => resolve(false), { once: true });
  });
}

/**
 * Google's own "Sign in with Google" button (Google Identity Services).
 * `onCredential` receives the Google ID token, which the backend verifies at POST /auth/google.
 * Renders nothing when no client id is configured.
 */
export default function GoogleButton({
  clientId,
  text = "continue_with",
  onCredential,
  onError,
}: {
  clientId: string | null | undefined;
  text?: "continue_with" | "signup_with" | "signin_with";
  onCredential: (credential: string) => void;
  onError?: (message: string) => void;
}) {
  const holder = useRef<HTMLDivElement>(null);
  const latest = useRef({ onCredential, onError });
  latest.current = { onCredential, onError };

  useEffect(() => {
    if (!clientId) return;
    let cancelled = false;
    (async () => {
      const ok = await loadGsi();
      if (cancelled || !holder.current) return;
      if (!ok || !window.google?.accounts?.id) {
        latest.current.onError?.("Could not load Google sign-in. Check your connection and try again.");
        return;
      }
      window.google.accounts.id.initialize({
        client_id: clientId,
        callback: (resp: { credential?: string }) => {
          if (resp?.credential) latest.current.onCredential(resp.credential);
          else latest.current.onError?.("Google sign-in was cancelled.");
        },
        ux_mode: "popup",
      });
      holder.current.innerHTML = "";
      window.google.accounts.id.renderButton(holder.current, {
        type: "standard",
        theme: "outline",
        size: "large",
        text,
        shape: "rectangular",
        logo_alignment: "center",
        width: Math.min(400, holder.current.clientWidth || 360),
      });
    })();
    return () => {
      cancelled = true;
    };
  }, [clientId, text]);

  if (!clientId) return null;
  return <div ref={holder} className="w-full flex justify-center min-h-[44px]" aria-label="Continue with Google" />;
}
