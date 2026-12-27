const L = require("./lib.cjs");
(async () => {
  const { pages } = await L.connect();
  const page = pages[0],
    u = L.ui(page),
    which = process.argv[2];
  const pickModel = async (model, modifiers = []) => {
    await page.locator("[data-chat-provider-model-picker]").last().click();
    await u.pause(800);
    await page
      .getByRole("option", { name: new RegExp(model) })
      .first()
      .click({ modifiers });
    await u.pause(600);
    await page.keyboard.press("Escape");
    await u.pause(300);
  };
  const send = async (text) => {
    await u.type(text);
    await page.keyboard.press("Enter");
    await u.pause(3500);
  };
  const recent = (n) =>
    L.sql(
      "SELECT payload_json FROM orchestration_v2_projection_threads ORDER BY json_extract(payload_json,'$.createdAt') DESC LIMIT ?",
      n,
    )
      .map((r) => JSON.parse(r.payload_json))
      .map((t) => `${t.title} -> ${t.providerInstanceId}`)
      .join(" ; ");
  // Clean start: send whatever empty draft is there.
  await u.home();
  await u.pick("All");
  await u.pick("Work");
  await u.newThread();
  await send(`clean ${which}`);
  if (which === "touched") {
    await u.newThread();
    console.log("1. Work, new thread:", await u.account());
    await pickModel("Showcase");
    console.log("2. model picked by hand, nothing typed:", await u.account());
    await u.pick("Personal");
    console.log("3. Personal chosen:", await u.account());
    await u.newThread();
    console.log("4. New thread pressed:", u.where(), await u.account());
    await send("Private touched");
    console.log("5.", recent(1));
  }
  if (which === "all") {
    await u.newThread();
    await pickModel("Showcase");
    await send("work by hand");
    console.log("0.", recent(1));
    await u.pick("Personal");
    await u.newThread();
    console.log("1. Personal, new thread:", await u.account());
    await u.type("My private text");
    await u.pause(800);
    if (process.argv[3] !== "stay") await u.pick("All");
    console.log("2.", await u.profile(), await u.account());
    await page.locator("main").getByText("storefront", { exact: true }).last().click();
    await u.pause(900);
    await page
      .getByRole("option", { name: /recipes/ })
      .or(page.getByRole("menuitem", { name: /recipes/ }))
      .or(page.getByRole("menuitemradio", { name: /recipes/ }))
      .first()
      .click();
    await u.pause(1500);
    console.log("3. project changed:", await u.account());
    await page.keyboard.press("End");
    await page.keyboard.press("Enter");
    await u.pause(3500);
    console.log("4.", recent(1));
  }
  if (which === "several") {
    await u.newThread();
    console.log("1. Work, new thread:", await u.account());
    await page.locator("[data-chat-provider-model-picker]").last().click();
    await u.pause(800);
    await page
      .getByRole("option", { name: /Showcase/ })
      .first()
      .click({ modifiers: ["Shift"] });
    await u.pause(500);
    await page.screenshot({ path: L.T + "/p2a.png" });
    await page.keyboard.press("Escape");
    await u.pause(400);
    console.log("2. two picked:", await u.account());
    await u.pick("Personal");
    console.log("3. Personal chosen:", await u.account());
    await u.newThread();
    console.log("4. New thread pressed:", await u.account());
    await page.screenshot({ path: L.T + "/p2b.png" });
    await send("Private several");
    console.log("5.", recent(3));
  }
  process.exit(0);
})().catch((e) => {
  console.error(String(e).slice(0, 600));
  process.exit(1);
});
