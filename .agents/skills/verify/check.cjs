// check.cjs FOLDER [desktop]: walks the custom frontend's own features in the running app and prints one line per
// case. Needs the dev server on FOLDER/home with the data of seed.sh or, with "desktop", the app from desktop.sh.
const { spawnSync } = require("node:child_process");
const path = require("node:path");
const { DatabaseSync } = require("node:sqlite");
const { chromium } = require("playwright");

const folder = path.resolve(process.argv[2]);
const isDesktop = process.argv[3] === "desktop";
const data = path.join(folder, isDesktop ? "desktop" : "home");
const root = path.resolve(__dirname, "../../..");
const run = `-${Date.now() % 10000}`;
let failed = 0;

// The desktop app's own command, since this checkout's refuses the database of a newer version.
const command = isDesktop ? [path.join(data, "bin/t3")] : ["node", "apps/server/src/bin.ts"];

function t3(...args) {
  const [file, ...first] = command;
  const result = spawnSync(file, [...first, ...args], { cwd: root, encoding: "utf8" });
  if (result.status !== 0) throw new Error(`t3 ${args.join(" ")}: ${result.stderr}`);
  return result.stdout;
}

/** Starts a finished thread and returns its id. */
function thread(title, account, model = "todo-list", prompt = "go") {
  const project = path.join(folder, "repos/storefront");
  const options = ["--base-dir", data, "--provider", account, "--model", model];
  const output = t3("thread", "start", ...options, "--title", title + run, project, prompt);
  return output.trim().split("\n").pop();
}

/** Gives a thread an open pull request with these checks, as if the server had read it from GitHub. */
function setPullRequest(threadId, checksState) {
  const key = { host: "github.com", repository: "test/storefront", number: 123 };
  const url = "https://github.com/test/storefront/pull/123";
  const now = new Date().toISOString();
  const branches = { headBranch: "feature", baseBranch: "main" };
  const state = { state: "open", isDraft: false, checksState, updatedAt: now, syncedAt: now };
  const snapshot = { ...state, ...branches, title: "Round prices" };
  const link = { ...key, url, source: "manual", linkedAt: now, snapshot, stack: null };
  const database = new DatabaseSync(path.join(data, "userdata/statev2.sqlite"), { timeout: 5000 });
  database
    .prepare(
      `UPDATE orchestration_v2_projection_threads
       SET payload_json = json_set(payload_json, '$.pullRequests', json(?)) WHERE thread_id = ?`,
    )
    .run(JSON.stringify([link]), threadId);
  database.close();
  // The server tells its windows about the thread again once something else in it changes.
  const model = checksState === "pending" ? "multi-turn" : "todo-list";
  const account = ["--provider", "claude_work", "--model", model];
  t3("thread", "configure", "--base-dir", data, ...account, threadId);
}

function report(name, ok, seen = "") {
  if (!ok) failed += 1;
  console.log(`${ok ? "ok  " : "FAIL"} ${name}${seen ? `  [${seen}]` : ""}`);
}

async function open() {
  if (isDesktop) {
    const browser = await chromium.connectOverCDP("http://127.0.0.1:9333");
    const pages = browser.contexts().flatMap((context) => context.pages());
    return { browser, page: pages.find((page) => page.url().startsWith("t3code://app")) };
  }
  const browser = await chromium.launch();
  const page = await browser.newPage({ viewport: { width: 1280, height: 1400 } });
  await page.goto(t3("pair", "--base-dir", data).match(/Pairing URL: (\S+)/)[1]);
  return { browser, page };
}

