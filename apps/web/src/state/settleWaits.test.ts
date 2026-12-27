import { scopedThreadKey, scopeThreadRef } from "@t3tools/client-runtime/environment";
import { EMPTY_SHELL_STATE, type EnvironmentShellState } from "@t3tools/client-runtime/state/shell";
import { EnvironmentId, ThreadId } from "@t3tools/contracts/baseSchemas";
import type { ScopedThreadRef } from "@t3tools/contracts/environment";
import type { OrchestrationV2ThreadShell } from "@t3tools/contracts/orchestrationV2";
import { INDEFINITE_SNOOZE_UNTIL } from "@t3tools/contracts/settings";
import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";
import * as Option from "effect/Option";
import * as Atom from "effect/reactivity/Atom";
import * as AtomRegistry from "effect/reactivity/AtomRegistry";
import { afterEach, beforeEach, describe, expect, it, vi } from "vite-plus/test";

import { createMemoryStorage } from "../lib/storage";
import { clearSettleWaitsEnvironment, readSettleWaits, saveSettleWait } from "./settleWaits";
import { startThreadWaits } from "./threadWaits";

type Changes = Partial<OrchestrationV2ThreadShell>;

const environmentId = EnvironmentId.make("local");
const thread = scopeThreadRef(environmentId, ThreadId.make("thread"));
const blocker = scopeThreadRef(environmentId, ThreadId.make("blocker"));
const wait = { blocker, blockerTitleSnapshot: "Review", sequence: 1 };
// A thread whose wait nothing here ends: its snooze is newer than every shell.
const other = scopeThreadRef(environmentId, ThreadId.make("other"));
const otherWait = { ...wait, sequence: 2 };
const kept = { [scopedThreadKey(other)]: otherWait };
const stored = { ...kept, [scopedThreadKey(thread)]: wait };
const noThreads: ReadonlySet<ThreadId> = new Set();
const asleep: Changes = { snoozedUntil: DateTime.makeUnsafe(INDEFINITE_SNOOZE_UNTIL) };

function shell(blockerRow: Changes | null, threadRow = asleep): EnvironmentShellState {
  const row = (ref: ScopedThreadRef, changes: Changes) => {
    const fields: Changes = {
      id: ref.threadId,
      archivedAt: null,
      settledOverride: null,
      ...changes,
    };
    return fields as OrchestrationV2ThreadShell;
  };
  return {
    ...EMPTY_SHELL_STATE,
    status: "live",
    snapshot: Option.some({
      schemaVersion: 1,
      snapshotSequence: 1,
      projects: [],
      threads: [row(thread, threadRow), ...(blockerRow ? [row(blocker, blockerRow)] : [])],
      archivedThreads: [],
    }),
  };
}

/** Runs the watcher over `initial`. Each wake records the waits still stored when it was sent. */
function watch(initial: EnvironmentShellState, refusedWakes = 0) {
  const registry = AtomRegistry.make();
  const shellAtom = Atom.make(initial);
  // Any other machine is offline or removed: it has no live shell.
  const awayShellAtom = Atom.make(EMPTY_SHELL_STATE);
  const queuedAtom = Atom.make(noThreads);
  const sentAtom = Atom.make(noThreads);
  const wakes: Array<{ readonly threadId: ThreadId; readonly stored: unknown }> = [];
  const shellStateAtom = (id: EnvironmentId) => (id === environmentId ? shellAtom : awayShellAtom);
  startThreadWaits(registry, shellStateAtom, {
    pendingSyncAtom: () => queuedAtom,
    pendingThreadIdsAtom: () => sentAtom,
    unsnooze: {
      label: "unsnooze",
      run: (_registry, target) =>
        Effect.suspend(() => {
          wakes.push({ threadId: target.input.threadId, stored: readSettleWaits() });
          return wakes.length > refusedWakes ? Effect.succeed({ sequence: 2 }) : Effect.interrupt;
        }),
    },
  });
  return {
    wakes,
    show: (state: EnvironmentShellState) => registry.set(shellAtom, state),
    queue: (...ids: ThreadId[]) => registry.set(queuedAtom, new Set(ids)),
    send: (...ids: ThreadId[]) => registry.set(sentAtom, new Set(ids)),
    [Symbol.dispose]: () => registry.dispose(),
  };
}

