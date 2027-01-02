import { EMPTY_SHELL_STATE, type EnvironmentShellState } from "@t3tools/client-runtime/state/shell";
import { doneMessageId } from "@t3tools/client-runtime/state/automatic-message";
import { CHILDREN_SNOOZE_UNTIL } from "@t3tools/client-runtime/state/thread-tree";
import type { createThreadTreeCommands } from "@t3tools/client-runtime/state/thread-tree-commands";
import * as ThreadUndo from "@t3tools/client-runtime/state/thread-undo";
import { EnvironmentRpcUnavailableError } from "@t3tools/client-runtime/rpc";
import { CommandId, EnvironmentId, ThreadId } from "@t3tools/contracts/baseSchemas";
import {
  type OrchestrationV2AppThread,
  OrchestrationV2DispatchCommandError,
  type OrchestrationV2ThreadShell,
} from "@t3tools/contracts/orchestrationV2";
import { INDEFINITE_SNOOZE_UNTIL } from "@t3tools/contracts/settings";
import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";
import * as Option from "effect/Option";
import * as Atom from "effect/reactivity/Atom";
import * as AtomRegistry from "effect/reactivity/AtomRegistry";
import { afterEach, beforeEach, describe, expect, it, vi } from "vite-plus/test";

import { createMemoryStorage } from "../lib/storage";
import { readSettleWaits } from "./settleWaits";
import { startThreadTree } from "./startThreadTree";
import { createThreadFamiliesAtom, forgetThreadTreeEnvironment } from "./threadTree";

type Row = Partial<OrchestrationV2ThreadShell>;
type Failure = EnvironmentRpcUnavailableError | OrchestrationV2DispatchCommandError;
type Commands = ReturnType<typeof createThreadTreeCommands>;

const environmentId = EnvironmentId.make("local");
const time = (iso: string) => DateTime.makeUnsafe(`2026-12-25T${iso}Z`);
const snoozedAt = time("10:21:00");

const row = (id: string, changes: Row): OrchestrationV2ThreadShell =>
  ({
    id: ThreadId.make(id),
    title: id,
    createdBy: "agent",
    creationSource: "mcp",
    lineage: { parentThreadId: null, relationshipToParent: null, rootThreadId: ThreadId.make(id) },
    forkedFrom: null,
    status: "completed",
    latestRunId: "run",
    latestRunRequestedAt: time("10:10:00"),
    latestRunCompletedAt: time("10:20:00"),
    pendingRuntimeRequest: null,
    hasActionableProposedPlan: false,
    latestUserMessageAt: null,
    createdAt: time("10:15:00"),
    updatedAt: time("10:20:00"),
    archivedAt: null,
    settledOverride: null,
    settledAt: null,
    deletedAt: null,
    ...changes,
  }) as Row as OrchestrationV2ThreadShell;

const asleep: Row = { snoozedUntil: DateTime.makeUnsafe(CHILDREN_SNOOZE_UNTIL), snoozedAt };
const settled: Row = { settledOverride: "settled", settledAt: time("10:30:00") };
const parent = (changes: Row = asleep) =>
  row("parent", { createdAt: time("10:00:00"), ...changes });

