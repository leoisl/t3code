// "While you were away": what failed, finished and was merged in the profile since the last break.
exports.before = async (app) => {
  const { start } = app;
  const [failed, done, merged, work] = await Promise.all([
    start("Failed away", "tree_personal", "fail"),
    start("Finished away", "tree_personal", "say All done.\n."),
    start("Merged away", "claude_personal"),
    start("Finished at work", "tree_work", "say All done.\n."),
  ]);
  await app.setPullRequest(merged, "passing", "merged");
  await app.until("four turns", () => [failed, done, merged, work].every((id) => app.isDone(id)));
};

exports.run = async (app) => {
  const { page, report } = app;
  await page.mouse.move(200, 200);
  await page.mouse.move(300, 300);
  await app.profile("Personal");
  await app.showNeedsMe();
  await page.getByRole("button", { name: "While you were away" }).click();
  await page.getByText(/You left 3h ago/).waitFor();
  const section = (name) => page.getByRole("region", { name });
  const lists = (name, text) => section(name).getByText(text).count();
  const seen = async () =>
    [
      await lists("Failed", `Failed away${app.run}`),
      await lists("Finished", `Finished away${app.run}`),
      Math.min(1, await lists("Pull requests merged or closed", "Round prices")),
      await page.locator("main").getByText(`Finished at work${app.run}`).count(),
    ].join();
  // Settled threads, such as the merged one, are loaded page by page.
  report(
    "the break lists what failed, finished and was merged, only for the profile",
    await app.becomes(async () => (await seen()) === "1,1,1,0", 8000),
    await seen(),
  );
  await section("Failed").getByText(`Failed away${app.run}`).click();
  report("a click opens the thread", await app.becomes(() => app.isOpen("Failed away"), 5000));
};

exports.prepare = (page) =>
  page.addInitScript(() => {
    const activeAt = Date.now() - 3 * 36e5;
    localStorage.setItem("t3code:last-activity:v1", JSON.stringify({ activeAt, leftAt: null }));
  });
