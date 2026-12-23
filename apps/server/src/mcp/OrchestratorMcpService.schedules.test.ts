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
import * as Git from "../vcs/GitVcsDriver.ts";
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

const layerTwoProjects = Mcp.layer.pipe(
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
              id === sourceProject || id === destinationProject
                ? Option.some({ id, workspaceRoot: `/projects/${id}` } as Project)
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
      Layer.effect(
        Git.GitVcsDriver,
        Effect.map(Git.GitVcsDriver, (real) => ({
          ...real,
          resolvePrimaryRemoteName: () => Effect.succeed("origin"),
          resolveDefaultBranchName: (cwd: string) =>
            Effect.succeed(cwd === "/projects/destination" ? "develop" : "main"),
          resolveCommit: () => Effect.succeed({ commitSha: "abc123" }),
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

/** A task bound to the source project's thread that has run before and steers a busy turn. */
const boundTask = Effect.gen(function* () {
  const { schedules, id } = yield* fixture;
  const sql = yield* SqlClient.SqlClient;
  yield* sql`UPDATE scheduled_tasks SET thread_id = ${sourceThread}, thread_mode = 'continue',
    send_mode = 'auto', run_count = 3, last_run_status = 'succeeded',
    last_run_at = '2026-10-01T00:00:00.000Z' WHERE task_id = ${id}`;
  return { schedules, id, before: (yield* schedules.list()).tasks[0]! };
});

it.effect.each([
  { name: "drops the old project's thread", bindToCurrentThread: undefined },
  { name: "can bind the caller's thread there", bindToCurrentThread: true },
  {
    name: "resolves an unbound worktree again",
    bindToCurrentThread: undefined,
    unbound: true,
  },
])(
  "moving a task to another project $name and keeps its state",
  ({ bindToCurrentThread, unbound }) =>
    Effect.gen(function* () {
      const { schedules, id, before: bound } = yield* boundTask;
      const sql = yield* SqlClient.SqlClient;
      if (unbound) {
        yield* sql`UPDATE scheduled_tasks SET thread_id = NULL, thread_mode = 'new_thread',
        workspace_strategy_json = '{"type":"worktree","baseRef":"origin/main","startFromOrigin":true}'
        WHERE task_id = ${id}`;
      }
      const before = unbound ? (yield* schedules.list()).tasks[0]! : bound;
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
          : { type: "worktree", baseRef: "origin/develop", startFromOrigin: true },
      });
    }).pipe(Effect.provide(layerTwoProjects)),
);

it.effect.each([
  { name: "without projectId", projectId: undefined },
  { name: "repeating the current projectId", projectId: sourceProject },
])("an update $name keeps the task's project and thread", ({ projectId }) =>
  Effect.gen(function* () {
    const { schedules, id, before } = yield* boundTask;
    const mcp = yield* Mcp.OrchestratorMcpService;
    yield* mcp.updateScheduledTask(threadCaller(destinationThread), {
      scheduledTaskId: id,
      projectId,
      title: "Edited from elsewhere",
    });
    expect((yield* schedules.list()).tasks[0]).toEqual({
      ...before,
      title: "Edited from elsewhere",
    });
  }).pipe(Effect.provide(layerTwoProjects)),
);

it.effect.each([
  {
    name: "a stale caller moving a task out of its own project",
    caller: threadCaller(sourceThread, "stale-provider"),
    code: "parent_not_active",
  },
  {
    name: "moving a gate script, a host command, into another folder",
    caller: threadCaller(sourceThread),
    gateScript: "./check.sh",
    code: "invalid_request",
  },
  {
    name: "binding a thread outside the destination",
    caller: threadCaller(sourceThread),
    bindToCurrentThread: true,
    code: "invalid_request",
  },
])("refuses $name", ({ caller, bindToCurrentThread, gateScript, code }) =>
  Effect.gen(function* () {
    const { schedules, id } = yield* boundTask;
    const sql = yield* SqlClient.SqlClient;
    yield* sql`UPDATE scheduled_tasks SET gate_script = ${gateScript ?? null} WHERE task_id = ${id}`;
    const before = yield* schedules.list();
    const mcp = yield* Mcp.OrchestratorMcpService;
    const error = yield* mcp
      .updateScheduledTask(caller, {
        scheduledTaskId: id,
        projectId: destinationProject,
        bindToCurrentThread,
      })
      .pipe(Effect.flip);
    expect(error.code).toBe(code);
    expect(yield* schedules.list()).toEqual(before);
  }).pipe(Effect.provide(layerTwoProjects)),
);
