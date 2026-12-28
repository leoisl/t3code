// What is done to a thread is also done to the ones that its agent started, at any depth. With thread groups on,
// because the server then also puts a thread to sleep that an agent starts in a sleeping group.
const fs = require("node:fs");
const path = require("node:path");

const setGroups = async (app, isOn) => {
  const file = path.join(app.data, "userdata/settings.json");
  const isSet = () =>
    (JSON.parse(fs.readFileSync(file, "utf8")).threadGroupsEnabled === true) === isOn;
  if (isSet()) return;
  await app.visit("/settings/labs");
  const setting = app.page.getByRole("switch", { name: "Thread groups" });
  // Until the window has the settings, it shows all of them as they come with the app.
  await app.until("the setting", async () => {
    return (await setting.getAttribute("aria-checked")) === String(!isOn);
  });
  await setting.click();
  await app.until("the new setting", isSet);
  await app.visit("/");
};
exports.run = async (app) => {
  await setGroups(app, true);
  await runWithGroups(app).finally(() => setGroups(app, false));
};

async function runWithGroups(app) {
  const { becomes, isAsleep, page, report, sleepsForChildren, start, stays, told } = app;
  const name = (title) => title + app.run;
  const [boss, crew, team] = await Promise.all([
    start("Boss", "tree_work", `launch ${name("Left")}, ${name("Right")}`),
    start("Crew", "tree_work", `launch ${name("Cat")}, ${name("Cal")}`),
    start("Team", "tree_work", `launch ${name("Pam")}, ${name("Pip")}`),
  ]);
  const parents = [boss, crew, team];
  const family = (id) => [id, ...Object.values(app.children(id))];
  await app.until("two children each", () => parents.every((id) => family(id).length === 3));
  const { Left: left, Right: right } = app.children(boss);
  await app.until("their answers", () => parents.flatMap(family).every((id) => app.isDone(id)));
  await app.send(left, `launch ${name("Deep")}`);
  const deep = await app.until("a grandchild", () => app.children(left).Deep);
  await app.until("sleeping parents", () => [...parents, left].every(sleepsForChildren));

  const each = (ids, check) => becomes(() => ids.every((id) => check(id)), 5000);
  const isAwake = (id) => !isAsleep(id);
  const isSettled = (id) => app.thread(id).settledOverride === "settled";
  const isOpen = (id) => !isSettled(id);
  const isArchived = (id) => app.thread(id).archivedAt != null;
  const isListed = (id) => !isArchived(id);
  const wakeTimes = () => [boss, right, deep].map((id) => app.thread(id).snoozedUntil);
  const isInThreeHours = (time) => Math.abs(Date.parse(time) - Date.now() - 3 * 36e5) < 6e4;
  const button = (label) => page.getByRole("button", { name: label, exact: true });
  /** A sleeping tree is folded away under a heading with its parent's name. */
  const showSleeping = async (title) => {
    await app.showSleeping();
    const heading = app
      .list()
      .locator('button[data-sidebar-row^="group:snoozed:"]')
      .filter({ hasText: name(title) });
    await heading.waitFor();
    if ((await heading.getAttribute("aria-expanded")) === "false") await heading.click();
    return heading;
  };

  await app.select("Boss");
  await app.palette("reschedule", /^Reschedule$/, /3 hours/);
  report(
    "snoozing a thread puts all below it to sleep until the same time",
    await becomes(() => new Set(wakeTimes()).size === 1 && isInThreeHours(wakeTimes()[0]), 5000),
    wakeTimes().join(),
  );
  await showSleeping("Boss");
  const awayRow = app
    .list()
    .locator('[data-sidebar-parent^="group:snoozed:"]')
    .filter({ hasText: name("Left") });
  report(
    "one that waits for its own children keeps waiting, but is away with it",
    (await becomes(async () => (await awayRow.count()) === 1, 3000)) && sleepsForChildren(left),
  );
  await app.undo();
  report(
    "one Undo brings each back as it was",
    (await each([boss, left], sleepsForChildren)) && (await each([right, deep], isAwake)),
    wakeTimes().join(),
  );
  await app.palette("reschedule", /^Reschedule$/, /3 hours/);
  await becomes(() => wakeTimes().every(isInThreeHours), 5000);
  await button("Wake now").click();
  report(
    "waking it in its chat wakes them",
    (await each([boss, right, deep], isAwake)) && sleepsForChildren(left),
    wakeTimes().join(),
  );

  await app.send(left, "wait 3");
  await each([left], isAwake);
  await app.palette("3 hours", /3 hours/);
  const leftSlept = await each([left], isAsleep);
  await app.undo();
  report(
    "one that works meanwhile still waits for its own children after an Undo",
    leftSlept && (await each([left], isAwake)) && (await each([left], sleepsForChildren)),
  );

  // The snooze of an open thread that was awake went on to the next one.
  await app.select("Boss");
  await app.send(right, "approve");
  const isAsking = () =>
    app.rows(
      `SELECT 1 FROM orchestration_v2_projection_runtime_requests
       WHERE thread_id = ? AND status = 'pending'`,
      right,
    ).length > 0;
  await app.until("a request for approval", isAsking);
  await app.palette("settle", /^Settle/);
  const notice = page.getByText("1 child thread stayed as it was").first();
  const reason = page.getByText(`${name("Right")}: This thread is waiting on you.`).first();
  const isNamed = async () => (await notice.count()) > 0 && (await reason.count()) > 0;
  report(
    "one that waits for the user stays, and a notice says why",
    (await each([boss, left, deep], isSettled)) && isOpen(right) && (await becomes(isNamed, 3000)),
  );
  await app.undo();
  report("Undo reopens the others", await each([boss, left, right, deep], isOpen));
  await each([left], sleepsForChildren);
  await app.settle(deep);

  // After the last Undo, which can also take back what was settled a few seconds before.
  await app.select("Crew");
  await app.palette("settle", /^Settle/);
  const crewSettled = await each(family(crew), isSettled);
  // Its agent would hear of it after six seconds.
  const hearsNothing = stays(() => told(crew).length === 0, 7300);

  const { Pam: pam } = app.children(team);
  await app.send(pam, `wait 3\nlaunch ${name("New")}`);
  await app.setPullRequest(team, "pending");
  await app.select("Team");
  await app.palette("reschedule", /^Reschedule$/, /Until the pull request changes/);
  const sleepsAlong = (id) => isAsleep(id) && !sleepsForChildren(id);
  const slept = await each(family(team), sleepsAlong);
  const heading = await showSleeping("Team");
  // It says so only while nobody in the group waits for anything else.
  const saysSo = () => becomes(async () => /Until #123/.test(await heading.textContent()), 3000);
  report(
    "they sleep as long as it waits for its pull request, and their heading says so",
    slept && (await saysSo()),
    await heading.textContent(),
  );
  const late = await app.until("one that its child starts", () => app.children(pam).New);
  const lateSleeps = await each([late], sleepsAlong);
  await app.until("its row", async () => (await app.row("New").count()) > 0);
  report(
    "one that they start meanwhile sleeps with them",
    lateSleeps && (await saysSo()),
    await heading.textContent(),
  );
  await app.reload();
  await app.setPullRequest(team, "failing");
  report("and all wake with it, also after a reload", await each([...family(team), late], isAwake));

  report(
    "its agent hears nothing when they are settled with it",
    crewSettled && (await hearsNothing),
    told(crew).join(),
  );
  await app.palette("crew", new RegExp(`^${name("Crew")}`));
  await button("Un-settle").click();
  report("reopening it in its chat reopens them", await each(family(crew), isOpen));
  await app.palette("archive", /^Archive thread/);
  const archived = await each(family(crew), isArchived);
  await app.undo();
  report(
    "archiving it archives them, and Undo restores them",
    archived && (await each(family(crew), isListed)),
  );
  await app.select("Crew");
  await app.palette("archive", /^Archive thread/);
  await each(family(crew), isArchived);
  report(
    "after all that, the one that waited hears once that its child is done",
    (await becomes(() => /are done:/.test(told(left)[0]), 8000)) && told(left).length === 1,
    told(left).join(),
  );
  await app.visit("/settings/archived");
  await button(`Unarchive ${name("Crew")}`).click();
  report("restoring it in the settings restores them", await each(family(crew), isListed));
}
