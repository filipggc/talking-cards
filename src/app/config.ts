// Public build-time configuration. Both Supabase values are public by design
// (they ship in the browser bundle); authorization is enforced in the database.

// The single-file build never reads them, even if a local .env file exists.
const env: ImportMetaEnv = __STANDALONE__ ? ({} as ImportMetaEnv) : import.meta.env;

export const config = {
  // The project URL only: tolerate a pasted API URL such as https://x.supabase.co/rest/v1/.
  supabaseUrl: (env.VITE_SUPABASE_URL?.trim() || "").replace(/\/(rest|auth|realtime)\/v1\/?.*$/, "").replace(/\/+$/, ""),
  supabaseKey: env.VITE_SUPABASE_PUBLISHABLE_KEY?.trim() || "",
  turnstileSiteKey: env.VITE_TURNSTILE_SITE_KEY?.trim() || "",
  standalone: __STANDALONE__,
};

/** Online tables need a configured backend and are absent from the single-file build. */
export const onlineAvailable = !config.standalone && Boolean(config.supabaseUrl && config.supabaseKey);
