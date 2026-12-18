// Shared helpers for the browser tests: a static server that mimics GitHub
// Pages (project-site base path, no rewrites) and a small pass/fail reporter.
import http from "node:http";
import fs from "node:fs";
import path from "node:path";
import { chromium } from "playwright";

const TYPES = { ".html": "text/html", ".js": "text/javascript", ".css": "text/css", ".svg": "image/svg+xml", ".json": "application/json" };

/** The base path a build was made for, read from its index.html ("/" or "/talking-cards/"). */
export function detectBase(dir) {
  const html = fs.readFileSync(path.join(dir, "index.html"), "utf8");
  return html.match(/src="(\/[^"]*?)assets\//)?.[1] ?? "/";
}

/** Serves `dir` under `base` (e.g. "/talking-cards/"), like a GitHub Pages project site. */
export function serveStatic(dir, base = detectBase(dir)) {
  const server = http.createServer((req, res) => {
    const url = new URL(req.url ?? "/", "http://localhost");
    if (!url.pathname.startsWith(base)) {
      res.writeHead(404).end("not found");
      return;
    }
    let rel = decodeURIComponent(url.pathname.slice(base.length)) || "index.html";
    if (rel.endsWith("/")) rel += "index.html";
    const file = path.join(dir, rel);
    if (!file.startsWith(path.resolve(dir)) || !fs.existsSync(file) || fs.statSync(file).isDirectory()) {
      res.writeHead(404).end("not found");
      return;
    }
    res.writeHead(200, { "content-type": TYPES[path.extname(file)] ?? "application/octet-stream" });
    fs.createReadStream(file).pipe(res);
  });
  return new Promise((resolve) => server.listen(0, "127.0.0.1", () => resolve({ server, origin: `http://127.0.0.1:${server.address().port}`, base })));
}

export async function launch() {
  return chromium.launch({ headless: true, executablePath: process.env.PW_CHROMIUM_PATH || undefined });
}

export function reporter(title) {
  const lines = [];
  let fails = 0;
  return {
    ok(name, cond, detail = "") {
      lines.push(`${cond ? "PASS" : "FAIL"} ${name}${detail ? ` — ${detail}` : ""}`);
      if (!cond) fails += 1;
    },
    done(extra = []) {
      console.log(`\n${title}\n${"-".repeat(title.length)}`);
      for (const l of lines) console.log(l);
      for (const e of extra) console.log(e);
      console.log(`\n${lines.length - fails}/${lines.length} passed`);
      process.exitCode = fails ? 1 : 0;
    },
  };
}

/** True when the page has no horizontal scrolling. */
export const noHorizontalScroll = (page) =>
  page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth + 1);
