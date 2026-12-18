# Talking Cards

A shared table for conversations alongside the video call you're already in. Draw a card, take turns, pass whenever you like.

Online tables take turns by default: one person deals the next card or starts a round, then the turn passes to the next seat round the table. Whoever dealt the card in the centre can still start its follow-up round. Anyone can skip, go lighter or put things away at any time, and anyone can move the turn on if the person holding it has stepped away. Switch to "Anyone, any time" when creating the table or in Table settings. The product brief is in [PRODUCT_SPEC.md](PRODUCT_SPEC.md).

Two ways to play:

| | **Screen-share table (V0)** | **Online table (V1, "The Shared Table")** |
|---|---|---|
| Who uses it | One person shares their window in Teams, Zoom or Meet | Everyone joins from their own browser with an invite link |
| Needs | Nothing: works offline, even as one HTML file | A free Supabase project and a GitHub Pages site |
| Private answers, private yes/no | Not possible; the app says so | Yes: only unnamed totals are ever shared |
| Kept anywhere | Nothing | Up to 4 hours, then deleted (see [privacy](docs/PRIVACY-SECURITY.md)) |

## Status

- **Screen-share mode:** built and tested in a real browser (`npm run e2e:local`).
- **Online mode:** fully built (database, security rules, Realtime, every screen), but **not yet connected to a real Supabase project, so real multiplayer has not been verified.** The online screens were tested against a scripted test double only. [docs/TESTING.md](docs/TESTING.md) lists exactly what has and hasn't been run, and how to run the rest.
- **Design:** Microsoft Fluent 2 (web tokens, type ramp, Segoe UI Variable, shadows, motion curves, focus strokes), light and dark, with Windows high-contrast support. The card table keeps its own fixed palette.

## Quick start

```bash
npm install            # once; then commit package-lock.json
npm run dev            # http://localhost:5173 — screen-share mode works straight away
```

Online tables need a Supabase project: follow **[docs/SETUP-SUPABASE.md](docs/SETUP-SUPABASE.md)** (about 20 minutes). Then copy `.env.example` to `.env.local`, fill in the two public values, and restart `npm run dev`.

## Scripts

| Command | What it does |
|---|---|
| `npm run dev` | Local development server |
| `npm run build` | Type-check and build the site into `dist/` (set `BASE_PATH=/talking-cards/` for a project site) |
| `npm run build:standalone` | One self-contained `dist-standalone/index.html` for screen sharing, with no network access at all |
| `npm test` | Unit tests: card library, rules, screen-share engine, and static checks of the SQL |
| `npm run sql:generate` | Regenerate the card seed and `supabase/setup.sql` after editing `src/domain/content.ts` or a migration |
| `npm run sql:check` | Fail if the generated SQL is out of date (CI runs this) |
| `npm run check:secrets` | Fail if anything credential-like is in the repository or a bundle |
| `npm run e2e:local` | Browser tests of screen-share mode and the offline paths (needs `build` and `build:standalone`) |
| `npm run e2e:ui` | Browser tests of the online screens against a scripted test double (UI only) |
| `npm run e2e:online` | Real multiplayer tests against a Supabase **test** project (see docs/TESTING.md) |

## How it fits together

```
src/
  domain/        content (100 cards, Mind Reading, pair invitations, stages), rules, snapshot contract
  transport/     local.ts (screen-share engine) · online.ts (Supabase) · commands.ts · storage.ts
  ui/            Fluent 2 controls (kit.tsx), table surface, centre objects, mechanics, settings, screens
  app/           App shell, config, messages, small stores
  style/         tokens.css (Fluent 2), app.css (controls/layout), table.css (felt, cards, motion)
supabase/
  migrations/    schema → card seed (generated) → game logic → Realtime policies → cleanup → self-test
  setup.sql      all of the above in one file, for the Supabase SQL editor (generated)
tests/           unit tests, browser tests, and the UI test double
.github/         CI and the GitHub Pages deployment
```

Online, the database is the only source of truth. The browser calls four functions (`tc_create_room`, `tc_join_room`, `tc_get_snapshot`, `tc_command`). Each one checks who is calling, locks the room, validates the command and its version, and returns a snapshot projected for that person. Private answers never leave the database. Realtime only says "version N exists" on a private, members-only channel, and the browser then fetches its own snapshot. Clients cannot broadcast at all.

## Before a real pilot

For anything beyond trying it out with friends or fictional content, the brief (§11) asks you to first confirm that GitHub Pages and an external backend are authorised for your context, the data region and processing terms, and a security review. [docs/PRIVACY-SECURITY.md](docs/PRIVACY-SECURITY.md) has the checklist.
