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
import { App, CLIENTS } from "./app.mjs";
import { start, startEnvironment, waitForPort } from "./environment.mjs";

const execute = NodeUtil.promisify(NodeChildProcess.execFile);
const METRO_PORT = 8081;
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
    await app.screenshot("failure").catch(() => undefined);
    throw error;
  }
  results.push({ name });
  console.log(`✓ ${name} (${Math.round((Date.now() - started) / 1000)}s)`);
}

function startMetro() {
  const directory = NodePath.join(repo, CLIENTS[client].directory);
  const log = NodePath.join(out, "metro.log");
  if (client === "nitro") return start("vp", ["run", "start"], { cwd: directory, log });
  const args = ["exec", "expo", "start", "--dev-client", "--scheme", CLIENTS.expo.scheme];
  return start("vp", [...args, "--localhost", "--port", String(METRO_PORT)], {
    cwd: directory,
    log,
    env: { ...process.env, APP_VARIANT: "development", CI: "1", EXPO_NO_METRO_LAZY: "1" },
  });
}

/** Lets app links open without iOS asking first. */
async function approveScheme() {
  const defaults = ["simctl", "spawn", device, "defaults", "write"];
  const domain = "com.apple.launchservices.schemeapproval";
  const key = `com.apple.CoreSimulator.CoreSimulatorBridge-->${app.scheme}`;
  await execute("xcrun", [...defaults, domain, key, "-string", app.bundleId]);
}

const stops = [];
try {
  let environment;
  await step("Start the server and Metro", async () => {
    stops.push(startMetro());
    environment = await startEnvironment({
      repo,
      out,
      root: NodeFS.mkdtempSync(NodePath.join(NodeOS.tmpdir(), "t3-")),
    });
    stops.push(environment.stop);
    await waitForPort(METRO_PORT, "Metro");
    if (client === "expo") {
      const bundle = `index.bundle?platform=${platform}&dev=true&minify=false`;
      const url = `http://127.0.0.1:${METRO_PORT}/apps/mobile/${bundle}`;
      await execute("curl", ["-fsS", "--max-time", "600", "-o", "/dev/null", url]);
    }
  });
  await step("Install the app", async () => {
    const install = ["scripts/mobile-native-client.ts", "ensure", platform, device];
    await execute(process.execPath, [...install, "--app", client], { cwd: repo });
    if (platform === "ios") return approveScheme();
    for (const port of [METRO_PORT, environment.port])
      await execute("adb", ["-s", device, "reverse", `tcp:${port}`, `tcp:${port}`]);
  });
  await step("Open and pair the app", async () => {
    await app.launch(`http://127.0.0.1:${METRO_PORT}`);
    await app.waitFor("T3", 180_000);
    await app.screenshot("launched");
    const query = new URLSearchParams({
      pairingUrl: await environment.pairingUrl(),
      autoConnect: "1",
    });
    await app.open(`connections/new?${query}`);
    // The Nitro client fills the form in and leaves adding it to the person.
    if (client === "nitro") await app.press("Add environment");
    await app.waitFor("acme-app", 120_000);
    await app.screenshot("paired");
  });
  for (const flow of flows) {
    const { default: run } = await import(NodePath.join(flowDirectory, `${flow}.mjs`));
    await run({ app, environment, step: (name, action) => step(`${flow}: ${name}`, action) });
  }
} catch {
  process.exitCode = 1;
} finally {
  await app.agent("close").catch(() => undefined);
  for (const stop of stops) stop();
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
