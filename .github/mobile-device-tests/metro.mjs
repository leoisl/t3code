/** Serves a client's JavaScript from the checkout under test. */
import * as NodeChildProcess from "node:child_process";
import * as NodePath from "node:path";
import * as NodeUtil from "node:util";
import { start, waitForPort } from "./environment.mjs";

const execute = NodeUtil.promisify(NodeChildProcess.execFile);
export const METRO_PORT = 8081;
const origin = `http://127.0.0.1:${METRO_PORT}`;

async function bundleUrl(client, platform) {
  if (client === "nitro") return `${origin}/app.js?platform=${platform}`;
  // The manifest names the bundle with the same options the app asks for.
  const headers = { accept: "application/expo+json", "expo-platform": platform };
  const manifest = await (await fetch(origin, { headers })).json();
  return manifest.launchAsset.url;
}

/** Returns once the bundle is built: the apps give up on a first build that takes too long. */
export async function startMetro({ repo, client, platform, out }) {
  const log = NodePath.join(out, "metro.log");
  if (client === "nitro") {
    const cwd = NodePath.join(repo, "apps/mobile-nitro");
    // The app imports generated modules, which a restored native client does not bring along.
    await execute("vp", ["exec", "nitro-ui", "prepare"], { cwd, maxBuffer: 64 * 1024 * 1024 });
    start("vp", ["run", "start"], { cwd, log });
  } else {
    const args = ["exec", "expo", "start", "--dev-client", "--scheme", "t3code-dev"];
    start("vp", [...args, "--localhost", "--port", String(METRO_PORT)], {
      cwd: NodePath.join(repo, "apps/mobile"),
      log,
      env: { ...process.env, APP_VARIANT: "development", CI: "1", EXPO_NO_METRO_LAZY: "1" },
    });
  }
  await waitForPort(METRO_PORT, "Metro");
  const url = await bundleUrl(client, platform);
  await execute("curl", ["-fsS", "--max-time", "900", "-o", "/dev/null", url]);
}
