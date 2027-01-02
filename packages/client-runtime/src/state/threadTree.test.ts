import { EnvironmentId, ProjectId, RunId, ThreadId } from "@t3tools/contracts/baseSchemas";
import { ProviderInstanceId } from "@t3tools/contracts/providerInstance";
import { describe, expect, it } from "vite-plus/test";

import type { EnvironmentThreadShell } from "./models.ts";
import {
  CHILDREN_SNOOZE_UNTIL,
  groupsOfOneTree,
  type ChildRecord,
  isAtRest,
  nestThreadChildren,
  planContinuation,
  shouldSleepForChildren,
  sleepersAwayWithParent,
  threadsThatFollow,
  type TreeAction,
  type TreeParent,
} from "./threadTree.ts";

const environmentId = EnvironmentId.make("local");
const at = (minute: number) => `2026-12-25T10:${String(minute).padStart(2, "0")}:00.000Z`;

/** A thread whose only turn ran from 10:10 to 10:20. */
function shell(id: string, changes: Partial<TreeParent> = {}): TreeParent {
  const fields: Partial<TreeParent> = {
    environmentId,
    id: ThreadId.make(id),
    projectId: ProjectId.make("project"),
    title: id,
    lineage: {
      parentThreadId: null,
      relationshipToParent: null,
      rootThreadId: ThreadId.make(id),
    },
    latestRun: {
      runId: RunId.make("run"),
      status: "completed",
      requestedAt: at(10),
      startedAt: at(10),
      completedAt: at(20),
      assistantMessageId: null,
    },
    runtime: {
      status: "completed",
      activeRunId: null,
      providerInstanceId: ProviderInstanceId.make("codex"),
      providerName: null,
      lastError: null,
      updatedAt: at(20),
    },
    latestUserMessageAt: at(10),
    latestUserAuthoredMessageAt: at(10),
    hasPendingApprovals: false,
    hasPendingUserInput: false,
    hasActionableProposedPlan: false,
    handoff: null,
    createdAt: at(10),
    archivedAt: null,
    settledOverride: null,
    settledAt: null,
    unsettledAt: null,
    snoozedUntil: null,
    snoozedAt: null,
    pinnedAt: null,
    ...changes,
  };
  return fields as TreeParent;
}
const child = (changes: Partial<EnvironmentThreadShell> = {}) => ({
  ...shell("child", { createdAt: at(15), ...changes }),
  since: at(5) as string | undefined,
  reported: undefined as string | undefined,
});
const settled = (minute: number) => ({
  settledOverride: "settled" as const,
  settledAt: at(minute),
});

describe("shouldSleepForChildren", () => {
  const run = shell("parent").latestRun!;
  const owed = `owed:${at(7)}`;
  it.each<[string, boolean, Partial<TreeParent>, ReturnType<typeof child>]>([
    ["an open child", true, {}, child()],
    ["a child from before this feature", false, {}, { ...child(), since: at(15) }],
    [
      "a turn that still runs",
      false,
      { runtime: { ...shell("x").runtime!, status: "running" } },
      child(),
    ],
    ["a turn the user stopped", false, { latestRun: { ...run, status: "interrupted" } }, child()],
    ["a question for the user", false, { hasPendingUserInput: true }, child()],
    ["a time the user picked", false, { snoozedUntil: at(59) }, child()],
    ["a wake by hand", false, { lastSnoozeWakeAt: at(25) }, child()],
    ["a wake by hand while it worked", true, { lastSnoozeWakeAt: at(16) }, child()],
    ["a time that was over while it worked", true, { snoozedUntil: at(16) }, child()],
    ["a time that is over", true, { snoozedUntil: at(25) }, child()],
    [
      "the same after a wake by hand",
      false,
      { lastSnoozeWakeAt: at(22), snoozedUntil: at(25) },
      child(),
    ],
    ["a child that settled in that time", false, { snoozedUntil: at(25) }, child(settled(22))],
    ["a pin, which wakes it too", true, { lastSnoozeWakeAt: at(25), pinnedAt: at(25) }, child()],
    [
      "a message after a wake by hand",
      true,
      { lastSnoozeWakeAt: at(16), latestUserAuthoredMessageAt: at(17) },
      child(),
    ],
    ["a new child after a wake by hand", true, { lastSnoozeWakeAt: at(12) }, child()],
    ["a child the user reopened to look at", false, {}, child({ unsettledAt: at(25) })],
    [
      "one reopened during the turn, by a fast clock",
      true,
      {},
      { ...child({ unsettledAt: at(25) }), reported: `owed:${at(10)}` },
    ],
    ["a child that settled before the turn", false, {}, child(settled(8))],
    ["a child that settled during the turn", true, {}, child(settled(18))],
    ["a child that settled while the app was closed", true, {}, child(settled(25))],
    ["a child it was already told about", false, {}, { ...child(settled(25)), reported: at(15) }],
    // Its machine's clock is slow, the server dated the settle back, or the user wrote right after it.
    [
      "a child it waited for, by whatever clock",
      true,
      {},
      { ...child(settled(8)), reported: owed },
    ],
    [
      "such a child after a wake by hand",
      false,
      { lastSnoozeWakeAt: at(9) },
      { ...child(settled(8)), reported: owed },
    ],
  ])("%s: %s", (_, sleeps, parent, only) => {
    expect(shouldSleepForChildren(shell("parent", parent), [only], at(30))).toBe(sleeps);
  });
});

