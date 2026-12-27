// A start of an app in which nothing else happens. What was missed while the window was gone is done once.
// Every change in the thread list makes the window look at everything again, and so does a thread it doesn't know yet.
// That hides a service that looks only once and too early. So the bug of 2026-12-27, about a stuck child, has a
// start of its own, and this checks that it was quiet.
const QUIET_MS = 12_000;
/** Longer than the ten seconds after which a parent that is not back counts as absent. */
const STUCK_WAIT_MS = 13_000;
exports.needsQuiet = true;

exports.before = async (app) => {
  const { start } = app;
  const threads = await Promise.all([
    start("Asks meanwhile", "tree_personal"),
    start("Waits for a thread", "tree_work"),
    start("Blocker", "tree_personal"),
    start("Waits for a review", "claude_work"),
  ]);
  return threads;
};

exports.run = async (app, [asking, waiting, blocker, reviewed]) => {
  const { becomes, report, settle, start, stays, until } = app;
  await app.snoozeUntil("Waits for a thread", "Blocker");
  const sleepForReview = async () => {
    await app.setPullRequest(reviewed, "pending");
    await app.select("Waits for a review");
    await app.palette("snooze until the pull", /Until the pull request changes/);
  };
  const [before, during, family] = await Promise.all([
    start("Child stuck before", "tree_work", `launch Early${app.run} [fail], Idle one${app.run}`),
    start("Child stuck meanwhile", "tree_work", `launch Late${app.run}, Idle two${app.run}`),
    start("Family", "tree_work", `launch Done one${app.run}, Done two${app.run}`),
    sleepForReview(),
  ]);
  await until("three sleeping parents", () =>
    [before, during, family].every(app.sleepsForChildren),
  );
  await until("two sleeping threads", () => [waiting, reviewed].every(app.isAsleep));

  const knownParents = () =>
    app.page.evaluate(() => localStorage["t3code:thread-parents:v1"] ?? "");
  // A new browser first looks up who started each thread. It would go on with that after the start.
  const families = [before, during, family];
  const own = [...families, ...families.flatMap((id) => Object.values(app.children(id)))];
  let parents = "";
  let since = Date.now();
  await until("a window that has looked up all threads", async () => {
    const known = await knownParents();
    if (known !== parents) [parents, since] = [known, Date.now()];
    return own.every((id) => parents.includes(id)) && Date.now() - since > 1000;
  });
  // The page of an open thread would tell the server at the start that the thread was read.
  await app.showNeedsMe();
  await app.setStuckWait(STUCK_WAIT_MS);
  await app.leave();
  const late = app.children(during).Late;
  await Promise.all([
    app.send(asking, "say All done.\n\nShall I go on?\n."),
    app.send(late, "fail"),
  ]);
  await until("the question and the failure", () => app.isDone(asking, 2) && app.isDone(late, 2));
  await app.sleep(QUIET_MS);
  if (app.told(before).length > 0) throw new Error("The manager was told before the window left.");
  const startedAt = Date.now();
  await app.comeBack();
  report(
    "after a quiet start, a question from meanwhile shows as Asks you",
    await becomes(async () => /Asks you/.test(await app.label("Asks meanwhile")), 5000),
    await app.label("Asks meanwhile"),
  );
  const isTold = (id) => app.told(id).length === 1 && /stuck:/.test(app.told(id)[0]);
  await becomes(() => isTold(before) && isTold(during), STUCK_WAIT_MS + 5000);
  // Its own messages are the first change. Any other one makes these two cases worthless.
  const early = app.changes.filter(({ at }) => at < startedAt + 10_500);
  report(
    "nothing else changed in the first ten seconds after that start",
    app.inStepAt !== null && early.length === 0 && (await knownParents()) === parents,
    early.map(({ title }) => title).join() || "a new thread",
  );
  report("a manager is told about a child that was stuck before", isTold(before));
  report("a manager is told about a child that got stuck meanwhile", isTold(during));
  // To tell a manager, its messages are read. So this shows that reads are counted.
  const isCounting = app.reads.has(before);

  await becomes(() => app.isDone(before, 2) && app.isDone(during, 2), 5000);
  // A second message about the same child would now come soon.
  await app.setStuckWait(3000);
  await app.leave();
  const [parent] = await Promise.all([
    start("Finishes meanwhile", "tree_work", `launch Open kid${app.run}`),
    ...Object.values(app.children(family)).map(settle),
    settle(blocker),
    settle(before),
    app.setPullRequest(reviewed, "failing"),
  ]);
  await until("the end of its turn", () => app.isDone(parent));
  // Four changes follow at once, so quiet has no point here.
  await app.comeBack();
  report(
    "a thread wakes whose blocker was settled meanwhile",
    await becomes(() => !app.isAsleep(waiting), 5000),
  );
  report(
    "a thread wakes whose pull request changed meanwhile, and says why",
    await becomes(
      async () => /#123: checks failed/.test(await app.label("Waits for a review")),
      5000,
    ),
    await app.label("Waits for a review"),
  );
  report(
    "a parent falls asleep that finished its turn meanwhile",
    await becomes(() => app.sleepsForChildren(parent), 5000),
  );
  report(
    "a manager continues whose children were all settled meanwhile",
    await becomes(() => /are done:/.test(app.told(family)[0]), 12_000),
  );
  // For ten seconds it was read again and again, with all its messages.
  const most = Math.max(0, ...app.reads.values());
  report(
    "a start reads no manager's messages more than twice",
    isCounting && most <= 2,
    isCounting ? `${most} times` : "no read was counted",
  );
  const counts = () => [before, during, family, parent].map((id) => app.told(id).length).join();
  report("and nothing happens twice", await stays(() => counts() === "1,1,1,0", 2000), counts());
};
