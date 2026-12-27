const L = require("./lib.cjs");
const open = require("./side-by-side.cjs");
(async () => {
  const { pages, context } = await L.connect();
  const page = pages[0];
  await page.setViewportSize({ width: 1800, height: 1000 });
  await context.grantPermissions(["clipboard-read", "clipboard-write"]).catch(() => {});
  let u = await open(page, "Left one", "Scale the bread recipe");
  const right = page.locator('[data-side-chat-pane] [contenteditable="true"]'),
    left = page.locator('[contenteditable="true"]').first();
  const marker = () => page.evaluate(() => document.documentElement.dataset.besideFocus);
  // B5: copy link from the left
  await left.click();
  await u.pause(300);
  await page.keyboard.press("Control+Shift+c");
  await u.pause(900);
  console.log(
    "B5 focus",
    await marker(),
    "| copied:",
    decodeURIComponent(
      await page.evaluate(() => navigator.clipboard.readText()).catch((e) => String(e)),
    ).slice(0, 200),
  );
  console.log(
    "   left is",
    L.byTitle("Left one").id,
    "right is",
    L.byTitle("Scale the bread recipe").id,
  );
  // B4: new thread from the right
  await right.click();
  await u.pause(300);
  console.log("B4 focus", await marker());
  await page.keyboard.press("Control+Shift+n");
  await u.pause(2000);
  console.log(
    "   new thread:",
    u.where(),
    "|",
    (
      await page
        .locator("header")
        .last()
        .innerText()
        .catch(() => "")
    )
      .replace(/\s+/g, " ")
      .slice(0, 80),
    "|",
    await u.account(),
    "|",
    await page.title(),
  );
  await page.screenshot({ path: L.T + "/b4.png" });
  // B7: paste with a selection on the left and the focus on the right
  u = await open(page, "Left one", "Right one");
  await page.evaluate(() => navigator.clipboard.writeText("PASTED"));
  await page
    .locator("[data-side-chat-pane]")
    .getByRole("button", { name: /model|Tree/ })
    .last()
    .focus()
    .catch(() => {});
  await page.evaluate(() => {
    const p = [...document.querySelectorAll("main p, main li")].find(
      (e) => e.innerText.includes("Ordinary coding tasks") && !e.closest("[data-side-chat-pane]"),
    );
    const r = document.createRange();
    r.selectNodeContents(p);
    const s = getSelection();
    s.removeAllRanges();
    s.addRange(r);
  });
  await page.locator("[data-side-chat-pane] button").last().focus();
  await u.pause(300);
  console.log(
    "B7 focus",
    await marker(),
    await page.evaluate(
      () =>
        document.activeElement.tagName + !!document.activeElement.closest("[data-side-chat-pane]"),
    ),
    "| selected:",
    (await page.evaluate(() => String(getSelection()))).slice(0, 30),
  );
  await page.keyboard.press("Control+v");
  await u.pause(800);
  console.log(
    "   boxes:",
    JSON.stringify(await page.locator('[contenteditable="true"]').allInnerTexts()),
  );
  process.exit(0);
})().catch((e) => {
  console.error(String(e).slice(0, 700));
  process.exit(1);
});
