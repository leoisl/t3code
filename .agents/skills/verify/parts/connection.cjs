// A connection that is lost for about 5 and for about 20 seconds, without a reload.
const { createRelay } = require("../app.cjs");

const relay = createRelay();
exports.prepare = relay.install;
// A manager continues six seconds after its children were settled. The other message has to come later than that.
exports.stuckWait = 8500;

const SETS = ["5 seconds", "20 seconds"];
exports.before = ({ start }) =>
  Promise.all(SETS.map((when) => start(`Asks ${when}`, "tree_personal")));

exports.run = async (app, asking) => {
  const { becomes, report, settle, start, stays, told } = app;
  const name = (title, when) => `${title} ${when}`;
  const kids = (when, ...titles) =>
    `launch ${titles.map((title) => name(title, when) + app.run).join(", ")}`;
  const families = await Promise.all(
    SETS.flatMap((when) => [
      start(name("Stuck", when), "tree_work", `${kids(when, "Bad", "Idle")}\nthen ask me`),
      start(name("Family", when), "tree_work", kids(when, "One", "Two")),
    ]),
  );
  // Only the twelve latest threads are offered as something to wait for.
  const pairs = await Promise.all(
    SETS.flatMap((when) => [
      start(name("Waits", when), "claude_work"),
      start(name("Blocker", when), "claude_personal"),
    ]),
  );
  for (const when of SETS) await app.snoozeUntil(name("Waits", when), name("Blocker", when));
  await app.until("four sleeping parents", () => families.every(app.sleepsForChildren));
  await app.until("two sleeping threads", () => [pairs[0], pairs[2]].every(app.isAsleep));

  /** Loses the connection, and once more when the window sends a message like `lost`: its answer never comes. */
  const lose = async (set, ms, away, lost) => {
    const when = SETS[set];
    const [stuck, family] = families.slice(set * 2);
    const [waiting, blocker] = pairs.slice(set * 2);
    const child = app.children(stuck)[name("Bad", when)];
    const since = Date.now();
    await away();
    const [parent] = await Promise.all([
      start(name("Finishes", when), "tree_work", kids(when, "Open")),
      app.send(child, "fail"),
      app.send(asking[set], "say All done.\n\nShall I go on?\n."),
      ...Object.values(app.children(family)).map(settle),
      settle(blocker),
    ]);
    await app.until("the end of its turn", () => app.isDone(parent) && app.isDone(child, 2));
    await app.sleep(Math.max(0, ms - (Date.now() - since)));
    relay.cutAfter(lost);
    await relay.restore();
    const secondCut = becomes(() => !relay.isUp(), 20_000).then(async (isCut) => {
      await app.sleep(1500);
      await relay.restore();
      return isCut;
    });
    const after = `after ${when}`;
    report(
      `${after}, a thread wakes whose blocker was settled`,
      await becomes(() => !app.isAsleep(waiting), 8000),
    );
    report(
      `${after}, a question shows as Asks you`,
      await becomes(async () => /Asks you/.test(await app.label(name("Asks", when))), 8000),
    );
    report(
      `${after}, a parent that finished its turn falls asleep`,
      await becomes(() => app.sleepsForChildren(parent), 8000),
    );
    report(
      `${after}, a manager continues whose children were settled`,
      await becomes(() => /are done:/.test(told(family)[0]), 15_000),
    );
    report(
      `${after}, a manager is told about its stuck child`,
      await becomes(() => /stuck:/.test(told(stuck)[0]), 25_000),
    );
    const wasCut = await secondCut;
    return () => wasCut && [stuck, family, parent].map((id) => told(id).length).join() === "1,1,0";
  };
  const isRightAfterShort = await lose(0, 5000, relay.cut, /stuck:/);
  // This time nobody notices at first, as when a computer slept.
  const isRightAfterLong = await lose(1, 20_000, async () => relay.silence(), /are done:/);
  report(
    "nothing happens twice, although the answers to two messages got lost, too",
    await stays(() => isRightAfterShort() && isRightAfterLong(), 4000),
  );
};
