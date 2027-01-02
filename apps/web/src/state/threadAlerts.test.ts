import { CHILDREN_SNOOZE_UNTIL } from "@t3tools/client-runtime/state/thread-tree";
import { presentThreadShell } from "@t3tools/client-runtime/state/models";
import { EnvironmentId, ThreadId } from "@t3tools/contracts/baseSchemas";
import type { OrchestrationV2ThreadShell } from "@t3tools/contracts/orchestrationV2";
import { INDEFINITE_SNOOZE_UNTIL } from "@t3tools/contracts/settings";
import * as DateTime from "effect/DateTime";
import * as AtomRegistry from "effect/reactivity/AtomRegistry";
import { afterEach, beforeEach, describe, expect, it, vi } from "vite-plus/test";

import { createMemoryStorage } from "../lib/storage";
import { useSidebarProfileStore } from "../sidebarProfile";
import { childHandoffAtom, type NewsFor } from "./childHandoff";
import { environmentPresentations } from "./presentation";
import type { ThreadAlert } from "./quietChildren";
import { createThreadAlerts } from "./threadAlerts";
import { setThreadMuted } from "./threadMute";
import type { ThreadFamily } from "./threadTree";
import { familiesAtom, parentCharge } from "./threadTreeService";

type Row = Partial<OrchestrationV2ThreadShell>;

const environmentId = EnvironmentId.make("local");
const NOW = Date.parse("2026-12-27T11:00:00Z");
const now = DateTime.makeUnsafe(NOW);
const row = (id: string, changes: Row = {}): OrchestrationV2ThreadShell =>
  ({
    id: ThreadId.make(id),
    title: id,
    createdBy: "agent",
    creationSource: "mcp",
    lineage: { parentThreadId: null, relationshipToParent: null, rootThreadId: ThreadId.make(id) },
    forkedFrom: null,
    modelSelection: { instanceId: "claude_work", model: "any" },
    status: "completed",
    latestRunId: `${id}-run`,
    latestRunRequestedAt: now,
    latestRunCompletedAt: now,
    pendingRuntimeRequest: null,
    activeRunId: null,
    hasActionableProposedPlan: false,
    latestUserMessageAt: null,
    createdAt: now,
    updatedAt: now,
    archivedAt: null,
    settledOverride: null,
    settledAt: null,
    deletedAt: null,
    ...changes,
  }) as Row as OrchestrationV2ThreadShell;
const working: Row = { status: "running", latestRunCompletedAt: null };
const settled: Row = { settledOverride: "settled", settledAt: now };
const snoozed = (until: string): Row => ({
  snoozedUntil: DateTime.makeUnsafe(until),
  snoozedAt: now,
});

/** One window in which "parent" started "child" and others. */
function openWindow(input: {
  readonly children?: ReadonlyArray<OrchestrationV2ThreadShell>;
  /** For how many seconds the parent neither works nor sleeps for its children. */
  readonly awayFor?: number;
  readonly news?: NewsFor;
  readonly accounts?: ReadonlyArray<EnvironmentId>;
}) {
  const family: ThreadFamily = {
    parent: presentThreadShell(environmentId, row("parent", snoozed(CHILDREN_SNOOZE_UNTIL))),
    children: (input.children ?? [row("child")]).map((child) => ({
      ref: { environmentId, threadId: child.id },
      row: presentThreadShell(environmentId, child),
      isOpen: child.settledOverride !== "settled",
      isKnown: true,
    })),
  };
  const away = input.awayFor === undefined ? [] : [["local:parent", NOW - input.awayFor * 1_000]];
  const configs = (input.accounts ?? []).map((id) => [id, {}]);
  const registry = AtomRegistry.make({
    initialValues: [
      [familiesAtom, new Map([["local:parent", family]])],
      [parentCharge.awaySinceAtom, new Map(away as Array<[string, number]>)],
      [childHandoffAtom, { newsFor: () => input.news ?? null }],
      [environmentPresentations.serverConfigsAtom, new Map(configs as never)],
      [
        environmentPresentations.providersByEnvironmentAtom,
        new Map([
          [
            environmentId,
            [{ instanceId: "claude_2", driver: "claudeAgent", displayName: "Personal Claude" }],
          ],
        ]),
      ],
    ],
  });
  return { registry, alerts: createThreadAlerts(registry) };
}

