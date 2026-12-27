const L = require("./lib.cjs");
const open = require("./side-by-side.cjs");
(async () => {
  const { pages, context } = await L.connect();
  const page = pages[0];
  await page.setViewportSize({ width: 1800, height: 1000 });
  const tag = process.argv[2],
    side = process.argv[3];
  const ask = L.thread(`Asker ${tag}`, "tree_work", "tree", "ask");
  await L.sleep(2000);
  L.likeClaude(ask, L.CLAUDE);
  const u =
    side === "right"
      ? await open(page, "Left one", `Asker ${tag}`)
      : await open(page, `Asker ${tag}`, "Right one");
  const spy = await L.spy(page, context);
  await u.pause(1000);
  const boxes = () => page.locator('[contenteditable="true"]').allInnerTexts();
  if (side === "right") {
    await page.screenshot({ path: L.T + "/b3a.png" });
    await page.locator('[data-side-chat-pane] [contenteditable="true"]').click();
    await u.pause(300);
    await page.keyboard.press("1");
    await u.pause(600);
    console.log("pressed 1 on the right; boxes:", JSON.stringify(await boxes()));
    await page.screenshot({ path: L.T + "/b3b.png" });
    await page.keyboard.press("Enter");
    await u.pause(1000);
    console.log(
      "then Enter; boxes:",
      JSON.stringify(await boxes()),
      "question:",
      (await page.locator("[data-side-chat-pane]").innerText()).match(/\d\/\d/)?.[0],
    );
    for (const f of spy.grep(/respond/)) console.log("SENT", f.match(/"answers":\{[^}]*\}/)?.[0]);
  } else {
    // The left thread asks; the user types "1. fix it" with the focus on the right thread's messages.
    await page
      .locator("[data-side-chat-pane]")
      .getByText("Paragraph four.", { exact: true })
      .last()
      .click();
    await u.pause(300);
    await page.keyboard.type("1. fix it", { delay: 50 });
    await u.pause(700);
    console.log("typed '1. fix it' on the right's messages; boxes:", JSON.stringify(await boxes()));
    console.log(
      "question on the left:",
      (await page.locator("body").innerText()).match(/\d\/2/)?.[0],
    );
  }
  process.exit(0);
})().catch((e) => {
  console.error(String(e).slice(0, 700));
  process.exit(1);
});
