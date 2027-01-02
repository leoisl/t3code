import { scopeThreadRef } from "@t3tools/client-runtime/environment";
import { EMPTY_SHELL_STATE, type EnvironmentShellState } from "@t3tools/client-runtime/state/shell";
import { EnvironmentId, ThreadId } from "@t3tools/contracts/baseSchemas";
import type { OrchestrationV2ThreadShell } from "@t3tools/contracts/orchestrationV2";
import { INDEFINITE_SNOOZE_UNTIL } from "@t3tools/contracts/settings";
import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";
import * as Option from "effect/Option";
import * as Atom from "effect/reactivity/Atom";
import * as AtomRegistry from "effect/reactivity/AtomRegistry";
import { afterEach, beforeEach, describe, expect, it, vi } from "vite-plus/test";

import { createMemoryStorage } from "../lib/storage";
import { pullRequestNewsAtom } from "./pullRequestWaits";
import { beginThreadWait, readThreadWait, saveThreadWait } from "./threadWait";
import { startThreadWaits } from "./threadWaits";

type Row = Partial<OrchestrationV2ThreadShell>;

const thread = scopeThreadRef(EnvironmentId.make("local"), ThreadId.make("thread"));
const noThreads: ReadonlySet<ThreadId> = new Set();
const asleep: Row = { snoozedUntil: DateTime.makeUnsafe(INDEFINITE_SNOOZE_UNTIL) };

const pullRequests = (snapshot: object) =>
  [
    { host: "github.com", repository: "acme/app", number: 1, source: "manual", snapshot },
  ] as unknown as NonNullable<Row["pullRequests"]>;
const SYNCED = { syncedAt: "2030-01-01T00:00:00.000Z" };
const pending = pullRequests({ ...SYNCED, state: "open", checksState: "pending" });
const failing = pullRequests({ ...SYNCED, state: "open", checksState: "failing" });
const merged = pullRequests({ ...SYNCED, state: "merged" });

const shell = (row: Row, snapshotSequence: number): EnvironmentShellState => ({
  ...EMPTY_SHELL_STATE,
  status: "live",
  snapshot: Option.some({
    schemaVersion: 1,
    snapshotSequence,
    projects: [],
    threads: [
      { id: thread.threadId, updatedAt: DateTime.makeUnsafe(SYNCED.syncedAt), ...row },
    ] as unknown as ReadonlyArray<OrchestrationV2ThreadShell>,
    archivedThreads: [],
  }),
});

function watch(isReplyLost = false) {
  const registry = AtomRegistry.make();
  const shellAtom = Atom.make(shell({ ...asleep, pullRequests: pending }, 1));
  const noThreadsAtom = Atom.make(noThreads);
  const wakes: ThreadId[] = [];
  startThreadWaits(registry, () => shellAtom, {
    pendingSyncAtom: () => noThreadsAtom,
    pendingThreadIdsAtom: () => noThreadsAtom,
    unsnooze: {
      label: "unsnooze",
      run: (_registry, target) =>
        Effect.suspend(() => {
          wakes.push(target.input.threadId);
          return isReplyLost ? Effect.interrupt : Effect.succeed({ sequence: 3 });
        }),
    },
  });
  return {
    wakes,
    show: (row: Row, sequence: number) => registry.set(shellAtom, shell(row, sequence)),
    news: () => Object.values(registry.get(pullRequestNewsAtom)).map(({ change }) => change),
    [Symbol.dispose]: () => registry.dispose(),
  };
}

beforeEach(() => {
  vi.useFakeTimers();
  vi.stubGlobal(
    "window",
    Object.assign(new EventTarget(), { localStorage: createMemoryStorage() }),
  );
  const wait = beginThreadWait("pull-request", { pullRequests: pending });
  saveThreadWait(thread, wait && { ...wait, sequence: 1 });
});
afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

describe("startPullRequestWaits", () => {
  it("wakes the thread once and forgets the wait", async () => {
    using watcher = watch();
    watcher.show({ ...asleep, pullRequests: failing }, 2);
    // The shell changes again before it shows the thread awake.
    watcher.show({ ...asleep, pullRequests: failing }, 2);
    await vi.advanceTimersByTimeAsync(60_000);
    expect(watcher.wakes).toEqual([thread.threadId]);
    expect(watcher.news()).toEqual(["checks-failed"]);
    expect(readThreadWait(thread)).toBeUndefined();
  });

  it("keeps the reason when the reply to a wake is lost", async () => {
    using watcher = watch(true);
    watcher.show({ ...asleep, pullRequests: failing }, 2);
    await vi.advanceTimersByTimeAsync(1_000);
    expect(readThreadWait(thread)).toBeDefined();
    watcher.show({ snoozedUntil: null, pullRequests: failing }, 3);
    await vi.advanceTimersByTimeAsync(60_000);
    expect(watcher.wakes).toHaveLength(1);
    expect(watcher.news()).toEqual(["checks-failed"]);
  });

  it("gives the server time to settle the thread of a merged pull request", async () => {
    using watcher = watch();
    watcher.show({ ...asleep, pullRequests: merged }, 2);
    await vi.advanceTimersByTimeAsync(60_000);
    expect(watcher.wakes).toEqual([]);
    await vi.advanceTimersByTimeAsync(60_000);
    expect(watcher.wakes).toHaveLength(1);
    expect(watcher.news()).toEqual(["merged"]);
  });
});
