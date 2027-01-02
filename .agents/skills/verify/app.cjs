// What the parts of check.cjs share: T3 Code's command line, its database, and one fresh window for each part.
const { execFile } = require("node:child_process");
const fs = require("node:fs");
const { createRequire } = require("node:module");
const path = require("node:path");
const { DatabaseSync } = require("node:sqlite");
const { promisify } = require("node:util");

const root = path.resolve(__dirname, "../../..");
/** A cloud container brings its own Playwright, with the only browser there. Elsewhere it is the one of apps/web. */
const { chromium } = (() => {
  try {
    return require("playwright");
  } catch {
    return createRequire(path.join(root, "apps/web/package.json"))("playwright");
  }
})();
/** Only these accounts may work here. They run scripts of this repository and cost nothing. */
const STAND_INS = ["devReplay", "claude_work", "claude_personal", "tree_work", "tree_personal"];
const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
/** How long T3 Code waits before it tells a parent about a stuck child. Read when a window loads. */
const STUCK_WAIT = "t3code:stuck-children-wait:v1";
/** What a part that stopped halfway could leave switched off for the next one. */
const SWITCHES = [
  "t3code:alerts-follow-profile:v1",
  "t3code:quiet-child-threads:v1",
  "t3code:tell-parents-about-stuck-children:v1",
];
/** The wake time of a parent that sleeps for its children. */
const CHILDREN_SNOOZE = "9999-12-31T23:59:59.500Z";
const AUTOMATIC = "thread-tree:";

/** Waits until `check` gives something, and returns that. Gives up with undefined. */
async function becomes(check, ms = 15_000) {
  for (const end = Date.now() + ms; ; await sleep(100)) {
    const value = await check();
    if (value) return value;
    if (Date.now() > end) return undefined;
  }
}

/** The same, for what the rest of a part depends on. */
async function until(what, check, ms = 15_000) {
  const value = await becomes(check, ms);
  if (value === undefined) throw new Error(`waited ${ms / 1000} seconds for ${what}`);
  return value;
}

/** Whether `check` holds the whole time, also at its end. Only for things that must not happen. */
async function stays(check, ms) {
  for (const end = Date.now() + ms; ; await sleep(200)) {
    if (!(await check())) return false;
    if (Date.now() >= end) return true;
  }
}

