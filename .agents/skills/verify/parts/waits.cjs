// "Until thread settles", "Reschedule" and "Until the pull request changes".
exports.before = ({ start }) =>
  Promise.all([
    start("Waiting task", "claude_work"),
    start("Blocking task", "claude_personal"),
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
};
