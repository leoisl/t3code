// Threads that an agent started: below their parent, which sleeps until they are settled and then continues.
exports.run = async (app) => {
  const { becomes, page, report, start, stays, told } = app;
  const [one, two] = [`Kid one${app.run}`, `Kid two${app.run}`];
  const [parent, written, busy] = await Promise.all([
    start("Parent", "tree_work", `start ${one}, ${two}`),
    start("Written to", "tree_work", `launch Quick${app.run}`),
    start("Busy", "tree_work", `launch Slow${app.run}`),
  ]);
  // Beside the other cases. The app looks at every parent each 30 seconds, which would be too late.
  const napping = (async () => {
    const napper = await start("Napper", "tree_work", `launch Long${app.run} [wait 25]`);
    await app.until("a third sleeping parent", () => app.sleepsForChildren(napper));
    await app.send(napper, "snooze 8");
    const isForATime = () => app.isAsleep(napper) && !app.sleepsForChildren(napper);
    const until = await app.until(
      "a snooze for a time",
      () => isForATime() && Date.parse(app.thread(napper).snoozedUntil),
    );
    await becomes(() => app.sleepsForChildren(napper), 20_000);
    const late = Date.parse(app.thread(napper).snoozedAt) - until;
    return app.sleepsForChildren(napper) && told(napper).length === 0 ? late : "awake";
  })().catch((error) => error.message);
  const slept = await becomes(() => [parent, written, busy].every(app.sleepsForChildren), 15_000);
  const family = app.row("Parent");
  const below = () => family.locator("ul [data-thread-item]").count();
  const has = (count, ms = 4000) => becomes(async () => (await below()) === count, ms);
  report("an agent's threads are below their parent, which sleeps", slept && (await has(2)));
  // The user writes to two parents around the moment in which their only child is settled.
  const write = async (words) => {
    await page.getByTestId("composer-editor").last().click();
    await page.keyboard.type(words);
    await page.keyboard.press("Enter");
  };
  await app.select("Busy");
  await write("wait 4");
  await app.until("the parent's answer to the user", () => app.turns(busy).length === 2);
  await app.settle(app.children(busy).Slow);
  await app.select("Written to");
  await app.settle(app.children(written).Quick);
  await app.sleep(1000);
  await write("hello");

  // A row that has just moved ignores clicks for half a second.
  const fold = async (count) => {
    for (let tries = 0; tries < 3 && (await below()) !== count; tries += 1) {
      await family.locator("[data-sidebar-fold]").first().click();
      await has(count, 1500);
    }
    return (await below()) === count;
  };
  report("the parent folds and unfolds", (await fold(0)) && (await fold(2)));

  const children = app.children(parent);
  await app.settle(children["Kid one"]);
  await app.select("Kid two");
  await app.palette("settle", /^Settle/);
  await app.until("a settled child", () => app.thread(children["Kid two"]).settledOverride);
  await app.undo();
  // It would continue six seconds after the last child was settled.
  const sleepsOn = stays(() => told(parent).length === 0 && app.sleepsForChildren(parent), 7300);

  await app.select("Parent");
  await app.palette("mute alerts", /^Mute alerts$/);
  const bells = family.getByRole("img", { name: "Alerts muted" });
  const muted = await becomes(async () => (await bells.count()) === 3, 4000);
  await app.palette("unmute alerts", /^Unmute alerts$/);
  const unmuted = await becomes(async () => (await bells.count()) === 0, 4000);
  report("muting a parent mutes its children", muted && unmuted);
  report("undoing the last settle keeps the parent asleep", await sleepsOn);
  await becomes(() => told(written).length > 0 && told(busy).length > 0, 15_000);
  await app.reload();
  await app.select("Kid two");
  await app.palette("settle", /^Settle/);
  await becomes(() => told(parent).length > 0, 12_000);
  const isRight = () => told(parent).length === 1 && app.turns(parent).length === 2;
  report(
    "the parent continues once when all are settled",
    /are done:/.test(told(parent)[0]) && (await stays(isRight, 2500)),
    told(parent).join(),
  );
  // More than ten seconds have passed since the reload.
  const once = (id) => told(id).length === 1 && /are done:/.test(told(id)[0]);
  report(
    "a parent hears once that all are settled if the user wrote to it a second later",
    once(written),
    `${told(written).length} messages`,
  );
  report(
    "and if the last one was settled while it answered the user",
    once(busy),
    `${told(busy).length} messages`,
  );
  const late = await napping;
  report(
    "a parent that was snoozed for a time sleeps for its children again when that is over",
    late >= 0 && late < 8000,
    late,
  );
};
