import { EnvironmentRpcUnavailableError } from "@t3tools/client-runtime/rpc";
import { EMPTY_SHELL_STATE, type EnvironmentShellState } from "@t3tools/client-runtime/state/shell";
import { CHILDREN_SNOOZE_UNTIL } from "@t3tools/client-runtime/state/thread-tree";
import type { createThreadTreeCommands } from "@t3tools/client-runtime/state/thread-tree-commands";
import { CommandId, EnvironmentId, ThreadId } from "@t3tools/contracts/baseSchemas";
import {
  OrchestrationV2DispatchCommandError,
  type OrchestrationV2ThreadShell,
} from "@t3tools/contracts/orchestrationV2";
import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";
import * as Option from "effect/Option";
import * as Atom from "effect/reactivity/Atom";
import * as AtomRegistry from "effect/reactivity/AtomRegistry";
import { afterEach, beforeEach, describe, expect, it, vi } from "vite-plus/test";

import { createMemoryStorage } from "../lib/storage";
import { childHandoffAtom, createParentCharge } from "./childHandoff";
import { startStuckChildren } from "./stuckChildren";
import { handOver, openStuckChildrenStore } from "./stuckChildrenStore";
import { createAnsweredShellAtom, createThreadFamiliesAtom } from "./threadTree";

type Row = Partial<OrchestrationV2ThreadShell>;
type Failure = EnvironmentRpcUnavailableError | OrchestrationV2DispatchCommandError;

const environmentId = EnvironmentId.make("local");
const now = () => DateTime.makeUnsafe(vi.getMockedSystemTime()!);
const row = (id: string, changes: Row): OrchestrationV2ThreadShell =>
  ({
    id: ThreadId.make(id),
    title: id,
    lineage: { parentThreadId: null, relationshipToParent: null, rootThreadId: ThreadId.make(id) },
    status: "completed",
    latestRunId: `${id}-run`,
    latestRunRequestedAt: now(),
    latestRunCompletedAt: now(),
    pendingRuntimeRequest: null,
    activeRunId: null,
    hasActionableProposedPlan: false,
    latestUserMessageAt: null,
    createdAt: now(),
    updatedAt: now(),
    archivedAt: null,
    settledOverride: null,
    settledAt: null,
    deletedAt: null,
    ...changes,
  }) as Row as OrchestrationV2ThreadShell;
const asleep = (): Row => ({
  snoozedUntil: DateTime.makeUnsafe(CHILDREN_SNOOZE_UNTIL),
  snoozedAt: now(),
});
const failed = (id: string, run = 1) =>
  row(id, { status: "failed", latestRunId: `${id}-${run}` as never, lastError: "Broken" });
const working = (id: string) => row(id, { status: "running", latestRunCompletedAt: null });

