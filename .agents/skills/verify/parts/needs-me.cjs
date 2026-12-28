// The page "Needs me" by its keys. Everything it sends is counted in the database.
const OFFER = "say All done.\n\nShall I go on?\n.";
exports.needsQuiet = true;
exports.before = ({ start }) =>
  Promise.all([
    start("Wants to run", "tree_personal", "run git branch -d one, git branch -d two"),
    start("Three questions", "tree_personal", "ask"),
    start("Asks in text", "tree_personal", OFFER),
    start("Finished", "tree_personal", "say All done.\n."),
    start("Moves on", "tree_personal", OFFER),
    start("Loose", "tree_personal", "ask loose"),
    start("None of these", "tree_personal", "ask loose"),
    start("Asks, then runs", "tree_personal", "ask one then approve"),
    start("Finished at work", "tree_work", "say All done.\n."),
  ]);

exports.run = async (app, [approval, card, asking, finished, moving, loose, none, then]) => {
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
    personal >= 8 && work >= 1 && personal + work === all,
    `${personal} + ${work} of ${all}`,
  );
  await app.profile("Personal");

  await app.goToCard("Wants to run");
  const requests = page.locator("section[aria-busy] [data-request]");
  await becomes(async () => (await requests.count()) === 2, 4000);
  const approve = () => page.keyboard.press("ControlOrMeta+Enter");
  await page.keyboard.press("a");
  await page.keyboard.press("Enter");
  const isNone = await stays(() => app.responses(approval) === 0, 1000);
  await approve();
  await approve();
  await becomes(async () => (await requests.count()) === 1, 5000);
  // Meant for the first one, which has just gone.
  await approve();
  const isOne = await stays(() => app.responses(approval) === 1, 1000);
  await approve();
  await becomes(() => answers(approval).length > 0, 5000);
  report(
    "Cmd+Enter pressed again and again approves only what was read, and a single key nothing",
    isNone &&
      isOne &&
      answers(approval).join() === "git branch -d one: yes\ngit branch -d two: yes",
    `${isNone}, ${isOne}, ${answers(approval).join()}`,
  );
  await app.goToCard("Three questions");
  // One choice goes on by itself. Several, and words of your own, need Enter.
  await page.keyboard.press("2");
  // Each question holds the keys for half a second, too.
  const step = async (text) => {
    await page.locator("section[aria-busy]").getByText(text).first().waitFor();
    await app.sleep(700);
  };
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

  // Neither of its two questions needs an answer. An Enter meant for the first one must not send the second.
  await app.goToCard("Loose");
  await page.keyboard.press("2");
  for (let presses = 0; presses < 3; presses += 1) {
    await app.sleep(300);
    await page.keyboard.press("Enter");
  }
  const isUnsent = (id) => stays(() => answers(id).length === 0, 1000);
  const next = page.getByRole("button", { name: "Next question" });
  const afterKeys = await isUnsent(loose);
  let afterClicks = false;
  if (afterKeys) {
    const card = page.locator("section[aria-busy]");
    await card.getByRole("button", { name: "Back", exact: true }).click();
    await step("Which color?");
    await next.dblclick();
    afterClicks = await isUnsent(loose);
  }
  report(
    "Enter or a double click on one question does not send the next one",
    afterKeys && afterClicks,
    `keys ${afterKeys}, clicks ${afterClicks}, ${answers(loose).join()}`,
  );
  if (afterClicks) {
    await step("Which sizes?");
    await page.keyboard.press("1");
    await page.keyboard.press("Enter");
    await page.keyboard.press("Enter");
  }
  await becomes(() => answers(loose).length > 0, 5000);
  report(
    "with a choice made, Enter sends it once",
    answers(loose).length === 1 && /Blue.*Small/.test(answers(loose)[0]),
    answers(loose).join(),
  );
  await app.goToCard("None of these");
  await page.keyboard.press("1");
  await step("Which sizes?");
  await page.getByRole("button", { name: "Send answer" }).click();
  report(
    "a click with nothing chosen sends none of these",
    await becomes(() => /"sizes":\[\]/.test(answers(none)[0]), 5000),
    answers(none).join(),
  );

  await app.goToCard("Asks in text");
  await page.keyboard.press("r");
  await page.keyboard.type("yes, go on");
  // After a git pull the window reloads by itself, and the user types on. An "o" would open the first card's thread.
  await app.reload();
  const anyCard = page.locator("section[aria-busy]");
  await anyCard.waitFor();
  await page.keyboard.type(", go on", { delay: 100 });
  report(
    "the rest of a reply does nothing after a reload",
    (await anyCard.count()) === 1,
    page.url(),
  );
  // A pause ends the reply, but not in the page's first two seconds. Until then, every "j" counts as more of it.
  await app.sleep(2_500);
  await app.goToCard("Asks in text");
  const reply = page.getByRole("textbox", { name: "Reply" });
  report(
    "a typed reply survives a reload",
    (await reply.inputValue()) === "yes, go on",
    await reply.inputValue(),
  );
  await reply.fill("yes, go on");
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

  await app.goToCard("Asks, then runs");
  await page.keyboard.press("r");
  // Its next request is a command. "d" would decline it, and the key that some send with would approve it. The user
  // types on without a pause.
  await Promise.all([
    page.keyboard.type("dadadadadadadadadadada", { delay: 100 }).then(approve),
    app.send(then, "from elsewhere"),
  ]);
  report(
    "the rest of an answer decides nothing when its question was settled elsewhere",
    await stays(() => app.responses(then) === 1, 1000),
    `${app.responses(then)} answers`,
  );
  // Approved, because a thread that asks can't be settled. Only a reload takes the keyboard out of the box and stays here.
  await app.reload();
  // The page takes the first keys for the rest of the answer.
  await app.sleep(2_500);
  await app.goToCard("Asks, then runs");
  await approve();
  await becomes(() => app.responses(then) === 2, 4000);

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
