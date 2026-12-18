// Screen-share mode (V0) in a real browser, plus the offline/unconfigured paths.
//   npm run build && npm run build:standalone && npm run e2e:local
// Checks A01, A03, A04, A05, D01 (base path + invite fragment), D02, D03 (no
// online backend configured) and the single-file build. Screenshots go to
// test-results/local/.
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { cards } from "../../src/domain/content.ts";
import { launch, noHorizontalScroll, reporter, serveStatic } from "./harness.mjs";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../..");
const shots = path.join(root, "test-results", "local");
fs.mkdirSync(shots, { recursive: true });
const t = reporter("Screen-share mode and offline behaviour");
const errors = [];
const byText = new Map(cards.map((c) => [c.text, c]));

const { server, origin, base } = await serveStatic(path.join(root, "dist"));
const browser = await launch();

async function open(url, opts = {}) {
  const context = await browser.newContext({ viewport: { width: 1280, height: 800 }, ...opts });
  const page = await context.newPage();
  const requests = [];
  page.on("request", (r) => requests.push(r.url()));
  page.on("console", (m) => m.type() === "error" && errors.push(`console: ${m.text().slice(0, 200)}`));
  page.on("pageerror", (e) => errors.push(`pageerror: ${String(e).slice(0, 200)}`));
  await page.goto(url, { waitUntil: "domcontentloaded" });
  return { context, page, requests };
}

async function setUpTable(page, names) {
  await page.getByRole("button", { name: "Open a screen-share table" }).click();
  await page.getByRole("heading", { name: "Set the table" }).waitFor();
  const input = page.getByLabel("Name or nickname");
  for (const n of names) {
    await input.fill(n);
    await input.press("Enter");
  }
}

const cardText = async (page) => {
  const article = page.locator("article.ivory--card");
  await article.waitFor();
  return (await article.locator(".prompt").innerText()).trim();
};

