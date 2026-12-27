const L = require("./lib.cjs");
(async () => {
  const { pages } = await L.connect();
  const page = pages[0];
  const u = L.ui(page);
  await page.setViewportSize({ width: 1400, height: 1000 });
  L.thread("Blocker W5", "tree_work", "tree", "go");
  L.thread("Sleeper W5", "tree_work", "tree", "go");
  L.thread("Joiner W5", "tree_work", "tree", "go");
  await L.sleep(2500);
  await u.home();
  await u.pick("All");
  const row = (t) => page.locator(`[aria-label^="${t},"]`).first();
  const menu = async (t, ...names) => {
    await row(t).scrollIntoViewIfNeeded();
    await u.pause(400);
    await row(t).click({ button: "right" });
    await u.pause(500);
    for (const n of names) {
      await page.getByRole("menuitem", { name: n }).last().click();
      await u.pause(700);
    }
  };
  await menu("Sleeper W5", /^Organize|Add to group/).catch(() => {});
  console.log((await page.getByRole("menuitem").allInnerTexts()).slice(-8).join(" ; "));
  const add = page.getByRole("menuitem", { name: /Add to group/ });
  if (await add.count()) {
    await add.last().click();
    await u.pause(700);
  }
  const fresh = page.getByRole("menuitem", { name: /New group/ });
  if (await fresh.count()) {
    await fresh.last().click();
    await u.pause(700);
  }
  const dialog = page.getByRole("dialog").last();
  console.log(
    "dialog:",
    (await dialog.innerText().catch(() => "none")).replace(/\s+/g, " ").slice(0, 150),
  );
  await dialog.getByRole("textbox").or(dialog.getByRole("combobox")).first().fill("Gang W5");
  await u.pause(400);
  await dialog
    .getByRole("button", { name: /Create/ })
    .or(page.getByRole("option", { name: /Create/ }))
    .last()
    .click();
  await u.pause(1200);
  console.log("Sleeper group:", L.byTitle("Sleeper W5").group?.name);
  await menu("Sleeper W5", "Snooze", /Until thread settles/, /Blocker W5/);
  await u.pause(1000);
  console.log("Sleeper until", L.byTitle("Sleeper W5").snoozedUntil);
  await menu("Joiner W5", /^Organize/);
  const add2 = page.getByRole("menuitem", { name: /Add to group/ });
  if (await add2.count()) {
    await add2.last().click();
    await u.pause(800);
  }
  await page
    .getByRole("menuitem", { name: /Gang W5/ })
    .or(page.getByRole("option", { name: /Gang W5/ }))
    .or(page.getByRole("dialog").getByText("Gang W5"))
    .first()
    .click({ timeout: 5000 });
  await u.pause(2000);
  console.log(
    "Joiner group",
    L.byTitle("Joiner W5").group?.name,
    "until",
    L.byTitle("Joiner W5").snoozedUntil,
  );
  L.t3("thread", "settle", "--base-dir", L.data, L.byTitle("Blocker W5").id);
  await u.pause(12000);
  for (const t of ["Blocker W5", "Sleeper W5", "Joiner W5"])
    console.log(
      t,
      L.byTitle(t).settledOverride ?? "open",
      "until",
      L.byTitle(t).snoozedUntil ?? "-",
    );
  await page.screenshot({ path: L.T + "/w5.png" });
  process.exit(0);
})().catch(async (e) => {
  console.error(String(e).slice(0, 500));
  const { pages } = await L.connect();
  await pages[0].screenshot({ path: L.T + "/w5.png" });
  process.exit(1);
});
