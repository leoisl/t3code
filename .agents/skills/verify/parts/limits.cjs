// What is left on each account. The stand-in accounts have no limits, so they are put into the server's answers:
// work accounts have used 91% of their session and 45% of their week, personal ones 20% and 10%.
exports.run = async (app) => {
  const { becomes, page, report } = app;
  await app.profile("Work");
  await page.keyboard.press("ControlOrMeta+Shift+o");
  await page
    .getByRole("option", { name: /storefront/ })
    .first()
    .click();
  // The palette gives the focus back to the message box when it is gone, which closes an open picker.
  await page.locator("[role=dialog] input").first().waitFor({ state: "detached" });
  const picker = page.locator("[data-chat-provider-model-picker]").last();
  const bars = async (low) =>
    (await picker.locator("[data-provider-usage-bars]").count()) === 1 &&
    (await picker.locator("[data-provider-usage-bars] [data-usage-low]").count()) === low;
  const isLowAtWork = await becomes(() => bars(1), 6000);
  await app.profile("Personal");
  const isFineAtHome = await becomes(() => bars(0), 6000);
  report(
    "the model's button warns when little is left on its account",
    isLowAtWork && isFineAtHome,
    `work ${isLowAtWork}, personal ${isFineAtHome}`,
  );
  // A profile's new thread offers only its own accounts.
  await app.profile("All projects");
  await picker.click();
  const accounts = page.getByRole("toolbar", { name: "Providers" });
  const tells = (account, session, week) =>
    accounts
      .getByRole("button", {
        name: new RegExp(`^${account}, Session: ${session}% left.*Weekly: ${week}% left`),
      })
      .count();
  const isTold = await becomes(
    async () =>
      (await tells("Claude", 9, 55)) === 1 && (await tells("Personal Claude", 80, 90)) === 1,
    5000,
  );
  const names = await accounts
    .getByRole("button")
    .evaluateAll((all) => all.map((button) => button.getAttribute("aria-label")));
  report(
    "the picker tells what is left on each account",
    isTold,
    names.join(" | ") || "the picker is closed",
  );
  await page.keyboard.press("Escape");
};

function withLimits(value) {
  if (Array.isArray(value)) return value.map(withLimits);
  if (value === null || typeof value !== "object") return value;
  const copy = Object.fromEntries(
    Object.entries(value).map(([key, part]) => [key, withLimits(part)]),
  );
  if (!("instanceId" in copy) || !("driver" in copy)) return copy;
  const [session, week] = String(copy.instanceId).endsWith("_personal") ? [20, 10] : [91, 45];
  const now = Date.now();
  const window = (id, kind, label, usedPercent, hours, windowDurationMins) => {
    const resetsAt = new Date(now + hours * 36e5).toISOString();
    return { id, kind, label, usedPercent, resetsAt, windowDurationMins };
  };
  const windows = [
    window("five_hour", "session", "Session", session, 2, 300),
    window("seven_day", "weekly", "Weekly", week, 60, 10_080),
  ];
  return { ...copy, usageLimits: { checkedAt: new Date(now).toISOString(), windows } };
}
exports.isRouted = true;
exports.prepare = (page) =>
  page.routeWebSocket(/\/ws(\?|$)/, (socket) => {
    const server = socket.connectToServer();
    // Without its digest the window gets the accounts again, and not just "unchanged".
    socket.onMessage((message) =>
      server.send(
        typeof message === "string"
          ? message.replace(/,"knownConfigDigest":"[0-9a-f]+"/, "")
          : message,
      ),
    );
    server.onMessage((message) => socket.send(JSON.stringify(withLimits(JSON.parse(message)))));
  });
