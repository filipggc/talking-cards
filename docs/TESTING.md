# Testing

The brief's acceptance checks are A01–A05 (screen-share), B01–B10 (online foundation), C01–C06 (social mechanics) and D01–D04 (release). This page says what has actually been run and what hasn't.

## What was run when this was built (16 December 2026)

The build sandbox had **no network and no Postgres**. Everything below ran there. Supabase's client library could not be downloaded, so type-checking and building used a typed stand-in for it.

| Check | Result | Covers |
|---|---|---|
| `npm test`: library, rules, screen-share engine, static SQL checks | 33 / 33 pass | A02, A03 (rules), SQL ↔ TypeScript drift: command names, versioned commands, snapshot fields, weights, seat order, grants, `search_path`, column names |
| `npm run sql:check` | pass | Generated seed and `setup.sql` match the source |
| Type-check (`tsc --noEmit`) | pass, against the stand-in's types for `@supabase/supabase-js` | — |
| `build`, `build:standalone`, `build:uitest` | pass | D01 (base path), single file has no online code and a CSP that blocks every request |
| `npm run e2e:local` (Chromium) | 53 / 53 pass | A01, A03, A04, A05, B10 (screen-share), D01, D02 (375 px; 640 × 400 as 200 % zoom; light and dark), D03 (unconfigured), single-file build |
| `npm run e2e:ui` (Chromium, scripted test double) | 74 / 74 pass | Every online screen in light and dark; the exact commands and arguments sent; conflict, offline, refresh, closed-table and leave paths; join by link on a phone |
| `npm run check:secrets` | pass, and it fails on a planted `sb_secret_…` | D04 |

## Not yet verified: please run these

1. **Install the real dependencies.** `npm install` and commit `package-lock.json`. Then `npm run build`, which type-checks against the real `@supabase/supabase-js` (pinned to 2.119.0). The online transport was written against its documented API and has not run with the real library.
2. **The SQL has never been executed.** Run `setup.sql` and then `select * from tc_private.self_test();` in a Supabase project ([setup guide](SETUP-SUPABASE.md#5-create-the-database)). It runs over 50 checks inside one transaction (the last row, SUMMARY, should be true with 0 failed): seat limits, turn-taking, idempotency, version conflicts, private answers, pair opt-in, depth consent, newcomers resetting depth, host hand-over, invite expiry and access between rooms.
3. **Real multiplayer** (B01–B10, C01–C06): `npm run e2e:online` below. Concurrency between separate connections and the Realtime authorization rules can only be tested this way.
4. **Real group sizes** (Milestone D): play with 2, 5, 8 and 12 people on different devices and networks, including one person on a phone and one on a corporate network.
5. **Other browsers and assistive technology:** the browser tests ran in Chromium only. Check Edge, Firefox and Safari, a screen reader (Narrator or NVDA), real 200 % browser zoom, and Windows high-contrast mode.

## 3. Real multiplayer tests

Use a **test project**, or your project before anyone else uses it. The script signs in about 20 independent anonymous guests, so first raise **Authentication → Rate Limits → anonymous sign-ins** for the test.

```bash
# API and Realtime checks (independent guests, no browser)
TC_SUPABASE_URL=https://<ref>.supabase.co \
TC_SUPABASE_PUBLISHABLE_KEY=sb_publishable_... \
npm run e2e:online

# Also the two-browser checks (B01 in the UI, B04 refresh, B10, Realtime latency):
npm run build && npx vite preview --base /talking-cards/ &
TC_APP_URL=http://localhost:4173/talking-cards/ TC_SUPABASE_URL=... TC_SUPABASE_PUBLISHABLE_KEY=... npm run e2e:online
```

(The `preview` build must be built with the same project in `.env.local`.)

What it checks, against the real database and Realtime:

- **B01:** create and join with two independent guests; unique seats; no internal ids in snapshots.
- **B02:** 12 seats, and a thirteenth guest is refused; join retries don't take a second seat.
- **B03:** two simultaneous draws: exactly one is accepted, and both converge on the same version and card.
- **B05:** no reading, writing or subscribing to another room; no direct table access.
- **B06:** a client-sent broadcast reaches nobody and changes nothing.
- **B07:** a repeated command id has no second effect; stale round ids are rejected.
- **B08:** the creator leaves; invites pass on and the table stays playable.
- **B09:** a closed table's link is refused.
- **C01–C06:** private Mind Reading answers, passes, curiosity votes and ties, pairs drawn only from willing people, leaving mid-round, late arrivals, and depth-3 consent.

It prints PASS/FAIL per check. Send me any failures and I'll fix them.

## Running the local suites yourself

```bash
npm install
npx playwright install chromium
npm test && npm run sql:check
BASE_PATH=/talking-cards/ npm run build && npm run build:standalone
npm run e2e:local
BASE_PATH=/talking-cards/ npm run e2e:ui
npm run check:secrets
```

Screenshots land in `test-results/`. CI runs all of this on every push and pull request.