function createApp(folder, isDesktop) {
  const data = path.join(folder, isDesktop ? "desktop" : "home");
  const run = `-${Date.now() % 100_000}`;
  const startedAt = new Date().toISOString();
  const settings = JSON.parse(fs.readFileSync(path.join(data, "userdata/settings.json"), "utf8"));
  const { codex, claudeAgent, ...others } = settings.providerInstances;
  const isOff = (provider) => provider?.enabled === false;
  if (
    ![codex, claudeAgent].every(isOff) ||
    Object.entries(others).some(([id, provider]) => !STAND_INS.includes(id) && !isOff(provider))
  )
    throw new Error(
      "This server can use real accounts. Start one with settings.json, as in SKILL.md.",
    );
  const app = {
    data,
    run,
    isDesktop,
    startedAt,
    changes: [],
    sleep,
    becomes,
    until,
    stays,
    failed: 0,
  };

  app.report = (name, ok, seen = "") => {
    if (!ok) app.failed += 1;
    const detail = String(seen ?? "")
      .replace(/\s+/g, " ")
      .slice(0, 400);
    console.log(`${ok ? "ok  " : "FAIL"} ${name}${!ok && detail ? `  [${detail}]` : ""}`);
  };

  // The command line. The desktop app brings its own, since this checkout's refuses the database of a newer version.
  const [file, ...first] = isDesktop
    ? [path.join(data, "bin/t3")]
    : ["node", "apps/server/src/bin.ts"];
  let running = 0;
  const t3 = async (...args) => {
    while (running >= 4) await sleep(20);
    running += 1;
    try {
      return (await promisify(execFile)(file, [...first, ...args], { cwd: root })).stdout;
    } finally {
      running -= 1;
    }
  };
  const inThread = (command, ...args) => t3("thread", command, "--base-dir", data, ...args);
  let made = [];
  /** Starts a thread in "storefront" and returns its id. The accounts "tree_…" run tree-agent.cjs. */
  app.start = async (title, account, prompt = "go") => {
    const model = account.startsWith("tree") ? "tree" : "todo-list";
    const options = ["--provider", account, "--model", model, "--title", title + run];
    const output = await inThread("start", ...options, `${folder}/repos/storefront`, prompt);
    const id = output.trim().split("\n").pop();
    made.push(id);
    return id;
  };
  /** Which accounts ran the message `text`, sent in the window, and where. Their threads are this part's. */
  app.runsOf = (text) => {
    const found = rows(
      `SELECT run.thread_id AS id, run.provider_instance_id AS account, project.title AS project
       FROM orchestration_v2_projection_messages AS message
       JOIN orchestration_v2_projection_runs AS run
         ON json_extract(run.payload_json, '$.userMessageId') = message.message_id
       JOIN orchestration_v2_projection_threads AS thread ON thread.thread_id = run.thread_id
       JOIN projection_projects AS project ON project.project_id = thread.project_id
       WHERE json_extract(message.payload_json, '$.text') = ?`,
      text,
    );
    for (const { id } of found) if (!made.includes(id)) made.push(id);
    return found;
  };
  app.send = (id, text) => inThread("send", id, text);
  app.settle = (id) => inThread("settle", id);

  // The database, which only the server writes, except for `setPullRequest`.
  const databaseFile = path.join(data, "userdata/statev2.sqlite");
  const database = new DatabaseSync(databaseFile, { readOnly: true, timeout: 5000 });
  const rows = (sql, ...values) => database.prepare(sql).all(...values);
  app.rows = rows;
  app.thread = (id) => {
    const [row] = rows(
      "SELECT payload_json FROM orchestration_v2_projection_threads WHERE thread_id = ?",
      id,
    );
    return row && JSON.parse(row.payload_json);
  };
  /** The threads that this one's agent started, by title without the number of this run. */
  app.children = (id) =>
    Object.fromEntries(
      rows(
        `SELECT thread_id AS id, title FROM orchestration_v2_projection_threads
         WHERE json_extract(payload_json, '$.launchedFrom.threadId') = ? ORDER BY created_at`,
        id,
      ).map((child) => [child.title.replace(run, ""), child.id]),
    );
  const texts = (id, role) =>
    rows(
      `SELECT message_id AS id, json_extract(payload_json, '$.text') AS text
       FROM orchestration_v2_projection_messages WHERE thread_id = ? AND role = ? ORDER BY created_at`,
      id,
      role,
    );
  const isAutomatic = ({ id, text }) =>
    id.startsWith(AUTOMATIC) || text.startsWith("Automatic message");
  /** What T3 Code told a parent by itself. */
  app.told = (id) =>
    texts(id, "user")
      .filter(isAutomatic)
      .map(({ text }) => text);
  /** What a thread was told otherwise, with the message that started it. */
  app.written = (id) =>
    texts(id, "user")
      .filter((message) => !isAutomatic(message))
      .map(({ text }) => text);
  /** How many answers and approvals the server passed on to a thread's agent. */
  app.responses = (id) =>
    rows(
      `SELECT effect_id FROM orchestration_v2_effect_outbox
       WHERE effect_type = 'runtime-request.respond' AND thread_id = ?`,
      id,
    ).length;
  /** How often a thread got exactly this message. */
  app.got = (id, text) => texts(id, "user").filter((message) => message.text === text).length;
  app.answers = (id) => texts(id, "assistant").map(({ text }) => text);
  app.turns = (id) =>
    rows("SELECT status FROM orchestration_v2_projection_runs WHERE thread_id = ?", id);
  app.isDone = (id, turns = 1) => {
    const all = app.turns(id);
    return all.length >= turns && all.every(({ status }) => /^(completed|failed)$/.test(status));
  };
  app.isAsleep = (id) => app.thread(id)?.snoozedUntil != null;
  app.sleepsForChildren = (id) => app.thread(id)?.snoozedUntil === CHILDREN_SNOOZE;

  /** Gives a thread a pull request with these checks, or a merged one, as if read from GitHub. */
  app.setPullRequest = async (id, checksState, state = "open") => {
    const key = { host: "github.com", repository: "test/storefront", number: 123 };
    const url = "https://github.com/test/storefront/pull/123";
    const now = new Date().toISOString();
    const merged = state === "merged" ? { mergedAt: now } : {};
    const times = { updatedAt: now, syncedAt: now, ...merged };
    const branches = { headBranch: "feature", baseBranch: "main" };
    const snapshot = { state, isDraft: false, checksState, title: "Round prices", ...branches };
    const link = { ...key, url, source: "manual", linkedAt: now, stack: null };
    const links = JSON.stringify([{ ...link, snapshot: { ...snapshot, ...times } }]);
    // Written during a turn, it would get lost.
    await until("the end of the turn before a pull request", () => app.isDone(id));
    const writable = new DatabaseSync(databaseFile, { timeout: 5000 });
    writable
      .prepare(
        `UPDATE orchestration_v2_projection_threads
         SET payload_json = json_set(payload_json, '$.pullRequests', json(?)) WHERE thread_id = ?`,
      )
      .run(links, id);
    writable.close();
    // The server tells its windows about the thread again once something else in it changes.
    const tellWindows = async () => {
      const { instanceId, model } = app.thread(id).modelSelection;
      const next = model === "todo-list" ? "multi-turn" : "todo-list";
      await inThread("configure", "--provider", instanceId, "--model", next, id);
    };
    await tellWindows();
    // The server may settle a thread at once whose pull request is merged.
    if (state !== "open" || app.page.url() === "about:blank") return;
    const title = app.thread(id).title.replace(run, "");
    const isShown = () => app.row(title).locator(`a[href="${url}"]`).count();
    if (!(await becomes(isShown, 2000))) await tellWindows();
    await until("the pull request in the sidebar", isShown);
  };

  const settleAll = (ids) => Promise.all(ids.map((id) => app.settle(id).catch(() => {})));
  /** Settles what a run left that was stopped halfway. Its sleeping parents would disturb this one. */
  app.clear = async () => {
    const left = (condition) =>
      rows(
        `SELECT thread_id AS id FROM orchestration_v2_projection_threads
         WHERE title GLOB '*-[0-9]*' AND archived_at IS NULL AND deleted_at IS NULL
           AND json_extract(payload_json, '$.settledOverride') IS NOT 'settled'
           AND json_extract(payload_json, '$.launchedFrom') IS ${condition}`,
      ).map(({ id }) => id);
    await settleAll(left("NULL"));
    await settleAll(left("NOT NULL"));
  };
  /** Settles what the parts made, parents first, so that others find a quiet app. */
  app.tidy = async () => {
    const parents = made;
    made = [];
    await settleAll(parents);
    await settleAll(parents.flatMap((id) => Object.values(app.children(id))));
  };

  let browser;
  let address = "t3code://app/";
  let left = address;
  let context;
  const attach = async () => {
    browser = await chromium.connectOverCDP("http://127.0.0.1:9333");
    const pages = browser.contexts().flatMap((each) => each.pages());
    return pages.find((page) => /^(t3code:|about:blank)/.test(page.url()));
  };
  /** Opens a window for a part, without the routes and scripts of the one before. */
  app.open = async ({ isRouted, prepare, stuckWait }) => {
    if (isDesktop) app.page = await attach();
    else {
      if (!context) {
        browser = await chromium.launch();
        context = await browser.newContext({ viewport: { width: 1280, height: 1400 } });
        const link = (await t3("pair", "--base-dir", data)).match(/Pairing URL: (\S+)/)[1];
        address = new URL("/", link).href;
        const page = await context.newPage();
        await page.goto(link);
        await page.getByRole("group", { name: "Profiles" }).waitFor({ timeout: 60_000 });
        await page.close();
      }
      app.page = await context.newPage();
    }
    app.page.setDefaultTimeout(10_000);
    // What changed in the thread list, after what the window had missed.
    app.page.on("websocket", (socket) =>
      socket.on("framereceived", ({ payload }) => {
        const text = String(payload);
        if (app.inStepAt === null && text.includes('"kind":"synchronized"')) {
          app.inStepAt = Date.now();
          app.changes = [];
        } else if (text.includes('"kind":"thread.'))
          app.changes.push({ at: Date.now(), title: /"title":"([^"]*)"/.exec(text)?.[1] });
      }),
    );
    // How often it read all messages of a thread since the last start.
    app.page.on("websocket", (socket) =>
      socket.on("framesent", ({ payload }) => {
        const text = String(payload);
        if (!text.includes("getThreadProjection")) return;
        for (const { tag, payload: input } of [JSON.parse(text)].flat())
          if (tag === "orchestration.getThreadProjection" && input.fields?.includes("messages"))
            app.reads.set(input.threadId, (app.reads.get(input.threadId) ?? 0) + 1);
      }),
    );
    if (isDesktop) await app.leave();
    left = address;
    await app.page.addInitScript(
      ([part, keys]) => {
        if (sessionStorage.checkedPart === part) return;
        sessionStorage.checkedPart = part;
        for (const key of keys) localStorage.removeItem(key);
        // Folded, as it is at first, the section Working would hide the rows of threads that work.
        localStorage.setItem("t3code:sidebar:working-expanded", "true");
      },
      [String(Date.now()), [STUCK_WAIT, ...SWITCHES]],
    );
    if (stuckWait) await app.setStuckWait(stuckWait);
    await prepare?.(app.page);
    await app.comeBack();
    // Its rows can come from its own copy. A routed socket can't be watched like this.
    if (!isRouted) await until("a connected window", () => app.inStepAt !== null);
    await app.profile("All projects");
  };
  /** From the next start on. */
  app.setStuckWait = (ms) =>
    app.page.addInitScript(([key, wait]) => localStorage.setItem(key, wait), [STUCK_WAIT, ms]);
  /** The window is gone, as after quitting the app. */
  app.leave = async () => {
    if (app.page.url() !== "about:blank") left = app.page.url();
    await app.page.goto("about:blank");
  };
  /** Back to the page that was open. With a thread on it, the window tells the server that it was read. */
  app.comeBack = async () => {
    app.reads = new Map();
    app.inStepAt = null;
    await app.page.goto(left);
    await app.profiles().waitFor({ timeout: 60_000 });
    await app.list().locator("[data-thread-item]").first().waitFor();
  };
  app.reload = async () => {
    await app.leave();
    await app.comeBack();
  };
  app.close = async () => {
    await app.page?.evaluate((key) => localStorage.removeItem(key), STUCK_WAIT).catch(() => {});
    if (isDesktop) await browser?.close();
    else await app.page?.close();
    app.page = undefined;
  };
  app.quit = async () => {
    if (isDesktop) {
      // A route is gone with its script, but its socket stays and is silent.
      app.page = await attach();
      left = address;
      await app.page.goto("about:blank");
      await app.comeBack();
      await app.profile("All projects");
    }
    await browser?.close();
    database.close();
  };
  /** Loads a page of the app, such as "/settings/general". */
  app.visit = async (page) => {
    await app.page.goto(isDesktop ? `${address}#${page}` : new URL(page, address).href);
  };
  /** Switches thread groups on or off. They are off at first, but the user has them on. */
  app.setGroups = async (isOn) => {
    const file = path.join(data, "userdata/settings.json");
    const isSet = () =>
      (JSON.parse(fs.readFileSync(file, "utf8")).threadGroupsEnabled === true) === isOn;
    if (isSet()) return;
    await app.visit("/settings/labs");
    const setting = app.page.getByRole("switch", { name: "Thread groups" });
    // Until the window has the settings, it shows all of them as they come with the app.
    await until("the setting", async () => {
      return (await setting.getAttribute("aria-checked")) === String(!isOn);
    });
    await setting.click();
    await until("the new setting", isSet);
    await app.visit("/");
  };

  app.profiles = () => app.page.getByRole("group", { name: "Profiles" });
  app.list = () => app.page.locator('[data-sidebar="content"]');
  app.profile = async (name) => {
    const button = app.profiles().getByRole("button", { name: new RegExp(`^${name}`) });
    await button.click();
    await until(`the profile ${name}`, async () => {
      return (await button.getAttribute("aria-pressed")) === "true";
    });
  };
  /** A thread's row in the sidebar. A parent's row has its children in it. */
  app.row = (title) =>
    app
      .list()
      .locator("[data-thread-item]", { has: app.page.getByText(title + run, { exact: true }) })
      .first();
  app.label = async (title) =>
    (await app.row(title).count())
      ? (await app.row(title).textContent()).replace(/\s+/g, " ")
      : null;
  app.isOpen = async (title) => (await app.page.title()).includes(title + run);
  /** Opens a thread by its title. A row that has just moved ignores clicks for half a second. */
  app.select = async (title) => {
    const name = app
      .list()
      .getByText(title + run, { exact: true })
      .first();
    await name.waitFor({ state: "attached" });
    for (let tries = 0; tries < 12 && !(await app.isOpen(title)); tries += 1) {
      await name.scrollIntoViewIfNeeded();
      await sleep(100);
      await name.click();
      await becomes(() => app.isOpen(title), 400);
    }
    if (!(await app.isOpen(title))) throw new Error(`"${title}" did not open`);
  };
  /** The command palette's field. The page can have a hidden one, too: that of a model picker made in advance. */
  app.paletteInput = () => app.page.locator("[role=dialog] input:visible").first();
  /** Acts on the open thread through the command palette. */
  app.palette = async (query, ...options) => {
    const input = app.paletteInput();
    await app.page.keyboard.press("ControlOrMeta+k");
    await input.waitFor();
    await input.fill(query);
    for (const option of options)
      await app.page.getByRole("option", { name: option }).first().click();
    await input.waitFor({ state: "detached" });
  };
  /** Puts a thread to sleep until another one is settled, which has to be among the twelve latest. */
  app.snoozeUntil = async (title, blocker) => {
    await app.select(title);
    await app.page.keyboard.press("ControlOrMeta+k");
    const input = app.paletteInput();
    await input.fill("snooze until");
    const choice = app.page.getByRole("option", { name: /Until thread settles/ }).first();
    await choice.click();
    await choice.waitFor({ state: "detached" });
    await app.page
      .getByRole("option", { name: blocker + run })
      .first()
      .click();
    await input.waitFor({ state: "detached" });
  };
  /** As the app sees it. A Mac has other keys. */
  app.isMac = () => app.page.evaluate(() => navigator.platform.startsWith("Mac"));
  app.showNeedsMe = async () => {
    await app.page.keyboard.press("ControlOrMeta+Alt+j");
    await app.page.getByRole("group", { name: "What to show" }).waitFor();
  };
  /** Goes to a thread's card on the page "Needs me". */
  app.goToCard = async (title) => {
    const card = app.page.locator("section[aria-busy]");
    await card.waitFor();
    for (let n = 0; n < 60 && (await card.getAttribute("aria-label")) !== title + run; n += 1) {
      await app.page.keyboard.press("j");
      await sleep(80);
    }
    if ((await card.getAttribute("aria-label")) !== title + run)
      throw new Error(`no card for "${title}"`);
    // Keys that act are held back for half a second on a new card.
    await sleep(650);
  };
  app.undo = () => app.page.getByRole("button", { name: /undo$/i }).first().click();
  app.showSleeping = async () => {
    const shelf = app.page.getByTestId("sidebar-snoozed-shelf-toggle");
    await shelf.waitFor();
    if ((await shelf.getAttribute("aria-expanded")) === "false") await shelf.click();
  };
  return app;
}

