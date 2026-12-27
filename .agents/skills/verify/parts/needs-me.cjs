// The page "Needs me" by its keys. Everything it sends is counted in the database.
const OFFER = "say All done.\n\nShall I go on?\n.";
exports.before = ({ start }) =>
  Promise.all([
    start("Wants to run", "tree_personal", "run git branch -d old-checkout"),
    start("Three questions", "tree_personal", "ask"),
    start("Asks in text", "tree_personal", OFFER),
    start("Finished", "tree_personal", "say All done.\n."),
    start("Moves on", "tree_personal", OFFER),
    start("Finished at work", "tree_work", "say All done.\n."),
  ]);

exports.run = async (app, [approval, card, asking, finished, moving]) => {
  const { answers, becomes, page, report, stays } = app;
  await app.profile("Personal");
  const asks = async (title) => /Asks you/.test(await app.label(title));
  report(
    "a question in plain text shows as Asks you",
    (await becomes(() => asks("Asks in text"), 15_000)) && !(await asks("Finished")),
  );
  const waiting = () =>
    page
      .getByText(/^\d+ of \d+$/)
      .innerText()
      .then((text) => Number(text.split(" ").pop()));
  await app.showNeedsMe();
  await app.goToCard("Wants to run");
  const personal = await waiting();
  await app.profile("All projects");
  await app.goToCard("Wants to run");
  const all = await waiting();
  await app.profile("Work");
  await app.goToCard("Finished at work");
  const work = await waiting();
  report(
    "each profile has its own cards",
    personal >= 5 && work >= 1 && personal + work === all,
    `${personal} + ${work} of ${all}`,
  );
  await app.profile("Personal");

  await app.goToCard("Wants to run");
  await page.keyboard.press("a");
  await page.keyboard.press("a");
  await becomes(() => answers(approval).length > 0, 8000);
  report(
    "A pressed twice approves once",
    answers(approval).join() === "git branch -d old-checkout: yes",
    answers(approval).join(),
  );
  await app.goToCard("Three questions");
  // One choice goes on by itself. Several, and words of your own, need Enter.
  await page.keyboard.press("2");
  const step = (text) => page.locator("section[aria-busy]").getByText(text).first().waitFor();
  await step("Which sizes?");
  await page.keyboard.press("1");
  await page.keyboard.press("3");
  await page.keyboard.press("Enter");
  await step("What should it be called?");
  await page.keyboard.press("r");
  await page.keyboard.type("Dawn");
  await page.keyboard.press("Enter");
  await page.keyboard.press("Enter");
  await becomes(() => answers(card).length > 0, 8000);
  report(
    "a card with three questions is answered by keys, once",
    answers(card).length === 1 && /Blue.*Small.*Large.*Dawn/.test(answers(card)[0]),
    answers(card).join(),
  );
  await app.goToCard("Asks in text");
  await page.keyboard.press("r");
  await page.keyboard.type("yes, go on");
  await page.keyboard.press("Enter");
  await page.keyboard.press("Enter");
  await becomes(() => app.got(asking, "yes, go on") > 0, 5000);
  report(
    "a reply from its card is sent once",
    await stays(() => app.got(asking, "yes, go on") === 1, 1500),
  );

  await app.goToCard("Finished");
  await page.keyboard.press("s");
  const shown = () => page.locator("section[aria-busy]").getAttribute("aria-label");
  const settled = await becomes(() => app.thread(finished).settledOverride === "settled", 5000);
  const wentOn = await becomes(async () => (await shown()) !== `Finished${app.run}`, 3000);
  const complains = await page.getByText("This thread moved on").count();
  await app.undo();
  report(
    "settling goes to the next card, and Undo returns",
    settled &&
      wentOn &&
      complains === 0 &&
      (await becomes(async () => (await shown()) === `Finished${app.run}`, 5000)),
    await shown(),
  );

  await app.goToCard("Moves on");
  await page.keyboard.press("r");
  await page.keyboard.type("for the old question");
  await app.send(moving, "say Never mind.\n.");
  const said = await becomes(() => page.getByText("This thread moved on").count(), 8000);
  await page.keyboard.press("Enter");
  report(
    "a card whose thread moved on says so and sends nothing",
    said && (await stays(() => app.got(moving, "for the old question") === 0, 1500)),
  );
};
