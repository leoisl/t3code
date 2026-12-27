import { EnvironmentId, ProjectId, RunId, ThreadId } from "@t3tools/contracts/baseSchemas";
import { ProviderInstanceId } from "@t3tools/contracts/providerInstance";
import { describe, expect, it } from "vite-plus/test";

import type { EnvironmentThreadShell } from "./models.ts";
import {
  CHILDREN_SNOOZE_UNTIL,
  groupsOfOneTree,
  type ChildRecord,
  nestThreadChildren,
  planContinuation,
  shouldSleepForChildren,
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
    ["a pin, which wakes it too", true, { lastSnoozeWakeAt: at(25), pinnedAt: at(25) }, child()],
    [
      "a message after a wake by hand",
      true,
      { lastSnoozeWakeAt: at(16), latestUserAuthoredMessageAt: at(17) },
      child(),
    ],
    ["a new child after a wake by hand", true, { lastSnoozeWakeAt: at(12) }, child()],
    ["a child the user reopened to look at", false, {}, child({ unsettledAt: at(25) })],
    ["a child that settled before the turn", false, {}, child(settled(8))],
    ["a child that settled during the turn", true, {}, child(settled(18))],
    ["a child that settled while the app was closed", true, {}, child(settled(25))],
    ["a child it was already told about", false, {}, { ...child(settled(25)), reported: at(15) }],
  ])("%s: %s", (_, sleeps, parent, only) => {
    expect(shouldSleepForChildren(shell("parent", parent), [only], at(30))).toBe(sleeps);
  });
});

describe("BUG HUNT: a child the server settled during the parent's turn", () => {
  it("puts the parent to sleep, so that it hears of it", () => {
    // After a merge the server dates the settle back to the child's last activity, here before the
    // parent's turn from 10:10 to 10:20. Only `updatedAt` says when it happened.
    const done = child({ ...settled(8), createdAt: at(6), updatedAt: at(15) });
    expect(shouldSleepForChildren(shell("parent"), [done], at(30))).toBe(true);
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
    expect(planContinuation(parent, [archived, record("gone", null), told, past])).toEqual({
      text: null,
    });
    // Reported by another device, which this one cannot know.
    const elsewhere = record("elsewhere", { ...settled(8), updatedAt: at(8) });
    expect(planContinuation(parent, [archived, elsewhere])).toEqual({ text: null });
    const text = planContinuation(parent, [done, archived, told, reopened, past])?.text;
    expect(text?.match(/thread id: \w+\): \w+/g)).toEqual([
      "thread id: done): settled",
      "thread id: archived): archived",
      "thread id: reopened): settled",
    ]);
  });
});

describe("BUG HUNT: a child on a machine whose clock is slow", () => {
  it("still lets its parent continue when the child is settled", () => {
    // The parent's turn began at 10:10 and it fell asleep at 10:21. The child was settled after that,
    // when the clock of its own machine still said 10:09.
    const parent = shell("parent", { snoozedAt: at(21) });
    const child: ChildRecord = {
      ref: { environmentId: EnvironmentId.make("other"), threadId: ThreadId.make("child") },
      history: { since: at(0), reported: undefined },
      thread: {
        title: "child",
        handoff: undefined,
        settledOverride: "settled",
        createdAt: at(5),
        updatedAt: at(9),
        unsettledAt: null,
        settledAt: at(9),
        archivedAt: null,
      },
    };
    expect(planContinuation(parent, [child])?.text).toContain("thread id: child): settled");
  });
});

describe("nestThreadChildren", () => {
  const other = { projectId: ProjectId.make("other") };
  const nest = (
    open: TreeParent[],
    links: Record<string, string>,
    options: { hidden?: string; byProject?: boolean } = {},
  ) =>
    Object.fromEntries(
      [
        ...nestThreadChildren({
          parents: Object.fromEntries(
            Object.entries(links).map(([from, to]) => [`local:${from}`, `local:${to}`]),
          ),
          open,
          settled: [],
          isInReach: (thread) => thread.id !== options.hidden,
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
    expect(nest([a, b, c], chain, { hidden: "a" })).toEqual({});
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
