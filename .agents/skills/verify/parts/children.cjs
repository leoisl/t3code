// Threads that an agent started: below their parent, which sleeps until they are settled and then continues.
exports.run = async (app) => {
  const { becomes, report, start, stays, told } = app;
  const [one, two] = [`Kid one${app.run}`, `Kid two${app.run}`];
  const parent = await start("Parent", "tree_work", `start ${one}, ${two}`);
  const slept = await becomes(() => app.sleepsForChildren(parent), 15_000);
  const family = app.row("Parent");
  const below = () => family.locator("ul [data-thread-item]").count();
  const has = (count, ms = 4000) => becomes(async () => (await below()) === count, ms);
  report("an agent's threads are below their parent, which sleeps", slept && (await has(2)));
  // A row that has just moved ignores clicks for half a second.
  const fold = async (count) => {
    for (let tries = 0; tries < 3 && (await below()) !== count; tries += 1) {
      await family.locator("[data-sidebar-fold]").first().click();
      await has(count, 1500);
    }
    return (await below()) === count;
  };
  report("the parent folds and unfolds", (await fold(0)) && (await fold(2)));

  await app.select("Parent");
  await app.palette("mute alerts", /^Mute alerts$/);
  const bells = app.list().getByRole("img", { name: "Alerts muted" });
  const muted = await becomes(async () => (await bells.count()) === 3, 4000);
  await app.palette("unmute alerts", /^Unmute alerts$/);
  const unmuted = await becomes(async () => (await bells.count()) === 0, 4000);
  report("muting a parent mutes its children", muted && unmuted);

  const children = app.children(parent);
  await app.settle(children["Kid one"]);
  await app.select("Kid two");
  await app.palette("settle", /^Settle/);
  await app.until("a settled child", () => app.thread(children["Kid two"]).settledOverride);
  await app.undo();
  // It would continue six seconds after the last child was settled.
  report(
    "undoing the last settle keeps the parent asleep",
    await stays(() => told(parent).length === 0 && app.sleepsForChildren(parent), 8000),
  );
  await app.select("Kid two");
  await app.palette("settle", /^Settle/);
  await becomes(() => told(parent).length > 0, 12_000);
  const isRight = () => told(parent).length === 1 && app.turns(parent).length === 2;
  report(
    "the parent continues once when all are settled",
    /are done:/.test(told(parent)[0]) && (await stays(isRight, 3000)),
    told(parent).join(),
  );
};
