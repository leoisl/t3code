// check.cjs FOLDER [desktop] [part ...]: walks the custom frontend's own features in the running app, all parts or
// those named, and prints one line per case. Needs the dev server on FOLDER/home with the data of seed.sh or, with
// "desktop", the app from desktop.sh.
const fs = require("node:fs");
const path = require("node:path");
const { createApp } = require("./app.cjs");
const { lastLook } = require("./lastLook.cjs");

// `start` and `needs-me` need a quiet app. They come first, and after a part that starts no threads.
const ORDER = ["start", "connection", "limits", "needs-me"];
const names = fs.readdirSync(path.join(__dirname, "parts")).map((file) => path.parse(file).name);
const all = [...ORDER, ...names.filter((name) => !ORDER.includes(name))];

async function main() {
  const [folder, ...words] = process.argv.slice(2);
  const wanted = words.filter((word) => word !== "desktop");
  const unknown = wanted.filter((name) => !all.includes(name));
  if (!folder || unknown.length > 0)
    throw new Error(`check.cjs FOLDER [desktop] [part ...], with the parts ${all.join(", ")}`);
  const app = createApp(path.resolve(folder), words.includes("desktop"));
  const seconds = (since) => `${Math.round((Date.now() - since) / 1000)} s`;
  const begin = Date.now();
  // Not meanwhile: it would settle the children that a part has just started.
  await app.clear();
  let tidied;
  for (const name of wanted.length > 0 ? wanted : all) {
    const since = Date.now();
    console.log(`-- ${name}`);
    // `before` starts threads that need no window, whose rows are then there at once. `prepare` changes the window
    // before it loads (`isRouted` if that includes its socket), and `stuckWait` replaces the two minutes until a
    // parent is told about a stuck child. With `needsQuiet`, the part before is tidied up first, and not meanwhile.
    const part = require(`./parts/${name}.cjs`);
    try {
      if (part.needsQuiet) await tidied;
      const threads = await part.before?.(app);
      await app.open(part);
      await part.run(app, threads);
    } catch (error) {
      app.report(`${name} stopped`, false, error.message ?? error);
      // What the window showed then.
      await app.page?.screenshot({ path: path.join(folder, `${name}.png`) }).catch(() => {});
    }
    await app.close();
    // A quick part after a slow one must not hide that the slow one is still being tidied up.
    tidied = Promise.all([tidied, app.tidy()]);
    console.log(`   ${seconds(since)}`);
  }
  await tidied;
  console.log("-- a last look at the database");
  lastLook(app);
  await app.quit();
  console.log(`${app.failed === 0 ? "all fine" : `${app.failed} failed`}, ${seconds(begin)}`);
  process.exit(app.failed === 0 ? 0 : 1);
}

main().catch((error) => {
  console.error(String(error.message ?? error).slice(0, 800));
  process.exit(1);
});
