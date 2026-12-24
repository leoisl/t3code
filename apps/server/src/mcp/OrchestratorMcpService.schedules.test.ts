import { expect, it } from "@effect/vitest";
import { EnvironmentId, ProjectId, ThreadId } from "@t3tools/contracts/baseSchemas";
import type { Project } from "@t3tools/contracts/project";
import { ProviderInstanceId } from "@t3tools/contracts/providerInstance";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as SqlClient from "effect/sql/SqlClient";

import * as McpToolkitSupport from "../../testkit/McpToolkitSupport.ts";
import * as ThreadManagement from "../orchestration-v2/ThreadManagementService.ts";
import { descriptorOf } from "../peer/PeerLinks.testkit.ts";
import * as Projects from "../project/ProjectService.ts";
import * as Schedules from "../scheduledTasks/ScheduledTaskService.ts";
import type { McpInvocationScope } from "./McpInvocationContext.ts";
import { idleThreadProjection, liveThreadShell } from "./McpToolAccess.testkit.ts";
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

const sourceProject = ProjectId.make("project");
const destinationProject = ProjectId.make("destination");
const sourceThread = ThreadId.make("source-thread");
const destinationThread = ThreadId.make("destination-thread");
const threadShell = (id: ThreadId) => ({
  ...liveThreadShell(id),
  projectId: id === destinationThread ? destinationProject : sourceProject,
});

const layerProjectMove = Mcp.layer.pipe(
  // Fresh: the core layer already built one over the real threads.
  Layer.provideMerge(Layer.fresh(Schedules.layer)),
  Layer.provide(
    Layer.mergeAll(
      Layer.effect(
        Projects.ProjectService,
        Effect.map(Projects.ProjectService, (real) => ({
          ...real,
          getById: (id: ProjectId) =>
            Effect.succeed(
              id === destinationProject
                ? Option.some({ id, workspaceRoot: "/projects/destination" } as Project)
                : Option.none(),
            ),
        })),
      ),
      Layer.effect(
        ThreadManagement.ThreadManagementService,
        Effect.map(ThreadManagement.ThreadManagementService, (real) => ({
          ...real,
          getThreadShell: (id: ThreadId) => Effect.succeed(threadShell(id)),
          getThreadRecords: (id: ThreadId) => Effect.succeed(idleThreadProjection(threadShell(id))),
        })),
      ),
    ),
  ),
  Layer.provideMerge(layerCore),
);

const threadCaller = (threadId: ThreadId, provider = "codex"): McpInvocationScope => ({
  ...client,
  client: undefined,
  thread: {
    threadId,
    providerSessionId: "test",
    providerInstanceId: ProviderInstanceId.make(provider),
  },
});

it.effect.each([
  { name: "new thread per run", bound: false, bindToCurrentThread: undefined },
  { name: "leaves the old project's thread", bound: true, bindToCurrentThread: undefined },
  { name: "binds the caller's thread", bound: true, bindToCurrentThread: true },
])("moving a task to another project keeps its state: $name", ({ bound, bindToCurrentThread }) =>
  Effect.gen(function* () {
    const { schedules, id } = yield* fixture;
    const sql = yield* SqlClient.SqlClient;
    yield* sql`UPDATE scheduled_tasks SET thread_id = ${bound ? sourceThread : null},
      thread_mode = ${bound ? "continue" : "new_thread"}, send_mode = 'auto', run_count = 3
      WHERE task_id = ${id}`;
    const before = (yield* schedules.list()).tasks[0]!;
    const mcp = yield* Mcp.OrchestratorMcpService;
    yield* mcp.updateScheduledTask(threadCaller(destinationThread), {
      scheduledTaskId: id,
      projectId: destinationProject,
      bindToCurrentThread,
    });
    expect((yield* schedules.list()).tasks[0]).toEqual({
      ...before,
      projectId: destinationProject,
      threadId: bindToCurrentThread ? destinationThread : null,
      workspaceStrategy: bindToCurrentThread
        ? { type: "root" }
        : { type: "worktree", baseRef: "main", startFromOrigin: true },
    });
  }).pipe(Effect.provide(layerProjectMove)),
);

it.effect.each([
  {
    name: "the caller's run is over",
    provider: "stale-provider",
    gateScript: null,
    code: "parent_not_active",
  },
  {
    name: "the host runs its gate script",
    provider: "codex",
    gateScript: "./check.sh",
    code: "invalid_request",
  },
])("refuses to move a task to another project: $name", ({ provider, gateScript, code }) =>
  Effect.gen(function* () {
    const { schedules, id } = yield* fixture;
    const sql = yield* SqlClient.SqlClient;
    yield* sql`UPDATE scheduled_tasks SET gate_script = ${gateScript} WHERE task_id = ${id}`;
    const before = yield* schedules.list();
    const mcp = yield* Mcp.OrchestratorMcpService;
    const error = yield* mcp
      .updateScheduledTask(threadCaller(sourceThread, provider), {
        scheduledTaskId: id,
        projectId: destinationProject,
      })
      .pipe(Effect.flip);
    expect(error.code).toBe(code);
    expect(yield* schedules.list()).toEqual(before);
  }).pipe(Effect.provide(layerProjectMove)),
);
