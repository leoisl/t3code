/** An isolated T3 Code server in Supervised mode whose only model is the scripted agent. */
import * as NodeChildProcess from "node:child_process";
import * as NodeFS from "node:fs";
import * as NodeNet from "node:net";
import * as NodePath from "node:path";
import * as NodeUtil from "node:util";

const execute = NodeUtil.promisify(NodeChildProcess.execFile);
const PORT = 13790;
const PROVIDER = "scripted";

export const delay = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

export async function waitForPort(port, label, timeoutMs = 120_000) {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    const open = await new Promise((resolve) => {
      const socket = NodeNet.connect(port, "127.0.0.1");
      socket.once("connect", () => (socket.destroy(), resolve(true)));
      socket.once("error", () => resolve(false));
    });
    if (open) return;
    await delay(500);
  }
  throw new Error(`${label} did not listen on ${port} within ${timeoutMs / 1000}s`);
}

const children = [];

/** Starts a long-running child in its own group, so `stopAll` also stops what it spawned. */
export function start(command, args, { log, ...options }) {
  const output = NodeFS.openSync(log, "a");
  const child = NodeChildProcess.spawn(command, args, {
    ...options,
    detached: true,
    stdio: ["ignore", output, output],
  });
  child.on("exit", (code) => {
    if (code) console.error(`${args[0]} exited with ${code}; see ${log}`);
  });
  children.push(child);
}

export function stopAll() {
  for (const child of children) {
    try {
      process.kill(-child.pid, "SIGTERM");
    } catch {}
  }
}

export async function startEnvironment({ repo, root, out }) {
  const base = NodePath.join(root, "home");
  const project = NodePath.join(root, "acme-app");
  NodeFS.mkdirSync(NodePath.join(base, "userdata"), { recursive: true });
  NodeFS.mkdirSync(project, { recursive: true });
  NodeFS.writeFileSync(NodePath.join(project, "README.md"), "# acme app\n");
  const git = (...args) => execute("git", ["-C", project, ...args]);
  await git("init", "-q", "-b", "main");
  await git("add", "-A");
  await git("-c", "user.name=test", "-c", "user.email=test@example.com", "commit", "-qm", "init");
  NodeFS.writeFileSync(
    NodePath.join(base, "userdata/settings.json"),
    JSON.stringify({
      defaultRuntimeMode: "approval-required",
      providerInstances: {
        [PROVIDER]: {
          driver: "acpRegistry",
          displayName: "Scripted",
          config: {
            source: "local",
            commandPath: process.execPath,
            commandArgs: [NodePath.join(import.meta.dirname, "agent.mjs")],
          },
        },
      },
    }),
  );
  const cli = async (args, allowed = [0]) => {
    try {
      return (
        await execute(process.execPath, ["apps/server/src/bin.ts", ...args, "--base-dir", base], {
          cwd: repo,
        })
      ).stdout;
    } catch (error) {
      if (allowed.includes(error.code)) return error.stdout;
      throw new Error(`t3 ${args.slice(0, 2).join(" ")} failed: ${error.stderr || error.stdout}`, {
        cause: error,
      });
    }
  };
  const json = (text) => JSON.parse(text.slice(text.indexOf("{"), text.lastIndexOf("}") + 1));

  // Before the server starts: the CLI refuses while a server is still registering itself.
  await cli(["project", "add", project]);
  start(
    process.execPath,
    [
      "apps/server/src/bin.ts",
      "serve",
      "--host",
      "127.0.0.1",
      "--port",
      String(PORT),
      "--base-dir",
      base,
      "--no-browser",
    ],
    { cwd: repo, log: NodePath.join(out, "server.log") },
  );
  const origin = `http://127.0.0.1:${PORT}`;
  await waitForPort(PORT, "The T3 Code server");
  // It listens before it has loaded its own id.
  let environmentId;
  for (let attempt = 0; !environmentId; attempt++) {
    if (attempt === 60) throw new Error("The T3 Code server never reported its environment id");
    if (attempt > 0) await delay(1_000);
    const response = await fetch(`${origin}/.well-known/t3/environment`).catch(() => undefined);
    if (response?.ok) ({ environmentId } = await response.json());
  }

  return {
    port: PORT,
    environmentId,
    /** Starts a turn that asks to run a command and returns once it waits for an answer. */
    async askToRun(title, script) {
      const prompt = `${title} [[command: ${JSON.stringify(script)}]]`;
      const target = ["--provider", PROVIDER, "--model", "scripted"];
      for (let attempt = 1; ; attempt++) {
        try {
          // Exit 2: the turn waits on the approval.
          const args = ["thread", "start", project, prompt, "--title", title, ...target];
          return json(await cli([...args, "--wait", "--json"], [0, 2])).threadId;
        } catch (error) {
          // The model list arrives with the provider's background probe.
          if (attempt === 30 || !/not advertised/i.test(error.message)) throw error;
          await delay(2_000);
        }
      }
    },
    thread: async (threadId) => json(await cli(["thread", "show", threadId, "--json"])),
    async pairingUrl() {
      const args = ["auth", "pairing", "create", "--base-url", origin, "--ttl", "15m", "--json"];
      return json(await cli(args)).pairUrl;
    },
  };
}
