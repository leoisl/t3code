import { expect, it } from "@effect/vitest";
import { EnvironmentId, ProjectId } from "@t3tools/contracts/baseSchemas";
import type { Project } from "@t3tools/contracts/project";
import { ProviderInstanceId } from "@t3tools/contracts/providerInstance";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as SqlClient from "effect/sql/SqlClient";

import * as McpToolkitSupport from "../../testkit/McpToolkitSupport.ts";
import { descriptorOf } from "../peer/PeerLinks.testkit.ts";
import * as Projects from "../project/ProjectService.ts";
import * as Schedules from "../scheduledTasks/ScheduledTaskService.ts";
import type { McpInvocationScope } from "./McpInvocationContext.ts";
import * as Mcp from "./OrchestratorMcpService.ts";

const environment = descriptorOf("schedule-test", "Schedule test");

const layerCore = McpToolkitSupport.makeMcpTestBaseLayer({
  prefix: "t3-mcp-schedules-test-",
  name: "mcp-schedules-test",
  environmentDescriptor: environment,
});

const client: McpInvocationScope = {
  environmentId: EnvironmentId.make("schedule-test"),
  requestNamespace: "client",
  thread: undefined,
  client: { sessionId: "client", label: "Test", access: "full-access" },
  capabilities: new Set(["orchestration"]),
  issuedAt: 1,
};

const fixture = Effect.gen(function* () {
  const schedules = yield* Schedules.ScheduledTaskService;
  const { task } = yield* schedules.upsert({
    title: "Scheduled review",
    prompt: "Review",
    projectId: ProjectId.make("project"),
    schedule: { type: "interval", everyMs: 60_000 },
    enabled: true,
    workspaceStrategy: { type: "root" },
    modelSelection: { instanceId: ProviderInstanceId.make("codex"), model: "test" },
    runtimeMode: "full-access",
    interactionMode: "default",
  });
  return { schedules, id: task.id };
});

it.effect("an MCP edit cannot recreate a concurrently deleted schedule", () =>
  Effect.gen(function* () {
    const { schedules, id } = yield* fixture;
    const editing = Schedules.ScheduledTaskService.of({
      ...schedules,
      list: () => schedules.list().pipe(Effect.tap(() => schedules.delete({ id }))),
    });
    const result = yield* Mcp.OrchestratorMcpService.pipe(
      Effect.flatMap((mcp) =>
        mcp.updateScheduledTask(client, { scheduledTaskId: id, enabled: false }),
      ),
      Effect.provide(Mcp.layer),
      Effect.provideService(Schedules.ScheduledTaskService, editing),
      Effect.result,
    );
    expect((yield* schedules.list()).tasks).toEqual([]);
    expect(result._tag).toBe("Failure");
  }).pipe(Effect.provide(layerCore)),
);

const destination = ProjectId.make("destination");

const layerMove = Mcp.layer.pipe(
  Layer.provide(
    Layer.effect(
      Projects.ProjectService,
      Effect.map(Projects.ProjectService, (real) => ({
        ...real,
        getById: (id: ProjectId) =>
          Effect.succeed(
            id === destination
              ? Option.some({ id, workspaceRoot: "/projects/destination" } as Project)
              : Option.none(),
          ),
      })),
    ),
  ),
  Layer.provideMerge(layerCore),
);

it.effect.each([
  {
    name: "checkout",
    threadId: null,
    workspace: `{"type":"existing_worktree","worktreePath":"/old"}`,
  },
  { name: "project's own checkout", threadId: null, workspace: `{"type":"root"}` },
  { name: "thread", threadId: "old-thread", workspace: `{"type":"root"}` },
])("a task moved to another project leaves its old $name", ({ threadId, workspace }) =>
  Effect.gen(function* () {
    const { schedules, id } = yield* fixture;
    const sql = yield* SqlClient.SqlClient;
    yield* sql`UPDATE scheduled_tasks SET thread_id = ${threadId}, thread_mode = 'continue',
      send_mode = 'auto', run_count = 3, workspace_strategy_json = ${workspace} WHERE task_id = ${id}`;
    const before = (yield* schedules.list()).tasks[0]!;
    const mcp = yield* Mcp.OrchestratorMcpService;
    yield* mcp.updateScheduledTask(client, { scheduledTaskId: id, projectId: destination });
    expect((yield* schedules.list()).tasks[0]).toEqual({
      ...before,
      projectId: destination,
      threadId: null,
      workspaceStrategy: { type: "worktree", baseRef: "main", startFromOrigin: true },
    });
  }).pipe(Effect.provide(layerMove)),
);

it.effect("an agent cannot move a task whose gate script the host runs", () =>
  Effect.gen(function* () {
    const { schedules, id } = yield* fixture;
    const sql = yield* SqlClient.SqlClient;
    yield* sql`UPDATE scheduled_tasks SET gate_script = './check.sh' WHERE task_id = ${id}`;
    const before = yield* schedules.list();
    const mcp = yield* Mcp.OrchestratorMcpService;
    const refused = yield* mcp
      .updateScheduledTask(client, { scheduledTaskId: id, projectId: destination })
      .pipe(Effect.flip);
    expect(refused.code).toBe("invalid_request");
    expect(yield* schedules.list()).toEqual(before);
  }).pipe(Effect.provide(layerMove)),
);