/** Runs one window over a server that has `threads`. Its reads answer with the newest rows. */
function openWindow(
  threads: ReadonlyArray<OrchestrationV2ThreadShell>,
  offline: ReadonlyArray<EnvironmentId> = [],
  runs: ReadonlyArray<object> = [],
  maxStored?: number,
) {
  const registry = AtomRegistry.make();
  const shellOf = (rows: typeof threads): EnvironmentShellState => ({
    ...EMPTY_SHELL_STATE,
    status: "live",
    snapshot: Option.some({
      schemaVersion: 1,
      snapshotSequence: 1,
      projects: [],
      threads: [...rows],
      archivedThreads: [],
    }),
  });
  let server = threads;
  const shellAtom = Atom.make(shellOf(threads));
  const sent: Array<string> = [];
  const read: Array<string> = [];
  const failures: Array<Effect.Effect<never, Failure>> = [];
  const command = (name: string) => ({
    label: name,
    run: (_: unknown, { input }: { readonly input: { readonly snoozedAt?: string } }) =>
      Effect.suspend((): Effect.Effect<{ sequence: number }, Failure> => {
        sent.push(input.snoozedAt === undefined ? name : `${name} ${input.snoozedAt}`);
        return failures.shift() ?? Effect.succeed({ sequence: 2 });
      }),
  });
  const readCommand = {
    label: "read",
    run: (_: unknown, target: { readonly input: ThreadId }) =>
      Effect.sync(() => {
        read.push(target.input);
        const thread = server.find(({ id }) => id === target.input);
        const launcher = target.input.startsWith("other") ? "elsewhere" : "parent";
        const launchedFrom =
          target.input === "parent" ? undefined : { threadId: ThreadId.make(launcher) };
        return thread ? ({ ...thread, launchedFrom } as unknown as OrchestrationV2AppThread) : null;
      }),
  };
  const catalogOf = (...ids: ReadonlyArray<EnvironmentId>) => ({
    isReady: true,
    entries: new Map(ids.map((id) => [id, { enabled: true } as never] as const)),
  });
  const catalogAtom = Atom.make(catalogOf(environmentId, ...offline));
  const dependencies = {
    catalogAtom,
    shellStateAtom: (id: EnvironmentId) =>
      id === environmentId ? shellAtom : Atom.make(EMPTY_SHELL_STATE),
  };
  const stop = startThreadTree(registry, {
    ...dependencies,
    familiesAtom: createThreadFamiliesAtom(dependencies),
    commands: {
      read: readCommand,
      readRecords: { label: "read-records", run: () => Effect.succeed({ runs }) },
      sleep: command("sleep"),
      continue: command("continue"),
      wake: command("wake"),
    } as unknown as Commands,
    isChanging: () => false,
    canOperate: () => true,
    ...(maxStored === undefined ? {} : { maxStored }),
  });
  return {
    sent,
    read,
    failNext: (error: Failure) => failures.push(Effect.fail(error)),
    show: (...rows: Array<OrchestrationV2ThreadShell>) => {
      server = rows;
      registry.set(shellAtom, shellOf(rows));
    },
    removeMachine: (id: EnvironmentId) => {
      registry.set(catalogAtom, catalogOf(environmentId));
      forgetThreadTreeEnvironment(id);
    },
    [Symbol.dispose]: () => {
      stop();
      registry.dispose();
    },
  };
}

const continued = `continue ${DateTime.formatIso(snoozedAt)}`;

beforeEach(() => {
  vi.useFakeTimers({ now: Date.parse("2026-12-25T11:00:00Z") });
  vi.stubGlobal(
    "window",
    Object.assign(new EventTarget(), { localStorage: createMemoryStorage() }),
  );
});
afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

