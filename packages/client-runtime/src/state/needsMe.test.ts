import { EnvironmentId, ProjectId, RunId, ThreadId } from "@t3tools/contracts/baseSchemas";
import { ProviderInstanceId } from "@t3tools/contracts/providerInstance";
import { describe, expect, it } from "vite-plus/test";

import type { EnvironmentThreadShell } from "./models.ts";
import {
  deriveAwaySections,
  EMPTY_NEEDS_ME_QUEUE,
  handleNeedsMe,
  moveInNeedsMe,
  type NeedsMeFacts,
  resolveNeedsMe,
  sortNeedsMe,
  syncNeedsMeQueue,
} from "./needsMe.ts";
import { CHILDREN_SNOOZE_UNTIL } from "./threadTree.ts";

const at = (minute: number) => `2026-12-27T10:${String(minute).padStart(2, "0")}:00.000Z`;

/** A thread whose only turn ran from 10:10 to 10:20 and which the user saw at 10:10. */
function shell(id: string, changes: Partial<EnvironmentThreadShell> = {}): EnvironmentThreadShell {
  const fields: Partial<EnvironmentThreadShell> = {
    environmentId: EnvironmentId.make("local"),
    id: ThreadId.make(id),
    projectId: ProjectId.make("project"),
    title: id,
    latestRun: {
      runId: RunId.make(`run-${id}`),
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
    hasPendingApprovals: false,
    hasPendingUserInput: false,
    hasActionableProposedPlan: false,
    interactionMode: "default",
    pullRequests: [],
    archivedAt: null,
    settledOverride: null,
    settledAt: null,
    snoozedUntil: null,
    snoozedAt: null,
    updatedAt: at(20),
    source: { pendingRuntimeRequest: null } as EnvironmentThreadShell["source"],
  };
  return { ...fields, ...changes } as EnvironmentThreadShell;
}

const resolve = (thread: EnvironmentThreadShell, facts: Partial<NeedsMeFacts> = {}) =>
  resolveNeedsMe(thread.id, thread, {
    lastVisitedAt: at(10),
    asksInText: false,
    isAwaitedByParent: false,
    pullRequestWokeAt: null,
    now: at(30),
    ...facts,
  });
const kindOf = (...args: Parameters<typeof resolve>) => resolve(...args)?.kind ?? null;
const run = shell("any").latestRun!;
const runtime = shell("any").runtime!;
const seen = { lastVisitedAt: at(25) };
const blocked = (snoozedUntil: string | null) =>
  shell("a", {
    snoozedUntil,
    snoozedAt: snoozedUntil && at(21),
    source: {
      pendingRuntimeRequest: null,
      latestRunPermissionDenied: true,
    } as EnvironmentThreadShell["source"],
  });

describe("resolveNeedsMe", () => {
  it.each([
    ["unread", shell("a"), {}, "done"],
    ["read", shell("a"), seen, null],
    ["read, but asks in text", shell("a"), { ...seen, asksInText: true }, "asks"],
    ["read, but its parent waits", shell("a"), { ...seen, isAwaitedByParent: true }, "child"],
    [
      "read, but its pull request woke it",
      shell("a"),
      { ...seen, pullRequestWokeAt: at(28) },
      "woke",
    ],
    ["settled", shell("a", { settledOverride: "settled" }), { asksInText: true }, null],
    ["blocked by the provider", blocked(null), {}, "denied"],
    ["blocked by the provider, but read", blocked(null), seen, null],
    [
      "a parent asleep for its children that was blocked",
      blocked(CHILDREN_SNOOZE_UNTIL),
      {},
      "denied",
    ],
    ["asleep", shell("a", { snoozedUntil: at(50), snoozedAt: at(21) }), {}, null],
    [
      "a parent asleep for its children",
      shell("a", { snoozedUntil: CHILDREN_SNOOZE_UNTIL, snoozedAt: at(21) }),
      {},
      null,
    ],
    [
      "a parent asleep for its children that asks",
      shell("a", { snoozedUntil: CHILDREN_SNOOZE_UNTIL, snoozedAt: at(21) }),
      { asksInText: true },
      "asks",
    ],
    ["awake again", shell("a", { snoozedUntil: at(28), snoozedAt: at(26) }), seen, "woke"],
    [
      "a plan the user has read",
      shell("a", { interactionMode: "plan", hasActionableProposedPlan: true }),
      seen,
      "plan",
    ],
    [
      "working after a question in text",
      shell("a", { runtime: { ...runtime, status: "running" } }),
      { asksInText: true },
      null,
    ],
    ["an approval", shell("a", { hasPendingApprovals: true }), seen, "approval"],
    ["a subagent's question", shell("a", { pendingSubagentRequest: "user_input" }), seen, "input"],
    [
      "a failure",
      shell("a", {
        latestRun: { ...run, status: "failed" },
        runtime: { ...runtime, status: "failed" },
      }),
      {},
      "failed",
    ],
  ])("%s", (_, thread, facts, kind) => {
    expect(kindOf(thread, facts)).toBe(kind);
  });

  it("lists blocked threads first, then failures, questions and the rest, longest wait first", () => {
    const later = { ...run, completedAt: at(25) };
    const entries = [
      resolve(shell("done")),
      resolve(shell("asks-later", { latestRun: later }), { asksInText: true }),
      resolve(shell("asks"), { asksInText: true }),
      resolve(
        shell("failed", {
          latestRun: { ...run, status: "failed" },
          runtime: { ...runtime, status: "failed" },
        }),
      ),
      resolve(shell("approval", { hasPendingApprovals: true })),
    ];
    expect(sortNeedsMe(entries.map((entry) => entry!)).map(({ key }) => key)).toEqual([
      "approval",
      "failed",
      "asks",
      "asks-later",
      "done",
    ]);
  });
});

describe("the queue", () => {
  const list = (...keys: string[]) => keys.map((key) => ({ key, signature: `run:${key}` }));
  const sync = (
    queue: Parameters<typeof syncNeedsMeQueue>[0],
    entries: ReturnType<typeof list>,
    isUndone = false,
  ) => syncNeedsMeQueue(queue, entries, () => isUndone);
  const start = sync(EMPTY_NEEDS_ME_QUEUE, list("a", "b", "c"));

  it("keeps its order and adds new threads at the end", () => {
    const next = sync(start, list("new", "c", "b", "a"));
    expect(next).toMatchObject({ order: ["a", "b", "c", "new"], current: "a" });
    expect(sync(next, list("a", "b", "c", "new"))).toBe(next);
  });

  it("goes on to the next card, and from the last to the first", () => {
    const atLast = moveInNeedsMe(start, -1);
    expect(atLast.current).toBe("c");
    expect(handleNeedsMe(atLast, list("c")[0]!)).toMatchObject({ order: ["a", "b"], current: "a" });
    expect(sync(moveInNeedsMe(start, 1), list("a", "c")).current).toBe("c");
  });

  it("does not show a card again while the list still has it from before the action", () => {
    const handled = handleNeedsMe(start, list("a")[0]!);
    const next = sync(handled, list("a", "b", "c"));
    expect(next).toMatchObject({ order: ["b", "c"], current: "b" });
  });

  it("adds a handled thread at the end when it wants something new", () => {
    const handled = handleNeedsMe(start, list("a")[0]!);
    const next = sync(handled, [{ key: "a", signature: "run:2" }, ...list("b", "c")]);
    expect(next).toMatchObject({ order: ["b", "c", "a"], current: "b" });
  });

  it("returns to a card that Undo brings back", () => {
    const settled = sync(handleNeedsMe(start, list("a")[0]!), list("b", "c"));
    expect(sync(settled, list("a", "b", "c"), true)).toMatchObject({
      order: ["a", "b", "c"],
      current: "a",
    });
  });

  it("puts a thread whose snooze ended at the end, below the card in use", () => {
    const snoozed = sync(handleNeedsMe(start, list("a")[0]!), list("b", "c"));
    expect(sync(snoozed, list("a", "b", "c"))).toMatchObject({
      order: ["b", "c", "a"],
      current: "b",
    });
  });
});

describe("deriveAwaySections", () => {
  it("tells what happened after the user left", () => {
    const settled = { settledOverride: "settled", settledAt: at(22) } as const;
    const pullRequest = (url: string, mergedAt: string) =>
      ({ url, source: "agent", snapshot: { state: "merged", mergedAt } }) as never;
    const threads = [
      shell("finished"),
      shell("before", { latestRun: { ...run, completedAt: at(12) } }),
      shell("failed", { latestRun: { ...run, status: "failed" } }),
      shell("settled-unread", settled),
      shell("settled-read", settled),
      shell("works", { latestRun: { ...run, status: "running", completedAt: null } }),
      shell("merged", {
        latestRun: null,
        pullRequests: [pullRequest("new", at(18)), pullRequest("old", at(11))],
      }),
    ];
    const sections = deriveAwaySections(threads, Date.parse(at(15)), (thread) =>
      thread.id === "settled-read" ? at(21) : at(10),
    );
    expect(sections.finished.map(({ id }) => id)).toEqual(["finished", "settled-read"]);
    expect(sections.failed.map(({ id }) => id)).toEqual(["failed"]);
    expect(sections.settledUnread.map(({ id }) => id)).toEqual(["settled-unread"]);
    expect(sections.pullRequests.map(({ link }) => link.url)).toEqual(["new"]);
  });
});

describe("BUG HUNT: While you were away", () => {
  it("lists an unread thread that T3 Code settled by itself", () => {
    // The server dates its own settle back to the last activity. Only `updatedAt` says when it was.
    const thread = shell("a", {
      settledOverride: "settled",
      settledAt: at(20),
      updatedAt: at(40),
    });
    const sections = deriveAwaySections([thread], Date.parse(at(30)), () => at(10));
    expect(sections.settledUnread.map(({ id }) => id)).toEqual(["a"]);
  });
});
