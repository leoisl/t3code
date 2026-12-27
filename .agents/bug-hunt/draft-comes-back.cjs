const L = require("./lib.cjs");
(async () => {
  const { pages } = await L.connect();
  const page = pages[0],
    u = L.ui(page);
  await u.home();
  await u.pick("All");
  await u.pick("Work");
  await u.newThread();
  console.log("1. new thread in Work:", u.where(), "|", await u.account());
  await u.needsMe();
  await u.pick("Personal");
  await page.keyboard.press("Escape");
  await u.pause(1800);
  console.log("2. back on", u.where(), "| profile:", await u.profile(), "|", await u.account());
  await page.screenshot({ path: L.T + "/p1.png" });
  await u.type("A private question");
  await page.keyboard.press("Enter");
  await u.pause(4000);
  console.log("3. sent:", u.newest());
  process.exit(0);
})().catch((e) => {
  console.error(e);
  process.exit(1);
});
