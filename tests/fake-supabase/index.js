// Test double for @supabase/supabase-js, used ONLY by `vite build --mode uitest`
// (see vite.config.ts). The browser test installs a scripted backend as
// globalThis.__tcFake before the app loads (tests/e2e/online-ui.e2e.mjs).
// This exercises the online screens and the commands they send; it does not
// test the database, Realtime or multiplayer behaviour.
export function createClient(url, key, options) {
  const fake = globalThis.__tcFake;
  if (!fake) throw new Error("uitest build: no fake backend installed");
  return fake.createClient(url, key, options);
}
