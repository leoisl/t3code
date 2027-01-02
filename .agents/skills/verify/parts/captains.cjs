// T3 Captains, a hidden beta of T3 Code, off at first: a thread that runs others, which report to it. A child that the
// user gives to one is no longer its parent's, which would wait for it for ever.
const fs = require("node:fs");
const path = require("node:path");

exports.run = async (app) => {
  const file = path.join(app.data, "userdata/settings.json");
  const allow = (captainsEnabled) => {
    const settings = JSON.parse(fs.readFileSync(file, "utf8"));
    fs.writeFileSync(file, JSON.stringify({ ...settings, captainsEnabled }, null, 2));
  };
  allow(true);
  await runWithCaptains(app).finally(() => allow(false));
};

async function runWithCaptains(app) {
  const { becomes, report, run, start, stays, told, until } = app;
  const [parent, captain] = await Promise.all([
    start("Launcher", "tree_work", `launch Given${run}, Kept${run}`),
    start("Skipper", "tree_work"),
  ]);
  await until("a sleeping parent", () => app.sleepsForChildren(parent) && app.isDone(captain));
  const { Given: given, Kept: kept } = app.children(parent);
  await app.select("Skipper");
  await app.palette("make captain", /^Make captain/);
  await until("a captain", () => app.thread(captain).captain);
  await app.select("Given");
  await app.palette("move to skipper", /^Move to Skipper/);
  await until("the move", () => app.thread(given).lineage.parentThreadId === captain);
  await app.settle(kept);
  await becomes(() => told(parent).length > 0, 12_000);
  const isRight = () => told(parent).length === 1 && !told(parent)[0].includes(given);
  report(
    "a parent no longer waits for a child that moved to a captain, and hears once",
    /are done:/.test(told(parent)[0]) && (await stays(isRight, 2500)),
    told(parent).join(),
  );
  // The server reports to the captain, too, which ends before this does.
  await app.send(captain, "wait 7");
  const works = () => app.turns(captain).some(({ status }) => status === "running");
  await until("a captain at work", works);
  const row = app.row("Skipper").locator("[data-sidebar-row]").first();
  const isOnTop = async () => (await row.getAttribute("data-sidebar-parent")) === null;
  report("a captain at work stays in Active", (await stays(isOnTop, 4000)) && works());
}
