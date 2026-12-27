// Helpers for the scripts here. README.md says how to run them.
const { spawnSync } = require("node:child_process");
const { DatabaseSync } = require("node:sqlite");
const { chromium } = require("playwright");
const path = require("node:path");
const T = path.resolve(process.env.HUNT_FOLDER);
const root = path.resolve(__dirname, "../..");
const data = process.env.HUNT_DATA ?? path.join(T, "home");
const command = process.env.HUNT_DATA
  ? [path.join(data, "bin/t3")]
  : ["node", "apps/server/src/bin.ts"];
function t3(...args) {
  const [file, ...first] = command;
  const r = spawnSync(file, [...first, ...args], { cwd: root, encoding: "utf8" });
  if (r.status !== 0) throw new Error(`t3 ${args.join(" ")}: ${r.stderr}${r.stdout}`);
  return r.stdout;
}
const db = () =>
  new DatabaseSync(path.join(data, "userdata/statev2.sqlite"), { readOnly: true, timeout: 5000 });
function sql(q, ...p) {
  const d = db();
  try {
    return d.prepare(q).all(...p);
  } finally {
    d.close();
  }
}
const thread = (title, account, model, prompt = "go", project = "storefront") =>
  t3(
    "thread",
    "start",
    "--base-dir",
    data,
    "--provider",
    account,
    "--model",
    model,
    "--title",
    title,
    path.join(T, "repos", project),
    prompt,
  )
    .trim()
    .split("\n")
    .pop();
const byTitle = (title) => {
  const r = sql(
    `SELECT thread_id, payload_json FROM orchestration_v2_projection_threads WHERE json_extract(payload_json,'$.title') = ? ORDER BY json_extract(payload_json,'$.createdAt') DESC LIMIT 1`,
    title,
  )[0];
  return r ? { id: r.thread_id, ...JSON.parse(r.payload_json) } : null;
};
const userMessages = (threadId) =>
  sql(`SELECT payload_json FROM orchestration_v2_projection_messages WHERE thread_id = ?`, threadId)
    .map((r) => JSON.parse(r.payload_json))
    .filter((m) => m.role === "user")
    .map((m) => ({ id: m.id ?? m.messageId, text: (m.text ?? "").slice(0, 500), at: m.createdAt }));
