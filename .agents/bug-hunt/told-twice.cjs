const L = require("./lib.cjs");
(async () => {
  const one = (await L.connect(9444)).pages[0],
    two = (await L.connect(9445)).pages[0];
  await one.goto("http://127.0.0.1:5733/");
  await two.goto("about:blank");
  await L.sleep(6000);
  const id = L.thread("Later", "tree_work", "tree", `launch FastL @${L.BP}~${L.B}`);
  await L.until("asleep", 20000, () => L.byTitle("Later")?.snoozedUntil);
  await L.sleep(3000);
  L.t3B("thread", "settle", L.byTitleB("FastL").id);
  await L.until("parent told", 20000, () => L.userMessages(id).length === 2);
  await L.sleep(4000);
  await two.goto("http://127.0.0.1:5733/");
  await L.sleep(30000);
  for (const m of L.userMessages(id))
    console.log("  ", m.at, m.text.replace(/\s+/g, " ").slice(0, 95));
  process.exit(0);
})().catch((e) => {
  console.error(String(e).slice(0, 700));
  process.exit(1);
});
