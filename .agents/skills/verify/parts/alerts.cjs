// Alerts by profile, for children, and muted. They are recorded in place of the system's.
exports.stuckWait = 4000;
exports.before = ({ start }) => start("Silent", "tree_work");

exports.run = async (app, muted) => {
  const { becomes, page, report, start, stays } = app;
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
      start(titles[0], "claude_work"),
      start(titles[1], "claude_personal"),
    ]);
    await app.until("both turns", () => ids.every((id) => app.isDone(id)));
    await becomes(async () => (await count(titles[0])) + (await count(titles[1])) > 0, 4000);
    await app.sleep(1200);
    heard.push(`${await count(titles[0])}${await count(titles[1])}`);
  }
  report("each profile alerts for its own threads", heard.join() === "10,01,11", heard.join());

  const name = (title) => title + app.run;
  const [, approver, failing] = await Promise.all([
    start("Trio", "tree_work", `launch ${name("Ann")}, ${name("Ben")}, ${name("Cid")}`),
    start("Approver", "tree_work", `launch ${name("Deb")} [approve], ${name("Eve")}`),
    start("Fixer", "tree_work", `launch ${name("Flo")} [fail], ${name("Gus")}\nthen ask me`),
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
  await becomes(async () => (await alerts("Trio")).some((alert) => /^3 child/.test(alert)), 12_000);
  const children = (await count("Ann")) + (await count("Ben")) + (await count("Cid"));
  report(
    "three finished children give one alert",
    (await alerts("Trio")).filter((alert) => /^3 child/.test(alert)).length === 1 && children === 0,
    `${await alerts("Trio")}, ${children} for the children`,
  );
  await app.until("the end of the muted turn", () => app.sleepsForChildren(muted));
  const silent = async () =>
    (await count("Silent")) + (await count("Hal")) + (await count("Ida")) === 0;
  // It started together with the three, whose alert is here already.
  report(
    "a muted parent and its children are silent",
    await stays(silent, 2500),
    [...(await alerts("Silent")), ...(await alerts("Hal")), ...(await alerts("Ida"))].join(),
  );

  await app.select("Approver");
  await page.locator('button[data-decision="accept"]').dblclick();
  const asking = app.children(approver).Deb;
  await becomes(() => app.answers(asking).length > 0, 5000);
  report(
    "a child's approval, given twice in the manager's chat, arrives once",
    app.answers(asking).join() === "npm test: yes",
    app.answers(asking).join(),
  );
  await app.visit("/settings/general");
  await choose("Off");
  await app.visit("/");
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
