// A new thread runs on an account of the profile. Counted by the account of the run, not by what the button says.
exports.run = async (app) => {
  const { becomes, page, report } = app;
  const picker = page.locator("[data-chat-provider-model-picker]").last();
  const text = page.getByTestId("composer-editor").last();
  const name = () => picker.innerText().then((label) => label.trim().replace(/\s+/g, " "));
  const newThread = async () => {
    const before = page.url();
    await page.keyboard.press("ControlOrMeta+Shift+o");
    await page
      .getByRole("option", { name: /storefront/ })
      .first()
      .click();
    // The palette gives the focus back to the message box when it is gone, which closes an open picker.
    await page.locator("[role=dialog] input").first().waitFor({ state: "detached" });
    // The same empty thread can come back, so its address may stay.
    await becomes(() => page.url() !== before, 800);
    await text.waitFor();
  };
  const isPersonal = () => becomes(async () => /^P[CT]/.test(await name()), 4000);
  /** Which accounts ran a message, and in which project. */
  const runs = (message) =>
    app
      .runsOf(message + app.run)
      .map(({ account, project }) => `${project} on ${account}`)
      .join();
  /** Sends a message, of which `typed` is there already. */
  const send = async (words, typed = "") => {
    await text.click();
    await page.keyboard.press((await app.isMac()) ? "Meta+ArrowDown" : "Control+End");
    await page.keyboard.type(words + app.run);
    await page.keyboard.press("Enter");
    return (await becomes(() => runs(typed + words), 8000)) ?? "";
  };
  const isRight = (found, project = "storefront") =>
    found !== "" &&
    found.split(",").every((run) => run.startsWith(`${project} on `) && run.endsWith("_personal"));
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
  await send("after a second model");
  // The second model would start a second thread a moment later.
  await app.sleep(1000);
  const second = runs("after a second model");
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
