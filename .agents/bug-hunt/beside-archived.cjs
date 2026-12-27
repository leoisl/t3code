const L = require("./lib.cjs");
const open = require("./side-by-side.cjs");
(async () => {
  const { pages } = await L.connect();
  const page = pages[0];
  await page.setViewportSize({ width: 1800, height: 1000 });
  L.thread("Archive me", "tree_work", "tree", "go");
  await L.sleep(2500);
  const u = await open(page, "Left one", "Archive me");
  const marker = () => page.evaluate(() => document.documentElement.dataset.besideFocus);
  await page
    .locator("[data-side-chat-pane] [data-beside-header]")
    .getByText("Archive me")
    .last()
    .click({ button: "right" });
  await u.pause(700);
  console.log(await page.locator('[role="menuitem"]').allInnerTexts());
  await page.screenshot({ path: L.T + "/b6a.png" });
  await page
    .getByRole("menuitem", { name: /^Archive/ })
    .first()
    .click({ timeout: 4000 });
  await u.pause(1500);
  console.log(
    "archived; blue line:",
    await marker(),
    "| header:",
    await page.locator("[data-side-chat-pane] [data-beside-header]").count(),
  );
  await page.keyboard.press("Control+k");
  await u.pause(700);
  await page.keyboard.type("settle", { delay: 20 });
  await u.pause(700);
  await page.screenshot({ path: L.T + "/b6b.png" });
  console.log((await page.getByRole("option").allInnerTexts()).slice(0, 6));
  await page
    .getByRole("option", { name: /^Settle/ })
    .first()
    .click();
  await u.pause(1500);
  console.log(
    "Left one:",
    L.byTitle("Left one").settledOverride,
    "| Archive me:",
    L.byTitle("Archive me").archivedAt,
  );
  process.exit(0);
})().catch((e) => {
  console.error(String(e).slice(0, 700));
  process.exit(1);
});
