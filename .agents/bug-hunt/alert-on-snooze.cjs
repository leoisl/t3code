const L = require("./lib.cjs");
(async () => {
  const { pages } = await L.connect();
  const page = pages[0];
  const u = L.ui(page);
  const tag = process.argv[2],
    snooze = process.argv[3] !== "no";
  await page.evaluate(() => {
    localStorage.setItem("t3code:stuck-children-wait:v1", "60000");
    const k = "t3code:client-settings:v1";
    const s = JSON.parse(localStorage.getItem(k));
    s.inAppNotificationsEnabled = true;
    s.notificationsOnlyWhenNeeded = false;
    localStorage.setItem(k, JSON.stringify(s));
  });
  await u.home();
  await u.pick("All");
  await page.evaluate(() => {
    window.__toasts = [];
    const seen = new Set();
    new MutationObserver(() => {
      for (const e of document.querySelectorAll(
        '[data-slot="toast"], [role="dialog"][data-type], li[data-sonner-toast], [data-slot*="toast"]',
      )) {
        const t = e.innerText.replace(/\s+/g, " ").trim();
        if (t && !seen.has(t)) {
          seen.add(t);
          window.__toasts.push([Math.round(performance.now() / 100) / 10, t.slice(0, 90)]);
        }
      }
    }).observe(document.body, { childList: true, subtree: true, characterData: true });
  });
  L.thread(`Boss ${tag}`, "tree_work", "tree", `launch Kid${tag} [wait 6]`);
  await L.until("asleep", 20000, () => L.byTitle(`Boss ${tag}`)?.snoozedUntil);
  // Its next turn fails.
  await L.sleep(7000);
  L.t3("thread", "send", "--base-dir", L.data, L.byTitle(`Kid${tag}`).id, "fail");
  await u.pause(5000);
  const now = () => page.evaluate(() => Math.round(performance.now() / 100) / 10);
  console.log(
    "failed; at",
    await now(),
    "s, notices so far:",
    JSON.stringify(await page.evaluate(() => window.__toasts)),
  );
  if (snooze) {
    const row = page.locator(`[aria-label^="Kid${tag},"]`).first();
    console.log("row:", await row.getAttribute("aria-label"));
    await row.click({ button: "right" });
    await u.pause(500);
    await page.getByRole("menuitem", { name: "Snooze" }).first().click();
    await u.pause(600);
    await page
      .getByRole("menuitem", { name: /Tomorrow/ })
      .first()
      .click();
    console.log("snoozed at", await now());
  }
  await u.pause(5000);
  console.log("notices after:", JSON.stringify(await page.evaluate(() => window.__toasts)));
  await page.screenshot({ path: L.T + "/w4.png" });
  process.exit(0);
})().catch((e) => {
  console.error(String(e).slice(0, 700));
  process.exit(1);
});
