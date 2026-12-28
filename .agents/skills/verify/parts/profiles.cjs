// The sidebar's profiles: their lists, their keys and their colors.
exports.before = ({ start }) =>
  Promise.all([start("Work task", "tree_work"), start("Personal task", "tree_personal")]);

exports.run = async (app) => {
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
  const modifier = process.platform === "darwin" ? "Control" : "Alt";
  for (const [digit, expected] of ["true,true", "true,false", "false,true"].entries()) {
    await page.keyboard.press(`${modifier}+${digit + 1}`);
    if (await shows(expected)) seen.push(await surface());
  }
  report(
    "the keys switch the profile, and each has its color",
    new Set(seen).size === 3,
    seen.join(),
  );
};
