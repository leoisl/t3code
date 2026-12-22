/** Drives one T3 Code client on a local simulator or emulator through agent-device. */
import * as NodeChildProcess from "node:child_process";
import * as NodeFS from "node:fs";
import * as NodePath from "node:path";
import * as NodeUtil from "node:util";
import { delay } from "./environment.mjs";

const execute = NodeUtil.promisify(NodeChildProcess.execFile);

const CLIENTS = {
  expo: {
    bundleId: { ios: "com.t3tools.t3code.dev", android: "com.t3tools.t3code.dev" },
    scheme: "t3code-dev",
  },
  nitro: {
    bundleId: { ios: "com.t3tools.nitrotrial.dev", android: "com.t3tools.nitrotrial" },
    scheme: "t3nitro-dev",
  },
};

export class App {
  constructor({ repo, platform, client, device, out }) {
    Object.assign(this, { repo, platform, client, device, out });
    this.bundleId = CLIENTS[client].bundleId[platform];
    this.scheme = CLIENTS[client].scheme;
    this.shots = [];
  }

  async agent(...args) {
    const result = await execute(
      process.execPath,
      [
        NodePath.join(this.repo, "scripts/node_modules/agent-device/bin/agent-device.mjs"),
        ...args,
        "--session",
        "device-tests",
        "--platform",
        this.platform,
        this.platform === "ios" ? "--udid" : "--serial",
        this.device,
        "--json",
      ],
      {
        cwd: this.repo,
        maxBuffer: 64 * 1024 * 1024,
        timeout: args[0] === "prepare" ? 1_200_000 : 300_000,
      },
    ).catch((error) => error);
    let reply;
    try {
      reply = JSON.parse(result.stdout);
    } catch {
      throw new Error(`agent-device ${args[0]}: ${result.stderr || result.message}`);
    }
    if (!reply.success) throw new Error(`agent-device ${args[0]}: ${reply.error?.message}`);
    return reply.data ?? {};
  }

  /** Builds the helper that drives a simulator, which takes minutes on a fresh Mac. */
  prepareSimulator() {
    return this.agent("prepare", "ios-runner", "--timeout", "1080000");
  }

  async launch(metro) {
    const keyboard = this.platform === "android" ? ["--no-test-ime"] : [];
    if (this.client === "nitro") {
      const flag =
        this.platform === "ios" ? ["-NitroUIDevServerURL"] : ["--es", "NitroUIDevServerURL"];
      const launch = [...flag, metro].flatMap((value) => ["--launch-args", value]);
      await this.agent(
        "open",
        this.bundleId,
        "--relaunch",
        "--no-snapshot",
        ...launch,
        ...keyboard,
      );
      return;
    }
    const query = new URLSearchParams({
      url: metro,
      disableOnboarding: "1",
      disableFab: "1",
      disableAutoLaunch: "1",
    });
    await this.agent("open", this.bundleId, "--no-snapshot", ...keyboard);
    await this.open(`expo-development-client/?${query}`);
  }

  /** Opens an app link, such as `threads/<environment>/<thread>`. */
  async open(path) {
    const url = `${this.scheme}://${path}`;
    if (this.platform === "android") {
      const quoted = `'${url.replaceAll("'", "%27")}'`;
      const view = ["am", "start", "-W", "-a", "android.intent.action.VIEW", "-d", quoted];
      await execute("adb", ["-s", this.device, "shell", ...view, this.bundleId]);
      return;
    }
    await execute("xcrun", ["simctl", "openurl", this.device, url]);
  }

  openThread(environmentId, threadId) {
    return this.open(
      `threads/${encodeURIComponent(environmentId)}/${encodeURIComponent(threadId)}`,
    );
  }

  async nodes() {
    return (await this.agent("snapshot")).nodes ?? [];
  }

  /**
   * Waits for an element whose label contains the text, or matches the expression, and returns
   * it: a button if there is one.
   */
  async waitFor(text, timeoutMs = 60_000) {
    const matchesText = (value) =>
      text instanceof RegExp ? text.test(value ?? "") : String(value ?? "").includes(text);
    const deadline = Date.now() + timeoutMs;
    let failure = "";
    while (Date.now() < deadline) {
      const nodes = await this.nodes().catch((error) => {
        failure = ` (${error.message})`;
        return [];
      });
      const matches = nodes.filter((node) => [node.label, node.value].some(matchesText));
      const button = matches.findLast((node) => /button/i.test(`${node.type} ${node.kind}`));
      const match = button ?? matches.at(-1);
      if (match) return match;
      await delay(1_000);
    }
    throw new Error(`${text} did not appear within ${timeoutMs / 1000}s${failure}`);
  }

  async press(text, timeoutMs) {
    const { ref } = await this.waitFor(text, timeoutMs);
    await this.agent("press", `@${String(ref).replace(/^@/, "")}`);
  }

  /** Saves what the screen looks like, and saves and logs what it exposes to accessibility. */
  async screenshot(name) {
    const file = `${String(this.shots.length + 1).padStart(2, "0")}-${name}`;
    const density = this.platform === "ios" ? ["--pixel-density", "2"] : [];
    await this.agent("screenshot", NodePath.join(this.out, `${file}.png`), ...density);
    this.shots.push(`${file}.png`);
    const nodes = await this.nodes().catch((error) => [{ label: error.message }]);
    const lines = nodes.map((node) =>
      [node.ref, node.type ?? node.kind, node.label, node.value].filter(Boolean).join(" | "),
    );
    const text = lines.join("\n");
    NodeFS.writeFileSync(NodePath.join(this.out, `${file}.txt`), `${text}\n`);
    console.log(`::group::Screen: ${file}\n${text}\n::endgroup::`);
    // TEMPORARY: a small copy in the log, to look at from where artifacts cannot be downloaded.
    const small = NodePath.join(this.out, `${file}-small.png`);
    await this.agent(
      "screenshot",
      small,
      ...(this.platform === "android" ? ["--scale", "0.3"] : []),
    );
    const encoded = NodeFS.readFileSync(small)
      .toString("base64")
      .replace(/.{1,4000}/g, "$&\n");
    console.log(`::group::Image: ${file}\n${encoded}::endgroup::`);
  }

  /** Saves the failing screen and, in the Nitro client, the errors behind its error badge. */
  async screenshotFailure() {
    await this.screenshot("failure");
    if (this.client !== "nitro") return;
    await this.press(/^\d+ errors?, \d+ warnings?$/, 5_000);
    await delay(2_000);
    await this.screenshot("failure-details");
  }

  /** The app's own log lines. */
  async log() {
    if (this.platform !== "android") return "";
    const adb = (...args) =>
      execute("adb", ["-s", this.device, ...args], { maxBuffer: 64 * 1024 * 1024 });
    const pid = (await adb("shell", "pidof", this.bundleId)).stdout.trim();
    return (await adb("logcat", "-d", "-v", "time", `--pid=${pid}`)).stdout;
  }
}