describe("planContinuation", () => {
  const parent = shell("parent", { snoozedAt: at(21) });
  const record = (
    id: string,
    thread: Partial<NonNullable<ChildRecord["thread"]>> | null,
    history: Partial<ChildRecord["history"]> = {},
  ): ChildRecord => ({
    ref: { environmentId, threadId: ThreadId.make(id) },
    history: { since: at(5), reported: undefined, ...history },
    thread: thread && {
      title: id,
      handoff: undefined,
      lineage: parent.lineage,
      settledOverride: null,
      createdAt: at(15),
      updatedAt: at(30),
      unsettledAt: null,
      settledAt: null,
      archivedAt: null,
      ...thread,
    },
  });
  it("sends only when every child is done and a settled one is news to the parent", () => {
    const open = record("open", {});
    // The server dates its own settles back to the last activity.
    const done = record("done", settled(5));
    const told = record("told", settled(30), { reported: at(15) });
    const reopened = record(
      "reopened",
      { ...settled(30), unsettledAt: at(25) },
      { reported: at(15) },
    );
    const past = record("past", { ...settled(8), updatedAt: at(8) }, { since: at(20) });
    const archived = record("archived", { archivedAt: at(30) });
    expect(planContinuation(parent, [done, open])).toBeNull();
    const gone = record("gone", null);
    expect(planContinuation(parent, [archived, gone, told, past])?.text).toBeNull();
    const text = planContinuation(parent, [done, archived, told, reopened, past])?.text;
    expect(text?.match(/thread id: \w+\): \w+/g)).toEqual([
      "thread id: done): settled",
      "thread id: archived): archived",
      "thread id: reopened): settled",
    ]);
  });
});

