// Two threads side by side, and the Find that a sidebar search opens.
exports.before = ({ start }) =>
  Promise.all([
    start("Left task", "claude_work"),
    start("Right task", "claude_personal"),
    start("Left asks", "tree_work", "ask loose"),
    start("Right runs", "tree_personal", "run npm test"),
  ]);

exports.run = async (app, [, right, asks, runs]) => {
  const { becomes, page, report } = app;
  await app.until("both turns", () => app.isDone(right));
  await app.select("Left task");
  const beside = page.locator("[data-side-chat-pane]");
  const words = (side) => side.getByTestId("composer-editor").last();
  const chat = page.locator("[data-chat-column]").first();
  const openBeside = async (title) => {
    const name = page.getByText(title + app.run, { exact: true }).first();
    const isThere = async () => (await beside.getByText(title + app.run).count()) > 0;
    // A row that has just moved ignores clicks for half a second.
    for (let tries = 0; tries < 8 && !(await isThere()); tries += 1) {
      await name.click({ modifiers: ["Alt"] });
      await becomes(isThere, 700);
    }
    await words(beside).waitFor();
  };
  await openBeside("Right task");
  await words(beside).click();
  await page.keyboard.type("right side");
  await words(chat).click();
  await page.keyboard.type("left side");
  // Drafts are saved a moment after typing.
  await app.sleep(1000);
  await app.reload();
  const texts = async () =>
    [await words(chat).innerText(), await words(beside).innerText()]
      .map((text) => text.trim())
      .join(" | ");
  report(
    "two threads side by side keep their own words, also after a reload",
    await becomes(
      async () => (await texts()) === "left side | right side" && (await app.isOpen("Left task")),
      5000,
    ),
    await texts(),
  );
  await words(beside).click();
  await app.palette("settle", /^Settle/);
  const settledRight = await becomes(() => app.thread(right).settledOverride === "settled", 5000);
  report(
    "the command palette acts on the thread that has the keyboard",
    settledRight && (await app.isOpen("Left task")) && (await app.label("Left task")) !== null,
  );
  await app.undo();
  await beside.getByRole("button", { name: "Close", exact: true }).click();

  const search = page.getByRole("combobox", { name: "Search threads" }).first();
  const find = page.getByPlaceholder("Find in thread");
  await search.click();
  await page.keyboard.type("fixture complete", { delay: 10 });
  await app.list().getByText(`Left task${app.run}`, { exact: true }).first().click();
  await find.waitFor();
  await search.fill("");
  report(
    "clearing the search closes the Find it opened",
    await becomes(async () => (await find.count()) === 0, 4000),
  );
  // The focused search box covers the list with recent searches.
  await page.keyboard.press("Escape");

  await app.select("Left task");
  await openBeside("Right runs");
  await words(beside).click();
  const before = (await words(chat).innerText()).trim();
  await beside.locator('button[data-decision="accept"]').click();
  await app.until("the approval", () => app.answers(runs).length > 0, 5000);
  await page.keyboard.type("after approving");
  await app.sleep(300);
  const both = async () => [
    (await words(chat).innerText()).trim(),
    (await words(beside).innerText()).trim(),
  ];
  report(
    "after approving on the right, words land on the right",
    (await both()).join(" | ") === `${before} | after approving`,
    (await both()).join(" | "),
  );

  await app.select("Left asks");
  await openBeside("Right runs");
  await chat.getByText("Which color?").first().waitFor();
  await words(beside).click();
  await page.keyboard.press("ControlOrMeta+a");
  await page.keyboard.press("Backspace");
  // After a click on its text, neither side's box has the keyboard, but the right thread still has the line.
  await beside.getByText("npm test: yes").last().click();
  await page.keyboard.type("1st");
  // A choice would go on to the next question by itself.
  await app.sleep(700);
  const isUntouched = (await chat.getByText("Which color?").count()) > 0;
  const [, typed] = await both();
  report(
    "a digit typed on the right answers nothing on the left",
    isUntouched && app.responses(asks) === 0 && typed === "1st",
    `left untouched ${isUntouched}, right: ${typed}`,
  );
  // Answered, because a thread that asks can't be settled.
  await chat.getByText("Blue", { exact: true }).click();
  await chat.getByText("Which sizes?").first().waitFor();
  await chat.getByText("Small", { exact: true }).click();
  await chat.getByRole("button", { name: "Submit", exact: true }).click();
  await becomes(() => app.answers(asks).length > 0, 3000);
};
