import { ProviderDriverKind, ProviderInstanceId } from "@t3tools/contracts";
import { writeFakeCli } from "@t3tools/provider-testing/fakeCli";
import { expect } from "e2e";
import * as Effect from "effect/Effect";
import * as Path from "effect/Path";

import { T3_HOME } from "../e2e.config.ts";
import { makeState, rpcClient, runPromise, test, WEB } from "./t3.ts";

const REPLY = "I published the page.";
// Answers a prompt with the frames Claude Code sends when a publish arms the live-updates watcher.
const CLAUDE = `
import { randomUUID } from "node:crypto";
import { createInterface } from "node:readline";

if (process.argv.includes("--version")) {
  console.log("2.1.355 (Claude Code)");
  process.exit(0);
}
const flag = (name) => process.argv[process.argv.indexOf(name) + 1];
const session_id = process.argv.includes("--session-id") ? flag("--session-id") : randomUUID();
const send = (frame) => process.stdout.write(JSON.stringify(frame) + "\\n");
const emit = (frame) => send({ uuid: randomUUID(), session_id, ...frame });
const watcher = {
  task_id: "scg05h6s5",
  task_type: "monitor_ws",
  ambient: true,
  description: "live updates for artifact https://claude.ai/artifact/demo (auto-armed on publish)",
};
for await (const line of createInterface({ input: process.stdin })) {
  const message = JSON.parse(line);
  if (message.type === "control_request") {
    const response = message.request.subtype === "initialize"
      ? { commands: [], agents: [], models: [], output_style: "default", available_output_styles: ["default"], account: { email: "scenario@example.invalid", subscriptionType: "max" } }
      : { effective: {}, sources: [], added: [], removed: [], errors: {} };
    send({ type: "control_response", response: { subtype: "success", request_id: message.request_id, response } });
  } else if (message.type === "user") {
    emit({ type: "system", subtype: "init", claude_code_version: "2.1.355", cwd: process.cwd(), model: "claude-haiku-5-5", permissionMode: "default", apiKeySource: "none", tools: [], mcp_servers: [], slash_commands: [], skills: [], plugins: [], output_style: "default" });
    emit({ ...message, isReplay: true });
    emit({ type: "system", subtype: "background_tasks_changed", tasks: [watcher] });
    emit({ type: "system", subtype: "task_started", ...watcher });
    emit({ type: "assistant", parent_tool_use_id: null, message: { id: "msg_" + randomUUID(), type: "message", role: "assistant", model: "claude-haiku-5-5", content: [{ type: "text", text: ${JSON.stringify(REPLY)} }], stop_reason: "end_turn", usage: { input_tokens: 1, output_tokens: 1 } } });
    emit({ type: "result", subtype: "success", is_error: false, num_turns: 1, duration_ms: 1, duration_api_ms: 1, result: ${JSON.stringify(REPLY)}, stop_reason: "end_turn", total_cost_usd: 0, usage: { input_tokens: 1, output_tokens: 1 }, modelUsage: {}, permission_denials: [] });
  }
}
`;

test(
  "A Claude thread finishes after publishing an artifact whose updates it still watches",
  WEB,
  async ({ t3, app, screen }) => {
    const project = await t3.project("demo");
    const instanceId = ProviderInstanceId.make("claude-artifact-demo");
    await runPromise(
      Effect.gen(function* () {
        const path = yield* Path.Path;
        const binaryPath = writeFakeCli({
          directory: path.join(T3_HOME, "bin"),
          name: "claude-artifact-demo",
          source: CLAUDE,
        });
        const client = yield* rpcClient(T3_HOME, app.baseUrl ?? "");
        yield* client["server.updateSettings"]({
          patch: {},
          providerInstanceMutation: {
            operation: "upsert",
            instanceId,
            instance: {
              driver: ProviderDriverKind.make("claudeAgent"),
              displayName: "Demo Claude",
              enabled: true,
              config: { binaryPath, homePath: path.join(T3_HOME, "claude-artifact-demo-home") },
            },
          },
        });
      }).pipe(Effect.scoped),
    );
    try {
      const started = await runPromise(
        makeState(T3_HOME).cli([
          "thread",
          "start",
          project,
          "Publish the page.",
          "--title",
          "Publish the page",
          "--provider",
          instanceId,
          "--model",
          "claude-haiku-5-5",
          "--json",
        ]),
      );
      await t3.open(JSON.parse(started.stdout) as { threadId: string });
      await screen.getByText(REPLY, { exact: true }).first().waitFor({ timeout: 60_000 });
      try {
        // The row names a status such as Waiting only while the thread still has work.
        await expect(
          screen.getByRole("button", { name: "Publish the page, demo", exact: true }),
        ).toBeVisible();
      } finally {
        await app.screenshot("thread-after-publishing");
      }
    } finally {
      await runPromise(
        Effect.gen(function* () {
          const client = yield* rpcClient(T3_HOME, app.baseUrl ?? "");
          yield* client["server.updateSettings"]({
            patch: {},
            providerInstanceMutation: { operation: "remove", instanceId },
          });
        }).pipe(Effect.scoped),
      );
    }
  },
);
