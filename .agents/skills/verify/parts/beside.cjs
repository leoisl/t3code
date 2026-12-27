// Two threads side by side, and the Find that a sidebar search opens.
exports.before = ({ start }) =>
  Promise.all([start("Left task", "claude_work"), start("Right task", "claude_personal")]);

exports.run = async (app, [, right]) => {
  const { becomes, page, report } = app;
  await app.until("both turns", () => app.isDone(right));
  await app.select("Left task");
  const beside = page.locator("[data-side-chat-pane]");
  const words = (side) => side.getByTestId("composer-editor").last();
  const chat = page.locator("[data-chat-column]").first();
  await page
    .getByText(`Right task${app.run}`, { exact: true })
    .first()
    .click({ modifiers: ["Alt"] });
  await words(beside).waitFor();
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
};