describe("startThreadTree", () => {
  it("puts a parent to sleep for a new child, but not for one from before the first start", async () => {
    using window = openWindow([parent({}), row("old", {})]);
    await vi.advanceTimersByTimeAsync(60_000);
    expect(window.sent).toEqual([]);
    window.show(parent({}), row("old", {}), row("new", { createdAt: time("10:16:00") }));
    // Well before the sidebar stops counting it as working, two seconds after its turn.
    await vi.advanceTimersByTimeAsync(1_500);
    expect(window.sent[0]).toBe("sleep");
  });

  it("puts a parent back to sleep as soon as a time that the user picked is over", async () => {
    const until = (iso: string) => parent({ snoozedUntil: DateTime.makeUnsafe(iso), snoozedAt });
    const child = row("new", { createdAt: time("10:16:00") });
    // Longer than any timer can run.
    using window = openWindow([until("2027-03-01T10:00:00Z"), row("old", {})]);
    await vi.advanceTimersByTimeAsync(1_000);
    window.show(until("2027-03-01T10:00:00Z"), child);
    await vi.advanceTimersByTimeAsync(29_000);
    window.show(until("2026-12-25T11:00:50Z"), child);
    await vi.advanceTimersByTimeAsync(10_000);
    // They want it to sleep for longer.
    window.show(until("2026-12-25T11:01:20Z"), child);
    await vi.advanceTimersByTimeAsync(39_500);
    expect(window.sent).toEqual([]);
    // Nobody asked its server about it meanwhile, except for who started it.
    expect(window.read.filter((id) => id === "parent")).toHaveLength(1);
    await vi.advanceTimersByTimeAsync(1_000);
    expect(window.sent[0]).toBe("sleep");
  });

  it("continues a sleeping parent only while every child stays settled", async () => {
    using window = openWindow([parent(), row("child", settled)]);
    await vi.advanceTimersByTimeAsync(5_500);
    window.show(parent(), row("child", {}));
    await vi.advanceTimersByTimeAsync(60_000);
    expect(window.sent).toEqual([]);
    const undo = ThreadUndo.begin("settle", "local:child");
    // By the slow clock of its machine, that was before the parent's turn.
    const slow = time("09:00:00");
    window.show(parent(), row("child", { ...settled, settledAt: slow, updatedAt: slow }));
    await vi.advanceTimersByTimeAsync(20_000);
    expect(window.sent).toEqual([]);
    undo.finish();
    await vi.advanceTimersByTimeAsync(1_500);
    expect(window.sent[0]).toBe(continued);
  });

  it("continues a parent in time while agents start other threads", async () => {
    const rows = [parent(), row("child", settled)];
    using window = openWindow(rows);
    for (let count = 1; count <= 4; count += 1) {
      await vi.advanceTimersByTimeAsync(2_500);
      rows.push(row(`other-${count}`, { createdAt: time("10:40:00") }));
      window.show(...rows);
    }
    expect(window.sent).toEqual([continued]);
  });

  it("asks again under the same id after a lost answer, and only wakes after a refusal", async () => {
    using window = openWindow([parent(), row("child", {})]);
    await vi.advanceTimersByTimeAsync(1_000);
    window.failNext(
      new EnvironmentRpcUnavailableError({ environmentId, message: "", outcomeUnknown: true }),
    );
    window.failNext(
      new OrchestrationV2DispatchCommandError({
        commandId: CommandId.make("command"),
        commandType: "message.dispatch",
        message: "Refused",
        cause: Object.assign(new Error("Refused"), { name: "OrchestratorCommandRejectedError" }),
      }),
    );
    window.show(parent(), row("child", settled));
    await vi.advanceTimersByTimeAsync(7_000);
    expect(window.sent).toEqual([continued]);
    await vi.advanceTimersByTimeAsync(40_000);
    expect(window.sent.slice(0, 3)).toEqual([
      continued,
      continued,
      `wake ${DateTime.formatIso(snoozedAt)}`,
    ]);
  });

  it("only wakes the parent when no child was settled", async () => {
    using window = openWindow([parent(), row("child", {})]);
    await vi.advanceTimersByTimeAsync(1_000);
    window.show(parent());
    await vi.advanceTimersByTimeAsync(7_000);
    expect(window.sent[0]).toMatch(/^wake/);
  });

  const captain = ThreadId.make("captain");
  it.each<[string, Row]>([
    [
      "here",
      {
        lineage: {
          parentThreadId: captain,
          relationshipToParent: "subagent",
          rootThreadId: captain,
        },
      },
    ],
    [
      "on another machine",
      {
        delegatedFrom: {
          environmentId: EnvironmentId.make("far"),
          threadId: captain,
          claimId: "claim",
        } as NonNullable<Row["delegatedFrom"]>,
      },
    ],
  ])("no longer waits for a child that moved to a captain %s", async (_, taken) => {
    using window = openWindow([parent(), row("child", {}), row("taken", {})]);
    await vi.advanceTimersByTimeAsync(1_000);
    window.show(parent(), row("child", settled), row("taken", taken));
    await vi.advanceTimersByTimeAsync(7_000);
    expect(window.sent[0]).toBe(continued);
  });

  it("tells of a child that settled before another turn, for a stuck child or the user", async () => {
    using window = openWindow([parent()]);
    await vi.advanceTimersByTimeAsync(1_000);
    const born = { createdAt: time("10:16:00") };
    window.show(parent(), row("child", born));
    await vi.advanceTimersByTimeAsync(1_000);
    const child = row("child", { ...settled, ...born, updatedAt: time("10:30:00") });
    const turn: Row = { latestRunId: "two" as never, latestRunRequestedAt: time("10:30:03") };
    window.show(parent({ ...turn, status: "running", latestRunCompletedAt: null }), child);
    await vi.advanceTimersByTimeAsync(5_000);
    window.show(parent(turn), child);
    await vi.advanceTimersByTimeAsync(2_000);
    expect(window.sent).toEqual(["sleep"]);
    window.show(parent({ ...asleep, ...turn, snoozedAt: time("10:41:00") }), child);
    await vi.advanceTimersByTimeAsync(7_000);
    expect(window.sent[1]).toMatch(/^continue/);
  });

  it("still hears of it while another parent waits for more children than are stored", async () => {
    const born = { createdAt: time("10:16:00") };
    const others = Array.from({ length: 5 }, (_, index) => row(`other-${index}`, born));
    const elsewhere = [row("elsewhere", { ...asleep, createdBy: "user" }), ...others];
    using window = openWindow([parent()], [], [], 3);
    await vi.advanceTimersByTimeAsync(1_000);
    window.show(parent(), row("child", born), ...elsewhere);
    await vi.advanceTimersByTimeAsync(5_000);
    const writes = vi.spyOn(globalThis.window.localStorage, "setItem");
    // By the slow clock of its machine, it settled before the turn that the user starts.
    const slow = time("10:09:00");
    const child = row("child", { ...settled, ...born, settledAt: slow, updatedAt: slow });
    const turn: Row = { latestRunId: "two" as never, latestRunCompletedAt: time("10:20:40") };
    window.show(parent(turn), child, ...elsewhere);
    await vi.advanceTimersByTimeAsync(2_000);
    expect(window.sent).toEqual(["sleep"]);
    expect(writes).not.toHaveBeenCalledWith("t3code:thread-tree-reported:v1", expect.anything());
  });

  it("does not repeat what another browser told the parent", async () => {
    const work = { childKey: "local:child", caseId: DateTime.formatIso(time("10:16:00")) };
    const told = doneMessageId("parent", DateTime.formatIso(snoozedAt), [work]);
    using window = openWindow([parent({})], [], [{ userMessageId: told }]);
    await vi.advanceTimersByTimeAsync(1_000);
    // By the fast clock of its machine, the child settled during the turn that told of it.
    const child = { createdAt: time("10:16:00"), settledAt: time("10:19:00") };
    window.show(parent({}), row("child", { ...child, settledOverride: "settled" }));
    await vi.advanceTimersByTimeAsync(60_000);
    expect(window.sent).toEqual([]);
  });

  it.each([
    { storage: "a storage that keeps them", isFull: false },
    { storage: "a full storage", isFull: true },
  ])(
    "asks about each thread once and tells the parent, with more threads than are stored and $storage",
    async ({ isFull }) => {
      if (isFull)
        vi.spyOn(window.localStorage, "setItem").mockImplementation(() => {
          throw new Error("Full");
        });
      const others = Array.from({ length: 20 }, (_, index) => row(`other-${index}`, settled));
      using only = openWindow([parent(), row("child", settled), ...others], [], [], 5);
      await vi.advanceTimersByTimeAsync(7_000);
      expect(only.sent).toEqual([continued]);
      const turn = { latestRunId: "two", latestRunRequestedAt: time("10:31:00") } as never;
      only.show(parent(turn), row("child", settled), ...others);
      // Another window, which can still write, stores a shorter list.
      const change = { key: "t3code:thread-parents:v1" };
      window.dispatchEvent(Object.assign(new Event("storage"), change));
      await vi.advanceTimersByTimeAsync(60_000);
      expect(only.sent).toEqual([continued]);
      const asked = only.read.filter((id) => id.startsWith("other"));
      expect(asked.toSorted()).toEqual(others.map(({ id }) => id).toSorted());
    },
  );

  it("stores the parents of open and awaited children before those of others", async () => {
    window.localStorage.setItem(
      "t3code:thread-parents:v1",
      JSON.stringify({ "local:gone": "local:awake", "local:awaited": "local:parent" }),
    );
    const others = Array.from({ length: 5 }, (_, index) => row(`other-${index}`, settled));
    using _only = openWindow([parent(), row("open", {}), ...others], [], [], 3);
    await vi.advanceTimersByTimeAsync(2_000);
    const stored = JSON.parse(window.localStorage.getItem("t3code:thread-parents:v1")!);
    expect(Object.keys(stored)).toHaveLength(3);
    expect(stored).toMatchObject({ "local:open": "local:parent", "local:awaited": "local:parent" });
  });

  it("finds the settled children of a parent that sleeps at the first start", async () => {
    using window = openWindow([parent(), row("child", settled)]);
    await vi.advanceTimersByTimeAsync(7_000);
    expect(window.sent[0]).toBe(continued);
  });

  it("waits for a machine it never saw only when another browser put the parent to sleep", async () => {
    const away = [EnvironmentId.make("away")];
    using window = openWindow([parent({})], away);
    await vi.advanceTimersByTimeAsync(1_000);
    window.show(parent(), row("child", settled));
    await vi.advanceTimersByTimeAsync(60_000);
    expect(window.sent).toEqual([]);
    window.show(parent({}), row("child", {}), row("new", { createdAt: time("10:16:00") }));
    await vi.advanceTimersByTimeAsync(3_000);
    expect(window.sent[0]).toBe("sleep");
    window.show(parent(), row("child", settled), row("new", settled));
    await vi.advanceTimersByTimeAsync(7_000);
    expect(window.sent).toContain(continued);
  });

  it("waits on for a child that moved to another machine, until the user removes that", async () => {
    const away = EnvironmentId.make("away");
    using window = openWindow([parent({})], [away]);
    await vi.advanceTimersByTimeAsync(1_000);
    window.show(parent({}), row("child", { createdAt: time("10:16:00") }));
    await vi.advanceTimersByTimeAsync(2_000);
    const move = { handoffId: "move", environmentId: away, label: "Away" };
    const moved = row("child", {
      createdAt: time("10:16:00"),
      handoff: { ...move, state: "departed", threadId: ThreadId.make("child-there") },
    });
    window.show(parent(), moved);
    await vi.advanceTimersByTimeAsync(60_000);
    // What it left behind is nothing to sleep for.
    window.show(parent({ latestRunId: "two" as never }), moved);
    await vi.advanceTimersByTimeAsync(60_000);
    expect(window.sent).toEqual(["sleep"]);
    window.show(parent(), moved);
    window.removeMachine(away);
    await vi.advanceTimersByTimeAsync(7_000);
    expect(window.sent[1]).toMatch(/^wake/);
  });

  it("wakes a thread without children that the server put to sleep with its group", async () => {
    const group = { id: "group", name: "Group" };
    // Its children can be on a machine this browser does not have.
    using window = openWindow([parent({ ...asleep, group })]);
    await vi.advanceTimersByTimeAsync(60_000);
    expect(window.sent).toEqual([]);
    window.show(
      parent({ ...asleep, group }),
      row("before", { ...asleep, createdBy: "user", snoozedAt: time("10:20:30"), group }),
    );
    await vi.advanceTimersByTimeAsync(2_000);
    expect(window.sent).toHaveLength(1);
    expect(window.sent[0]).toMatch(/^wake/);
  });

  it("lets a child wake with its parent that the server put to sleep as it started", async () => {
    const forEver = { snoozedUntil: DateTime.makeUnsafe(INDEFINITE_SNOOZE_UNTIL) };
    const createdAt = time("10:25:00");
    using _window = openWindow([
      parent({ ...forEver, snoozedAt }),
      row("born-asleep", { ...forEver, createdAt, snoozedAt: time("10:25:01") }),
      row("put-to-sleep", { ...forEver, createdAt, snoozedAt: time("10:40:00") }),
      row("other", { ...forEver, createdAt, snoozedAt: time("10:25:01") }),
    ]);
    await vi.advanceTimersByTimeAsync(3_000);
    expect(readSettleWaits()).toEqual({
      "local:born-asleep": {
        blocker: { environmentId, threadId: ThreadId.make("parent") },
        blockerTitleSnapshot: "parent",
        wakesWithBlocker: true,
        sequence: 0,
      },
    });
  });

  it("leaves a sleeping parent alone while it knows none of its children", async () => {
    using window = openWindow([parent()]);
    await vi.advanceTimersByTimeAsync(60_000);
    expect(window.sent).toEqual([]);
  });
});
