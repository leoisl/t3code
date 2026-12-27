const L = require("./lib.cjs");
const { DatabaseSync } = require("node:sqlite");
(async () => {
  const { pages, context } = await L.connect();
  const page = pages[0];
  const u = L.ui(page);
  const id = L.thread("Planner2", "tree_work", "tree", "go");
  await L.sleep(3000);
  const d = new DatabaseSync(L.data + "/userdata/statev2.sqlite", { timeout: 5000 });
  d.prepare(
    "UPDATE orchestration_v2_projection_threads SET payload_json = json_set(payload_json, '$.interactionMode', 'plan') WHERE thread_id = ?",
  ).run(id);
  const item = d
    .prepare(
      "SELECT * FROM orchestration_v2_projection_turn_items WHERE thread_id = ? AND type = 'assistant_message'",
    )
    .get(id);
  const p = JSON.parse(item.payload_json);
  const planId = "plan:test:" + id;
  const base = {
    ...p,
    id: p.id + ":plan",
    type: "proposed_plan",
    planId,
    markdown: "# The plan\n\n1. Do it.",
    streaming: false,
    ordinal: p.ordinal + 1,
  };
  delete base.text;
  delete base.messageId;
  const cols = {
    ...item,
    turn_item_id: base.id,
    type: "proposed_plan",
    ordinal: base.ordinal,
    payload_json: JSON.stringify(base),
  };
  d.prepare(
    `INSERT INTO orchestration_v2_projection_turn_items (${Object.keys(cols).join(",")}) VALUES (${Object.keys(
      cols,
    )
      .map(() => "?")
      .join(",")})`,
  ).run(...Object.values(cols));
  d.prepare("INSERT INTO orchestration_v2_projection_plans VALUES (?,?,?,?,?,?,?)").run(
    planId,
    id,
    p.runId,
    p.nodeId,
    "proposed_plan",
    "active",
    JSON.stringify({
      id: planId,
      threadId: id,
      runId: p.runId,
      nodeId: p.nodeId,
      status: "active",
      kind: "proposed_plan",
      markdown: base.markdown,
    }),
  );
  d.close();
  L.t3(
    "thread",
    "configure",
    "--base-dir",
    L.data,
    "--provider",
    "tree_work",
    "--model",
    "tree",
    id,
  );
  await L.sleep(1000);
  console.log(
    "card:",
    await L.goToCard(page, "Planner2"),
    (await page.locator('section[aria-label="Planner2"]').innerText())
      .replace(/\s+/g, " ")
      .slice(0, 200),
  );
  await page.screenshot({ path: L.T + "/n4.png" });
  const spy = await L.spy(page, context);
  await u.pause(1200);
  await page.getByRole("button", { name: "Implement plan" }).click({ timeout: 5000 });
  await u.pause(4000);
  for (const f of spy.grep(/dispatchCommand/)) console.log("SENT", f.slice(0, 700));
  console.log(
    "mode of the thread after it:",
    L.byTitle("Planner2").interactionMode,
    "| turns",
    L.sql("SELECT count(*) n FROM orchestration_v2_projection_runs WHERE thread_id=?", id)[0].n,
  );
  process.exit(0);
})().catch((e) => {
  console.error(String(e).slice(0, 900));
  process.exit(1);
});
