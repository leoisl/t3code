// The sidebar's profiles: their lists, their keys and their colors.
exports.before = ({ run, start }) =>
  Promise.all([
    start("Work task", "tree_work"),
    start("Personal task", "tree_personal"),
    start("Lender", "tree_work", `launch Loan${run} [personal]`),
  ]);

exports.run = async (app, [, , lender]) => {
  const { becomes, page, report } = app;
  const lists = async () =>
    [await app.label("Work task"), await app.label("Personal task")].map(Boolean).join();
  const shows = (expected) => becomes(async () => (await lists()) === expected, 4000);
  const inAll = await shows("true,true");
  await app.profile("Work");
  const inWork = await shows("true,false");
  await app.profile("Personal");
  report("profiles list their own threads", inAll && inWork && (await shows("false,true")));

  const surface = () =>
    page
      .locator('[data-app-sidebar] [data-sidebar="sidebar"]')
      .evaluate((element) => getComputedStyle(element).backgroundColor);
  const seen = [];
  const modifier = (await app.isMac()) ? "Control" : "Alt";
  for (const [digit, expected] of ["true,true", "true,false", "false,true"].entries()) {
    await page.keyboard.press(`${modifier}+${digit + 1}`);
    if (await shows(expected)) seen.push(await surface());
  }
  report(
    "the keys switch the profile, and each has its color",
    new Set(seen).size === 3,
    seen.join(),
  );

  // Its only child runs on an account of the other profile.
  await app.until("a sleeping parent", () => app.sleepsForChildren(lender));
  const row = app.row("Lender").locator("[data-sidebar-row]").first();
  const placeOf = async () =>
    (await row.count()) === 0
      ? "nowhere"
      : ((await row.getAttribute("data-sidebar-parent", { timeout: 1000 })) ?? "active");
  const isIn = (place) => becomes(async () => (await placeOf()) === place, 5000);
  await app.profile("All projects");
  const below = app.row("Lender").locator("ul [data-thread-item]");
  const isAbove = (await isIn("active")) && (await below.count()) === 1;
  await app.profile("Work");
  await app.showSleeping();
  report(
    "a sleeping parent is in Snoozed while the profile hides its child, otherwise above it",
    isAbove && (await isIn("shelf:snoozed")),
    `${isAbove}, ${await placeOf()}`,
  );
  await app.settle(app.children(lender).Loan);
  report(
    "once that child is settled, it is back and continues",
    (await isIn("active")) && (await becomes(() => app.told(lender).length === 1, 12_000)),
    `${await placeOf()}, ${app.told(lender).length} messages`,
  );
};
