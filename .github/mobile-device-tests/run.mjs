#!/usr/bin/env node
/**
 * Installs a T3 Code client on a booted device, pairs it with a scripted server and runs flows.
 *
 *   node run.mjs --repo <checkout> --platform <ios|android> --client <expo|nitro> \
 *     --device <udid|serial> --out <directory> [--flows a,b]
 */
import * as NodeChildProcess from "node:child_process";
import * as NodeFS from "node:fs";
import * as NodeOS from "node:os";
import * as NodePath from "node:path";
import * as NodeUtil from "node:util";
import { App } from "./app.mjs";
import { startEnvironment, stopAll } from "./environment.mjs";
import { METRO_PORT, startMetro } from "./metro.mjs";

const execute = NodeUtil.promisify(NodeChildProcess.execFile);
const flowDirectory = NodePath.join(import.meta.dirname, "flows");

const { values } = NodeUtil.parseArgs({
  options: {
    repo: { type: "string" },
    platform: { type: "string" },
    client: { type: "string" },
    device: { type: "string" },
    out: { type: "string" },
    flows: { type: "string", default: "" },
  },
});
const { platform, client, device } = values;
const repo = NodePath.resolve(values.repo);
const out = NodePath.resolve(values.out);
NodeFS.mkdirSync(out, { recursive: true });

const available = NodeFS.readdirSync(flowDirectory).map((file) => file.replace(/\.mjs$/, ""));
const requested = values.flows.split(",").flatMap((name) => name.trim() || []);
const unknown = requested.filter((name) => !available.includes(name));
if (unknown.length) throw new Error(`No flow ${unknown}. Flows: ${available.join(", ")}`);
const flows = requested.length ? requested : available;

const results = [];
const app = new App({ repo, platform, client, device, out });
async function step(name, action) {
  console.log(`▶ ${name}`);
  const started = Date.now();
  try {
    await action();
  } catch (error) {
    results.push({ name, error: error.message });
    console.log(`✗ ${name}: ${error.message}`);
    await app.screenshotFailure().catch(() => undefined);
    throw error;
  }
  results.push({ name });
  console.log(`✓ ${name} (${Math.round((Date.now() - started) / 1000)}s)`);
}

/** Prints the end of a log, so a failed run can be read without downloading anything. */
function printLog(name) {
  const file = NodePath.join(out, name);
  if (!NodeFS.existsSync(file)) return;
  const lines = NodeFS.readFileSync(file, "utf8").trimEnd().split("\n").slice(-60);
  console.log(`::group::End of ${name}\n${lines.join("\n")}\n::endgroup::`);
}

/** Lets app links open without iOS asking first. */
async function approveScheme() {
  const defaults = ["simctl", "spawn", device, "defaults", "write"];
  const domain = "com.apple.launchservices.schemeapproval";
  const key = `com.apple.CoreSimulator.CoreSimulatorBridge-->${app.scheme}`;
  await execute("xcrun", [...defaults, domain, key, "-string", app.bundleId]);
}

try {
  let environment;
  await step("Start the server and Metro", async () => {
    environment = await startEnvironment({
      repo,
      out,
      root: NodeFS.mkdtempSync(NodePath.join(NodeOS.tmpdir(), "t3-")),
    });
    await startMetro({ repo, client, platform, out });
  });
  await step("Install the app", async () => {
    const install = ["scripts/mobile-native-client.ts", "ensure", platform, device];
    await execute(process.execPath, [...install, "--app", client], { cwd: repo });
    if (platform === "ios") {
      await approveScheme();
      await app.prepareSimulator();
      return;
    }
    for (const port of [METRO_PORT, environment.port])
      await execute("adb", ["-s", device, "reverse", `tcp:${port}`, `tcp:${port}`]);
  });
  await step("Open and pair the app", async () => {
    // The home screen lists threads, so this title shows that the app reached the server.
    await environment.askToRun("Paired with the server", { command: "true" });
    await app.launch(`http://127.0.0.1:${METRO_PORT}`);
    // The welcome screen, or the empty home screen of a build without T3 Connect settings.
    await app.waitFor(/Connect locally instead|Add environment/, 180_000);
    await app.screenshot("launched");
    const query = new URLSearchParams({
      pairingUrl: await environment.pairingUrl(),
      autoConnect: "1",
    });
    await app.open(`connections/new?${query}`);
    // The Nitro client only fills the form in, and returns to Settings once it is submitted.
    if (client === "nitro") {
      await app.waitFor("Or enter the address and code");
      await app.press("Add environment");
      await app.waitFor("Environments");
      await app.press("Chats");
    }
    await app.waitFor("Paired with the server", 120_000);
    await app.screenshot("paired");
  });
  for (const flow of flows) {
    const { default: run } = await import(NodePath.join(flowDirectory, `${flow}.mjs`));
    await run({ app, environment, step: (name, action) => step(`${flow}: ${name}`, action) });
  }
} catch {
  process.exitCode = 1;
  const log = await app.log().catch((error) => error.message);
  NodeFS.writeFileSync(NodePath.join(out, "app.log"), log);
  for (const name of ["server.log", "metro.log", "app.log"]) printLog(name);
} finally {
  await app.agent("close").catch(() => undefined);
  stopAll();
}

const summary = [
  `### ${client} on ${platform}`,
  "",
  ...results.map(
    ({ name, error }) => `- ${error ? "❌" : "✅"} ${name}${error ? `: ${error}` : ""}`,
  ),
  "",
].join("\n");
if (process.env.GITHUB_STEP_SUMMARY && NodeFS.existsSync(process.env.GITHUB_STEP_SUMMARY))
  NodeFS.appendFileSync(process.env.GITHUB_STEP_SUMMARY, summary);
process.exit();
