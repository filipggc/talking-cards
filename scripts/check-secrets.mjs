// D04: fail if a credential-like string is in the repository or a built bundle.
//   node scripts/check-secrets.mjs
// Publishable Supabase keys (sb_publishable_…) are public by design and allowed.
import { readFileSync, readdirSync, statSync } from "node:fs";
import { join, relative } from "node:path";
import { fileURLToPath } from "node:url";

const root = fileURLToPath(new URL("..", import.meta.url));
const SKIP = new Set(["node_modules", ".git", "test-results"]);
const TEXT = /\.(m?[jt]sx?|json|sql|md|ya?ml|html|css|svg|txt|example|uitest|env)$|^\.env/;

const PATTERNS = [
  ["Supabase secret key", /sb_secret_[A-Za-z0-9_-]{8,}/],
  ["JSON Web Token (e.g. a legacy anon or service_role key)", /eyJ[A-Za-z0-9_-]{10,}\.eyJ[A-Za-z0-9_-]{10,}\.[A-Za-z0-9_-]{10,}/],
  ["service_role key assignment", /service_role[_A-Z]*\s*[:=]\s*["']?[A-Za-z0-9._-]{20,}/i],
  ["private key", /-----BEGIN [A-Z ]*PRIVATE KEY-----/],
  ["database URL with a password", /postgres(?:ql)?:\/\/[^\s:/@]+:[^\s@]{6,}@/],
  ["GitHub token", /\bgh[pousr]_[A-Za-z0-9]{30,}\b/],
];

function* files(dir) {
  for (const name of readdirSync(dir)) {
    if (SKIP.has(name)) continue;
    const path = join(dir, name);
    const st = statSync(path);
    if (st.isDirectory()) yield* files(path);
    else if (TEXT.test(name) && st.size < 5_000_000) yield path;
  }
}

const findings = [];
for (const file of files(root)) {
  const lines = readFileSync(file, "utf8").split("\n");
  lines.forEach((line, i) => {
    for (const [label, re] of PATTERNS) {
      if (re.test(line)) findings.push(`${relative(root, file)}:${i + 1}  ${label}`);
    }
  });
}

if (findings.length) {
  console.error(`Possible credentials found (values not printed):\n  ${findings.join("\n  ")}`);
  process.exit(1);
}
console.log("No credentials found in the repository or built bundles.");