async function main() {
  const { browser, page } = await open();
  page.setDefaultTimeout(10_000);
  const pause = (ms) => page.waitForTimeout(ms);
  const profiles = page.getByRole("group", { name: "Profiles" });
  const list = page.locator('[data-sidebar="content"]');
  const row = (title) =>
    list
      .locator("[data-thread-item]")
      .filter({ hasText: title + run })
      .first();
  const label = async (title) =>
    (await row(title).count()) ? (await row(title).textContent()).replace(/\s+/g, " ") : null;
  const isOpen = async (title) => (await page.title()).includes(title + run);
  const profile = async (name) => {
    await profiles.getByRole("button", { name: new RegExp(`^${name}`) }).click();
    await pause(700);
  };
  const select = async (title) => {
    // Rows further down are drawn a moment after scrolling to them.
    await row(title).scrollIntoViewIfNeeded();
    await pause(300);
    await row(title).click();
    await pause(1000);
  };
  const isAsleep = async (title) =>
    (await row(title)
      .getAttribute("data-sidebar-section")
      .catch(() => null)) === "snoozed";
  const palette = async (query, ...options) => {
    await page.keyboard.press("Control+k");
    await pause(500);
    await page.keyboard.type(query, { delay: 10 });
    for (const option of options) {
      await pause(700);
      await page.getByRole("option", { name: option }).first().click();
    }
    await pause(1500);
  };
  const undo = async () => {
    await page.getByRole("button", { name: /undo$/i }).first().click();
    await pause(1500);
  };
  const showSleeping = async () => {
    const shelf = page.getByTestId("sidebar-snoozed-shelf-toggle");
    if ((await shelf.getAttribute("aria-expanded")) === "false") await shelf.click();
    await pause(800);
  };
  const untilThread = [/Until thread settles/];
  const account = async () =>
    (await page.locator("[data-chat-provider-model-picker]").last().innerText()).trim();

  await profiles.waitFor({ timeout: 60_000 });
  await profile("All projects");
  const work = "Work task";
  const personal = "Personal task";
  thread(work, "claude_work");
  const personalId = thread(personal, "claude_personal");
  await row(personal).waitFor();
  await pause(4000);

  await profile("Work");
  const inWork = [await label(work), await label(personal)];
  await profile("Personal");
  const inPersonal = [await label(work), await label(personal)];
  report(
    "profiles list their own threads",
    inWork[0] && !inWork[1] && !inPersonal[0] && inPersonal[1],
  );
  const surface = () =>
    page
      .locator('[data-app-sidebar] [data-sidebar="sidebar"]')
      .evaluate((element) => getComputedStyle(element).backgroundColor);
  const colors = [];
  for (const digit of [1, 2, 3]) {
    await page.keyboard.press(`Alt+${digit}`);
    await pause(400);
    colors.push(await surface());
  }
  report(
    "the keys switch the profile, and each has its color",
    new Set(colors).size === 3 && (await label(personal)) && !(await label(work)),
  );
  await page.keyboard.press("Control+Shift+o");
  await pause(800);
  await page
    .getByRole("option", { name: /storefront/ })
    .first()
    .click();
  await pause(1500);
  report(
    "a new thread uses the profile's account",
    /^P[CT]/.test(await account()),
    (await account()).replace(/\s+/g, " "),
  );

  await profile("All");
  await select(work);
  await palette("snooze until", ...untilThread, new RegExp(personal + run));
  await showSleeping();
  const asleep = (await isAsleep(work)) && !(await isOpen(work));
  report("a thread waits for one of the other profile", asleep, await label(work));
  await select(work);
  await palette("reschedule", /^Reschedule$/, /3 hours/);
  report("reschedule keeps it asleep and open", (await isAsleep(work)) && (await isOpen(work)));
  await undo();
  report("undo brings the wait back", /Until Personal task/.test(await label(work)));
  await select(personal);
  await palette("settle", /^Settle/);
  const woke = !(await isAsleep(work));
  await undo();
  report("settling the other one wakes it", woke);
  report("undoing that puts it back to sleep", await isAsleep(work), await label(work));
  await page.reload();
  await profiles.waitFor();
  await pause(3000);
  await showSleeping();
  report("a reload keeps the wait", /Until Personal task/.test(await label(work)));
  t3("thread", "settle", "--base-dir", data, personalId);
  await pause(3000);
  report("it wakes when the other one settles elsewhere", !(await isAsleep(work)));

  // Two threads side by side: words and shortcuts go to the side that has the keyboard.
  const other = "Right task";
  thread(other, "claude_personal");
  await row(other).waitFor();
  await pause(1500);
  await select(work);
  await row(other).click({ modifiers: ["Alt"] });
  const beside = page.locator("[data-side-chat-pane]");
  const words = (side) => side.getByTestId("composer-editor").last();
  await words(beside).waitFor();
  await pause(1000);
  await page.keyboard.type("right side");
  await words(page.locator("[data-chat-column]").first()).click();
  await page.keyboard.type("left side");
  await pause(1000);
  await page.reload();
  await words(beside).waitFor();
  await pause(3000);
  const texts = [
    await words(page.locator("[data-chat-column]").first()).innerText(),
    await words(beside).innerText(),
  ].map((text) => text.trim());
  report(
    "two threads side by side keep their own words, also after a reload",
    texts[0] === "left side" && texts[1] === "right side" && (await isOpen(work)),
    texts.join(" | "),
  );
  await words(beside).click();
  await palette("settle", /^Settle/);
  const settledRight = (await isOpen(work)) && (await label(work)) && !(await label(other));
  await undo();
  report("the command palette acts on the right thread", settledRight);
  await beside.getByRole("button", { name: "Close", exact: true }).click();
  await pause(500);

  const waiting = "Pull request task";
  const waitingId = thread(waiting, "claude_work");
  setPullRequest(waitingId, "pending");
  await pause(1000);
  await select(waiting);
  await palette("snooze until the pull", /Until the pull request changes/);
  report("a thread waits for its pull request", await isAsleep(waiting), await label(waiting));
  setPullRequest(waitingId, "failing");
  await pause(2000);
  report("it wakes with the reason", /#123: checks failed/.test(await label(waiting)));

  const search = page.getByRole("combobox", { name: "Search threads" }).first();
  const find = page.getByPlaceholder("Find in thread");
  await search.click();
  await page.keyboard.type("fixture complete", { delay: 10 });
  await pause(3000);
  await list
    .getByText(work + run, { exact: true })
    .first()
    .click();
  await pause(2000);
  const opened = await find.count();
  await search.fill("");
  await pause(1000);
  report("clearing the search closes its Find", opened === 1 && (await find.count()) === 0);

  // The focused search box covers the list with recent searches.
  await page.keyboard.press("Escape");
  const parent = "Tree parent";
  const [first, second] = [`Kid one${run}`, `Kid two${run}`];
  const parentId = thread(parent, "tree_work", "tree", `start ${first}, ${second}`);
  const family = list
    .locator("li[data-thread-item]", { has: page.getByText(parent + run) })
    .first();
  const below = async () => family.locator("ul [data-thread-item]").count();
  await family.getByText("Until 2 children settle").waitFor({ state: "attached", timeout: 20_000 });
  report("an agent's threads are below their parent, which sleeps", (await below()) === 2);
  await pause(1000);
  await family.locator("[data-sidebar-fold]").first().click();
  await pause(500);
  const folded = await below();
  await family.locator("[data-sidebar-fold]").first().click();
  await pause(500);
  report("the parent folds", folded === 0 && (await below()) === 2);
  await family
    .getByText(parent + run)
    .first()
    .click();
  await pause(1000);
  await palette("mute alerts", /^Mute alerts$/);
  const bells = list.getByRole("img", { name: "Alerts muted" });
  const muted = await bells.count();
  await palette("unmute alerts", /^Unmute alerts$/);
  report("muting a parent mutes its children", muted === 3 && (await bells.count()) === 0);
  const settleChild = async (title) => {
    await family.getByText(title).click();
    await pause(1000);
    await palette("settle", /^Settle/);
  };
  const messages = () =>
    t3("thread", "show", "--base-dir", data, parentId).split("[user]\nAutomatic message").length -
    1;
  await settleChild(first);
  // Undo takes back all that was settled within 5 seconds.
  await pause(5500);
  await settleChild(second);
  await undo();
  await pause(8000);
  report(
    "undoing the last settle keeps the parent asleep",
    messages() === 0 && (await below()) === 2,
  );
  await settleChild(second);
  await pause(12_000);
  report("the parent continues once when all are settled", messages() === 1, await label(parent));

  const asking = "Asks in text";
  const finished = "Finished task";
  const askingId = thread(asking, "tree_personal", "tree", "say All done.\n\nShall I go on?\n.");
  thread(finished, "tree_personal", "tree", "say All done.\n.");
  await profile("Personal");
  await row(asking).getByText("Asks you").waitFor({ state: "attached", timeout: 15_000 });
  report("a question in plain text shows as Asks you", !/Asks you/.test(await label(finished)));
  await page.keyboard.press("Control+Alt+j");
  const card = page.locator("section[aria-busy] h2");
  const goToCard = async (title) => {
    for (let n = 0; n < 40 && (await card.textContent()) !== title + run; n += 1) {
      await page.keyboard.press("j");
      await pause(150);
    }
    // Keys that act are held back for half a second on a new card.
    await pause(700);
  };
  await card.waitFor();
  await goToCard(asking);
  await page.keyboard.press("r");
  await page.keyboard.type("yes, settle it", { delay: 10 });
  await page.keyboard.press("Enter");
  await pause(2000);
  const replies = t3("thread", "show", "--base-dir", data, askingId).split(
    "[user]\nyes, settle it",
  );
  report("a reply from its card is sent once", replies.length === 2);
  await goToCard(finished);
  await page.keyboard.press("s");
  await pause(1500);
  const saysMovedOn = (await page.getByText("This thread moved on").count()) > 0;
  const settledCard = await card.textContent().catch(() => null);
  await undo();
  report(
    "settling goes to the next card, and Undo returns",
    !saysMovedOn && settledCard !== finished + run && (await card.textContent()) === finished + run,
  );

  // The app waits two minutes before it tells a parent. This makes it four seconds.
  const waitKey = "t3code:stuck-children-wait:v1";
  await page.evaluate((key) => localStorage.setItem(key, "4000"), waitKey);
  await page.reload();
  await profiles.waitFor();
  await profile("All projects");
  const manager = "Tree manager";
  const broken = `Broken kid${run}`;
  const managerId = thread(
    manager,
    "tree_work",
    "tree",
    `launch ${broken} [fail], Slow kid${run} [wait 60]\nthen ask me`,
  );
  const told = () =>
    t3("thread", "show", "--base-dir", data, managerId).split("[user]\nAutomatic message").length -
    1;
  for (let tries = 0; tries < 20 && told() === 0; tries += 1) await pause(500);
  await pause(3000);
  report("a sleeping parent is told once about a failed child", told() === 1);
  report(
    "it sleeps on, and its own question shows",
    /Asks you/.test(await label(manager)),
    await label(manager),
  );
  // The middle of its row is a child.
  await list.getByText(manager + run, { exact: true }).click();
  await pause(1500);
  const strip = page.getByRole("navigation", { name: "Child threads" });
  const entry = strip.getByRole("button", { name: broken });
  report("its chat lists the child", (await entry.count()) === 1, await strip.innerText());
  await page.evaluate((key) => localStorage.removeItem(key), waitKey);

  await browser.close();
  console.log(failed === 0 ? "all fine" : `${failed} failed`);
  process.exit(failed === 0 ? 0 : 1);
}

main().catch((error) => {
  console.error(String(error.message ?? error).slice(0, 800));
  process.exit(1);
});