/** Sees every message between the window and the server. Install it with `app.open(relay.install)`. */
function createRelay() {
  const open = new Set();
  let window;
  let state = "up";
  let isInStep = false;
  let cutAfter = null;
  const cut = async () => {
    state = "down";
    isInStep = false;
    for (const { socket, server } of open) {
      await server.close().catch(() => {});
      await socket.close().catch(() => {});
    }
    open.clear();
  };
  return {
    install: (page) => {
      window = page;
      return page.routeWebSocket(/\/ws(\?|$)/, (socket) => {
        if (state === "down") return void socket.close();
        // Nothing answers, as after a computer slept.
        if (state === "silent") return void open.add({ socket, server: { close: async () => {} } });
        const server = socket.connectToServer();
        const pair = { socket, server };
        open.add(pair);
        socket.onMessage((message) => {
          if (state !== "up") return;
          server.send(message);
          if (cutAfter?.test(String(message))) {
            cutAfter = null;
            state = "silent";
            setTimeout(cut, 400);
          }
        });
        server.onMessage((message) => {
          if (state !== "up") return;
          socket.send(message);
          if (String(message).includes('"kind":"synchronized"')) isInStep = true;
        });
        socket.onClose(() => (open.delete(pair), server.close()));
        server.onClose(() => (open.delete(pair), socket.close()));
      });
    },
    cut,
    /** From now on nothing gets through, and nobody notices. */
    silence: () => (state = "silent"),
    /** Cuts the connection once the server has such a message. Its answer doesn't get through. */
    cutAfter: (pattern) => (cutAfter = pattern),
    isUp: () => state === "up",
    /** The network is back. Without these events the window would wait longer after each failure. */
    restore: async () => {
      if (state === "up") return;
      if (state === "silent") await cut();
      state = "up";
      await until("a window that is in step again", async () => {
        await window.evaluate(() => {
          dispatchEvent(new Event("offline"));
          dispatchEvent(new Event("online"));
        });
        return becomes(() => isInStep, 2000);
      });
    },
  };
}

module.exports = { createApp, createRelay, STAND_INS };
