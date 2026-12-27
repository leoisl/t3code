const { chromium } = require("playwright");
module.exports.desktop = async () => {
  const browser = await chromium.connectOverCDP("http://127.0.0.1:9333");
  const pages = browser.contexts().flatMap((c) => c.pages());
  return {
    browser,
    page: pages.find((p) => p.url().startsWith("t3code://app")) ?? pages[0],
    pages,
  };
};
if (require.main === module)
  (async () => {
    const { page, pages } = await module.exports.desktop();
    console.log(pages.map((p) => p.url()));
    await page.waitForTimeout(3000);
    console.log((await page.locator("body").innerText()).slice(0, 400).replace(/\s+/g, " "));
    await page.screenshot({ path: "dt.png" });
    process.exit(0);
  })().catch((e) => {
    console.error(e);
    process.exit(1);
  });
