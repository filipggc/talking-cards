import { config, onlineAvailable } from "./config.ts";

type OnlineModule = typeof import("../transport/online.ts");

let pending: Promise<OnlineModule> | null = null;

/**
 * Loads the online transport (and the Supabase client) on first use. The
 * single-file screen-share build compiles this to null, so no online code or
 * network client ships in it.
 */
export const loadOnline: (() => Promise<OnlineModule>) | null = __STANDALONE__
  ? null
  : () => {
      if (!onlineAvailable) return Promise.reject(new Error("Online tables are not configured."));
      pending ??= import("../transport/online.ts").then((m) => {
        m.configureOnline(config.supabaseUrl, config.supabaseKey);
        return m;
      });
      return pending;
    };
