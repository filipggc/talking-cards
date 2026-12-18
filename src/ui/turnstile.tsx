import { useEffect, useRef, useState } from "react";
import { MessageBar } from "./kit.tsx";

// Optional Cloudflare Turnstile check before a guest sign-in, used only when
// the site is built with VITE_TURNSTILE_SITE_KEY (and CAPTCHA is switched on
// for the Supabase project). The script loads only on the create/join forms.

interface TurnstileApi {
  render(el: HTMLElement, options: Record<string, unknown>): string;
  remove(id: string): void;
}

declare global {
  interface Window {
    turnstile?: TurnstileApi;
  }
}

let loading: Promise<void> | null = null;

function loadScript(): Promise<void> {
  loading ??= new Promise<void>((resolve, reject) => {
    const s = document.createElement("script");
    s.src = "https://challenges.cloudflare.com/turnstile/v0/api.js?render=explicit";
    s.async = true;
    s.onload = () => resolve();
    s.onerror = () => {
      loading = null;
      reject(new Error("Turnstile failed to load"));
    };
    document.head.appendChild(s);
  });
  return loading;
}

export function Turnstile(props: { siteKey: string; onToken: (token: string | null) => void }) {
  // The single-file build has no network access at all.
  return __STANDALONE__ ? null : <TurnstileWidget {...props} />;
}

function TurnstileWidget({ siteKey, onToken }: { siteKey: string; onToken: (token: string | null) => void }) {
  const ref = useRef<HTMLDivElement>(null);
  const callback = useRef(onToken);
  callback.current = onToken;
  const [failed, setFailed] = useState(false);

  useEffect(() => {
    let id: string | undefined;
    let cancelled = false;
    loadScript()
      .then(() => {
        if (cancelled || !ref.current || !window.turnstile) return;
        id = window.turnstile.render(ref.current, {
          sitekey: siteKey,
          theme: "auto",
          size: "flexible",
          callback: (token: string) => callback.current(token),
          "expired-callback": () => callback.current(null),
          "error-callback": () => callback.current(null),
        });
      })
      .catch(() => !cancelled && setFailed(true));
    return () => {
      cancelled = true;
      if (id && window.turnstile) window.turnstile.remove(id);
    };
  }, [siteKey]);

  return failed ? (
    <MessageBar intent="warning">The human check couldn't load. Check your connection or content blockers, then reload.</MessageBar>
  ) : (
    <div ref={ref} aria-label="Human check" />
  );
}
