// "Until thread settles", "Reschedule", "Until the pull request changes", and snoozed threads that work again.
exports.before = ({ start }) =>
  Promise.all([
    start("Waiting task", "tree_work"),
    start("Blocking task", "tree_personal"),
    start("Reviewed task", "claude_work"),
  ]);

exports.run = async (app, [waiting, blocker, reviewed]) => {
  const { becomes, isAsleep, report } = app;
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
};