/** A server that takes one message for each sleep of the parent, and windows that watch it. */
function openServer(start: ReadonlyArray<OrchestrationV2ThreadShell>) {
  let threads = start;
  let status: EnvironmentShellState["status"] = "live";
  const shellOf = (): EnvironmentShellState => ({
    ...EMPTY_SHELL_STATE,
    status,
    snapshot: Option.some({
      schemaVersion: 1,
      snapshotSequence: 1,
      projects: [],
      threads: [...threads],
      archivedThreads: [],
    }),
  });
  const messages: Array<{ id: string; text: string }> = [];
  const sleeps = new Set<string>();
  const failures: Array<Failure> = [];
  const unreadable = new Set<string>();
  const windows: Array<() => void> = [];
  const stops: Array<() => void> = [];
  const commands = {
    readRecords: {
      label: "read",
      run: (_: unknown, target: { readonly input: { readonly threadId: ThreadId } }) =>
        Effect.sync(() => ({
          thread: threads.find(({ id }) => id === target.input.threadId),
          runs:
            target.input.threadId === "parent"
              ? messages.map(({ id }, index) => ({
                  id: `parent-${index}`,
                  ordinal: index + 1,
                  userMessageId: id,
                  requestedAt: now(),
                }))
              : threads.flatMap(({ id, latestRunId }) =>
                  id === target.input.threadId && !unreadable.has(id) ? [{ id: latestRunId }] : [],
                ),
          messages: [],
        })),
    },
    continue: {
      label: "continue",
      run: (
        _: unknown,
        { input }: { input: { snoozedAt: string; text: string; messageId: string } },
      ) =>
        Effect.suspend((): Effect.Effect<{ sequence: number }, Failure> => {
          const failure = failures.shift();
          if (failure?._tag === "OrchestrationV2DispatchCommandError") return Effect.fail(failure);
          if (!sleeps.has(input.snoozedAt)) {
            messages.push({ id: input.messageId, text: input.text });
            sleeps.add(input.snoozedAt);
            threads = threads.map((thread) =>
              thread.id === "parent" ? working("parent") : thread,
            );
          }
          return failure ? Effect.fail(failure) : Effect.succeed({ sequence: 1 });
        }),
    },
  } as unknown as ReturnType<typeof createThreadTreeCommands>;
  return {
    messages,
    failNext: (failure: Failure) => failures.push(failure),
    /** Its records don't say what its row says. */
    loseRecordsOf: (id: string) => unreadable.add(id),
    connect: (isConnected: boolean) => {
      status = isConnected ? "live" : "cached";
      for (const update of windows) update();
    },
    show: (...rows: Array<OrchestrationV2ThreadShell>) => {
      threads = rows;
      for (const update of windows) update();
    },
    openWindow: (isPermissionKnown = true) => {
      const registry = AtomRegistry.make();
      const shellAtom = Atom.make(shellOf());
      const permissionAtom = Atom.make(isPermissionKnown);
      const dependencies = {
        catalogAtom: Atom.make({
          isReady: true,
          entries: new Map([[environmentId, { enabled: true } as never]]),
        }),
        shellStateAtom: createAnsweredShellAtom({
          shellStateAtom: () => shellAtom,
          isPermissionKnownAtom: () => permissionAtom,
        }),
      };
      const input = {
        ...dependencies,
        familiesAtom: createThreadFamiliesAtom(dependencies),
        canOperate: () => registry.get(permissionAtom),
      };
      const stop = startStuckChildren(registry, {
        ...input,
        commands,
        charge: createParentCharge(input),
        answers: { asks: () => false, read: () => true, subscribe: () => () => {} },
        isChanging: () => false,
      });
      windows.push(() => registry.set(shellAtom, shellOf()));
      stops.push(stop, () => registry.dispose());
      return {
        newsFor: (id: string) => registry.get(childHandoffAtom).newsFor(`local:${id}`),
        learnPermission: () => registry.set(permissionAtom, true),
        stop,
      };
    },
    [Symbol.dispose]: () => {
      for (const stop of stops) stop();
    },
  };
}

beforeEach(() => {
  vi.useFakeTimers({ now: Date.parse("2026-12-27T11:00:00Z") });
  const localStorage = createMemoryStorage();
  localStorage.setItem(
    "t3code:thread-parents:v1",
    JSON.stringify({ "local:a": "local:parent", "local:b": "local:parent" }),
  );
  vi.stubGlobal("window", Object.assign(new EventTarget(), { localStorage }));
});
afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
});
const minutes = (count: number) => vi.advanceTimersByTimeAsync(count * 60_000);

