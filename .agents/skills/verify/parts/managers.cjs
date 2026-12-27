// Managers hear about stuck children, ask when they can't help, and show what their children ask.
exports.stuckWait = 3500;

exports.run = async (app) => {
  const { answers, becomes, page, report, start, stays, told } = app;
  const name = (title) => title + app.run;
  const [helpless, offered, careful, stubborn] = await Promise.all([
    start(
      "Helpless",
      "tree_work",
      `launch ${name("Fix")} [ask], ${name("Write")}, ${name("Load")} [fail]\nthen ask me`,
    ),
    start("Offered", "tree_work", `launch ${name("Offer")} [question]`),
    start("Careful", "tree_work", `launch ${name("Loose")} [ask loose]`),
    // Its help is another failure, again and again.
    start("Stubborn", "tree_work", `launch ${name("Never")} [fail]\nthen fail`),
  ]);
  await becomes(() => told(helpless).length > 0 && told(offered).length > 0, 20_000);
  const [first = ""] = told(helpless);
  report(
    "one message tells a manager about both stuck children",
    first.includes(name("Fix")) && first.includes(name("Load")) && !first.includes(name("Write")),
    first,
  );
  const mayDecline = /you can say no/;
  report(
    "a manager may decline what a child only offers, but not a failure",
    mayDecline.test(told(offered)[0]) && !mayDecline.test(first),
    told(offered)[0],
  );
  report(
    "a manager that can't help asks the user and sleeps on",
    (await becomes(async () => /Asks you/.test(await app.label("Helpless")), 8000)) &&
      (await becomes(() => app.sleepsForChildren(helpless), 5000)),
    await app.label("Helpless"),
  );
  await app.showNeedsMe();
  await app.goToCard("Helpless");
  await page.keyboard.press("s");
  report(
    "S on its card does not settle it",
    await stays(() => app.thread(helpless).settledOverride !== "settled", 1000),
  );

  await app.select("Helpless");
  const entries = page
    .getByRole("navigation", { name: "Child threads" })
    .getByRole("button", { name: app.run });
  report(
    "its chat lists the open children",
    await becomes(async () => (await entries.count()) === 3, 5000),
    (await entries.allInnerTexts()).join(),
  );
  const question = page.getByRole("region", { name: `Question from ${name("Fix")}` });
  /** Waits for a question of a card, which ignores clicks in its first half second. */
  const step = async (region, text) => {
    await region.getByText(text).first().waitFor();
    await app.sleep(700);
  };
  await step(question, "Which color?");
  await question.getByText("Red", { exact: true }).click();
  await step(question, "Which sizes?");
  await question.getByText("Small", { exact: true }).click();
  await question.getByRole("button", { name: "Next question" }).click();
  await step(question, "What should it be called?");
  await question.getByLabel("Your answer").fill("Dawn");
  await question.getByRole("button", { name: "Submit answer" }).dblclick();
  const fix = app.children(helpless).Fix;
  const given = () => answers(fix).filter((text) => text.startsWith("Answers:"));
  await becomes(() => given().length > 0, 8000);
  report(
    "a child's three questions, answered in the manager's chat, arrive once",
    /Red.*Small.*Dawn/.test(given()[0]) && given().length === 1,
    given().join(),
  );

  const settled = Promise.all(Object.values(app.children(helpless)).map(app.settle));
  await app.select("Careful");
  const looseCard = page.getByRole("region", { name: `Question from ${name("Loose")}` });
  const loose = app.children(careful).Loose;
  await step(looseCard, "Which color?");
  await looseCard.getByText("Red", { exact: true }).click();
  // By now it shows the second question, and the button there sends. `click` would wait until it is ready.
  await app.sleep(300);
  await looseCard.locator("button[type=submit]").evaluate((button) => button.click());
  const isUnsent = await stays(() => answers(loose).length === 0, 1000);
  if (isUnsent) {
    await looseCard.getByText("Small", { exact: true }).click();
    await looseCard.getByRole("button", { name: "Submit answer" }).dblclick();
  }
  await becomes(() => answers(loose).length > 0, 5000);
  report(
    "a click meant for a child's first question does not send the second one",
    isUnsent && answers(loose).length === 1 && /Red.*Small/.test(answers(loose)[0]),
    `unsent ${isUnsent}, ${answers(loose).join()}`,
  );

  report(
    "a manager hears three times about a child it can't help",
    await becomes(() => told(stubborn).length === 3, 30_000),
    `${told(stubborn).length} messages`,
  );
  const thirdAt = Date.now();
  await settled;
  await becomes(() => told(helpless).length > 1, 12_000);
  const [, last = ""] = told(helpless);
  report(
    "when all children are settled, it continues with one summary",
    ["Fix", "Write", "Load"].every((title) => last.includes(name(title))) &&
      /are done:/.test(last) &&
      told(helpless).length === 2,
    told(helpless).join(),
  );
  // A fourth message would come about nine seconds after the third.
  report(
    "and not a fourth time",
    await stays(() => told(stubborn).length === 3, thirdAt + 11_000 - Date.now()),
    `${told(stubborn).length} messages`,
  );
};
