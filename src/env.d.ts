/// <reference types="vite/client" />

/** True in the single-file screen-share build (vite --mode standalone). */
declare const __STANDALONE__: boolean;

interface ImportMetaEnv {
  readonly VITE_SUPABASE_URL?: string;
  readonly VITE_SUPABASE_PUBLISHABLE_KEY?: string;
  readonly VITE_TURNSTILE_SITE_KEY?: string;
}
