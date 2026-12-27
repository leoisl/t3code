// Alerts by profile, for children, and muted. They are recorded in place of the system's.
// Also two managers that can't help their children, because that takes half a minute and this part does, too.
exports.stuckWait = 4000;
exports.before = ({ start }) => start("Silent", "tree_work");

exports.run = async (app, muted) => {
  const { becomes, page, report, start, stays } = app;
  const name = (title) => title + app.run;
  // Its help is another failure, again and again.
  const stubborn = await start(
    "Stubborn",
    "tree_work",
    `launch ${name("Never")} [fail]\nthen fail`,
  );
  // Its help is another child, which fails, too.
  const replacing = await start(
    "Replacing",
    "tree_work",
    `launch ${name("First")} [fail]\nthen launch ${name("Next")} [fail]`,
  );
  const sixth = becomes(() => app.told(replacing).length === 6 && Date.now(), 60_000);
  const third = becomes(() => app.told(stubborn).length === 3 && Date.now(), 40_000);
  await app.visit("/settings/general");
  const choose = async (option) => {
    await page.getByRole("combobox", { name: "Thread notifications" }).click();
    await page.getByRole("option", { name: option, exact: true }).click();
  };
  await choose("Notifications only");
  await app.visit("/");
  await app.select("Silent");
  await app.palette("mute alerts", /^Mute alerts$/);
  const alerts = async (title) =>
    (await page.evaluate(() => window.recordedAlerts)).filter((alert) =>
      alert.includes(title + app.run),
    );
  const count = async (title) => (await alerts(title)).length;

  const heard = [];
  for (const profile of ["Work", "Personal", "All projects"]) {
    await app.profile(profile);
    const titles = [`Work in ${profile}`, `Personal in ${profile}`];
    const ids = await Promise.all([
      start(titles[0], "tree_work"),
      start(titles[1], "tree_personal"),
    ]);
    await app.until("both turns", () => ids.every((id) => app.isDone(id)));
    await becomes(async () => (await count(titles[0])) + (await count(titles[1])) > 0, 4000);
    await app.sleep(800);
    heard.push(`${await count(titles[0])}${await count(titles[1])}`);
  }
  report("each profile alerts for its own threads", heard.join() === "10,01,11", heard.join());

  const [, approver, failing, solver] = await Promise.all([
    start("Trio", "tree_work", `launch ${name("Ann")}, ${name("Ben")}, ${name("Cid")} [wait 6]`),
    start("Approver", "tree_work", `launch ${name("Deb")} [approve], ${name("Eve")}`),
    start("Fixer", "tree_work", `launch ${name("Flo")} [fail], ${name("Gus")}\nthen ask me`),
    start("Solver", "tree_work", `launch ${name("Jan")} [fail]\nthen go`),
    app.send(muted, `launch ${name("Hal")}, ${name("Ida")}`),
  ]);
  report(
    "an approval of a child alerts at once",
    await becomes(async () => (await count("Deb")) === 1, 6000),
    await alerts("Deb"),
  );
  // Its parent gets four seconds and a turn to solve it first.
  let early = 0;
  await app.until("the message about the failure", async () => {
    const heardOf = await count("Flo");
    const isTold = app.told(failing).length > 0;
    if (!isTold) early = heardOf;
    return isTold;
  });
  report(
    "a failure of a child alerts only once its parent could not solve it",
    (await becomes(async () => (await count("Flo")) === 1, 8000)) && early === 0,
    `${early} early, then ${await alerts("Flo")}`,
  );
  await app.until("the end of the muted turn", () => app.sleepsForChildren(muted));
  const ida = app.children(muted).Ida;
  await app.send(ida, "approve");
  const finished = async (title) =>
    (await alerts(title)).filter((alert) => /^\d+ child/.test(alert)).join();
  await becomes(async () => (await finished("Trio")) !== "", 15_000);
  const children = (await count("Ann")) + (await count("Ben")) + (await count("Cid"));
  report(
    "children give one alert, when the last of them has finished",
    (await finished("Trio")) === `3 child threads are finished: ${name("Trio")}` && children === 0,
    `${await finished("Trio")}, ${children} for the children`,
  );
  // An approval alerts at once and finished children after five seconds, as the cases above show.
  const silent = async () =>
    (await count("Silent")) + (await count("Hal")) + (await count("Ida")) === 0;
  report(
    "a muted parent and its children are silent, also about an approval",
    await stays(silent, 1000),
    [...(await alerts("Silent")), ...(await alerts("Hal")), ...(await alerts("Ida"))].join(),
  );
  report(
    "a failure that the parent solves alerts nobody",
    app.told(solver).length === 1 &&
      app.isDone(app.children(solver).Jan, 2) &&
      (await count("Jan")) === 0 &&
      // For the turn before the message. The one about it is quiet.
      (await alerts("Solver")).filter((alert) => /^Thread completed/.test(alert)).length === 1,
    [...(await alerts("Jan")), ...(await alerts("Solver"))].join(),
  );
  const asking = [
    ["Approver", app.children(approver).Deb],
    ["Silent", ida],
  ];
  for (const [title, id] of asking) {
    await app.select(title);
    const accept = page.locator('button[data-decision="accept"]');
    await accept.waitFor();
    // A request ignores clicks in its first half second.
    await app.sleep(700);
    await accept.click();
    await becomes(() => app.answers(id).at(-1) === "npm test: yes", 5000);
  }
  report(
    "a child's approval can be given in its manager's chat",
    asking.every(([, id]) => app.answers(id).at(-1) === "npm test: yes"),
  );
  await app.visit("/settings/general");
  await choose("Off");
  await app.visit("/");

  // A fourth message would come about nine seconds after the third.
  const thirdAt = await third;
  report(
    "a manager hears three times about a child it can't help, and not a fourth time",
    thirdAt !== undefined &&
      (await stays(() => app.told(stubborn).length === 3, thirdAt + 11_000 - Date.now())),
    `${app.told(stubborn).length} messages`,
  );
  const sixthAt = await sixth;
  report(
    "a manager that starts another child for each one that fails hears six times, and not a seventh time",
    sixthAt !== undefined &&
      (await stays(() => app.told(replacing).length === 6, sixthAt + 9_000 - Date.now())),
    `${app.told(replacing).length} messages`,
  );
};

/** Without this the app stays silent, because its window always has the focus here. */
exports.prepare = (page) =>
  page.addInitScript(() => {
    window.recordedAlerts = [];
    Document.prototype.hasFocus = () => false;
    window.Notification = class extends EventTarget {
      static permission = "granted";
      static requestPermission = async () => "granted";
      constructor(title, options) {
        super();
        window.recordedAlerts.push(`${title}: ${options?.body}`);
      }
      close() {}
    };
  });