describe("nestThreadChildren", () => {
  const other = { projectId: ProjectId.make("other") };
  const nest = (
    open: TreeParent[],
    links: Record<string, string>,
    options: { byProject?: boolean } = {},
  ) =>
    Object.fromEntries(
      [
        ...nestThreadChildren({
          parents: Object.fromEntries(
            Object.entries(links).map(([from, to]) => [`local:${from}`, `local:${to}`]),
          ),
          open,
          settled: [],
          keepsSettled: () => false,
          groupsOfOneTree: new Set(),
          byProject: options.byProject ?? false,
        }),
      ].map(([key, children]) => [key, children.map(({ id }) => id)]),
    );
  it("keeps a child in its own place when its parent has no row for it", () => {
    const [a, b, c] = [shell("a"), shell("b"), shell("c")];
    const chain = { b: "a", c: "b" };
    expect(nest([a, b, c], chain)).toEqual({ "local:a": ["b"], "local:b": ["c"] });
    expect(nest([b, c], chain)).toEqual({ "local:b": ["c"] });
    expect(nest([a, b], { a: "b", b: "a" })).toEqual({});
    expect(nest([a, shell("b", { pinnedAt: at(1) })], chain)).toEqual({});
    const grouped = shell("b", { group: { id: "g", name: "G" } });
    expect(nest([a, grouped], chain)).toEqual({});
    expect(nest([a, shell("b", other)], chain, { byProject: true })).toEqual({});
    expect(nest([a, shell("b", other)], chain)).toEqual({ "local:a": ["b"] });
  });

  it("needs no heading only for a group that lists one tree and is named after its parent", () => {
    const group = { id: "g", name: "a" };
    const inGroup = (id: string, values = {}) => shell(id, { title: id, group, ...values });
    const oneTree = (
      threads: Parameters<typeof groupsOfOneTree>[0]["threads"],
      byProject = false,
    ) => groupsOfOneTree({ parents: { "local:b": "local:a" }, threads, byProject }).size === 1;
    const [a, b] = [inGroup("a"), inGroup("b")];
    const settled = { settledOverride: "settled" as const };
    expect(oneTree([a, b])).toBe(true);
    expect(oneTree([inGroup("a", { snoozedUntil: CHILDREN_SNOOZE_UNTIL }), b])).toBe(true);
    // The heading must not come back when the last child settles.
    expect(oneTree([a, inGroup("b", settled)])).toBe(true);
    expect(oneTree([a, b, inGroup("c")])).toBe(false);
    expect(oneTree([inGroup("a", settled), b])).toBe(false);
    expect(oneTree([inGroup("a", { title: "Renamed" }), b])).toBe(false);
    expect(oneTree([a, inGroup("b", other)], true)).toBe(false);
  });
});

describe("threadsThatFollow", () => {
  type Id = "a" | "b" | "c" | "d";
  const later = at(40);
  const asleep = (snoozedUntil: string) => ({ snoozedUntil, snoozedAt: at(25) });
  const archived = (minute: number) => ({ archivedAt: at(minute) });
  const group = (id: string, name = id) => ({ group: { id, name } });
  /** "a" started b and d, and b started c. The last link closes a circle, which must not matter. */
  const links = { b: "a", c: "b", d: "a", a: "d" };
  const following = (
    action: TreeAction,
    changes: Partial<Record<Id, Partial<TreeParent> | "missing">> = {},
    except: ReadonlyArray<Id> = [],
  ) => {
    const threads = (["a", "b", "c", "d"] as const).flatMap((id) => {
      const change = changes[id];
      return change === "missing" ? [] : [shell(id, change)];
    });
    const parents = Object.fromEntries(
      Object.entries(links).map(([from, to]) => [`local:${from}`, `local:${to}`]),
    );
    return threadsThatFollow(action, threads[0]!, {
      threads,
      parents,
      except: new Set(except.map((id) => `local:${id}`)),
      now: at(30),
    })
      .map(({ id }) => id)
      .toSorted()
      .join("");
  };

  it.each<[string, string, TreeAction, Parameters<typeof following>[1]]>([
    ["all below it, at any depth", "bcd", "settle", {}],
    ["not a pinned one, nor what is below that", "d", "settle", { b: { pinnedAt: at(1) } }],
    [
      "not one in another group, nor what is below that",
      "d",
      "settle",
      { a: group("a"), b: group("x"), c: group("x"), d: group("a") },
    ],
    ["one whose group has its own name", "bcd", "settle", { b: group("b"), c: group("b") }],
    ["what is below one that is settled", "cd", "settle", { b: settled(5) }],
    ["what is below one that is no longer listed", "cd", "settle", { b: "missing" }],
    [
      "not a pinned one below one that is no longer listed",
      "d",
      "settle",
      { b: "missing", c: { pinnedAt: at(1) } },
    ],
    [
      "not the row of one that moved to another machine",
      "cd",
      "settle",
      { b: { handoff: { state: "departed" } as TreeParent["handoff"] } },
    ],
    [
      "not one that a captain runs",
      "cd",
      "settle",
      { b: { delegatedFrom: { claimId: "claim" } as TreeParent["delegatedFrom"] } },
    ],
    ["a snooze: open ones", "cd", "snooze", { b: settled(5) }],
    ["a snooze: also one that sleeps already", "bcd", "snooze", { b: asleep(at(50)) }],
    [
      "a snooze: not one that sleeps for its own children",
      "cd",
      "snooze",
      { b: asleep(CHILDREN_SNOOZE_UNTIL) },
    ],
    [
      "a snooze: one that asks the user meanwhile",
      "bcd",
      "snooze",
      { b: { ...asleep(CHILDREN_SNOOZE_UNTIL), hasPendingUserInput: true } },
    ],
    [
      "a wake: those that sleep",
      "bd",
      "wake",
      { a: asleep(later), b: asleep(later), c: asleep(at(28)), d: asleep(at(50)) },
    ],
    [
      "a wake: not one that sleeps for its own children",
      "",
      "wake",
      { a: asleep(later), b: asleep(CHILDREN_SNOOZE_UNTIL) },
    ],
    [
      "a wake from its sleep for its children: none",
      "",
      "wake",
      { a: asleep(CHILDREN_SNOOZE_UNTIL), b: asleep(later) },
    ],
    ["a wake of one that is awake: none", "", "wake", { b: asleep(later) }],
    ["an archive: also settled ones", "bcd", "archive", { b: settled(5) }],
    ["an archive: not archived ones", "cd", "archive", { b: archived(5) }],
    [
      "a reopen: those settled with it",
      "bc",
      "reopen",
      {
        a: settled(20),
        b: settled(20),
        c: { ...settled(20), settledAt: "2026-12-25T10:20:03.000Z" },
        d: settled(19),
      },
    ],
    [
      "a restore: those archived with it",
      "b",
      "restore",
      { a: archived(20), b: archived(20), c: archived(5) },
    ],
  ])("%s", (_, expected, action, changes) => {
    expect(following(action, changes)).toBe(expected);
  });

  it("leaves out some threads, with all below them", () => {
    expect(following("settle", {}, ["b"])).toBe("d");
    expect(following("settle", { b: "missing" }, ["b"])).toBe("d");
  });
});

