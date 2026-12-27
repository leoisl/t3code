const { desktop } = require("./desktop.cjs");
const fs = require("node:fs");
const L = require("./lib.cjs");
const index = `${L.T}/pulled/dist/index.html`;
(async () => {
  const { page } = await desktop();
  const pause = (ms) => page.waitForTimeout(ms);
  await page
    .getByRole("button", { name: /^Needs me/ })
    .first()
    .click();
  await pause(2500);
  const card = () =>
    page.evaluate(() =>
      [...document.querySelectorAll("section[aria-label]")]
        .map((s) => s.getAttribute("aria-label"))
        .at(-1),
    );
  for (
    let i = 0;
    i < 80 && !(await page.locator('section textarea[aria-label="Reply"]').count());
    i++
  ) {
    await page.keyboard.press("j");
    await pause(250);
  }
  console.log("card:", await card());
  await page.keyboard.press("r");
  await page.keyboard.type("Two minutes of typing", { delay: 15 });
  await pause(1200);
  const box = () =>
    page
      .locator("section textarea")
      .last()
      .inputValue()
      .catch(() => null);
  console.log("typed:", await box());
  await page.evaluate(() => {
    window.__same = true;
  });
  fs.writeFileSync(index, fs.readFileSync(index, "utf8") + "\n<!-- pulled -->\n");
  await pause(6000);
  console.log(
    "window reloaded by itself:",
    !(await page.evaluate(() => window.__same === true)),
    "|",
    page.url(),
  );
  for (
    let i = 0;
    i < 80 && !(await page.locator('section textarea[aria-label="Reply"]').count());
    i++
  ) {
    await page.keyboard.press("j");
    await pause(250);
  }
  console.log("card:", await card(), "| box:", JSON.stringify(await box()));
  await page.screenshot({ path: L.T + "/pull.png" });
  process.exit(0);
})().catch((e) => {
  console.error(String(e).slice(0, 600));
  process.exit(1);
});