async function connect(port = 9444) {
  const browser = await chromium.connectOverCDP(`http://127.0.0.1:${port}`);
  const context = browser.contexts()[0];
  return { browser, context, pages: context.pages() };
}
module.exports = { T, data, t3, sql, thread, byTitle, userMessages, connect, root };
// The second machine and its project.
module.exports.B = process.env.HUNT_B;
module.exports.BP = process.env.HUNT_B_PROJECT;
module.exports.sqlB = (q, ...p) => {
  const d = new DatabaseSync(path.join(T, "home2/userdata/statev2.sqlite"), {
    readOnly: true,
    timeout: 5000,
  });
  try {
    return d.prepare(q).all(...p);
  } finally {
    d.close();
  }
};
module.exports.byTitleB = (title) => {
  const r = module.exports.sqlB(
    `SELECT thread_id, payload_json FROM orchestration_v2_projection_threads WHERE json_extract(payload_json,'$.title') = ?`,
    title,
  )[0];
  return r ? { id: r.thread_id, ...JSON.parse(r.payload_json) } : null;
};
module.exports.sleep = (ms) => new Promise((r) => setTimeout(r, ms));
module.exports.until = async (what, ms, f) => {
  const start = Date.now();
  while (Date.now() - start < ms) {
    const v = await f();
    if (v) {
      console.log(`  ${what}: after ${((Date.now() - start) / 1000).toFixed(1)} s`);
      return v;
    }
    await module.exports.sleep(400);
  }
  console.log(`  ${what}: NOT within ${ms / 1000} s`);
  return null;
};
module.exports.t3B = (...args) => {
  const r = spawnSync(
    "node",
    ["apps/server/src/bin.ts", ...args, "--base-dir", path.join(T, "home2")],
    { cwd: root, encoding: "utf8" },
  );
  if (r.status !== 0) throw new Error(r.stderr + r.stdout);
  return r.stdout;
};
// Gives the open question card of a thread the shape of Claude's: every question also takes a typed answer, none is "required".
module.exports.likeClaude = (threadId, questions) => {
  const d = new DatabaseSync(path.join(data, "userdata/statev2.sqlite"), { timeout: 5000 });
  const r = d
    .prepare(
      "SELECT turn_item_id, payload_json FROM orchestration_v2_projection_turn_items WHERE thread_id = ? AND type = 'user_input_request' AND status = 'waiting'",
    )
    .get(threadId);
  const p = JSON.parse(r.payload_json);
  p.questions = questions;
  d.prepare(
    "UPDATE orchestration_v2_projection_turn_items SET payload_json = ? WHERE turn_item_id = ?",
  ).run(JSON.stringify(p), r.turn_item_id);
  d.close();
};
module.exports.CLAUDE = [
  {
    id: "q1",
    header: "Color",
    question: "Which color should the button have?",
    options: [
      { label: "Red", description: "Red" },
      { label: "Blue", description: "Blue" },
    ],
    multiSelect: false,
  },
  {
    id: "q2",
    header: "Sizes",
    question: "Which sizes do we need?",
    options: [
      { label: "Small", description: "Small" },
      { label: "Medium", description: "Medium" },
      { label: "Large", description: "Large" },
    ],
    multiSelect: true,
  },
];
// Collects what the page sends to the server.
module.exports.spy = async (page, context) => {
  const cdp = await context.newCDPSession(page);
  await cdp.send("Network.enable");
  const sent = [];
  cdp.on("Network.webSocketFrameSent", ({ response }) => sent.push(response.payloadData));
  return { cdp, sent, grep: (re) => sent.filter((f) => re.test(f)) };
};
module.exports.goToCard = async (page, title) => {
  await page.goto(new URL("/needs-me", page.url()).href);
  await page.waitForTimeout(3000);
  for (let i = 0; i < 40; i++) {
    if (await page.locator(`section[aria-label="${title}"]`).count()) return true;
    await page.keyboard.press("j");
    await page.waitForTimeout(250);
  }
  return false;
};
module.exports.card = (page) =>
  page.evaluate(() =>
    [...document.querySelectorAll("section[aria-label]")]
      .map((s) => s.getAttribute("aria-label"))
      .filter((l) => !/Notif/.test(l))
      .join(" / "),
  );
module.exports.ui = (page) => {
  const profiles = page.getByRole("group", { name: "Profiles" });
  const pause = (ms) => page.waitForTimeout(ms);
  return {
    pause,
    pick: async (name) => {
      await profiles.getByRole("button", { name: new RegExp(`^${name}`) }).click();
      await pause(700);
    },
    profile: () =>
      profiles
        .locator('[aria-pressed="true"]')
        .getAttribute("aria-label")
        .catch(() => "?"),
    account: async () =>
      (
        await page
          .locator("[data-chat-provider-model-picker]")
          .last()
          .innerText()
          .catch(() => "none")
      )
        .trim()
        .replace(/\s+/g, " "),
    newThread: async (project = "storefront") => {
      await page.keyboard.press("Control+Shift+o");
      await pause(900);
      const option = page.getByRole("option", { name: new RegExp(project) }).first();
      if (await option.count()) await option.click();
      await pause(1500);
    },
    home: async () => {
      await page.goto(new URL("/", page.url()).href);
      await profiles.waitFor();
      await pause(2500);
    },
    needsMe: async () => {
      await page
        .getByRole("button", { name: /^Needs me/ })
        .first()
        .click();
      await pause(1500);
    },
    type: async (text) => {
      await page.locator('[contenteditable="true"]').last().click();
      await page.keyboard.type(text, { delay: 12 });
    },
    where: () => new URL(page.url()).pathname.slice(0, 80),
    newest: () => {
      const t = JSON.parse(
        L().sql(
          "SELECT payload_json FROM orchestration_v2_projection_threads ORDER BY json_extract(payload_json,'$.createdAt') DESC LIMIT 1",
        )[0].payload_json,
      );
      return `${t.title} -> ${t.providerInstanceId}`;
    },
  };
};
const L = () => module.exports;