describe("isAtRest", () => {
  const command = (awaited: boolean) => [{ taskId: "x", kind: "command", awaited }];
  it.each<[string, boolean, Record<string, unknown>]>([
    ["one that finished its turn", true, {}],
    ["one whose turn failed", true, { runtime: { ...shell("x").runtime, status: "failed" } }],
    ["one with a server that it left running", true, { pendingBackgroundTasks: command(false) }],
    ["one that waits for a command", false, { pendingBackgroundTasks: command(true) }],
    ["one that works", false, { runtime: { ...shell("x").runtime, status: "running" } }],
    ["one with a queued message", false, { runtime: { ...shell("x").runtime, status: "queued" } }],
    ["one that waits for an approval", false, { hasPendingApprovals: true }],
    ["one that waits for an answer", false, { hasPendingUserInput: true }],
  ])("%s: %s", (_, isIt, changes) => {
    expect(isAtRest(shell("x", { pendingBackgroundTasks: [], ...changes } as never))).toBe(isIt);
  });
});

describe("sleepersAwayWithParent", () => {
  type Id = "a" | "b" | "c" | "d";
  /** "a" started b, which started c, which started d. The user put a to sleep, and b and c wait. */
  const away = (
    awake: ReadonlyArray<Id> = [],
    changes: Partial<Record<Id, Partial<TreeParent>>> = {},
  ) => {
    const listed = (ids: ReadonlyArray<Id>) => ids.map((id) => shell(id, changes[id]));
    const keys = sleepersAwayWithParent({
      parents: { "local:b": "local:a", "local:c": "local:b", "local:d": "local:c" },
      threads: listed(["a", "b", "c", "d"]),
      awake: listed(awake),
      sleepers: ["local:b", "local:c"],
      snoozed: new Set(["local:a", ...(awake.includes("d") ? [] : ["local:d"])]),
    });
    return [...keys].join();
  };
  it("finds the waiting parents below a thread that the user put to sleep", () => {
    expect(away()).toBe("local:b,local:c");
    expect(away([], { c: { pinnedAt: at(1) } })).toBe("local:b");
    expect(away([], { b: { group: { id: "x", name: "X" } } })).toBe("");
  });
  it("leaves them in place above one that is awake", () => {
    expect(away(["d"])).toBe("");
    // That one has a row of its own.
    expect(away(["d"], { d: { pinnedAt: at(1) } })).toBe("local:b,local:c");
  });
});
