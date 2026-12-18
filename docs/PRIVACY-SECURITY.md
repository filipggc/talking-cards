# Privacy and security

Talking Cards is built for conversations that can touch personal ground. This page records what it collects, who can see what, how long anything lasts, how access is enforced, and what is left to you.

## What is collected

| Data | Where | Who can see it | How long |
|---|---|---|---|
| Nickname, avatar colour, seat | Database | Everyone at the table | Until the table closes (max. 4 hours) |
| Guest identity (anonymous Supabase user, no email or name) | Supabase Auth; a session key in the browser (`tc-guest`) | Nobody at the table. Snapshots never include it. | Signed out when you leave. Accounts are deleted by the daily job once they're over 24 hours old and have no seat. |
| Which table to return to after a refresh (`tc-room`: room id and closing time) | Your browser only | You | Removed when you leave or the table closes |
| Invite link (`tc-invite:<room>`) | Only the tab of the person handling invites (`sessionStorage`) | That person | Until that tab closes |
| Cards drawn, decks used, journey stage, settings | Database | Everyone at the table | Until the table closes |
| **Mind Reading answers** | Database, private table | **Nobody.** At the reveal, only an unnamed count of the answers people chose to include is shared, and the individual answers are deleted in the same step. | Until the reveal or cancel |
| **Pair opt-in (yes/no)** | Database, private | **Nobody.** Others see only how many have answered, never how many said yes. The drawn pair shows two people who said yes. | Answers are deleted when the pair is drawn; the unshown list of who said yes is kept only while that pair is on the table, for redraws |
| **Depth-3 and "end for everyone" answers** | Database, private | **Nobody.** Only the outcome is announced, never who said no. | Until the question is settled |
| Follow Your Curiosity picks | Database | **Everyone, by design** ("Everyone can see these choices"). Only non-sensitive cards (depth ≤ 2, never The Unspoken) are used. | Cleared when the card is opened |
| Command ids for safe retries; rate-limit records | Database | Nobody | Deleted after a day |

Not collected: Microsoft identity, email, real name, camera, microphone, recordings, transcripts, analytics, tab-focus tracking or any scoring. The person who starts a table has **no** extra access to anyone's answers; "handles invites" is logistics only.

Supabase's own request logs and backups follow Supabase's retention, not the schedule above. Don't promise anyone immediate, irreversible erasure.

## How access is enforced

- **No direct table access.** All data lives in the private schema `tc_private`. It isn't exposed by the Data API, row-level security is on for every table, and every privilege is revoked from `anon` and `authenticated`.
- **Four entry points only:** `tc_create_room`, `tc_join_room`, `tc_get_snapshot` and `tc_command`.
  - They are `SECURITY DEFINER` functions with an empty `search_path` and fully qualified names.
  - Only signed-in guests can call them.
  - Each derives the caller from `auth.uid()`, never from input, and checks membership, room expiry and the command itself.
- **One change at a time.** Every command locks the room row. Commands that put something new on the table must name the version they were based on. A stale version gets `conflict` plus the latest snapshot, so two simultaneous draws can never take two cards. Retries with the same command id return the first result.
- **Per-person snapshots.** The server projects what each person may see: counts and their own input only.
- **Realtime:**
  - Each table has one private channel, `tc:<room>:<epoch>`. Policies on `realtime.messages` admit only active members of an open room.
  - Broadcasts come only from the database and carry a version number, nothing else. There is no insert policy for broadcasts, so a client cannot send one to anyone.
  - Presence is used only for the "connected" dot.
- **Removing someone** marks them removed, deletes their inputs, rotates the invite link and moves the table to a new channel epoch. Realtime caches a connection's authorisation until its token refreshes; rotating the channel cuts a removed browser off from new notices. It could never read anything private anyway, because broadcasts carry nothing but a version number.
- **Invites:**
  - The token carries about 244 random bits (two version-4 UUIDs) and only its SHA-256 hash is stored.
  - It expires with the table, can be rotated, and failed attempts are rate-limited.
  - It travels in the URL fragment (`#join=…`), which browsers don't send to servers, and the app removes it from the address bar at once.
  - A forwarded active link does let someone in. Use **Let new people join → off** once everyone has arrived.
- **Limits:**
  - 12 people per table, enforced inside the join transaction.
  - Names are 1–24 characters with control characters rejected; React always renders them as text.
  - Payloads are capped at 2 KB, with 90 commands per minute per person and 10 new tables per hour per guest.
- **Page security:** the built page carries a Content-Security-Policy. The hosted site may only talk to its own origin and your Supabase project (plus Cloudflare Turnstile if enabled). The single-file screen-share build allows no network at all. Referrers are never sent.

## Residual risks and limits (documented, not hidden)

- **Anyone with an active link can join** until the table is locked, full or closed. The link is not a password and not end-to-end encryption.
- **A disruptive guest** can draw cards or start rounds when it's their turn (or at any time if the table has turns switched off), and anyone can move a stalled turn on. Anyone can skip, put things away or go lighter without explanation. The person handling invites can remove someone and lock the table.
- **Small groups:** in a table of 2–3, an unnamed tally can still let people work out each other's answers. The app says so before you answer.
- **Shared office IP addresses** count together against Supabase's anonymous sign-in limit (step 3.2 of the setup guide).
- **Guest identity is per browser.** A cleared browser or another device starts again with the invite link. There is no recovery account.
- **Supabase free projects** can be paused when inactive, and the free plan has no uptime guarantee.

## Checklist before a corporate or customer pilot (brief §11)

- [ ] Authorisation to use GitHub Pages and Supabase for this purpose (your security / privacy contacts).
- [ ] Supabase project region (Frankfurt recommended) and data-processing terms reviewed.
- [ ] Security review of this repository, especially `supabase/migrations/`.
- [ ] Network access from the participants' environments (corporate proxies may block `*.supabase.co` WebSockets; the app then falls back to slower polling).
- [ ] Any employment or works-council requirements for team activities.
- [ ] Until all of the above: fictional or low-sensitivity material only, and never internal or customer information in the public repository.
