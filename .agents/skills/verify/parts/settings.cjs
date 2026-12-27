// The three switches in Settings → General. One of them is also tried: off, a manager hears nothing.
exports.stuckWait = 1500;

exports.run = async (app) => {
  const { page, report, start, stays, told } = app;
  const names = [
    "Alerts follow the sidebar profile",
    "Quiet child threads",
    "Tell a parent about stuck child threads",
  ];
  const toggle = (name) => page.getByRole("switch", { name });
  const states = async () => {
    const all = [];
    for (const name of names) all.push(await toggle(name).getAttribute("aria-checked"));
    return all.join();
  };
  await app.visit("/settings/general");
  await toggle(names[0]).waitFor();
  const before = await states();
  for (const name of names) await toggle(name).click();
  await page.reload();
  await toggle(names[0]).waitFor();
  const after = await states();
  report(
    "the three switches are on at first and stay off after a reload",
    before === "true,true,true" && after === "false,false,false",
    `${before}, then ${after}`,
  );
  await app.visit("/");
  const manager = await start(
    "Not told",
    "tree_work",
    `launch Bad${app.run} [fail], Idle${app.run}`,
  );
  await app.until("a sleeping manager", () => app.sleepsForChildren(manager));
  report(
    "switched off, a manager is not told about a stuck child",
    await stays(() => told(manager).length === 0, exports.stuckWait + 2000),
  );
  await app.visit("/settings/general");
  for (const name of names) await toggle(name).click();
  report(
    "and they can be switched on again",
    (await states()) === "true,true,true",
    await states(),
  );
  await app.visit("/");
};
