// The section Working: a family is in it as a whole, and the threads of a group each by themselves. With thread groups
// on, where T3 Code itself never lists a grouped thread there.
exports.run = async (app) => {
  await app.setGroups(true);
  await runWithGroups(app).finally(() => app.setGroups(false));
};

async function runWithGroups(app) {
  const { becomes, page, report, run, start, stays } = app;
  const rowOf = (title) => app.row(title).locator("[data-sidebar-row]").first();
  /** What a row is below: "active", "group:active:<id>", "shelf:working" or "group:working:<id>". */
  const placeOf = async (title) =>
    (await rowOf(title).count()) === 0
      ? "nowhere"
      : ((await rowOf(title).getAttribute("data-sidebar-parent", { timeout: 1000 })) ?? "active");
  const isIn = async (title, section) =>
    new RegExp(`^(group:|shelf:)?${section}\\b`).test(await placeOf(title));
  const goesTo = (title, section, ms = 5000) => becomes(() => isIn(title, section), ms);
  /** Those of this group. Another part can leave groups that are still open. */
  const headings = (section) =>
    app
      .list()
      .locator(`button[data-sidebar-row^="group:${section}:"]`)
      .filter({ hasText: `Chief${run}` });
  const fold = page.getByTestId("sidebar-working-shelf-toggle");

  const [chief, side, asker] = await Promise.all([
    start("Chief", "tree_work", `launch Quick${run}, Slow${run} [wait 14]`),
    start("Side", "tree_work"),
    start("Asker", "tree_work", `launch Long${run} [wait 14]`),
  ]);
  // Beside the other cases, which need all of the slow child's time.
  const asking = (async () => {
    await app.until("another sleeping parent", () => app.sleepsForChildren(asker));
    const isAway = await goesTo("Asker", "working");
    await app.send(asker, "question");
    await app.until("its question", () => app.isDone(asker, 2) && app.sleepsForChildren(asker));
    return isAway && (await goesTo("Asker", "active")) && !app.isDone(app.children(asker).Long);
  })().catch((error) => error.message);
  const { Slow: slow, Quick: quick } = await app.until("two children", () => {
    const children = app.children(chief);
    return children.Slow && children.Quick ? children : undefined;
  });
  await app.until("the quick answer", () => app.isDone(quick));
  await app.until("a sleeping parent", () => app.sleepsForChildren(chief));
  report(
    "a family with a finished child stays in Active while another child works",
    (await goesTo("Chief", "active")) && (await stays(() => isIn("Chief", "active"), 2500)),
    await placeOf("Chief"),
  );
  await app.settle(quick);
  report(
    "once that one is settled, the family is in Working",
    (await goesTo("Chief", "working")) && !app.isDone(slow),
    await placeOf("Chief"),
  );

  // The family's group gets a heading when another thread joins it.
  const item = (name) => page.getByRole("menuitem", { name, exact: true });
  // Its row has just moved, and then ignores clicks for half a second.
  await app.until("the menu", async () => {
    await rowOf("Side").click({ button: "right" });
    return becomes(async () => (await item("Organize").count()) > 0, 500);
  });
  for (const name of ["Organize", "Add to group…"]) await item(name).click();
  await page
    .getByRole("dialog")
    .getByRole("button", { name: `Chief${run}`, exact: true })
    .click();
  await app.until("the thread in the group", () => app.thread(side).group?.name === `Chief${run}`);
  report(
    "a group of which some threads work has a heading in Active and one in Working",
    (await becomes(async () => /^group:active:/.test(await placeOf("Side")), 5000)) &&
      /^group:working:/.test(await placeOf("Chief")) &&
      !app.isDone(slow),
    `${await placeOf("Side")}, ${await placeOf("Chief")}`,
  );

  await app.select("Slow");
  const isFolded = async () => (await fold.getAttribute("aria-expanded")) === "false";
  await app.until("a folded section", async () => {
    if (!(await isFolded())) await fold.click();
    return becomes(isFolded, 500);
  });
  const whileOpen = await placeOf("Chief");
  await app.select("Side");
  report(
    "folded, Working only shows the open thread, with its family",
    whileOpen === "shelf:working" &&
      (await becomes(async () => (await placeOf("Chief")) === "nowhere", 3000)) &&
      !app.isDone(slow),
    `${whileOpen}, then ${await placeOf("Chief")}`,
  );
  report(
    "a sleeping parent that asks the user something is in Active, though its child works",
    (await asking) === true,
    await asking,
  );
  await app.until("the slow answer", () => app.isDone(slow), 20_000);
  const whole = async () =>
    [
      (await placeOf("Chief")) === (await placeOf("Side")) ? "together" : "apart",
      await headings("active").count(),
      await headings("working").count(),
    ].join();
  report(
    "a finished child brings its family back to its group in Active",
    await becomes(async () => (await whole()) === "together,1,0", 5000),
    `${await whole()}, ${await headings("active").allTextContents()}`,
  );
  await app.reload();
  report(
    "also after a reload",
    await becomes(async () => /^group:active:/.test(await placeOf("Chief")), 5000),
    await placeOf("Chief"),
  );
}