describe("startStuckChildren", () => {
  it("sends one message about all stuck children after two minutes, from any number of windows", async () => {
    using server = openServer([row("parent", asleep()), working("a"), working("b")]);
    const first = server.openWindow();
    server.openWindow();
    await minutes(1);
    const parent = row("parent", asleep());
    server.show(parent, failed("a"), working("b"));
    await minutes(1.9);
    server.show(parent, failed("a"), failed("b"));
    expect(server.messages).toEqual([]);
    expect(first.newsFor("a")).toBe("parent");
    await minutes(0.2);
    expect(server.messages).toHaveLength(1);
    expect(server.messages[0]!.text).toContain('"Broken"');
    // Its turn runs, ends, and it sleeps again. A window that opens then knows it, too.
    server.show(working("parent"), failed("a"), failed("b"));
    expect(first.newsFor("a")).toBe("parent");
    await minutes(0.1);
    server.show(row("parent", asleep()), failed("a"), failed("b"));
    window.localStorage.removeItem("t3code:stuck-children-handled:v1");
    server.openWindow();
    await minutes(10);
    expect(server.messages).toHaveLength(1);
    expect(first.newsFor("a")).toBe("user");
  });

  it("still tells the parent when the permission comes after the threads and nothing changes", async () => {
    using server = openServer([row("parent", asleep()), working("a"), working("b")]);
    const first = server.openWindow();
    await minutes(1);
    first.stop();
    server.show(row("parent", asleep()), failed("a"), working("b"));
    const next = server.openWindow(false);
    await minutes(0.05);
    next.learnPermission();
    await minutes(1);
    expect(next.newsFor("a")).toBe("parent");
    await minutes(2);
    expect(server.messages).toHaveLength(1);
  });

  it("leaves alone what is repaired in time, what is old, and a parent that is awake", async () => {
    using server = openServer([row("parent", asleep()), failed("a"), working("b")]);
    const only = server.openWindow();
    await minutes(5);
    server.show(row("parent", asleep()), working("a"), failed("b"));
    await minutes(1.9);
    server.show(row("parent", asleep()), working("a"), working("b"));
    await minutes(5);
    server.show(row("parent", { snoozedUntil: null }), working("a"), working("b"));
    await minutes(1);
    server.show(row("parent", { snoozedUntil: null }), failed("a", 2), working("b"));
    await minutes(5);
    expect(server.messages).toEqual([]);
    expect(only.newsFor("a")).toBe("user");
  });

  it("tells about a child although the connection drops every minute", async () => {
    using server = openServer([row("parent", asleep()), working("a"), working("b")]);
    server.openWindow();
    await minutes(1);
    server.show(row("parent", asleep()), failed("a"), working("b"));
    for (let drop = 0; drop < 4; drop += 1) {
      await minutes(0.9);
      server.connect(false);
      await minutes(0.1);
      server.connect(true);
    }
    expect(server.messages).toHaveLength(1);
  });

  it("still tells about the next child after one it could not tell about", async () => {
    using server = openServer([row("parent", asleep()), working("a"), working("b")]);
    const only = server.openWindow();
    await minutes(1);
    const parent = row("parent", asleep());
    server.loseRecordsOf("a");
    server.show(parent, failed("a"), working("b"));
    await minutes(4);
    expect(server.messages).toEqual([]);
    expect(only.newsFor("a")).toBe("user");
    server.show(parent, failed("a"), failed("b"));
    await minutes(3);
    expect(server.messages).toHaveLength(1);
  });

  it("remembers whom it handed over, also when that is more than is stored", () => {
    const store = openStuckChildrenStore(() => {});
    const handOverKid = (index: number) => ({ key: `kid-${index}`, case: { id: "run:1" } });
    handOver(Array.from({ length: 2_000 }, (_, index) => handOverKid(index)));
    expect(store.handled()["kid-0"]).toBe("run:1");
    handOver([handOverKid(2_000)]);
    // Else it would hand over the first one again, which pushes out the next, without end.
    expect(store.handled()).toMatchObject({ "kid-0": "run:1", "kid-2000": "run:1" });
    store.close();
  });

  it("repeats a lost answer without a second message, and gives a refusal to the user", async () => {
    using server = openServer([row("parent", asleep()), working("a"), working("b")]);
    const only = server.openWindow();
    await minutes(1);
    server.failNext(
      new EnvironmentRpcUnavailableError({ environmentId, message: "", outcomeUnknown: true }),
    );
    const parent = row("parent", asleep());
    server.show(parent, failed("a"), working("b"));
    await minutes(4);
    expect(server.messages).toHaveLength(1);
    const next = row("parent", asleep());
    server.show(next, failed("a", 2), working("b"));
    server.failNext(
      new OrchestrationV2DispatchCommandError({
        commandId: CommandId.make("command"),
        commandType: "message.dispatch",
        message: "Refused",
        cause: Object.assign(new Error("Refused"), { name: "OrchestratorCommandRejectedError" }),
      }),
    );
    await minutes(4);
    expect(server.messages).toHaveLength(1);
    expect(only.newsFor("a")).toBe("user");
  });
});