beforeEach(() => {
  vi.useFakeTimers({ now: NOW });
  const localStorage = createMemoryStorage();
  localStorage.setItem(
    "t3code:thread-parents:v1",
    JSON.stringify({ "local:child": "local:parent", "local:other": "local:parent" }),
  );
  vi.stubGlobal("window", Object.assign(new EventTarget(), { localStorage }));
});
afterEach(() => {
  useSidebarProfileStore.setState({ profile: "all" });
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

describe("alertOf", () => {
  it.each<{
    readonly name: string;
    readonly thread: OrchestrationV2ThreadShell;
    readonly prior?: ThreadAlert;
    readonly awayFor?: number;
    readonly news?: NewsFor;
    readonly alert: ThreadAlert;
  }>([
    {
      name: "a thread the user started",
      thread: row("mine", { creationSource: "web", createdBy: "user" }),
      prior: "normal",
      alert: "normal",
    },
    { name: "a child that finished for its parent", thread: row("child"), alert: "quiet" },
    { name: "a child its parent can help", thread: row("child"), news: "parent", alert: "hold" },
    { name: "a child only the user can help", thread: row("child"), news: "user", alert: "asks" },
    { name: "a child whose parent stopped", thread: row("child"), awayFor: 11, alert: "normal" },
    { name: "a child between its parent's turns", thread: row("child"), awayFor: 1, alert: "hold" },
    {
      name: "a failure between its parent's turns that no parent hears of",
      thread: row("child", { status: "failed" }),
      awayFor: 1,
      alert: "normal",
    },
    { name: "a turn about stuck children", thread: row("parent"), news: "parent", alert: "quiet" },
    {
      name: "a thread an agent may have started",
      thread: row("new"),
      prior: "normal",
      alert: "hold",
    },
    // What is on hold is not let go by dealing with it.
    {
      name: "a held failure that the user settled",
      thread: row("child", { status: "failed", ...settled }),
      prior: "hold",
      alert: "hold",
    },
    {
      name: "a held failure that the user snoozed",
      thread: row("child", { status: "failed", ...snoozed(INDEFINITE_SNOOZE_UNTIL) }),
      prior: "hold",
      alert: "hold",
    },
  ])("$name: $alert", ({ thread, prior, alert, ...input }) => {
    const { alerts } = openWindow(input);
    expect(alerts.alertOf(environmentId, thread, prior)).toBe(alert);
  });

  it("holds the news of a thread only for a minute when nobody can say who started it", () => {
    const { alerts } = openWindow({});
    alerts.alertOf(environmentId, row("new"), "normal");
    vi.setSystemTime(NOW + 61_000);
    expect(alerts.alertOf(environmentId, row("new"), "hold")).toBe("normal");
  });
});

describe("allows", () => {
  const sideChat = row("side", {
    lineage: {
      parentThreadId: ThreadId.make("parent"),
      relationshipToParent: "fork",
      rootThreadId: ThreadId.make("parent"),
      sideChat: true,
    },
  } as Row);
  it.each<{
    readonly name: string;
    /** What the user chose, one after the other. */
    readonly choices: ReadonlyArray<readonly [id: string, mute: boolean]>;
    readonly thread: OrchestrationV2ThreadShell;
    readonly allowed: boolean;
  }>([
    { name: "a muted thread", choices: [["child", true]], thread: row("child"), allowed: false },
    {
      name: "the child of a muted thread",
      choices: [["parent", true]],
      thread: row("child"),
      allowed: false,
    },
    {
      name: "a child the user wants to hear anyway",
      choices: [
        ["parent", true],
        ["child", false],
      ],
      thread: row("child"),
      allowed: true,
    },
    {
      name: "that child once its parent is muted again",
      choices: [
        ["parent", true],
        ["child", false],
        ["parent", false],
        ["parent", true],
      ],
      thread: row("child"),
      allowed: false,
    },
    { name: "a muted side chat", choices: [["side", true]], thread: sideChat, allowed: false },
    {
      name: "the side chat of a muted thread",
      choices: [["parent", true]],
      thread: sideChat,
      allowed: false,
    },
  ])("$name: $allowed", ({ choices, thread, allowed }) => {
    const { registry, alerts } = openWindow({});
    for (const [id, mute] of choices)
      setThreadMuted(registry, { environmentId, threadId: ThreadId.make(id) }, mute);
    expect(alerts.allows(presentThreadShell(environmentId, thread))).toBe(allowed);
  });

  it("follows the profile, but not before the names of the accounts are known", () => {
    const modelSelection = { instanceId: "claude_2", model: "any" } as never;
    const thread = presentThreadShell(environmentId, row("home", { modelSelection }));
    const known = openWindow({ accounts: [environmentId] }).alerts;
    useSidebarProfileStore.setState({ profile: "work" });
    expect(known.allows(thread)).toBe(false);
    useSidebarProfileStore.setState({ profile: "personal" });
    expect(known.allows(thread)).toBe(true);
    expect(openWindow({}).alerts.allows(thread)).toBe(true);
  });
});

describe("watchFinished", () => {
  it("tells once that all children are done, also after a reload", async () => {
    window.localStorage.setItem(
      "t3code:finished-children-alerted:v1",
      JSON.stringify({ local: "2026-12-27T10:00:00.000Z" }),
    );
    const finished: Array<number> = [];
    const watch = (...children: Array<OrchestrationV2ThreadShell>) =>
      openWindow({ children }).alerts.watchFinished((_, count) => finished.push(count) > 0);
    const stops = [watch(row("child"), row("other", working))];
    await vi.advanceTimersByTimeAsync(20_000);
    expect(finished).toEqual([]);
    stops.push(watch(row("child"), row("other")));
    await vi.advanceTimersByTimeAsync(20_000);
    stops.push(watch(row("child"), row("other")));
    await vi.advanceTimersByTimeAsync(20_000);
    for (const stop of stops) stop();
    expect(finished).toEqual([2]);
  });
});
