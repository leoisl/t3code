// Opens two threads side by side: left and right.
const L = require("./lib.cjs");
module.exports = async (page, left, right) => {
  const u = L.ui(page);
  await u.home();
  await u.pick("All");
  const row = (t) => page.locator("[data-thread-item]").filter({ hasText: t }).first();
  await row(left).scrollIntoViewIfNeeded();
  await u.pause(300);
  await row(left).click();
  await u.pause(1500);
  await row(right).scrollIntoViewIfNeeded();
  await u.pause(300);
  await row(right).click({ modifiers: ["Alt"] });
  await u.pause(2000);
  return u;
};
if (require.main === module)
  (async () => {
    const { pages } = await L.connect();
    const page = pages[0];
    await page.setViewportSize({ width: 1800, height: 1000 }).catch(() => {});
    await module.exports(page, process.argv[2], process.argv[3]);
    await page.screenshot({ path: L.T + "/b0.png" });
    console.log(page.url());
    process.exit(0);
  })().catch((e) => {
    console.error(e);
    process.exit(1);
  });
