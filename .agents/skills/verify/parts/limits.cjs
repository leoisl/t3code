// What is left on each account. The stand-in accounts have no limits, so they are put into the server's answers.
exports.run = async (app) => {
  const { becomes, page, report } = app;
  await page.keyboard.press("Control+Shift+o");
  await page
    .getByRole("option", { name: /storefront/ })
    .first()
    .click();
  const picker = page.locator("[data-chat-provider-model-picker]").last();
  const low = "[data-provider-usage-bars] [data-usage-low]";
  report(
    "the model's button shows what is left, and warns at 9%",
    await becomes(async () => (await picker.locator(low).count()) === 1, 6000),
    `${await picker.locator("[data-provider-usage-bars]").count()} pairs of bars`,
  );
  await picker.click();
  const accounts = page.getByRole("toolbar", { name: "Providers" }).getByRole("button");
  report(
    "the picker tells what is left on each account",
    await becomes(
      async () =>
        (await accounts.and(page.getByLabel(/Session: 9% left.*Weekly: 55% left/)).count()) >= 2,
      5000,
    ),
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
  const now = Date.now();
  const window = (id, kind, label, usedPercent, hours, windowDurationMins) => {
    const resetsAt = new Date(now + hours * 36e5).toISOString();
    return { id, kind, label, usedPercent, resetsAt, windowDurationMins };
  };
  const windows = [
    window("five_hour", "session", "Session", 91, 2, 300),
    window("seven_day", "weekly", "Weekly", 45, 60, 10_080),
  ];
  return { ...copy, usageLimits: { checkedAt: new Date(now).toISOString(), windows } };
}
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
