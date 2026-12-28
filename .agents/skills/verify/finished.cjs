// finished.cjs [part ...]: builds apps/web and walks check.cjs on that build in a hidden browser, with new data and free
// stand-in accounts. For computers where desktop.sh can't run or would open windows in somebody's way. It leaves nothing
// running. When every part passed and nothing was uncommitted, publish.cjs may publish this build.
const { execFileSync, spawn } = require("node:child_process");
const fs = require("node:fs");
const net = require("node:net");
const path = require("node:path");
const { pathToFileURL } = require("node:url");
const { fingerprint, stampFile } = require("../../custom-frontend/build.cjs");

const root = path.resolve(__dirname, "../../..");
/** These need a quiet app, so they share one server. The others share a second one at the same time. */
const QUIET = ["start", "connection", "limits", "needs-me"];
// T3 Code tells its agents where the user's real installation is. Nothing here may find it.
const env = Object.fromEntries(
  Object.entries(process.env).filter(([name]) => !/^T3(CODE)?_/.test(name)),
);
env.T3CODE_TELEMETRY_ENABLED = "false";

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
const running = new Set();
const stop = async (child) => {
  if (!running.has(child)) return;
  const ended = new Promise((resolve) => child.once("exit", resolve));
  child.kill();
  const timer = setTimeout(() => child.kill("SIGKILL"), 10_000);
  await ended;
  clearTimeout(timer);
};
process.on("exit", () => running.forEach((child) => child.kill("SIGKILL")));
for (const signal of ["SIGINT", "SIGTERM", "SIGHUP"]) process.on(signal, () => process.exit(1));

/** Runs a command to its end, with its output in `log`. */
const run = (command, args, log, cwd = root) =>
  new Promise((resolve) => {
    const file = fs.openSync(log, "a");
    const child = spawn(command, args, { cwd, env, stdio: ["ignore", file, file] });
    running.add(child);
    child.on("error", (error) => fs.writeSync(file, String(error)));
    child.on("close", (code) => {
      running.delete(child);
      fs.closeSync(file);
      resolve(code === 0);
    });
  });
const mustRun = async (what, command, args, log, cwd) => {
  if (await run(command, args, log, cwd)) return;
  const end = fs.readFileSync(log, "utf8").trimEnd().split("\n").slice(-15).join("\n");
  throw new Error(`${what} failed:\n${end}`);
};

/** Without `--dev-url` this is a server as users have it, which serves apps/web/dist. */
const serve = async (folder, ...options) => {
  const port = await new Promise((resolve) => {
    const probe = net.createServer().listen(0, "127.0.0.1", () => {
      const { port: free } = probe.address();
      probe.close(() => resolve(free));
    });
  });
  const log = path.join(folder, options.length > 0 ? "seeding.log" : "server.log");
  const file = fs.openSync(log, "w");
  const address = ["--host", "127.0.0.1", "--port", String(port), "--no-browser"];
  const child = spawn(
    process.execPath,
    ["apps/server/src/bin.ts", "serve", "--base-dir", `${folder}/home`, ...address, ...options],
    { cwd: root, env, stdio: ["ignore", file, file] },
  );
  running.add(child);
  child.once("exit", () => running.delete(child));
  // The port answers earlier, before the server knows its accounts.
  for (const end = Date.now() + 90_000; ; await sleep(200)) {
    if (fs.readFileSync(log, "utf8").includes("server is ready")) return child;
    if (!running.has(child) || Date.now() > end)
      throw new Error(`the server did not start, see ${log}`);
  }
};

async function main() {
  const wanted = process.argv.slice(2);
  const settings = path.join(__dirname, "settings.json");
  const { providerInstances } = JSON.parse(fs.readFileSync(settings, "utf8"));
  const drivers = pathToFileURL(path.join(root, "apps/server/src/provider/builtInDrivers.ts")).href;
  const { BUILT_IN_DRIVERS } = await import(drivers);
  const isOn = BUILT_IN_DRIVERS.map(({ driverKind }) => driverKind).filter(
    (kind) => kind !== "acpRegistry" && providerInstances[kind]?.enabled !== false,
  );
  if (isOn.length > 0)
    throw new Error(`${isOn.join(", ")} could use a real account: switch it off in ${settings}`);

  // Short, because the path of a socket can only have about a hundred characters.
  const folder = fs.mkdtempSync(path.join(fs.realpathSync("/tmp"), "t3-check-"));
  const [first, second] = ["a", "b"].map((name) => path.join(folder, name));
  console.log(`building; the logs are in ${folder}`);
  await mustRun("the build", "vp", ["build"], `${folder}/build.log`, path.join(root, "apps/web"));

  fs.mkdirSync(`${first}/home/userdata`, { recursive: true });
  fs.copyFileSync(settings, `${first}/home/userdata/settings.json`);
  // Only a development server registers the account that the stand-ins are copied from.
  const seeding = await serve(first, "--dev-url", "http://127.0.0.1:9");
  await mustRun("seed.sh", "bash", [path.join(__dirname, "seed.sh"), first], `${folder}/seed.log`);
  await stop(seeding);

  const parts = fs
    .readdirSync(path.join(__dirname, "parts"))
    .map((file) => path.parse(file).name)
    .filter((name) => !QUIET.includes(name));
  const halves = [[first, wanted.length > 0 ? wanted : QUIET]];
  if (wanted.length === 0) {
    fs.cpSync(`${first}/home`, `${second}/home`, { recursive: true });
    fs.symlinkSync(`${first}/repos`, `${second}/repos`);
    halves.push([second, parts]);
  }
  const passed = await Promise.all(
    halves.map(async ([place, names]) => {
      const server = await serve(place);
      const log = path.join(place, "check.log");
      const check = [path.join(__dirname, "check.cjs"), place, ...names];
      const isFine = await run(process.execPath, check, log);
      await stop(server);
      console.log(fs.readFileSync(log, "utf8").trimEnd());
      return isFine;
    }),
  );
  if (!passed.every(Boolean)) throw new Error(`not everything passed, see ${folder}`);
  fs.rmSync(folder, { recursive: true });

  const git = (...args) => execFileSync("git", args, { cwd: root, encoding: "utf8" }).trim();
  if (wanted.length > 0 || git("status", "--porcelain") !== "")
    return console.log("fine, but not to be published: some parts or a commit are missing");
  const build = fingerprint(path.join(root, "apps/web/dist"));
  fs.writeFileSync(stampFile(root), JSON.stringify({ commit: git("rev-parse", "HEAD"), build }));
  console.log("all parts passed on this build");
}

main().then(
  () => process.exit(0),
  (error) => {
    console.error(String(error.message ?? error));
    process.exit(1);
  },
);
