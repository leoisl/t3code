// The sidebar's profiles: their lists, their keys and colors, and the account of a new thread.
exports.before = ({ start }) =>
  Promise.all([start("Work task", "claude_work"), start("Personal task", "claude_personal")]);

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
  for (const [digit, expected] of ["true,true", "true,false", "false,true"].entries()) {
    await page.keyboard.press(`Alt+${digit + 1}`);
    if (await shows(expected)) seen.push(await surface());
  }
  report(
    "the keys switch the profile, and each has its color",
    new Set(seen).size === 3,
    seen.join(),
  );

  const account = async () =>
    (await page.locator("[data-chat-provider-model-picker]").last().innerText()).trim();
  const newThread = async () => {
    await page.keyboard.press("Control+Shift+o");
    await page
      .getByRole("option", { name: /storefront/ })
      .first()
      .click();
  };
  await newThread();
  report(
    "a new thread uses the profile's account",
    await becomes(async () => /^P[CT]/.test(await account()), 5000),
    await account(),
  );
  await app.profile("Work");
  report(
    "an empty new thread changes its account with the profile",
    await becomes(async () => !/^P[CT]/.test(await account()), 5000),
    await account(),
  );
};
