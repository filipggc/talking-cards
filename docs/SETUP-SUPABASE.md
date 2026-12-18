# Setting up online tables (Supabase + GitHub Pages)

About 20 minutes. You need the GitHub account **filipggc** and your Supabase account (linked to it). Nothing here costs money on the free plans. Screen-share mode needs none of this.

> **Before a real pilot:** trying this with friends or fictional content is fine. Before using it with colleagues or customers, confirm that GitHub Pages and Supabase are authorised for that use, and check the data region and a security review (product brief §11). [PRIVACY-SECURITY.md](PRIVACY-SECURITY.md) has the checklist.

## 0. Check your GitHub account type

Pages on GitHub Free needs a **public** repository. Nothing secret is in this repository, and the two values you'll add later are public by design.

If **filipggc** is an *Enterprise Managed User* account (EMU usernames end in an underscore and a short code, e.g. `name_contoso`), your enterprise may block public repositories and Pages. In that case, check with your GitHub admins first.

## 1. Put the code on GitHub

Create an empty **public** repository named `talking-cards` at <https://github.com/new>. Do not add a README. Then, in the unzipped project folder:

```bash
npm install                      # creates package-lock.json; commit it
git init -b main
git add .
git commit -m "Talking Cards"
git remote add origin https://github.com/filipggc/talking-cards.git
git push -u origin main
```

The **CI** workflow runs straight away. The **Deploy to GitHub Pages** workflow will fail until step 6; that's expected.

## 2. Create a dedicated Supabase project

At <https://supabase.com/dashboard> choose **New project**:

- **Name:** `talking-cards`
- **Region:** Central EU (Frankfurt), the closest to you, which also keeps data in the EU
- **Database password:** generate one and keep it in your password manager. The app never needs it.

Use **this project for Talking Cards only.** The daily cleanup deletes *every* anonymous user older than a day without a seat, in the whole project.

Free projects are paused after a period of inactivity (check Supabase's current terms). Resume it from the dashboard before a session if you haven't used it for a while.

## 3. Authentication

1. **Authentication → Sign In / Providers:** turn on **Allow anonymous sign-ins** and save. Guests get a temporary technical identity with no email and no Microsoft account.
2. **Authentication → Rate Limits:** by default Supabase allows **30 anonymous sign-ins per hour per IP address**. Everyone in one office often shares one IP address (corporate NAT), so raise this if a large group joins at once.
3. *(Optional, recommended once links are shared widely)* Add a human check:
   - In the Cloudflare dashboard, go to **Turnstile** and add a widget with hostnames `filipggc.github.io` and `localhost`.
   - In Supabase, **Authentication → Attack Protection:** enable **CAPTCHA protection**, choose **Turnstile** and paste the Turnstile **secret key**. It stays in Supabase.
   - Keep the Turnstile **site key** for step 6.

## 4. Realtime

**Realtime → Settings:** turn **off** "Allow public access" and save. Only private, members-only channels then work, which is what the app uses.

## 5. Create the database

1. **SQL Editor → New query.** Paste the whole of [`supabase/setup.sql`](../supabase/setup.sql) and choose **Run**. It is safe to run again later.
2. Run the self-test:

   ```sql
   select * from tc_private.self_test();
   ```

   Every row should say `passed = true`. It simulates 14 guests in a transaction that is rolled back, so nothing is left behind. If a row is `false`, its `detail` column says why.
3. **Integrations → Cron** (or Database → Cron Jobs) should list `tc-cleanup-rooms` (every 10 minutes) and `tc-cleanup-guests` (daily). If they're missing, enable the Cron integration and run `setup.sql` again.
4. Leave **Project Settings → Data API → Exposed schemas** as they are (`public`, `graphql_public`). Never expose `tc_private`.

## 6. Connect GitHub to the project

1. In Supabase, **Project Settings → API Keys:** copy the **Publishable key** (`sb_publishable_…`). Copy the **Project URL** (`https://<ref>.supabase.co`) from the **Connect** dialog.
   **Never** copy a secret key (`sb_secret_…`) or the legacy `service_role` key anywhere. Nothing in this app needs one.
2. In GitHub, go to **Settings → Secrets and variables → Actions → Variables** (the *Variables* tab, not Secrets) and add:

   | Name | Value |
   |---|---|
   | `VITE_SUPABASE_URL` | `https://<ref>.supabase.co` |
   | `VITE_SUPABASE_PUBLISHABLE_KEY` | `sb_publishable_…` |
   | `VITE_TURNSTILE_SITE_KEY` | only if you did step 3.3 |

3. **Settings → Pages → Build and deployment → Source:** choose **GitHub Actions**.
4. **Actions → Deploy to GitHub Pages → Run workflow.** When it's green, the site is at **<https://filipggc.github.io/talking-cards/>**.

## 7. Try it, then run the real tests

Open the site in two different browsers, or a normal and a private window. Start a table in one, copy the invite link and join from the other. Draw a card and check it appears in both.

Before inviting others, run the multiplayer tests against a separate test project, or this one before anyone uses it. See [TESTING.md](TESTING.md#3-real-multiplayer-tests).

## Local development against the project

```bash
cp .env.example .env.local   # paste the URL and publishable key
npm run dev                  # http://localhost:5173
```

## Updating

When a change touches `supabase/migrations/`, pull it, run `npm run sql:generate` if you edited cards, paste `supabase/setup.sql` into the SQL editor again and rerun the self-test. Pushing to `main` redeploys the site.

## Troubleshooting

| You see | Likely cause |
|---|---|
| "Online tables aren't set up for this site yet" | The two GitHub variables are missing, or the site was built before you added them. Re-run the deploy workflow. |
| "Guest access is turned off…" | Anonymous sign-ins are off (step 3.1). |
| "The table service isn't fully set up yet" | `setup.sql` hasn't been run in this project (step 5). |
| "Too many attempts from here" | The sign-in rate limit (step 3.2), often a shared office IP. |
| Changes reach others only every few seconds | Realtime isn't connecting, so the app is polling. Check step 4, and that `setup.sql` ran without errors. |
| The Pages site shows 404 | Pages source isn't "GitHub Actions" (step 6.3), or the repository was renamed after the last deploy. |