try {
  // ---------------------------------------------------------------- A01, D01
  {
    const { context, page, requests } = await open(`${origin}${base}`);
    await page.getByRole("heading", { name: "Talking Cards" }).waitFor();
    t.ok("A01 welcome loads at the project-site base path", true);
    const startOnline = page.getByRole("button", { name: "Start an online table" });
    t.ok("A01 online is unavailable without configuration", await startOnline.isDisabled());
    t.ok("A01 says so plainly", await page.getByText("Online tables aren't set up for this site yet").isVisible());
    await page.screenshot({ path: `${shots}/01-welcome.png` });
    const foreign = requests.filter((u) => !u.startsWith(origin) && !u.startsWith("data:"));
    t.ok("A01 no requests leave the site", foreign.length === 0, foreign.join(", "));
    await context.close();
  }
  {
    const token = "A".repeat(43);
    const { context, page } = await open(`${origin}${base}#join=${token}`);
    await page.getByText("This invite is for an online table").waitFor();
    t.ok("D01 invite fragment resolves without server routing", true);
    t.ok("D01 the invite token is removed from the address bar", !page.url().includes("#join"), page.url());
    await context.close();
  }

  // ---------------------------------------------------------------- setup and A03
  {
    const { context, page } = await open(`${origin}${base}`);
    await setUpTable(page, ["Mia", "Jonas", "Priya", "Sam", "Lena"]);
    t.ok("five seats around the table", (await page.locator("ul.seats > li").count()) === 5);
    const input = page.getByLabel("Name or nickname");
    await input.fill("mia");
    await input.press("Enter");
    t.ok("a duplicate name is refused politely", await page.getByText("already uses that name").isVisible());
    await input.fill("<img src=x onerror=1>");
    await input.press("Enter");
    t.ok("B10 markup in a name is shown as text", await page.getByText("<img src=x onerror=1>", { exact: true }).first().isVisible());
    await page.getByRole("button", { name: "Remove <img src=x onerror=1>" }).click();
    await page.getByText("Keep it light", { exact: true }).click();
    await page.screenshot({ path: `${shots}/02-setup.png` });
    await page.getByRole("button", { name: "Open the table" }).click();
    await page.getByRole("heading", { name: "What are we curious about?" }).waitFor();
    t.ok("the table opens with eight decks", (await page.locator(".deck-tile").count()) === 8);
    t.ok(
      "A03 decks without light cards say they need more depth",
      (await page.getByRole("button", { name: /no cards at this depth/ }).count()) > 0,
    );
    await page.screenshot({ path: `${shots}/03-table.png` });

    const seen = [];
    for (let i = 0; i < 40; i += 1) {
      const tile = page.getByRole("button", { name: /^Draw from Let's Laugh/ });
      if ((await tile.count()) === 0) break;
      await tile.click();
      seen.push(await cardText(page));
      await page.getByRole("button", { name: "Another invitation" }).click();
      await page.getByRole("heading", { name: "What are we curious about?" }).waitFor();
    }
    const drawn = seen.map((s) => byText.get(s));
    t.ok("A03 every drawn prompt is a real library card", drawn.every(Boolean), `${drawn.filter((d) => !d).length} unknown`);
    t.ok("A03 no repeats until the deck is exhausted", new Set(seen).size === seen.length, `${seen.length} draws`);
    t.ok("A03 depth cap respected (all depth 1)", drawn.every((c) => c && c.depth === 1));
    const reshuffle = page.getByRole("button", { name: "Reshuffle Let's Laugh" });
    t.ok("A03 an explicit reshuffle is offered", await reshuffle.isVisible());
    await reshuffle.click();
    t.ok("A03 reshuffle restores the deck", await page.getByRole("button", { name: /^Draw from Let's Laugh, 12 cards left/ }).isVisible());

    // Skip, stay with this, wildcard
    await page.getByRole("button", { name: /^Draw from Let's Laugh/ }).click();
    const first = await cardText(page);
    await page.getByRole("button", { name: "Skip" }).click();
    await page.getByText("Let's try something else.").first().waitFor();
    t.ok("skip shows a different card with neutral copy", (await cardText(page)) !== first);
    const stay = page.getByRole("button", { name: "Stay with this" });
    await stay.click();
    t.ok("stay with this is a pressed toggle", (await stay.getAttribute("aria-pressed")) === "true");
    await stay.click();

    // Mechanics in screen-share form
    await page.getByRole("button", { name: /Follow your curiosity/ }).click();
    await page.getByRole("heading", { name: "Go where your curiosity takes you." }).waitFor();
    const options = page.getByRole("button", { name: /^Turn over “/ });
    t.ok("curiosity offers three face-down cards", (await options.count()) === 3);
    await page.screenshot({ path: `${shots}/04-curiosity.png` });
    await options.first().click();
    const opened = byText.get(await cardText(page));
    t.ok("curiosity cards are never sensitive", Boolean(opened && opened.depth <= 2 && opened.deck !== "the-unspoken"));
    t.ok("the other two stay available face down", (await page.getByRole("button", { name: /instead$/ }).count()) === 2);

    await page.getByRole("button", { name: /Unexpected connection/ }).click();
    const pair = page.getByRole("article", { name: "An unexpected connection" });
    await pair.waitFor();
    t.ok("a pair is drawn from the names at the table", /&/.test(await pair.innerText()));
    t.ok("the pair line is drawn between two seats", (await page.locator(".pair-line").count()) === 1);
    const lighter = page.getByRole("button", { name: "Lighter version" });
    await lighter.click();
    t.ok("a lighter version is available", (await lighter.getAttribute("aria-pressed")) === "true");
    await page.screenshot({ path: `${shots}/05-pair.png` });

    await page.getByRole("button", { name: /Mind reading/ }).click();
    await page.getByRole("button", { name: "Reveal together" }).click();
    await page.getByText("Say it out loud, together.", { exact: true }).waitFor({ timeout: 6000 });
    t.ok("mind reading counts down and reveals the follow-up", true);
    await page.screenshot({ path: `${shots}/06-mind.png` });

    // Depth 3 needs a spoken yes (screen-share)
    await page.getByRole("button", { name: "Table settings" }).click();
    await page.getByRole("dialog", { name: "Table settings" }).getByText("Open to depth", { exact: true }).click();
    t.ok("C06 (screen-share) depth 3 asks the group first", await page.getByText("A little deeper? Only if everyone wants to.").isVisible());
    await page.getByRole("button", { name: "Not now" }).click();
    await page.keyboard.press("Escape");

    // ---------------------------------------------------------------- A04 the Journey
    await page.getByRole("button", { name: "The Journey" }).click();
    const journey = page.getByRole("navigation", { name: "Journey stages" });
    await journey.waitFor();
    t.ok("A04 journey starts at Arrival", (await journey.getByRole("button", { name: "Arrival", exact: true }).getAttribute("aria-current")) === "step");
    await page.getByRole("button", { name: "Next: Opening" }).click();
    t.ok("A04 can move on", (await journey.getByRole("button", { name: "Opening", exact: true }).getAttribute("aria-current")) === "step");
    await journey.getByRole("button", { name: "Arrival", exact: true }).click();
    t.ok("A04 can go back", (await journey.getByRole("button", { name: "Arrival", exact: true }).getAttribute("aria-current")) === "step");
    await page.waitForTimeout(3000);
    t.ok("A04 nothing advances on its own", (await journey.getByRole("button", { name: "Arrival", exact: true }).getAttribute("aria-current")) === "step");
    await page.getByRole("button", { name: "Draw for Arrival" }).click();
    const arrivalCard = byText.get(await cardText(page));
    t.ok("A04 Arrival draws stay light", Boolean(arrivalCard && arrivalCard.depth === 1 && arrivalCard.deck === "lets-laugh"));
    await page.screenshot({ path: `${shots}/07-journey.png` });
    await journey.getByRole("button", { name: "Closing", exact: true }).click();
    await page.getByText("Anything worth taking with you?", { exact: true }).waitFor();
    t.ok("A04 closing can be reached any time", true);
    await page.screenshot({ path: `${shots}/08-closing.png` });
    await page.getByRole("button", { name: "Close the table" }).click();
    await page.getByRole("dialog", { name: "Close the table?" }).getByRole("button", { name: "Close table" }).click();
    await page.getByRole("heading", { name: "Talking Cards" }).waitFor();
    t.ok("closing the table returns to the start and forgets everything", true);
    await context.close();
  }

  // ---------------------------------------------------------------- A05 keyboard, motion, sound
  {
    const { context, page } = await open(`${origin}${base}`, { reducedMotion: "reduce" });
    await page.getByRole("heading", { name: "Talking Cards" }).waitFor();
    await page.getByRole("button", { name: "Open a screen-share table" }).focus();
    await page.keyboard.press("Enter");
    await page.getByLabel("Name or nickname").fill("Ana");
    await page.keyboard.press("Enter");
    await page.getByLabel("Name or nickname").fill("Bo");
    await page.keyboard.press("Enter");
    await page.getByRole("button", { name: "Open the table" }).focus();
    await page.keyboard.press("Enter");
    await page.getByRole("heading", { name: "What are we curious about?" }).waitFor();
    let reached = false;
    for (let i = 0; i < 40 && !reached; i += 1) {
      await page.keyboard.press("Tab");
      reached = await page.evaluate(() => document.activeElement?.getAttribute("aria-label")?.startsWith("Draw from ") ?? false);
    }
    t.ok("A05 decks are reachable with Tab", reached);
    await page.keyboard.press("Enter");
    await page.locator("article.ivory--card").waitFor();
    t.ok(
      "A05 focus moves to the new card",
      await page.evaluate(() => document.activeElement?.tagName === "ARTICLE"),
    );
    const sound = page.getByRole("button", { name: "Sound effects" });
    t.ok("A05 sound is off by default", (await sound.getAttribute("aria-pressed")) === "false");
    await sound.click();
    t.ok("A05 sound can be switched on", (await sound.getAttribute("aria-pressed")) === "true");
    await page.getByRole("button", { name: "Table settings" }).click();
    await page.getByRole("switch", { name: "Reduce motion" }).check();
    t.ok("A05 reduce motion setting applies", (await page.evaluate(() => document.documentElement.dataset.reduceMotion)) === "true");
    await page.keyboard.press("Escape");
    t.ok("A05 Escape closes the settings drawer", !(await page.getByRole("dialog", { name: "Table settings" }).isVisible()));
    await context.close();
  }

  // ---------------------------------------------------------------- D02 narrow + zoom, both themes
  for (const [label, viewport, scheme] of [
    ["phone 375px", { width: 375, height: 740 }, "light"],
    ["200% zoom of 1280×800", { width: 640, height: 400 }, "dark"],
  ]) {
    const { context, page } = await open(`${origin}${base}`, { viewport, colorScheme: scheme });
    await page.getByRole("heading", { name: "Talking Cards" }).waitFor();
    t.ok(`D02 ${label}: welcome fits without sideways scrolling`, await noHorizontalScroll(page));
    await page.screenshot({ path: `${shots}/09-${scheme}-${viewport.width}-welcome.png`, fullPage: true });
    await setUpTable(page, ["Ana", "Bo", "Cy"]);
    await page.getByRole("button", { name: "Open the table" }).click();
    await page.getByRole("heading", { name: "What are we curious about?" }).waitFor();
    t.ok(`D02 ${label}: the table fits`, await noHorizontalScroll(page));
    t.ok(`D02 ${label}: seats become a strip`, (await page.locator(".seat-strip > li").count()) === 3);
    await page.getByRole("button", { name: /^Draw from Behind the Mask/ }).click();
    await page.locator("article.ivory--card").waitFor();
    await page.waitForTimeout(900);
    t.ok(
      `D02 ${label}: the card lands face up`,
      await page.evaluate(() => {
        const r = document.querySelector("article.ivory--card").getBoundingClientRect();
        return Boolean(document.elementFromPoint(r.left + r.width / 2, r.top + r.height / 2)?.closest(".flip__face"));
      }),
    );
    t.ok(`D02 ${label}: controls stay reachable`, await page.getByRole("button", { name: "Skip" }).isVisible());
    await page.screenshot({ path: `${shots}/10-${scheme}-${viewport.width}-card.png`, fullPage: true });
    await context.close();
  }

  // ---------------------------------------------------------------- single-file build
  const standalone = path.join(root, "dist-standalone", "index.html");
  if (fs.existsSync(standalone)) {
    const { context, page, requests } = await open(pathToFileURL(standalone).href);
    await page.getByRole("heading", { name: "Talking Cards" }).waitFor();
    t.ok("single file: opens from disk", true);
    t.ok("single file: says it is screen-share only", await page.getByText("This single-file version is for screen sharing only.").isVisible());
    await setUpTable(page, ["Ana", "Bo"]);
    await page.getByRole("button", { name: "Open the table" }).click();
    await page.getByRole("button", { name: /^Draw from What If\?/ }).click();
    await page.locator("article.ivory--card").waitFor();
    t.ok("single file: draws cards", true);
    const network = requests.filter((u) => !u.startsWith("file:") && !u.startsWith("data:"));
    t.ok("single file: makes no network requests", network.length === 0, network.join(", "));
    await page.screenshot({ path: `${shots}/11-standalone.png` });
    await context.close();
  } else {
    t.ok("single file: build present (run npm run build:standalone)", false);
  }
} catch (e) {
  t.ok("test run completed", false, String(e).slice(0, 400));
} finally {
  await browser.close();
  server.close();
  t.done(errors.length ? ["", "Browser errors:", ...errors] : []);
}
