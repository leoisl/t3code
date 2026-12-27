const L = require("./lib.cjs");
(async () => {
  const { pages, context } = await L.connect();
  const page = pages[0];
  const tag = process.argv[2],
    gap = Number(process.argv[3]);
  const askId = L.thread(`Ask ${tag}`, "tree_work", "tree", "ask");
  await L.sleep(1500);
  L.likeClaude(askId, L.CLAUDE);
  console.log("card found:", await L.goToCard(page, `Ask ${tag}`));
  const spy = await L.spy(page, context);
  await page.waitForTimeout(1500);
  await page.keyboard.press("1");
  await page.waitForTimeout(gap);
  const seen = await page
    .locator(`section[aria-label="Ask ${tag}"]`)
    .innerText()
    .catch(() => "gone");
  await page.keyboard.press("Enter");
  await page.waitForTimeout(1500);
  console.log(
    "on screen when Enter was pressed:",
    seen.match(/Which [^?]+\?/)?.[0],
    seen.match(/\d\/\d/)?.[0],
  );
  for (const f of spy.grep(/user_input|runtime-request|answers/i))
    console.log("SENT", f.slice(0, 600));
  await page.screenshot({ path: L.T + "/n2.png" });
  process.exit(0);
})().catch((e) => {
  console.error(e);
  process.exit(1);
});
