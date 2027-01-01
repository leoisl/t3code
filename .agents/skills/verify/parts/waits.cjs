// "Until thread settles", "Reschedule", "Until the pull request changes", "Until the next automation", and snoozed
// threads that work again.
exports.before = ({ start }) =>
  Promise.all([
    start("Waiting task", "tree_work"),
    start("Blocking task", "tree_personal"),
    start("Reviewed task", "claude_work"),
  ]);

exports.run = async (app, [waiting, blocker, reviewed]) => {
  const { becomes, isAsleep, page, report } = app;
  const asleep = (id) => becomes(() => isAsleep(id), 5000);
  const awake = (id) => becomes(() => !isAsleep(id), 5000);
  const waits = () =>
    becomes(async () => /Until Blocking task/.test(await app.label("Waiting task")), 5000);

  await app.snoozeUntil("Waiting task", "Blocking task");
  const slept = await asleep(waiting);
  await app.showSleeping();
  report("a thread waits for one of the other profile", slept && (await waits()));
  await app.select("Waiting task");
  await app.palette("reschedule", /^Reschedule$/, /3 hours/);
  const rescheduled = await becomes(
    () => Date.parse(app.thread(waiting).snoozedUntil) < Date.now() + 4 * 36e5,
    5000,
  );
  report("reschedule keeps it asleep and open", rescheduled && (await app.isOpen("Waiting task")));
  await app.undo();
  report("undo brings the wait back", await waits());
  await app.select("Blocking task");
  await app.palette("settle", /^Settle/);
  report("settling the other one wakes it", await awake(waiting));
  await app.undo();
  report("undoing that puts it back to sleep", (await asleep(waiting)) && (await waits()));
  await app.reload();
  await app.showSleeping();
  report("a reload keeps the wait", await waits());
  await app.settle(blocker);
  report("it wakes when the other one settles elsewhere", await awake(waiting));

  await app.setPullRequest(reviewed, "pending");
  await app.select("Reviewed task");
  await app.palette("snooze until the pull", /Until the pull request changes/);
  report("a thread waits for its pull request", await asleep(reviewed));
  await app.setPullRequest(reviewed, "failing");
  report(
    "it wakes with the reason",
    await becomes(async () => /#123: checks failed/.test(await app.label("Reviewed task")), 5000),
    await app.label("Reviewed task"),
  );

  // T3 Code itself lets a snoozed thread work in its sleep.
  const [reminded, busy] = await Promise.all([
    app.start("Reminded task", "tree_work", "remind 10"),
    app.start("Busy task", "tree_work", "wait 7"),
  ]);
  for (const title of ["Busy task", "Reminded task"]) {
    await app.select(title);
    await app.palette("snooze", /^Snooze$/, /3 hours/);
  }
  const bothSlept = (await asleep(busy)) && (await asleep(reminded)) && !app.isDone(busy);
  await app.until("the end of the work", () => app.isDone(busy), 15_000);
  report(
    "a thread that is snoozed at work finishes that in its sleep",
    bothSlept && (await app.stays(() => isAsleep(busy), 1500)),
  );
  await app.until("the automation", () => app.turns(reminded).length === 2, 20_000);
  const wokeAtWork = (await awake(reminded)) && !app.isDone(reminded, 2);
  await app.until("the end of the automation", () => app.isDone(reminded, 2), 15_000);
  report(
    "a snoozed thread wakes when an automation gives it work, and stays awake",
    bothSlept && wokeAtWork && (await app.stays(() => !isAsleep(reminded), 1500)),
  );

  // Every menu that snoozes one thread offers its next automation first.
  const checked = await app.start("Checked task", "tree_work", "remind 30");
  await app.until("the first answer", () => app.isDone(checked));
  const nextRuns = () =>
    app
      .rows("SELECT next_run_at AS at FROM scheduled_tasks WHERE thread_id = ?", checked)
      .flatMap(({ at }) => (at === null ? [] : [Date.parse(at)]));
  const [runAt] = nextRuns();
  const until = /^Until the next automation\s*\d+:\d\d/;
  const choices = async (role) => {
    await page.getByRole(role, { name: /3 hours/ }).waitFor();
    const all = await page.getByRole(role).allTextContents();
    return all.filter((text) => /^(In|Until the next)\b/.test(text));
  };
  const row = app.row("Checked task");
  const openRowMenu = async () => {
    await row.hover();
    await row.getByRole("button", { name: /^(Snooze thread|Woke from snooze)$/ }).click();
    return choices("menuitem");
  };
  const close = async () => {
    for (let n = 0; n < 3 && (await page.getByRole("menu").count()) > 0; n += 1) {
      await page.keyboard.press("Escape");
      await becomes(async () => (await page.getByRole("menu").count()) === 0, 500);
    }
  };
  const offers = {};
  // Started anew without an open thread, whose details would load the automations as well.
  await app.showNeedsMe();
  await app.reload();
  await app.goToCard("Checked task");
  await page.keyboard.press("z");
  offers.needsMe = await choices("menuitem");
  await close();
  await row.click({ button: "right" });
  await page.getByRole("menuitem", { name: "Snooze", exact: true }).click();
  offers.rightClick = await choices("menuitem");
  await close();
  await app.select("Checked task");
  await page.keyboard.press("ControlOrMeta+k");
  await app.paletteInput().fill("snooze");
  await page
    .getByRole("option", { name: /^Snooze$/ })
    .first()
    .click();
  offers.palette = await choices("option");
  // The first one only leaves the choices.
  for (let n = 0; n < 2; n += 1) await page.keyboard.press("Escape");
  await app.paletteInput().waitFor({ state: "detached" });
  offers.row = await openRowMenu();
  report(
    "every snooze menu offers the next automation first",
    Object.values(offers).every(([first]) => until.test(first)),
    JSON.stringify(offers),
  );
  await page.getByRole("menuitem", { name: until }).click();
  const sleepsUntilRun = () => Date.parse(app.thread(checked).snoozedUntil) === runAt;
  const sleptInTime = (await becomes(sleepsUntilRun, 5000)) && Date.now() < runAt;
  const place = async () =>
    (await row.count()) === 0
      ? "nowhere"
      : row.locator("[data-sidebar-row]").first().getAttribute("data-sidebar-parent");
  const isShown = async () => !/snoozed|nowhere/.test((await place()) ?? "active");
  const wasHidden = await becomes(async () => !(await isShown()), 5000);
  const hidUntilRun = await app.stays(async () => !(await isShown()), runAt - Date.now() - 1500);
  const wokeInTime = await becomes(isShown, 5000);
  report(
    "a thread sleeps until its next automation, and is awake when that starts",
    sleptInTime && wasHidden && hidUntilRun && wokeInTime && Date.now() - runAt < 2500,
    JSON.stringify({ sleptInTime, wasHidden, hidUntilRun, wokeInTime, late: Date.now() - runAt }),
  );
  await app.until("the automation", () => app.isDone(checked, 2), 20_000);
  await app.stays(() => true, 1000);
  const after = await openRowMenu();
  await close();
  report(
    "without another automation the choice is gone",
    nextRuns().length === 0 && after.length > 0 && !after.some((text) => until.test(text)),
    after.join(),
  );
};
