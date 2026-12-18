import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { defineConfig, loadEnv, type Plugin } from "vite";
import react from "@vitejs/plugin-react";

// Builds from one codebase:
//   - default: the hosted site (GitHub Pages). Base path comes from BASE_PATH,
//     which the Pages workflow sets to "/<repository>/".
//   - "standalone": one self-contained HTML file for screen-share mode. It has
//     no online code and a CSP that forbids every network request.
//   - "uitest": the hosted site with a scripted test double in place of the
//     Supabase client, for browser tests of the online screens (not multiplayer).
export default defineConfig(({ mode }) => {
  const env = loadEnv(mode, process.cwd(), "VITE_");
  const standalone = mode === "standalone";
  const uitest = mode === "uitest";
  const base = standalone ? "./" : withSlashes(process.env.BASE_PATH ?? (uitest ? "/talking-cards/" : "/"));

  return {
    base,
    // The single-file build carries its icon inline; nothing else is copied.
    publicDir: standalone ? false : "public",
    plugins: [react(), contentSecurityPolicy(env, standalone), ...(standalone ? [inlineEverything()] : [])],
    define: { __STANDALONE__: JSON.stringify(standalone) },
    resolve: uitest
      ? { alias: { "@supabase/supabase-js": fileURLToPath(new URL("./tests/fake-supabase/index.js", import.meta.url)) } }
      : undefined,
    build: standalone
      ? {
          outDir: "dist-standalone",
          assetsInlineLimit: Number.MAX_SAFE_INTEGER,
          cssCodeSplit: false,
          modulePreload: false,
          rollupOptions: { output: { inlineDynamicImports: true } },
        }
      : { outDir: uitest ? "dist-uitest" : "dist", sourcemap: false },
  };
});

function withSlashes(path: string): string {
  const trimmed = path.trim() || "/";
  return `${trimmed.startsWith("/") ? "" : "/"}${trimmed}${trimmed.endsWith("/") ? "" : "/"}`.replace(/\/{2,}/g, "/");
}

/** Adds a Content-Security-Policy meta tag to the built page (not the dev server). */
function contentSecurityPolicy(env: Record<string, string>, standalone: boolean): Plugin {
  const supabaseOrigin = originOf(env.VITE_SUPABASE_URL);
  const turnstile = Boolean(env.VITE_TURNSTILE_SITE_KEY);
  const directives = standalone
    ? [
        "default-src 'none'",
        "script-src 'unsafe-inline'",
        "style-src 'unsafe-inline'",
        "img-src data:",
        "connect-src 'none'",
        "base-uri 'none'",
        "form-action 'none'",
      ]
    : [
        "default-src 'self'",
        `script-src 'self'${turnstile ? " https://challenges.cloudflare.com" : ""}`,
        "style-src 'self'",
        "img-src 'self' data:",
        "font-src 'self'",
        `connect-src 'self'${supabaseOrigin ? ` ${supabaseOrigin} ${supabaseOrigin.replace(/^http/, "ws")}` : ""}`,
        `frame-src ${turnstile ? "https://challenges.cloudflare.com" : "'none'"}`,
        "object-src 'none'",
        "base-uri 'self'",
        "form-action 'none'",
      ];
  return {
    name: "talking-cards-csp",
    apply: "build",
    transformIndexHtml(html) {
      const tag = `<meta http-equiv="Content-Security-Policy" content="${directives.join("; ")}" />`;
      return html.replace("<!-- CSP -->", tag);
    },
  };
}

function originOf(url: string | undefined): string | null {
  if (!url) return null;
  try {
    return new URL(url).origin;
  } catch {
    return null;
  }
}

/** Standalone build: inline the JS and CSS chunks into index.html. */
function inlineEverything(): Plugin {
  return {
    name: "talking-cards-inline",
    apply: "build",
    enforce: "post",
    generateBundle(_options, bundle) {
      const html = Object.values(bundle).find((f) => f.type === "asset" && f.fileName.endsWith(".html"));
      if (!html || html.type !== "asset") return;
      let source = String(html.source);
      for (const file of Object.values(bundle)) {
        if (file.type === "chunk" && file.isEntry) {
          const re = new RegExp(`<script[^>]*src="[^"]*${escapeRe(file.fileName)}"[^>]*></script>`);
          const code = file.code.replace(/<\/script/gi, "<\\/script");
          source = source.replace(re, () => `<script type="module">${code}</script>`);
          delete bundle[file.fileName];
        } else if (file.type === "asset" && file.fileName.endsWith(".css")) {
          const re = new RegExp(`<link[^>]*href="[^"]*${escapeRe(file.fileName)}"[^>]*>`);
          source = source.replace(re, () => `<style>${String(file.source)}</style>`);
          delete bundle[file.fileName];
        }
      }
      // The strict CSP blocks every fetch, so the icon travels as a data URI.
      const icon = readFileSync(new URL("./public/favicon.svg", import.meta.url), "utf8");
      source = source.replace(
        /<link rel="icon"[^>]*>/,
        () => `<link rel="icon" type="image/svg+xml" href="data:image/svg+xml,${encodeURIComponent(icon.trim())}" />`,
      );
      html.source = source;
    },
  };
}

function escapeRe(value: string): string {
  return value.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}
