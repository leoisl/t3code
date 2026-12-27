// A new thread runs on an account of the profile. Counted by the account of the run, not by what the button says.
exports.run = async (app) => {
  const { becomes, page, report } = app;
  const picker = page.locator("[data-chat-provider-model-picker]").last();
  const text = page.getByTestId("composer-editor").last();
  const name = () => picker.innerText().then((label) => label.trim().replace(/\s+/g, " "));
  const newThread = async () => {
    const before = page.url();
    await page.keyboard.press("Control+Shift+o");
    await page
      .getByRole("option", { name: /storefront/ })
      .first()
      .click();
    // The same empty thread can come back, so its address may stay.
    await becomes(() => page.url() !== before, 800);
    await text.waitFor();
  };
  const isPersonal = () => becomes(async () => /^P[CT]/.test(await name()), 4000);
  /** Sends a message, of which `typed` is there already, and tells which accounts ran it. */
  const send = async (words, typed = "") => {
    const message = typed + words + app.run;
    await text.click();
    await page.keyboard.press("Control+End");
    await page.keyboard.type(words + app.run);
    await page.keyboard.press("Enter");
    await becomes(() => app.runsOf(message).length > 0, 8000);
    // A second model starts a second thread a moment later.
    await app.sleep(700);
    return app
      .runsOf(message)
      .map(({ account, project }) => `${project} on ${account}`)
      .join();
  };
  const isRight = (runs, project = "storefront") =>
    runs !== "" &&
    runs.split(",").every((run) => run.startsWith(`${project} on `) && run.endsWith("_personal"));
  const pick = async (index, options) => {
    const before = await name();
    await picker.click();
    const accounts = page.getByRole("toolbar", { name: "Providers" });
    await accounts.getByRole("button", { name: /^Claude/ }).click();
    await page
      .getByRole("option", { name: /, Claude/ })
      .nth(index)
      .click(options);
    if (options) await page.keyboard.press("Escape");
    await app.until("the picked model", async () => (await name()) !== before, 4000);
  };

  await app.profile("Work");
  await newThread();
  await app.showNeedsMe();
  await app.profile("Personal");
  await page.keyboard.press("Escape");
  await text.waitFor();
  await isPersonal();
  const back = await send("back from Needs me");
  report("an empty thread moves along when you come back to it in Personal", isRight(back), back);

  await app.profile("Work");
  await newThread();
  await pick(2);
  await app.profile("Personal");
  await newThread();
  await isPersonal();
  const picked = await send("after a pick by hand");
  report("a model picked by hand in Work does not follow into Personal", isRight(picked), picked);

  await app.profile("Work");
  await newThread();
  await pick(1, { modifiers: ["Shift"] });
  await app.profile("Personal");
  await newThread();
  await isPersonal();
  const second = await send("after a second model");
  report("nor does a second model", isRight(second), second);

  await app.profile("Personal");
  await newThread();
  await isPersonal();
  await text.click();
  await page.keyboard.type("typed, ");
  await app.profile("All projects");
  await page.getByRole("combobox", { name: "storefront" }).click();
  await page
    .getByRole("option", { name: /recipes/ })
    .first()
    .click();
  await becomes(() => page.getByRole("combobox", { name: "recipes" }).count(), 3000);
  const moved = await send("then moved", "typed, ");
  report(
    "a typed text keeps its account in another project",
    isRight(moved, "recipes"),
    moved || "nothing was sent",
  );
};
