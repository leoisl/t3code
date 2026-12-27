const L = require("./lib.cjs");
(async () => {
  const { pages } = await L.connect();
  const page = pages[0];
  const u = L.ui(page);
  await page.setViewportSize({ width: 1400, height: 1000 });
  await page.evaluate(() => localStorage.setItem("t3code:stuck-children-wait:v1", "600000"));
  const tag = process.argv[2];
  L.thread(`Chief ${tag}`, "tree_work", "tree", `launch Asks${tag} [ask]`);
  await L.until("asleep", 20000, () => L.byTitle(`Chief ${tag}`)?.snoozedUntil);
  await L.sleep(1500);
  L.likeClaude(L.byTitle(`Asks${tag}`).id, L.CLAUDE);
  await u.home();
  await u.pick("All");
  // Typed in the child's own chat, as its answer.
  await page.locator(`[aria-label^="Asks${tag},"]`).first().click();
  await u.pause(2000);
  await u.type("Green, and keep the old border");
  await u.pause(800);
  const own = () => page.locator('[contenteditable="true"]').last().innerText();
  console.log("1. child's own chat:", JSON.stringify(await own()));
  await page.locator(`[aria-label^="Chief ${tag},"]`).first().click();
  await u.pause(2000);
  await page.screenshot({ path: L.T + "/n8a.png" });
  const inputs = () =>
    page.locator("main input, main textarea").evaluateAll((l) => l.map((e) => e.value));
  console.log("2. strip of the parent:", JSON.stringify(await inputs()));
  const red = page.locator("main").getByRole("button", { name: /Red/ }).first();
  if (await red.count()) await red.click();
  else {
    await page
      .locator("main button")
      .filter({ hasText: `Asks${tag}` })
      .first()
      .click();
    await u.pause(800);
    await page.screenshot({ path: L.T + "/n8b.png" });
    await page
      .locator("main")
      .getByRole("button", { name: /Red/ })
      .first()
      .click({ timeout: 4000 });
  }
  await u.pause(1000);
  await page.screenshot({ path: L.T + "/n8c.png" });
  await page.locator(`[aria-label^="Asks${tag},"]`).first().click();
  await u.pause(2000);
  console.log(
    "3. child's own chat after picking an option in the strip:",
    JSON.stringify(await own()),
  );
  await page.screenshot({ path: L.T + "/n8d.png" });
  process.exit(0);
})().catch((e) => {
  console.error(String(e).slice(0, 700));
  process.exit(1);
});
