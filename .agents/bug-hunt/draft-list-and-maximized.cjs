const L = require("./lib.cjs");
const open = require("./side-by-side.cjs");
(async () => {
  const { pages } = await L.connect();
  const page = pages[0];
  const u = L.ui(page);
  await page.setViewportSize({ width: 1800, height: 1000 });
  // B8a: right panel maximized, click a message, type.
  await open(page, "Left one", "Right one");
  const right = page.locator('[data-side-chat-pane] [contenteditable="true"]');
  await right.click();
  await page.keyboard.press("Control+a");
  await page.keyboard.press("Delete");
  await page
    .getByRole("button", { name: /^Maximize panel/ })
    .last()
    .click();
  await u.pause(1000);
  await page
    .locator("[data-side-chat-pane]")
    .getByText("Paragraph four.", { exact: true })
    .last()
    .click();
  await u.pause(400);
  await page.keyboard.type("typed while maximized", { delay: 25 });
  await u.pause(600);
  console.log(
    "B8a maximized, typed after a click on a message:",
    JSON.stringify(await right.innerText()),
  );
  await page.screenshot({ path: L.T + "/b8.png" });
  await page
    .getByRole("button", { name: /Restore panel|Minimize|Exit|Maximize panel/ })
    .last()
    .click()
    .catch(() => {});
  await u.pause(800);
  await page
    .locator("[data-side-chat-pane]")
    .getByText("Paragraph four.", { exact: true })
    .last()
    .click();
  await u.pause(400);
  await page.keyboard.type("typed beside", { delay: 25 });
  await u.pause(600);
  console.log("    the same side by side:", JSON.stringify(await right.innerText()));
  // P5: a draft with text in Work, then another account picked for it.
  await u.home();
  await u.pick("All");
  await u.pick("Work");
  await u.newThread();
  await u.type("Draft P5");
  await u.pause(900);
  await u.needsMe();
  await page.keyboard.press("Escape");
  await u.pause(1500);
  const rows = () =>
    page
      .locator('[data-sidebar="content"]')
      .innerText()
      .then((t) => /Draft P5/.test(t));
  console.log(
    "P5 draft open",
    u.where().slice(0, 20),
    await u.account(),
    "listed in Work:",
    await rows(),
  );
  await page.locator("[data-chat-provider-model-picker]").last().click();
  await u.pause(700);
  await page
    .getByRole("tab", { name: /Personal Claude/ })
    .or(page.locator('[aria-label*="Personal Claude"]'))
    .first()
    .click({ timeout: 4000 });
  await u.pause(600);
  await page.getByRole("option").first().click();
  await u.pause(1000);
  await page.keyboard.press("Escape");
  await u.pause(500);
  console.log(
    "   account now:",
    await u.account(),
    "| profile",
    await u.profile(),
    "| listed:",
    await rows(),
  );
  await u.pick("Personal");
  console.log("   Personal: draft open", u.where().slice(0, 20), "| listed:", await rows());
  await u.pick("Work");
  console.log("   Work: listed:", await rows());
  process.exit(0);
})().catch((e) => {
  console.error(String(e).slice(0, 700));
  process.exit(1);
});