beforeEach(() => {
  vi.useFakeTimers();
  vi.stubGlobal(
    "window",
    Object.assign(new EventTarget(), { localStorage: createMemoryStorage() }),
  );
  saveSettleWait(other, otherWait);
  saveSettleWait(thread, wait);
});
afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

describe("startSettleWaits", () => {
  it("wakes the thread once when its blocker is done, and keeps its wait until it is awake", async () => {
    using watcher = watch({ ...shell(null), status: "cached" });
    await vi.advanceTimersByTimeAsync(1_000);
    expect(watcher.wakes).toEqual([]);
    watcher.show(shell(null));
    // The shell changes again before it shows the thread awake.
    watcher.show(shell(null));
    await vi.advanceTimersByTimeAsync(60_000);
    // Else closing the app in that instant would leave it asleep for good.
    expect(watcher.wakes).toEqual([{ threadId: thread.threadId, stored }]);
    expect(readSettleWaits()).toEqual(kept);
  });

  it("wakes the thread at launch when its blocker settled while the app was closed", async () => {
    using watcher = watch(shell(null));
    await vi.advanceTimersByTimeAsync(1_000);
    expect(watcher.wakes).toHaveLength(1);
  });

  it("forgets the wait of a thread woken by hand without waking it", async () => {
    using watcher = watch(shell({}, { snoozedUntil: null }));
    await vi.advanceTimersByTimeAsync(1_000);
    expect(readSettleWaits()).toEqual(kept);
    watcher.show(shell(null, { snoozedUntil: null }));
    await vi.advanceTimersByTimeAsync(60_000);
    expect(watcher.wakes).toEqual([]);
  });

  it("keeps the wait of a snooze that was made offline", async () => {
    using watcher = watch(shell({}, { snoozedUntil: null }));
    watcher.queue(thread.threadId);
    await vi.advanceTimersByTimeAsync(1_000);
    watcher.send(thread.threadId);
    watcher.queue();
    await vi.advanceTimersByTimeAsync(1_000);
    // The snooze counts as done just before its shell arrives.
    watcher.send();
    watcher.show(shell({}));
    await vi.advanceTimersByTimeAsync(60_000);
    expect(readSettleWaits()).toEqual(stored);
  });

  it("does not wake a thread that was settled offline while its blocker settled", async () => {
    using watcher = watch(shell({}));
    watcher.queue(thread.threadId);
    watcher.show(shell({ settledOverride: "settled" }));
    await vi.advanceTimersByTimeAsync(1_000);
    watcher.queue();
    watcher.show(shell({ settledOverride: "settled" }, { settledOverride: "settled" }));
    await vi.advanceTimersByTimeAsync(60_000);
    expect(watcher.wakes).toEqual([]);
    expect(readSettleWaits()).toEqual(kept);
  });

  it("wakes a thread whose blocker was on a removed machine and keeps that machine's waits", async () => {
    const away = EnvironmentId.make("away");
    saveSettleWait(thread, { ...wait, blocker: scopeThreadRef(away, blocker.threadId) });
    // Its server keeps it asleep, and the machine can be added again.
    const sleeper = scopeThreadRef(away, thread.threadId);
    saveSettleWait(sleeper, wait);
    const keptBoth = { ...kept, [scopedThreadKey(sleeper)]: wait };
    using watcher = watch(shell(null));
    await vi.advanceTimersByTimeAsync(1_000);
    expect(watcher.wakes).toEqual([]);

    clearSettleWaitsEnvironment(away);
    await vi.advanceTimersByTimeAsync(60_000);
    expect(watcher.wakes.map(({ threadId }) => threadId)).toEqual([thread.threadId]);
    expect(readSettleWaits()).toEqual(keptBoth);
  });

  it("tries a failed wake again later instead of at once, also after a restart", async () => {
    using watcher = watch(shell(null), 1);
    await vi.advanceTimersByTimeAsync(1_000);
    watcher.show(shell(null));
    await vi.advanceTimersByTimeAsync(1_000);
    expect(watcher.wakes).toHaveLength(1);
    expect(readSettleWaits()).toEqual(stored);

    await vi.advanceTimersByTimeAsync(60_000);
    expect(watcher.wakes).toHaveLength(2);
    expect(readSettleWaits()).toEqual(kept);
  });
});
